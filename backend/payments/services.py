"""Checkout, webhook processing, order expiry and refunds.

Paid features are activated only here, only from a verified provider event whose amount and
currency match the server-side order, and only after the provider confirms the payment
(`confirm_payment`). A browser redirect or a client-submitted "payment successful" flag is
never read. See documentation/PAYMENT_SECURITY.md.
"""

import hashlib
import logging
from datetime import timedelta
from decimal import ROUND_HALF_UP, Decimal, InvalidOperation

from django.core.cache import cache
from django.db import IntegrityError, transaction
from django.http import Http404
from django.utils import timezone
from django.utils.translation import gettext_lazy as _

from core import platform_settings as ps
from core.audit import audit
from core.exceptions import AppError, Conflict, RateLimited
from payments import invoices
from payments.models import PaymentEvent, PaymentOrder, Refund
from payments.providers import EVENT_TYPES, NotConfiguredProvider, SandboxProvider, get_provider
from subscriptions import services as subs
from subscriptions.models import Plan, PlanPrice, Subscription

logger = logging.getLogger(__name__)
OS = PaymentOrder.Status
CENT = Decimal("0.01")


# ------------------------------------------------------------------ helpers


def compute_tax(price_amount: Decimal) -> dict:
    """Split a price into subtotal + tax according to the configured tax mode. Tax treatment is
    a business decision, so the default mode is "none" (no tax line)."""
    mode = ps.get("billing.tax_mode")
    rate_bp = ps.get("billing.tax_rate_bp") if mode != "none" else 0
    rate = Decimal(rate_bp) / Decimal(10000)
    if mode == "exclusive":
        tax = (price_amount * rate).quantize(CENT, ROUND_HALF_UP)
        return {
            "subtotal": price_amount,
            "tax_amount": tax,
            "amount": price_amount + tax,
            "mode": mode,
            "rate_bp": rate_bp,
        }
    if mode == "inclusive":
        tax = (price_amount * rate / (1 + rate)).quantize(CENT, ROUND_HALF_UP)
        return {
            "subtotal": price_amount - tax,
            "tax_amount": tax,
            "amount": price_amount,
            "mode": mode,
            "rate_bp": rate_bp,
        }
    return {
        "subtotal": price_amount,
        "tax_amount": Decimal("0"),
        "amount": price_amount,
        "mode": "none",
        "rate_bp": 0,
    }


def provider_ready() -> bool:
    try:
        return not isinstance(get_provider(), NotConfiguredProvider)
    except AppError:
        return False


def sellable_prices(plan: Plan):
    """Prices a member may buy now: active, in an enabled currency and the default market,
    and not a development placeholder unless the sandbox provider is in use."""
    qs = plan.prices.filter(
        is_active=True,
        currency__in=ps.get("billing.enabled_currencies"),
        market=ps.get("billing.default_market"),
    )
    try:
        sandbox = isinstance(get_provider(), SandboxProvider)
    except AppError:
        sandbox = False
    if not sandbox:
        qs = qs.filter(is_placeholder=False)
    return qs.order_by("period_months")


def _rate_limit_checkout(user) -> None:
    limit = ps.get("billing.checkout_attempts_per_10min")
    key = f"billing:checkout:{user.pk}"
    cache.add(key, 0, 600)
    try:
        count = cache.incr(key)
    except ValueError:  # expired between add and incr
        cache.set(key, 1, 600)
        count = 1
    if count > limit:
        raise RateLimited(
            _("Too many checkout attempts. Please wait a few minutes and try again."),
            code="checkout_rate_limited",
            retry_after=600,
        )


def _notify_order(order: PaymentOrder, kind: str, **params) -> None:
    from notifications.services import notify

    plan = order.price.plan
    notify(
        order.user,
        f"payment.{kind}",
        f"payment.{kind}.title",
        f"payment.{kind}.body",
        params={"plan": plan.name_en, "amount": str(order.amount), "currency": order.currency, **params},
        data={"path": subs.billing_path(plan.audience), "order_id": str(order.pk)},
    )


# ------------------------------------------------------------------ checkout


