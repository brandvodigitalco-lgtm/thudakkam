"""Member billing API (/api/v1/billing/) — candidates (individual plans) and broker owners
(broker plans). Every read is scoped to request.user; ids of other members' orders and invoices
answer 404. Nothing here can activate a plan: only a verified provider webhook can.
"""

from django.http import Http404, HttpResponse
from django.utils.translation import get_language
from django.utils.translation import gettext_lazy as _
from drf_spectacular.utils import extend_schema
from rest_framework.permissions import BasePermission
from rest_framework.views import APIView

from core import platform_settings as ps
from core.exceptions import AppError, Forbidden
from core.pagination import paginate
from core.responses import ok
from payments import invoices
from payments import services as payments
from payments.models import Invoice, PaymentOrder
from payments.providers import get_provider
from subscriptions import entitlements
from subscriptions import services as subs
from subscriptions.models import Plan, Subscription
from subscriptions.serializers import CheckoutSerializer, iso, plan_data, subscription_data

TAG = ["billing"]


def audience_for(user) -> str:
    if user.has_role("broker_owner"):
        return Plan.Audience.BROKER
    if user.has_role("candidate"):
        return Plan.Audience.INDIVIDUAL
    raise Forbidden(_("Plans are available to candidates and broker accounts."), code="billing_not_available")


class IsBillingMember(BasePermission):
    def has_permission(self, request, view) -> bool:
        user = request.user
        return bool(
            user
            and user.is_authenticated
            and user.status == "active"
            and (user.has_role("candidate") or user.has_role("broker_owner"))
        )


def order_data(order: PaymentOrder, *, with_checkout: bool = False) -> dict:
    plan = order.price.plan
    invoice = getattr(order, "invoice", None)  # reverse one-to-one: None when not issued
    data = {
        "id": str(order.pk),
        "order_id": str(order.pk),  # Phase 4 name
        "status": order.status,
        "kind": order.kind,
        "plan": {"code": plan.code, "name_en": plan.name_en, "name_ml": plan.name_ml},
        "period_months": order.price.period_months,
        "amount": str(order.amount),
        "subtotal": str(order.subtotal),
        "tax_amount": str(order.tax_amount),
        "tax_mode": order.tax_mode,
        "currency": order.currency,
        "refunded_amount": str(order.refunded_amount),
        "failure_code": order.failure_code,
        "created_at": iso(order.created_at),
        "expires_at": iso(order.expires_at),
        "paid_at": iso(order.paid_at),
        "subscription_status": order.subscription.status,
        "invoice_id": str(invoice.pk) if invoice else None,
        "sandbox": order.provider == "sandbox",
    }
    if with_checkout and order.status in PaymentOrder.OPEN_STATUSES:
        try:
            data["checkout"] = get_provider(order.provider).describe_checkout(order)
        except AppError:
            data["checkout"] = None
    return data


def terms() -> dict:
    """Shown before checkout. Each entry reflects a platform setting, so the terms shown are
    the rules actually enforced."""
    return {
        "auto_renew": False,
        "renewal_reminder_days": ps.get("billing.renewal_reminder_days"),
        "grace_period_days": ps.get("billing.grace_period_days"),
        "plan_change_timing": ps.get("billing.plan_change_timing"),
        "cancellation": "end_of_period",
        "refunds": "support",
        "tax_mode": ps.get("billing.tax_mode"),
        "tax_label": ps.get("billing.tax_label"),
        "tax_rate_percent": str(ps.get("billing.tax_rate_bp") / 100),
        "order_expiry_minutes": ps.get("billing.order_expiry_minutes"),
    }


def overview(user, audience: str) -> dict:
    payments.expire_stale_orders(user=user)
    plan, sub = subs.effective_plan(user, audience)
    scheduled = subs.scheduled_subscription(user)
    pending = (
        PaymentOrder.objects.filter(user=user, status__in=PaymentOrder.OPEN_STATUSES)
        .select_related("price__plan", "subscription")
        .order_by("-created_at")
        .first()
    )
    plans = Plan.objects.filter(audience=audience, is_active=True, is_archived=False).order_by("sort_order")
    available = []
    for p in plans:
        prices = [] if p.is_free else list(payments.sellable_prices(p))
        if p.is_free or prices:
            row = plan_data(p, prices=prices)
            row["change"] = None if p.is_free else _json_terms(subs.change_terms(user, p))
            available.append(row)
    return {
        "audience": audience,
        "plan": plan_data(plan) if plan else None,
        "subscription": subscription_data(sub),
        "scheduled": subscription_data(scheduled),
        "pending_checkout": order_data(pending, with_checkout=True) if pending else None,
        "entitlements": entitlements.summary(user, audience, plan),
        "available_plans": available,
        "terms": terms(),
        "payments_available": payments.provider_ready(),
    }


def _json_terms(t: dict) -> dict:
    return {k: (iso(v) if hasattr(v, "isoformat") else v) for k, v in t.items()}


