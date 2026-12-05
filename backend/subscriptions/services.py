"""Subscription lifecycle: which plan applies to a user now, and every state change.

* The effective plan is the user's current subscription (active, or past_due inside a
  configured grace period) when its plan is for the requested audience; otherwise the
  audience's active free plan; otherwise none (features are then refused with
  `subscription_required`).
* Lifecycle transitions (`sync`) run on read and from the periodic billing job, so a lapsed
  paid plan stops giving access on the very next request even if the job has not run.
* A subscription becomes active only through `activate_paid` (called by payments.services after
  a verified, amount-matched provider event) or an audited admin grant. Never from a client.
* Rules that are business decisions are platform settings, not code: grace period
  (`billing.grace_period_days`, default 0) and plan-change timing
  (`billing.plan_change_timing`, default end_of_period). There is no proration.
* Downgrades never remove a candidate's existing link to a broker; they only stop new
  invitations until usage is back under the limit.
"""

import calendar
from datetime import datetime, timedelta

from django.db import transaction
from django.utils import timezone
from django.utils.translation import gettext_lazy as _

from core import platform_settings as ps
from core.audit import audit
from core.exceptions import AppError, Conflict, Forbidden
from subscriptions import entitlements
from subscriptions.models import Plan, Subscription

S = Subscription.Status


def add_months(dt: datetime, months: int) -> datetime:
    month = dt.month - 1 + months
    year, month = dt.year + month // 12, month % 12 + 1
    day = min(dt.day, calendar.monthrange(year, month)[1])
    return dt.replace(year=year, month=month, day=day)


def month_start(now=None) -> datetime:
    now = timezone.localtime(now or timezone.now())
    return now.replace(day=1, hour=0, minute=0, second=0, microsecond=0)


def day_start(now=None) -> datetime:
    now = timezone.localtime(now or timezone.now())
    return now.replace(hour=0, minute=0, second=0, microsecond=0)


def billing_path(audience: str) -> str:
    return "/dashboard/plan" if audience == Plan.Audience.BROKER else "/candidate/subscription"


def _notify(sub: Subscription, kind: str, **params) -> None:
    from notifications.services import notify

    notify(
        sub.user,
        f"subscription.{kind}",
        f"subscription.{kind}.title",
        f"subscription.{kind}.body",
        params={"plan": sub.plan.name_en, **params},
        data={"path": billing_path(sub.plan.audience)},
    )


def _end(sub: Subscription, status: str, reason: str, at=None, *, actor=None, request=None) -> None:
    sub.status = status
    sub.ended_at = at or timezone.now()
    sub.end_reason = reason
    sub.save(update_fields=["status", "ended_at", "end_reason", "updated_at"])
    audit(
        "subscription.ended",
        actor=actor,
        target=sub,
        after={"status": status, "plan": sub.plan.code, "reason": reason},
        request=request,
    )


# ------------------------------------------------------------------ lifecycle sync


def _due(qs, now):
    return (
        qs.filter(status=S.ACTIVE, current_period_end__isnull=False, current_period_end__lte=now).exists()
        or qs.filter(status=S.PAST_DUE, grace_until__lte=now).exists()
        or qs.filter(status=S.SCHEDULED, scheduled_for__lte=now).exists()
        or qs.filter(status=S.SCHEDULED)
        .exclude(user__subscriptions__status__in=Subscription.CURRENT_STATUSES)
        .exists()
    )


