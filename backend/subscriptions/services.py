"""Entitlements: which plan applies to a user right now, what it allows, and how much is used.

* The effective plan is the active paid subscription whose period has not ended, otherwise the
  audience's active free plan, otherwise none (then broker features are refused with
  `subscription_required`).
* Expiry is applied on read (`expire_due`) and by the periodic task, so a lapsed paid plan
  falls back to the free plan on the very next request even if the task has not run.
* Downgrades never remove a candidate's existing link to a broker; they only stop new
  invitations until usage is back under the limit.
"""

import calendar
from datetime import datetime

from django.db import transaction
from django.utils import timezone
from django.utils.translation import gettext_lazy as _

from core.audit import audit
from core.exceptions import AppError, Forbidden
from subscriptions.models import Plan, Subscription


def add_months(dt: datetime, months: int) -> datetime:
    month = dt.month - 1 + months
    year, month = dt.year + month // 12, month % 12 + 1
    day = min(dt.day, calendar.monthrange(year, month)[1])
    return dt.replace(year=year, month=month, day=day)


def expire_due(user=None) -> int:
    """Close active paid subscriptions whose period has ended."""
    now = timezone.now()
    qs = Subscription.objects.filter(
        status="active", current_period_end__isnull=False, current_period_end__lte=now
    )
    if user is not None:
        qs = qs.filter(user=user)
    n = 0
    for sub in qs.select_related("plan"):
        cancelled = sub.cancel_at_period_end
        sub.status = Subscription.Status.CANCELLED if cancelled else Subscription.Status.EXPIRED
        sub.ended_at = sub.current_period_end
        sub.end_reason = "cancelled_at_period_end" if cancelled else "period_ended"
        sub.save(update_fields=["status", "ended_at", "end_reason", "updated_at"])
        audit("subscription.ended", target=sub, after={"status": sub.status, "plan": sub.plan.code})
        n += 1
    return n


def free_plan(audience: str) -> Plan | None:
    return Plan.objects.filter(audience=audience, is_free=True, is_active=True).first()


def current_subscription(user) -> Subscription | None:
    expire_due(user)
    return Subscription.objects.filter(user=user, status="active").select_related("plan", "price").first()


def effective_plan(user, audience: str = Plan.Audience.BROKER) -> tuple[Plan | None, Subscription | None]:
    sub = current_subscription(user)
    if sub is not None and sub.plan.audience == audience:
        return sub.plan, sub
    return free_plan(audience), None


def require_plan(user, audience: str = Plan.Audience.BROKER) -> Plan:
    plan, _sub = effective_plan(user, audience)
    if plan is None:
        raise Forbidden(_("Choose a plan to use this feature."), code="subscription_required")
    return plan


def check_limit(plan: Plan, field: str, used: int, *, adding: int = 1) -> None:
    limit = getattr(plan, field)
    if limit is not None and used + adding > limit:
        raise Forbidden(
            _("Your plan limit has been reached. Upgrade your plan or free up capacity."),
            code="plan_limit_reached",
            details={"limit": field, "allowed": limit, "used": used},
        )


def cancel_at_period_end(user, *, request=None) -> Subscription:
    with transaction.atomic():
        sub = Subscription.objects.select_for_update().filter(user=user, status="active").first()
        if sub is None or sub.current_period_end is None:
            raise AppError(_("There is no paid plan to cancel."), code="nothing_to_cancel")
        if not sub.cancel_at_period_end:
            sub.cancel_at_period_end = True
            sub.save(update_fields=["cancel_at_period_end", "updated_at"])
            audit("subscription.cancel_requested", actor=user, target=sub, request=request)
    return sub


def resume(user, *, request=None) -> Subscription:
    with transaction.atomic():
        sub = Subscription.objects.select_for_update().filter(user=user, status="active").first()
        if sub is None or not sub.cancel_at_period_end:
            raise AppError(_("There is no cancellation to undo."), code="nothing_to_resume")
        sub.cancel_at_period_end = False
        sub.save(update_fields=["cancel_at_period_end", "updated_at"])
        audit("subscription.cancel_undone", actor=user, target=sub, request=request)
    return sub


def activate_paid(sub: Subscription, *, now=None) -> Subscription:
    """Called only by payments.services after a verified, amount-matched provider event.
    Renewing the same plan extends from the end of the current period; any other change
    starts a new period now (proration and refunds: Phase 6 / D-2)."""
    now = now or timezone.now()
    sub = Subscription.objects.select_for_update(of=("self",)).select_related("price", "plan").get(pk=sub.pk)
    if sub.status != Subscription.Status.PENDING:
        return sub
    current = (
        Subscription.objects.select_for_update()
        .filter(user_id=sub.user_id, status="active")
        .exclude(pk=sub.pk)
        .first()
    )
    start = now
    if current is not None:
        if current.plan_id == sub.plan_id and current.current_period_end and current.current_period_end > now:
            start = current.current_period_end
        current.status = Subscription.Status.CANCELLED
        current.ended_at = now
        current.end_reason = "replaced"
        current.save(update_fields=["status", "ended_at", "end_reason", "updated_at"])
    sub.status = Subscription.Status.ACTIVE
    sub.started_at = now
    sub.current_period_end = add_months(start, sub.price.period_months)
    sub.save(update_fields=["status", "started_at", "current_period_end", "updated_at"])
    audit(
        "subscription.activated",
        target=sub,
        after={"plan": sub.plan.code, "until": sub.current_period_end.isoformat()},
    )
    return sub


def month_start(now=None) -> datetime:
    now = timezone.localtime(now or timezone.now())
    return now.replace(day=1, hour=0, minute=0, second=0, microsecond=0)


def day_start(now=None) -> datetime:
    now = timezone.localtime(now or timezone.now())
    return now.replace(hour=0, minute=0, second=0, microsecond=0)