def start_checkout(request, audience: str):
    ser = CheckoutSerializer(data=request.data)
    ser.is_valid(raise_exception=True)
    key = (request.headers.get("Idempotency-Key") or "").strip()
    if key and (len(key) > 64 or not key.replace("-", "").isalnum()):
        raise AppError(_("The Idempotency-Key header is not valid."), code="invalid_idempotency_key")
    order, _checkout, replayed = payments.start_checkout(
        request.user,
        price_id=ser.validated_data["price_id"],
        audience=audience,
        idempotency_key=key,
        request=request,
    )
    order = PaymentOrder.objects.select_related("price__plan", "subscription").get(pk=order.pk)
    return ok(
        order_data(order, with_checkout=True),
        _("Complete the payment on the provider page. Your plan starts once the payment is confirmed."),
        status=200 if replayed else 201,
    )


def own_order(user, order_id) -> PaymentOrder:
    payments.expire_stale_orders(user=user)
    order = (
        PaymentOrder.objects.filter(pk=order_id, user=user)
        .select_related("price__plan", "subscription")
        .first()
    )
    if order is None:
        raise Http404
    return order


# ------------------------------------------------------------------ views


@extend_schema(tags=TAG)
class BillingOverviewView(APIView):
    permission_classes = [IsBillingMember]

    def get(self, request):
        return ok(overview(request.user, audience_for(request.user)))


@extend_schema(tags=TAG)
class BillingCheckoutView(APIView):
    """Creates a server-side order. Send an `Idempotency-Key` header so a retried request
    returns the same order instead of creating a second one."""

    permission_classes = [IsBillingMember]

    def post(self, request):
        audience = audience_for(request.user)
        if audience == Plan.Audience.BROKER:
            from brokers.access import require_approved_broker

            require_approved_broker(request.user)
        return start_checkout(request, audience)


@extend_schema(tags=TAG)
class BillingOrderView(APIView):
    permission_classes = [IsBillingMember]

    def get(self, request, order_id):
        return ok(order_data(own_order(request.user, order_id), with_checkout=True))


@extend_schema(tags=TAG)
class BillingOrderCancelView(APIView):
    permission_classes = [IsBillingMember]

    def post(self, request, order_id):
        payments.cancel_order(request.user, order_id, request=request)
        return ok(order_data(own_order(request.user, order_id)), _("The payment was cancelled."))


@extend_schema(tags=TAG)
class BillingCancelView(APIView):
    permission_classes = [IsBillingMember]

    def post(self, request):
        sub = subs.cancel_at_period_end(request.user, request=request)
        return ok(subscription_data(sub), _("Your plan will end at the end of the current period."))

    def delete(self, request):
        sub = subs.resume(request.user, request=request)
        return ok(subscription_data(sub), _("Your plan will continue."))


@extend_schema(tags=TAG)
class BillingPaymentsView(APIView):
    permission_classes = [IsBillingMember]

    def get(self, request):
        payments.expire_stale_orders(user=request.user)
        qs = (
            PaymentOrder.objects.filter(user=request.user)
            .select_related("price__plan", "subscription", "invoice")
            .order_by("-created_at")
        )
        if status := request.query_params.get("status"):
            qs = qs.filter(status=status)
        return paginate(request, self, qs, order_data)


@extend_schema(tags=TAG)
class BillingSubscriptionsView(APIView):
    """The member's own subscription history."""

    permission_classes = [IsBillingMember]

    def get(self, request):
        qs = (
            Subscription.objects.filter(user=request.user)
            .exclude(status=Subscription.Status.PENDING)
            .select_related("plan", "price")
            .order_by("-created_at")
        )
        return paginate(request, self, qs, subscription_data)


@extend_schema(tags=TAG)
class BillingInvoicesView(APIView):
    permission_classes = [IsBillingMember]

    def get(self, request):
        qs = Invoice.objects.filter(user=request.user).select_related("order")
        return paginate(request, self, qs, invoices.invoice_data)


def own_invoice(user, invoice_id) -> Invoice:
    inv = Invoice.objects.filter(pk=invoice_id, user=user).select_related("order").first()
    if inv is None:
        raise Http404
    return inv


@extend_schema(tags=TAG)
class BillingInvoiceView(APIView):
    permission_classes = [IsBillingMember]

    def get(self, request, invoice_id):
        return ok(invoices.invoice_data(own_invoice(request.user, invoice_id)))


@extend_schema(tags=TAG)
class BillingInvoiceDownloadView(APIView):
    """A printable HTML receipt, served as an attachment (no PDF library is added)."""

    permission_classes = [IsBillingMember]

    def get(self, request, invoice_id):
        inv = own_invoice(request.user, invoice_id)
        lang = request.query_params.get("lang") or get_language() or "en"
        response = HttpResponse(invoices.render_html(inv, lang[:2]), content_type="text/html; charset=utf-8")
        response["Content-Disposition"] = f'attachment; filename="{inv.number}.html"'
        response["Cache-Control"] = "private, no-store"
        response["X-Content-Type-Options"] = "nosniff"
        response["Content-Security-Policy"] = "default-src 'none'; style-src 'unsafe-inline'"
        return response