def sync(user=None, *, now=None) -> int:
    """Apply due transitions: period end → past_due/expired/cancelled, grace end → expired,
    scheduled change → active. Idempotent and safe to run concurrently (row locks; Postgres
    re-checks the WHERE clause after waiting for a lock)."""
    now = now or timezone.now()
    base = Subscription.objects.all() if user is None else Subscription.objects.filter(user=user)
    if not _due(base, now):
        return 0
    grace_days = ps.get("billing.grace_period_days")
    changed = 0
    with transaction.atomic():
        ending = (
            base.select_for_update(of=("self",))
            .select_related("plan", "user")
            .filter(status=S.ACTIVE, current_period_end__isnull=False, current_period_end__lte=now)
        )
        for sub in ending:
            has_successor = Subscription.objects.filter(user_id=sub.user_id, status=S.SCHEDULED).exists()
            if sub.cancel_at_period_end or has_successor:
                _end(sub, S.CANCELLED, "cancelled_at_period_end", sub.current_period_end)
                if not has_successor:
                    _notify(sub, "ended")
            elif grace_days and sub.source == Subscription.Source.PAYMENT:
                sub.status = S.PAST_DUE
                sub.grace_until = sub.current_period_end + timedelta(days=grace_days)
                sub.save(update_fields=["status", "grace_until", "updated_at"])
                audit("subscription.past_due", target=sub, after={"grace_until": sub.grace_until.isoformat()})
                _notify(sub, "past_due", date=timezone.localdate(sub.grace_until).isoformat())
            else:
                _end(sub, S.EXPIRED, "period_ended", sub.current_period_end)
                _notify(sub, "ended")
            changed += 1
        for sub in (
            base.select_for_update(of=("self",))
            .select_related("plan", "user")
            .filter(status=S.PAST_DUE, grace_until__lte=now)
        ):
            _end(sub, S.EXPIRED, "grace_period_ended", sub.grace_until)
            _notify(sub, "ended")
            changed += 1
        for sub in (
            base.select_for_update(of=("self",))
            .select_related("plan", "price", "user")
            .filter(status=S.SCHEDULED)
        ):
            if Subscription.objects.filter(
                user_id=sub.user_id, status__in=Subscription.CURRENT_STATUSES
            ).exists():
                continue  # the current plan is still running (e.g. extended by an admin)
            # Starts at the scheduled time, or now if the current plan ended early.
            start = min(sub.scheduled_for, now)
            sub.status = S.ACTIVE
            sub.started_at = start
            sub.current_period_end = add_months(start, sub.price.period_months)
            sub.save(update_fields=["status", "started_at", "current_period_end", "updated_at"])
            audit("subscription.activated", target=sub, after={"plan": sub.plan.code, "scheduled": True})
            changed += 1
    return changed


expire_due = sync  # Phase 4 name, kept for callers


# ------------------------------------------------------------------ reads


def free_plan(audience: str) -> Plan | None:
    return Plan.objects.filter(audience=audience, is_free=True, is_active=True).first()


def current_subscription(user) -> Subscription | None:
    sync(user)
    return (
        Subscription.objects.filter(user=user, status__in=Subscription.CURRENT_STATUSES)
        .select_related("plan", "price")
        .first()
    )


def scheduled_subscription(user) -> Subscription | None:
    return Subscription.objects.filter(user=user, status=S.SCHEDULED).select_related("plan", "price").first()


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
    entitlements.check_limit(plan, field, used, adding=adding)


# ------------------------------------------------------------------ member actions


def cancel_at_period_end(user, *, request=None) -> Subscription:
    """Stop renewal reminders and end the paid plan when the period ends. Paid time is not
    refunded automatically (refunds are a finance decision)."""
    with transaction.atomic():
        sub = (
            Subscription.objects.select_for_update()
            .filter(user=user, status__in=Subscription.CURRENT_STATUSES)
            .first()
        )
        if sub is None or sub.current_period_end is None:
            raise AppError(_("There is no paid plan to cancel."), code="nothing_to_cancel")
        if not sub.cancel_at_period_end:
            sub.cancel_at_period_end = True
            sub.save(update_fields=["cancel_at_period_end", "updated_at"])
            audit("subscription.cancel_requested", actor=user, target=sub, request=request)
    return sub


def resume(user, *, request=None) -> Subscription:
    with transaction.atomic():
        sub = Subscription.objects.select_for_update().filter(user=user, status=S.ACTIVE).first()
        if sub is None or not sub.cancel_at_period_end:
            raise AppError(_("There is no cancellation to undo."), code="nothing_to_resume")
        if Subscription.objects.filter(user=user, status=S.SCHEDULED).exists():
            raise Conflict(
                _("A plan change is scheduled to start when this plan ends."), code="plan_change_scheduled"
            )
        sub.cancel_at_period_end = False
        sub.save(update_fields=["cancel_at_period_end", "updated_at"])
        audit("subscription.cancel_undone", actor=user, target=sub, request=request)
    return sub