def start_checkout(
    user, *, price_id, audience: str = Plan.Audience.BROKER, idempotency_key: str = "", request=None
):
    """Create a server-side order for a price. The amount comes from the database, never from
    the client. Returns (order, checkout payload for the client, replayed?)."""
    if idempotency_key:
        existing = (
            PaymentOrder.objects.filter(user=user, idempotency_key=idempotency_key)
            .select_related("price__plan")
            .first()
        )
        if existing is not None:
            if str(existing.price_id) != str(price_id):
                raise Conflict(
                    _("This request key was already used for a different purchase."),
                    code="idempotency_key_reused",
                )
            return existing, get_provider(existing.provider).describe_checkout(existing), True
    price = (
        PlanPrice.objects.select_related("plan")
        .filter(
            pk=price_id,
            plan__is_active=True,
            plan__is_archived=False,
            plan__is_free=False,
            plan__audience=audience,
        )
        .first()
    )
    if price is None or not sellable_prices(price.plan).filter(pk=price.pk).exists():
        raise AppError(_("This plan is not available."), code="plan_unavailable", status_code=404)
    provider = get_provider()
    if isinstance(provider, NotConfiguredProvider):
        provider.create_checkout(None)  # raises 503 payment_provider_not_configured
    kind = subs.checkout_kind(user, price.plan)
    _rate_limit_checkout(user)
    tax = compute_tax(price.amount)
    now = timezone.now()
    with transaction.atomic():
        # Abandon earlier unfinished checkouts so only one can ever be activated.
        stale = Subscription.objects.select_for_update().filter(user=user, status=Subscription.Status.PENDING)
        PaymentOrder.objects.filter(subscription__in=stale, status__in=PaymentOrder.OPEN_STATUSES).update(
            status=OS.CANCELLED, failure_code="superseded"
        )
        stale.update(status=Subscription.Status.CANCELLED, end_reason="superseded", ended_at=now)
        sub = Subscription.objects.create(user=user, plan=price.plan, price=price)
        try:
            with transaction.atomic():
                order = PaymentOrder.objects.create(
                    user=user,
                    subscription=sub,
                    price=price,
                    kind=kind,
                    amount=tax["amount"],
                    subtotal=tax["subtotal"],
                    tax_amount=tax["tax_amount"],
                    tax_mode=tax["mode"],
                    tax_rate_bp=tax["rate_bp"],
                    currency=price.currency,
                    provider=provider.name,
                    idempotency_key=idempotency_key,
                    expires_at=now + timedelta(minutes=ps.get("billing.order_expiry_minutes")),
                )
        except IntegrityError as exc:  # a concurrent request with the same key won
            raise Conflict(
                _("This purchase is already being processed."), code="checkout_in_progress"
            ) from exc
        checkout = provider.create_checkout(order)
        order.provider_order_id = checkout["provider_order_id"]
        order.status = OS.PENDING
        order.save(update_fields=["provider_order_id", "status", "updated_at"])
        audit(
            "payment.checkout_started",
            actor=user,
            target=order,
            after={
                "plan": price.plan.code,
                "amount": str(order.amount),
                "currency": order.currency,
                "kind": kind,
            },
            request=request,
        )
    return order, checkout, False


def cancel_order(user, order_id, *, request=None) -> PaymentOrder:
    """The member abandons an unpaid checkout. A payment that still arrives later goes to review
    (it is never silently applied or lost)."""
    with transaction.atomic():
        order = PaymentOrder.objects.select_for_update().filter(pk=order_id, user=user).first()
        if order is None:
            raise Http404
        if order.status not in PaymentOrder.OPEN_STATUSES:
            raise AppError(_("This payment can no longer be cancelled."), code="invalid_state")
        order.status = OS.CANCELLED
        order.failure_code = "cancelled_by_member"
        order.save(update_fields=["status", "failure_code", "updated_at"])
        Subscription.objects.filter(pk=order.subscription_id, status=Subscription.Status.PENDING).update(
            status=Subscription.Status.CANCELLED, ended_at=timezone.now(), end_reason="checkout_cancelled"
        )
        audit("payment.checkout_cancelled", actor=user, target=order, request=request)
    return order


