"""Checkout and webhook processing. Paid features are activated only here, only from a
verified provider event whose amount and currency match the server-side order."""

import hashlib
from decimal import Decimal, InvalidOperation

from django.db import IntegrityError, transaction
from django.http import Http404
from django.utils import timezone
from django.utils.translation import gettext_lazy as _

from core.audit import audit
from core.exceptions import AppError
from payments.models import PaymentEvent, PaymentOrder
from payments.providers import NotConfiguredProvider, get_provider
from subscriptions import services as subs
from subscriptions.models import Plan, PlanPrice, Subscription


def start_checkout(user, *, price_id, audience: str = Plan.Audience.BROKER, request=None):
    price = (
        PlanPrice.objects.select_related("plan")
        .filter(
            pk=price_id, is_active=True, plan__is_active=True, plan__is_free=False, plan__audience=audience
        )
        .first()
    )
    if price is None:
        raise AppError(_("This plan is not available."), code="plan_unavailable", status_code=404)
    provider = get_provider()
    if isinstance(provider, NotConfiguredProvider):
        provider.create_checkout(None)  # raises 503 payment_provider_not_configured
    with transaction.atomic():
        # Abandon earlier unfinished checkouts so only one can ever be activated.
        stale = Subscription.objects.select_for_update().filter(user=user, status="pending")
        PaymentOrder.objects.filter(subscription__in=stale, status__in=["created", "pending"]).update(
            status=PaymentOrder.Status.CANCELLED
        )
        stale.update(status=Subscription.Status.CANCELLED, end_reason="superseded", ended_at=timezone.now())
        sub = Subscription.objects.create(user=user, plan=price.plan, price=price)
        order = PaymentOrder.objects.create(
            user=user,
            subscription=sub,
            price=price,
            amount=price.amount,
            currency=price.currency,
            provider=provider.name,
        )
        checkout = provider.create_checkout(order)
        order.provider_order_id = checkout["provider_order_id"]
        order.status = PaymentOrder.Status.PENDING
        order.save(update_fields=["provider_order_id", "status", "updated_at"])
        audit(
            "payment.checkout_started",
            actor=user,
            target=order,
            after={"plan": price.plan.code, "amount": str(price.amount), "currency": price.currency},
            request=request,
        )
    return order, checkout


def process_webhook(provider_name: str, body: bytes, headers) -> str:
    provider = get_provider()
    if provider.name != provider_name or isinstance(provider, NotConfiguredProvider):
        raise Http404
    event = provider.parse_webhook(body, headers)  # verifies the signature or raises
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
            .filter(provider=provider.name, provider_order_id=event.provider_order_id)
            .first()
        )
        outcome = _apply(order, event)
        record.order = order
        record.outcome = outcome
        record.save(update_fields=["order", "outcome", "updated_at"])
    return outcome


def _apply(order: PaymentOrder | None, event) -> str:
    if order is None:
        return "unknown_order"
    if order.status == PaymentOrder.Status.PAID:
        return "already_paid"
    if order.status != PaymentOrder.Status.PENDING:
        return f"ignored_{order.status}"
    if event.event_type == "payment.captured":
        try:
            amount = Decimal(event.amount)
        except InvalidOperation:
            amount = None
        if amount != order.amount or event.currency.upper() != order.currency:
            audit("payment.amount_mismatch", target=order, after={"currency": event.currency})
            return "amount_mismatch"
        order.status = PaymentOrder.Status.PAID
        order.paid_at = timezone.now()
        order.save(update_fields=["status", "paid_at", "updated_at"])
        subs.activate_paid(order.subscription)
        audit("payment.paid", target=order)
        return "activated"
    if event.event_type == "payment.failed":
        order.status = PaymentOrder.Status.FAILED
        order.failure_code = "provider_failed"
        order.save(update_fields=["status", "failure_code", "updated_at"])
        Subscription.objects.filter(pk=order.subscription_id, status="pending").update(
            status=Subscription.Status.FAILED, ended_at=timezone.now(), end_reason="payment_failed"
        )
        audit("payment.failed", target=order)
        return "failed"
    return "ignored_type"