def checkout_kind(user, plan: Plan) -> str:
    """What a purchase of `plan` would be for this user: new, renewal or change. Raises when a
    purchase is not allowed now."""
    sync(user)
    current = Subscription.objects.filter(user=user, status__in=Subscription.CURRENT_STATUSES).select_related(
        "plan"
    )
    current = current.first()
    if current is not None and current.plan.audience != plan.audience:
        raise Conflict(
            _("Your account already has a plan of another type."), code="other_audience_subscription"
        )
    if Subscription.objects.filter(user=user, status=S.SCHEDULED).exists():
        raise Conflict(
            _("A plan change is already scheduled. You can buy again after it starts."),
            code="plan_change_scheduled",
        )
    if current is None:
        return "new"
    return "renewal" if current.plan_id == plan.pk else "change"


def change_terms(user, plan: Plan) -> dict:
    """What happens on purchase — shown to the member before checkout."""
    sub = (
        Subscription.objects.filter(user=user, status__in=Subscription.CURRENT_STATUSES)
        .select_related("plan")
        .first()
    )
    timing = ps.get("billing.plan_change_timing")
    if sub is None or sub.current_period_end is None:
        return {"kind": "new", "starts": "now"}
    if sub.plan_id == plan.pk:
        return {"kind": "renewal", "starts": "after_current", "current_period_end": sub.current_period_end}
    if timing == "end_of_period" and sub.current_period_end > timezone.now():
        return {"kind": "change", "starts": "after_current", "current_period_end": sub.current_period_end}
    return {
        "kind": "change",
        "starts": "now",
        "forfeits_until": sub.current_period_end,
    }


# ------------------------------------------------------------------ activation (payments only)


def activate_paid(sub: Subscription, *, now=None) -> Subscription:
    """Called only by payments.services after a verified, amount-matched provider event.

    * Renewing the same plan extends from the end of the current period (no lost time).
    * Changing plan follows `billing.plan_change_timing`: end_of_period schedules the new plan
      for when the current one ends; immediate replaces it now (unused time is forfeited and
      was stated before checkout). No proration either way.
    """
    now = now or timezone.now()
    sub = Subscription.objects.select_for_update(of=("self",)).select_related("price", "plan").get(pk=sub.pk)
    if sub.status != S.PENDING:
        return sub
    current = (
        Subscription.objects.select_for_update(of=("self",))
        .select_related("plan")
        .filter(user_id=sub.user_id, status__in=Subscription.CURRENT_STATUSES)
        .exclude(pk=sub.pk)
        .first()
    )
    start = now
    if current is not None:
        live_end = (
            current.current_period_end
            if current.current_period_end and current.current_period_end > now
            else None
        )
        if current.plan_id == sub.plan_id:
            start = live_end or now
            _end(current, S.CANCELLED, "renewed", now)
        elif live_end and ps.get("billing.plan_change_timing") == "end_of_period":
            sub.status = S.SCHEDULED
            sub.scheduled_for = live_end
            sub.save(update_fields=["status", "scheduled_for", "updated_at"])
            current.cancel_at_period_end = True
            current.save(update_fields=["cancel_at_period_end", "updated_at"])
            audit(
                "subscription.scheduled",
                target=sub,
                after={"plan": sub.plan.code, "starts": live_end.isoformat()},
            )
            _notify(sub, "scheduled", date=timezone.localdate(live_end).isoformat())
            return sub
        else:
            _end(current, S.CANCELLED, "replaced", now)
    sub.status = S.ACTIVE
    sub.started_at = now
    sub.current_period_end = add_months(start, sub.price.period_months)
    sub.save(update_fields=["status", "started_at", "current_period_end", "updated_at"])
    audit(
        "subscription.activated",
        target=sub,
        after={"plan": sub.plan.code, "until": sub.current_period_end.isoformat()},
    )
    return sub


def end_for_refund(sub: Subscription) -> None:
    """A fully refunded payment ends the subscription it paid for (if the platform setting
    `billing.refund_revokes_access` is on)."""
    sub = Subscription.objects.select_for_update().select_related("plan").get(pk=sub.pk)
    if sub.status in (*Subscription.CURRENT_STATUSES, S.SCHEDULED):
        _end(sub, S.REFUNDED, "refunded")
        _notify(sub, "ended")