def expire_stale_orders(*, now=None, user=None) -> int:
    now = now or timezone.now()
    qs = PaymentOrder.objects.filter(status__in=PaymentOrder.OPEN_STATUSES, expires_at__lte=now)
    if user is not None:
        qs = qs.filter(user=user)
    n = 0
    for order_id in list(qs.values_list("pk", flat=True)[:500]):
        with transaction.atomic():
            order = (
                PaymentOrder.objects.select_for_update()
                .filter(pk=order_id, status__in=PaymentOrder.OPEN_STATUSES)
                .first()
            )
            if order is None:
                continue
            order.status = OS.EXPIRED
            order.failure_code = "checkout_expired"
            order.save(update_fields=["status", "failure_code", "updated_at"])
            Subscription.objects.filter(pk=order.subscription_id, status=Subscription.Status.PENDING).update(
                status=Subscription.Status.CANCELLED, ended_at=now, end_reason="checkout_expired"
            )
            audit("payment.checkout_expired", target=order)
            n += 1
    return n


# ------------------------------------------------------------------ webhooks


def process_webhook(provider_name: str, body: bytes, headers) -> str:
    provider = get_provider()
    if provider.name != provider_name or isinstance(provider, NotConfiguredProvider):
        raise Http404
    event = provider.parse_webhook(body, headers)  # verifies signature + timestamp or raises
    digest = hashlib.sha256(body).hexdigest()
    with transaction.atomic():
        try:
            with transaction.atomic():
                record = PaymentEvent.objects.create(
                    provider=provider.name,
                    event_id=event.event_id,
                    event_type=event.event_type,
                    body_sha256=digest,
                    outcome="received",
                )
        except IntegrityError:
            return "duplicate"
        order = (
            PaymentOrder.objects.select_for_update()
            .select_related("price__plan", "user")
            .filter(provider=provider.name, provider_order_id=event.provider_order_id)
            .first()
        )
        if event.event_type.startswith("refund."):
            outcome = _apply_refund_event(order, event)
        else:
            outcome = _apply(provider, order, event)
        record.order = order
        record.outcome = outcome
        record.save(update_fields=["order", "outcome", "updated_at"])
    logger.info("payment webhook processed", extra={"event_type": event.event_type, "outcome": outcome})
    return outcome


def _to_review(order: PaymentOrder, reason: str) -> str:
    order.status = OS.REVIEW
    order.review_reason = reason
    order.save(update_fields=["status", "review_reason", "updated_at"])
    audit("payment.review", target=order, after={"reason": reason})
    return "review"


def _apply(provider, order: PaymentOrder | None, event) -> str:
    if event.event_type not in EVENT_TYPES:
        return "ignored_type"
    if order is None:
        return "unknown_order"
    if event.event_type == "payment.captured":
        if order.status in (OS.PAID, OS.PARTIALLY_REFUNDED, OS.REFUNDED):
            return "already_paid"
        if order.status == OS.REVIEW:
            return "ignored_review"
        try:
            amount = Decimal(event.amount)
        except InvalidOperation:
            amount = None
        if amount != order.amount or event.currency.upper() != order.currency:
            audit("payment.amount_mismatch", target=order, after={"currency": event.currency[:3]})
            return _to_review(order, "amount_mismatch")
        if order.status not in PaymentOrder.OPEN_STATUSES:
            # Money arrived for an order that was cancelled, expired or failed: never applied
            # silently; finance decides (normally a refund).
            return _to_review(order, f"paid_after_{order.status}")
        if not provider.confirm_payment(order, event):
            return _to_review(order, "not_confirmed")
        now = timezone.now()
        order.status = OS.PAID
        order.paid_at = now
        order.provider_payment_id = event.provider_payment_id
        order.save(update_fields=["status", "paid_at", "provider_payment_id", "updated_at"])
        sub = subs.activate_paid(order.subscription, now=now)
        invoice = invoices.issue(order, sub)
        audit("payment.paid", target=order, after={"invoice": invoice.number})
        _notify_order(order, "succeeded", number=invoice.number)
        return "activated" if sub.status == Subscription.Status.ACTIVE else "scheduled"
    if order.status not in PaymentOrder.OPEN_STATUSES:
        return f"ignored_{order.status}"
    failed = event.event_type == "payment.failed"
    order.status = OS.FAILED if failed else OS.CANCELLED
    order.failure_code = "provider_failed" if failed else "provider_cancelled"
    order.save(update_fields=["status", "failure_code", "updated_at"])
    Subscription.objects.filter(pk=order.subscription_id, status=Subscription.Status.PENDING).update(
        status=Subscription.Status.FAILED if failed else Subscription.Status.CANCELLED,
        ended_at=timezone.now(),
        end_reason="payment_failed" if failed else "payment_cancelled",
    )
    audit("payment.failed" if failed else "payment.cancelled", target=order)
    if failed:
        _notify_order(order, "failed")
    return "failed" if failed else "cancelled"


