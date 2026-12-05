"""Admin payment views and refunds (/api/v1/admin/payments/...).

* `payments.view`: search and filter orders (failed, review, refunded…), see an order's
  provider events (type, outcome, time — never bodies) and refunds.
* `payments.refund`: start a refund. Needs a fresh authenticator code in the request (step-up,
  PAYMENT_SECURITY §8), a reason and an Idempotency-Key header. The refund completes only from
  the provider's signed webhook. Dual control for large refunds (SD-14) is an open decision and
  is NOT implemented.
"""

import uuid
from decimal import Decimal

from django.db.models import Q
from django.http import Http404
from django.utils.translation import gettext_lazy as _
from drf_spectacular.utils import extend_schema
from rest_framework import serializers
from rest_framework.views import APIView

from authentication import mfa
from authentication.permissions import HasAdminPermission
from core.exceptions import AppError
from core.pagination import paginate
from core.responses import ok
from payments import services
from payments.models import PaymentOrder, Refund
from subscriptions.serializers import iso

TAG = ["admin-billing"]
VIEW = HasAdminPermission("payments.view")
REFUND = HasAdminPermission("payments.refund")


def refund_row(r: Refund) -> dict:
    return {
        "id": str(r.pk),
        "amount": str(r.amount),
        "currency": r.currency,
        "status": r.status,
        "reason_code": r.reason_code,
        "reason_text": r.reason_text,
        "requested_by": r.requested_by.full_name,
        "provider_refund_id": r.provider_refund_id,
        "failure_code": r.failure_code,
        "created_at": iso(r.created_at),
        "processed_at": iso(r.processed_at),
    }


def admin_order_row(o: PaymentOrder) -> dict:
    plan = o.price.plan
    invoice = getattr(o, "invoice", None)
    return {
        "id": str(o.pk),
        "user": {"id": str(o.user_id), "full_name": o.user.full_name},
        "plan": {"code": plan.code, "name_en": plan.name_en, "audience": plan.audience},
        "kind": o.kind,
        "status": o.status,
        "amount": str(o.amount),
        "subtotal": str(o.subtotal),
        "tax_amount": str(o.tax_amount),
        "currency": o.currency,
        "refunded_amount": str(o.refunded_amount),
        "provider": o.provider,
        "provider_order_id": o.provider_order_id,
        "failure_code": o.failure_code,
        "review_reason": o.review_reason,
        "subscription_status": o.subscription.status,
        "invoice_number": invoice.number if invoice else None,
        "created_at": iso(o.created_at),
        "expires_at": iso(o.expires_at),
        "paid_at": iso(o.paid_at),
    }


@extend_schema(tags=TAG)
class AdminPaymentList(APIView):
    """Filter: status (or `attention` = failed + review), provider, audience, q (member name,
    order id, provider order id or invoice number)."""

    permission_classes = [VIEW]

    def get(self, request):
        services.expire_stale_orders()
        qs = PaymentOrder.objects.select_related("price__plan", "user", "subscription", "invoice").order_by(
            "-created_at"
        )
        p = request.query_params
        status = p.get("status")
        if status == "attention":
            qs = qs.filter(status__in=["failed", "review"])
        elif status:
            qs = qs.filter(status=status)
        if provider := p.get("provider"):
            qs = qs.filter(provider=provider)
        if audience := p.get("audience"):
            qs = qs.filter(price__plan__audience=audience)
        if q := (p.get("q") or "").strip()[:100]:
            cond = Q(user__full_name__icontains=q) | Q(provider_order_id=q) | Q(invoice__number=q)
            try:
                cond |= Q(pk=uuid.UUID(q)) | Q(user_id=uuid.UUID(q))
            except ValueError:
                pass
            qs = qs.filter(cond)
        return paginate(request, self, qs, admin_order_row)


def _order(pk) -> PaymentOrder:
    o = PaymentOrder.objects.select_related("price__plan", "user", "subscription").filter(pk=pk).first()
    if o is None:
        raise Http404
    return o


def order_detail(o: PaymentOrder) -> dict:
    return {
        **admin_order_row(o),
        "events": [
            {"event_type": e.event_type, "outcome": e.outcome, "received_at": iso(e.created_at)}
            for e in o.events.order_by("created_at")
        ],
        "refunds": [refund_row(r) for r in o.refunds.select_related("requested_by")],
        "refundable": str(o.amount - o.refunded_amount)
        if o.status in ("paid", "partially_refunded", "review")
        else "0",
    }


@extend_schema(tags=TAG)
class AdminPaymentDetail(APIView):
    permission_classes = [VIEW]

    def get(self, request, pk):
        return ok(order_detail(_order(pk)))


class RefundSerializer(serializers.Serializer):
    amount = serializers.DecimalField(max_digits=12, decimal_places=2, min_value=Decimal("0.01"))
    reason_code = serializers.ChoiceField(
        ["duplicate_payment", "service_issue", "goodwill", "paid_after_close", "amount_mismatch", "other"]
    )
    reason_text = serializers.CharField(min_length=10, max_length=500)
    mfa_code = serializers.RegexField(r"^\d{6}$")


@extend_schema(tags=TAG)
class AdminPaymentRefund(APIView):
    permission_classes = [REFUND]

    def post(self, request, pk):
        ser = RefundSerializer(data=request.data)
        ser.is_valid(raise_exception=True)
        v = ser.validated_data
        key = (request.headers.get("Idempotency-Key") or "").strip()
        if not key or len(key) > 64 or not key.replace("-", "").isalnum():
            raise AppError(_("An Idempotency-Key header is required."), code="idempotency_key_required")
        existing = Refund.objects.filter(idempotency_key=key, order_id=pk).first()
        if existing is not None:  # a retried request: nothing new happens, so no new code needed
            return ok(order_detail(_order(existing.order_id)), status=200)
        # Fresh step-up: a current authenticator code, not only the MFA done at sign-in.
        mfa.verify(request.user, code=v["mfa_code"])
        refund, replayed = services.request_refund(
            pk,
            actor=request.user,
            amount=v["amount"],
            reason_code=v["reason_code"],
            reason_text=v["reason_text"],
            idempotency_key=key,
            request=request,
        )
        return ok(
            order_detail(_order(refund.order_id)),
            _("The refund was sent to the payment provider. It completes when the provider confirms it."),
            status=200 if replayed else 201,
        )