# ------------------------------------------------------------------ admin adjustments


def _locked_current(user):
    return (
        Subscription.objects.select_for_update(of=("self",))
        .select_related("plan")
        .filter(user=user, status__in=Subscription.CURRENT_STATUSES)
        .first()
    )


def admin_adjust(
    user,
    action: str,
    *,
    actor,
    reason: str,
    days: int = 0,
    plan: Plan | None = None,
    months: int = 0,
    request=None,
) -> Subscription:
    """Manual adjustment by a finance admin. Every action needs a reason and is audited; the
    member is notified. No money moves here — refunds are separate."""
    sync(user)
    with transaction.atomic():
        current = _locked_current(user)
        before = None
        if current is not None:
            before = {
                "plan": current.plan.code,
                "status": current.status,
                "current_period_end": current.current_period_end.isoformat()
                if current.current_period_end
                else None,
                "cancel_at_period_end": current.cancel_at_period_end,
            }
        if action == "grant":
            if plan is None or plan.is_free or plan.is_archived:
                raise AppError(_("Choose a paid plan to grant."), code="invalid_plan")
            if current is not None and current.plan.audience != plan.audience:
                raise Conflict(
                    _("This account has a plan of another type."), code="other_audience_subscription"
                )
            if current is not None:
                _end(current, S.CANCELLED, "replaced_by_admin", actor=actor, request=request)
            now = timezone.now()
            sub = Subscription.objects.create(
                user=user,
                plan=plan,
                status=S.ACTIVE,
                source=Subscription.Source.ADMIN_GRANT,
                started_at=now,
                current_period_end=add_months(now, months),
            )
        else:
            if current is None or current.current_period_end is None:
                raise AppError(_("This account has no paid plan to adjust."), code="nothing_to_adjust")
            sub = current
            if action == "extend":
                base = sub.current_period_end
                sub.current_period_end = base + timedelta(days=days)
                if sub.status == S.PAST_DUE and sub.current_period_end > timezone.now():
                    sub.status, sub.grace_until = S.ACTIVE, None
                sub.save(update_fields=["current_period_end", "status", "grace_until", "updated_at"])
            elif action == "end_now":
                _end(sub, S.CANCELLED, "ended_by_admin", actor=actor, request=request)
            elif action in ("cancel_at_period_end", "resume"):
                sub.cancel_at_period_end = action == "cancel_at_period_end"
                sub.save(update_fields=["cancel_at_period_end", "updated_at"])
            else:  # pragma: no cover - validated by the serializer
                raise AppError(code="invalid_action")
        sub.refresh_from_db()
        audit(
            f"subscription.admin_{action}",
            actor=actor,
            target=sub,
            before=before,
            after={
                "plan": sub.plan.code,
                "status": sub.status,
                "current_period_end": sub.current_period_end.isoformat() if sub.current_period_end else None,
                "cancel_at_period_end": sub.cancel_at_period_end,
                "days": days or None,
                "months": months or None,
            },
            reason_code="admin_adjustment",
            reason_text=reason,
            request=request,
        )
        _notify(sub, "adjusted")
    return sub


# ------------------------------------------------------------------ reminders


def send_renewal_reminders(*, now=None) -> int:
    """One reminder per paid period, `billing.renewal_reminder_days` before it ends. Plans do
    not renew automatically (no recurring-payment provider is configured), so this is how a
    member learns their plan is ending."""
    days = ps.get("billing.renewal_reminder_days")
    if not days:
        return 0
    now = now or timezone.now()
    n = 0
    due = Subscription.objects.select_related("plan", "user").filter(
        status=S.ACTIVE,
        source=Subscription.Source.PAYMENT,
        cancel_at_period_end=False,
        renewal_reminder_sent_at__isnull=True,
        current_period_end__gt=now,
        current_period_end__lte=now + timedelta(days=days),
    )
    for sub in due:
        updated = Subscription.objects.filter(pk=sub.pk, renewal_reminder_sent_at__isnull=True).update(
            renewal_reminder_sent_at=now
        )
        if updated:
            _notify(sub, "expiring", date=timezone.localdate(sub.current_period_end).isoformat())
            n += 1
    return n