# ------------------------------------------------------------------ refunds


def request_refund(
    order_id,
    *,
    actor,
    amount: Decimal,
    reason_code: str,
    reason_text: str,
    idempotency_key: str,
    request=None,
) -> tuple[Refund, bool]:
    """Start a refund (finance admin, after a fresh authenticator code — checked by the view).
    The refund completes only when the provider's signed `refund.processed` event arrives."""
    existing = Refund.objects.filter(idempotency_key=idempotency_key).first()
    if existing is not None:
        if str(existing.order_id) != str(order_id):
            raise Conflict(_("This request key was already used."), code="idempotency_key_reused")
        return existing, True
    provider = get_provider()
    with transaction.atomic():
        order = PaymentOrder.objects.select_for_update().filter(pk=order_id).first()
        if order is None:
            raise Http404
        if order.status not in (OS.PAID, OS.PARTIALLY_REFUNDED, OS.REVIEW):
            raise AppError(_("Only a paid order can be refunded."), code="not_refundable")
        if provider.name != order.provider:
            raise AppError(_("This order was paid with a different provider."), code="provider_mismatch")
        if order.refunds.filter(status=Refund.Status.PROCESSING).exists():
            raise Conflict(_("A refund for this order is already in progress."), code="refund_in_progress")
        remaining = order.amount - order.refunded_amount
        if amount <= 0 or amount > remaining:
            raise AppError(
                _("The refund amount must be more than zero and at most the amount not yet refunded."),
                code="invalid_refund_amount",
                details={"refundable": str(remaining)},
            )
        try:
            with transaction.atomic():
                refund = Refund.objects.create(
                    order=order,
                    amount=amount,
                    currency=order.currency,
                    reason_code=reason_code,
                    reason_text=reason_text,
                    requested_by=actor,
                    idempotency_key=idempotency_key,
                )
        except IntegrityError as exc:
            raise Conflict(
                _("A refund for this order is already in progress."), code="refund_in_progress"
            ) from exc
        refund.provider_refund_id = provider.refund(order, refund)  # NotConfigured → 503, rolled back
        refund.save(update_fields=["provider_refund_id", "updated_at"])
        audit(
            "payment.refund_requested",
            actor=actor,
            target=order,
            reason_code=reason_code,
            reason_text=reason_text,
            after={"refund": str(refund.pk), "amount": str(amount), "currency": order.currency},
            request=request,
        )
    return refund, False


def _apply_refund_event(order: PaymentOrder | None, event) -> str:
    if order is None:
        return "unknown_order"
    refund = (
        Refund.objects.select_for_update()
        .filter(order=order, provider_refund_id=event.provider_refund_id)
        .first()
        if event.provider_refund_id
        else None
    )
    if refund is None:
        return "unknown_refund"
    if refund.status != Refund.Status.PROCESSING:
        return f"ignored_{refund.status}"
    if event.event_type == "refund.failed":
        refund.status = Refund.Status.FAILED
        refund.failure_code = "provider_failed"
        refund.processed_at = timezone.now()
        refund.save(update_fields=["status", "failure_code", "processed_at", "updated_at"])
        audit("payment.refund_failed", target=order, after={"refund": str(refund.pk)})
        return "refund_failed"
    try:
        amount = Decimal(event.amount)
    except InvalidOperation:
        amount = None
    if amount != refund.amount or event.currency.upper() != refund.currency:
        audit("payment.refund_amount_mismatch", target=order, after={"refund": str(refund.pk)})
        return "refund_amount_mismatch"
    refund.status = Refund.Status.SUCCEEDED
    refund.processed_at = timezone.now()
    refund.save(update_fields=["status", "processed_at", "updated_at"])
    order.refunded_amount += refund.amount
    order.status = OS.REFUNDED if order.refunded_amount >= order.amount else OS.PARTIALLY_REFUNDED
    order.save(update_fields=["refunded_amount", "status", "updated_at"])
    if order.status == OS.REFUNDED and ps.get("billing.refund_revokes_access"):
        subs.end_for_refund(order.subscription)
    audit("payment.refunded", target=order, after={"refund": str(refund.pk), "status": order.status})
    _notify_order(order, "refunded", refund_amount=str(refund.amount))
    return "refunded"
