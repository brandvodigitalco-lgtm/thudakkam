"""Reporting and moderation rules (Phase 5). Views stay thin; every state change happens here."""

from datetime import timedelta

from django.db import IntegrityError, transaction
from django.db.models import Q
from django.utils import timezone
from django.utils.translation import gettext_lazy as _

from authentication import tokens
from authentication.models import User
from candidates.models import CandidateProfile
from core import platform_settings as ps
from core.audit import audit
from core.exceptions import AppError, Conflict, Forbidden
from moderation.models import ModerationAction, Report

NOT_AVAILABLE = _("This member is not available.")


# ------------------------------------------------------------------ restrictions (enforcement)


def active_actions(user_id, *kinds):
    now = timezone.now()
    return ModerationAction.objects.filter(
        target_user_id=user_id, action__in=kinds, lifted_at__isnull=True
    ).filter(Q(ends_at__isnull=True) | Q(ends_at__gt=now))


def is_restricted(user_id, kind: str) -> bool:
    return active_actions(user_id, kind).exists()


def hidden_owner_ids():
    """Owners whose profiles must not appear in discovery (subquery)."""
    return active_actions_qs("hide_from_discovery").values("target_user_id")


def active_actions_qs(kind: str):
    now = timezone.now()
    return ModerationAction.objects.filter(action=kind, lifted_at__isnull=True).filter(
        Q(ends_at__isnull=True) | Q(ends_at__gt=now)
    )


def lift_expired(user: User | None = None) -> int:
    """Close actions whose end time has passed and reinstate accounts whose temporary suspension
    ended (unless another suspension is still active). Called at sign-in and by a scheduled job."""
    now = timezone.now()
    qs = ModerationAction.objects.filter(lifted_at__isnull=True, ends_at__isnull=False, ends_at__lte=now)
    if user is not None:
        qs = qs.filter(target_user=user)
    count = 0
    for action in qs.select_related("target_user"):
        with transaction.atomic():
            action.lifted_at = now
            action.lift_reason = "expired"
            action.save(update_fields=["lifted_at", "lift_reason", "updated_at"])
            audit("moderation.action_expired", target=action, after={"action": action.action})
            if action.action in ModerationAction.SUSPENSIONS:
                _reinstate_if_clear(action.target_user)
        count += 1
    return count


def _reinstate_if_clear(user: User) -> None:
    if active_actions(user.pk, *ModerationAction.SUSPENSIONS).exists():
        return
    if user.status == User.Status.SUSPENDED:
        user.status = User.Status.ACTIVE
        user.save(update_fields=["status", "updated_at"])
        audit("moderation.account_reinstated", target=user, after={"status": "active"})
        from notifications.services import notify

        notify(user, "account", "account.reactivated.title", "account.reactivated.body")


# ------------------------------------------------------------------ reporting


def _own_profile(user) -> CandidateProfile | None:
    return CandidateProfile.objects.filter(owner_user=user).first()


def _linked(reporter: User, target: User) -> bool:
    """Reporter and target share a guardian link, a broker link or an interest."""
    from brokers.models import BrokerClient
    from guardians.models import CandidateGuardian
    from matchmaking.models import InterestRequest

    mine, theirs = _own_profile(reporter), _own_profile(target)
    if CandidateGuardian.objects.filter(
        Q(candidate_profile__owner_user=reporter, guardian=target)
        | Q(candidate_profile__owner_user=target, guardian=reporter)
    ).exists():
        return True
    if BrokerClient.objects.filter(
        Q(candidate_profile__owner_user=reporter, broker=target)
        | Q(candidate_profile__owner_user=target, broker=reporter)
    ).exists():
        return True
    if mine and theirs:
        return InterestRequest.objects.filter(
            Q(from_profile=mine, to_profile=theirs) | Q(from_profile=theirs, to_profile=mine)
        ).exists()
    return False


def _resolve_target(
    reporter: User, *, profile_id=None, user_id=None
) -> tuple[User, CandidateProfile | None, str]:
    if profile_id:
        profile = CandidateProfile.objects.select_related("owner_user").filter(pk=profile_id).first()
        if profile is None or profile.owner_user is None:
            raise AppError(NOT_AVAILABLE, code="target_unavailable", status_code=404)
        visible = profile.status == CandidateProfile.Status.APPROVED and profile.owner_user.status == "active"
        if not (visible or _linked(reporter, profile.owner_user)):
            raise AppError(NOT_AVAILABLE, code="target_unavailable", status_code=404)
        return profile.owner_user, profile, Report.TargetKind.PROFILE
    target = User.objects.filter(pk=user_id).first() if user_id else None
    # Account reports are about behaviour, so they need an existing link; otherwise the same
    # answer as for an unknown id (no account enumeration).
    if target is None or not _linked(reporter, target):
        raise AppError(NOT_AVAILABLE, code="target_unavailable", status_code=404)
    return target, None, Report.TargetKind.ACCOUNT


def create_report(
    reporter: User,
    *,
    category: str,
    description: str,
    profile_id=None,
    user_id=None,
    content_ref="",
    request=None,
) -> Report:
    from notifications.services import notify

    description = (description or "").strip()
    if category not in Report.Category.values:
        raise AppError(_("Choose a category."), code="invalid_category")
    if len(description) < 10:
        raise AppError(_("Describe what happened in a few words."), code="description_required")
    target, profile, kind = _resolve_target(reporter, profile_id=profile_id, user_id=user_id)
    if target.pk == reporter.pk:
        raise AppError(_("You cannot report yourself."), code="self_report")
    since = timezone.now() - timedelta(days=90)
    if Report.objects.filter(reporter=reporter, malicious=True, resolved_at__gte=since).count() >= ps.get(
        "moderation.malicious_report_limit"
    ):
        raise Forbidden(
            _("Reporting is unavailable on your account. Contact support if you need help."),
            code="reporting_restricted",
        )
    day = timezone.now() - timedelta(days=1)
    if Report.objects.filter(reporter=reporter, created_at__gte=day).count() >= ps.get(
        "moderation.reports_per_day"
    ):
        raise AppError(
            _("You have reached today's limit for reports. Try again tomorrow."),
            code="rate_limited",
            status_code=429,
        )
    try:
        with transaction.atomic():
            report = Report.objects.create(
                reporter=reporter,
                target_user=target,
                target_kind=kind,
                target_profile=profile,
                category=category,
                description=description[:2000],
                content_ref=(content_ref or "")[:100],
            )
            audit(
                "report.created",
                actor=reporter,
                actor_role="member",
                target=report,
                after={"category": category, "target_kind": kind},
                request=request,
            )
            notify(
                reporter,
                "moderation",
                "report.received.title",
                "report.received.body",
                data={"path": "/account/reports"},
            )
    except IntegrityError:
        raise Conflict(
            _("You have already reported this member. Our team is looking at it."), code="report_exists"
        ) from None
    return report


# ------------------------------------------------------------------ moderator workflow


def _locked(report_id) -> Report:
    report = Report.objects.select_for_update().filter(pk=report_id).first()
    if report is None:
        raise AppError(_("Not found."), code="not_found", status_code=404)
    return report


def take_report(report_id, *, actor, actor_role: str, request=None) -> Report:
    with transaction.atomic():
        report = _locked(report_id)
        if report.status not in Report.OPEN_STATUSES:
            raise Conflict(_("This report is already closed."), code="invalid_state")
        if report.target_user_id == actor.pk or report.reporter_id == actor.pk:
            raise Forbidden(_("You cannot handle a report that involves you."), code="self_action_forbidden")
        if (
            report.assigned_to_id
            and report.assigned_to_id != actor.pk
            and "super_admin" not in actor.role_codes
        ):
            raise Conflict(_("Another moderator is handling this report."), code="already_assigned")
        before = report.status
        report.assigned_to = actor
        report.status = Report.Status.UNDER_REVIEW
        report.save(update_fields=["assigned_to", "status", "updated_at"])
        audit(
            "report.taken",
            actor=actor,
            actor_role=actor_role,
            target=report,
            before={"status": before},
            after={"status": report.status},
            request=request,
        )
    return report


def close_report(
    report_id, *, outcome: str, note: str, malicious: bool, actor, actor_role: str, request=None
) -> Report:
    from notifications.services import notify

    if outcome not in (Report.Status.RESOLVED, Report.Status.DISMISSED):
        raise AppError(_("Choose a valid outcome."), code="invalid_decision")
    note = (note or "").strip()
    if not note:
        raise AppError(_("Give a reason for this decision."), code="reason_required")
    if malicious and outcome != Report.Status.DISMISSED:
        raise AppError(
            _("Only a dismissed report can be marked as made in bad faith."), code="invalid_decision"
        )
    with transaction.atomic():
        report = _locked(report_id)
        if report.status not in Report.OPEN_STATUSES:
            raise Conflict(_("This report is already closed."), code="invalid_state")
        if report.target_user_id == actor.pk or report.reporter_id == actor.pk:
            raise Forbidden(_("You cannot handle a report that involves you."), code="self_action_forbidden")
        before = report.status
        report.status = outcome
        report.resolution_note = note[:1000]
        report.malicious = malicious
        report.resolved_by = actor
        report.resolved_at = timezone.now()
        report.save()
        audit(
            f"report.{outcome}",
            actor=actor,
            actor_role=actor_role,
            target=report,
            before={"status": before},
            after={"status": outcome, "malicious": malicious},
            reason_text=note,
            request=request,
        )
        # The reporter learns that the report was reviewed — not what happened to the other member.
        notify(
            report.reporter,
            "moderation",
            "report.closed.title",
            "report.closed.body",
            data={"path": "/account/reports"},
        )
    return report


ACTION_NOTICES = {
    "warning": ("moderation.warning.title", "moderation.warning.body"),
    "restrict_interests": ("moderation.restrict_interests.title", "moderation.restrict_interests.body"),
    "hide_from_discovery": ("moderation.hide_from_discovery.title", "moderation.hide_from_discovery.body"),
    "temporary_suspension": ("moderation.temporary_suspension.title", "moderation.temporary_suspension.body"),
    "suspension": ("account.suspended.title", "account.suspended.body"),
}


def take_action(
    *,
    target_id,
    action: str,
    reason: str,
    actor,
    actor_role: str,
    days: int | None = None,
    report_id=None,
    request=None,
) -> ModerationAction:
    from notifications.services import notify

    if action not in ModerationAction.Action.values:
        raise AppError(_("Choose a valid action."), code="invalid_action")
    reason = (reason or "").strip()
    if not reason:
        raise AppError(_("Give a reason for this decision."), code="reason_required")
    ends_at = None
    if action == "temporary_suspension" or (action in ("restrict_interests", "hide_from_discovery") and days):
        max_days = ps.get("moderation.max_temporary_days")
        if not days or days < 1 or days > max_days:
            raise AppError(
                _("Choose a duration between 1 and {max} days.").format(max=max_days), code="invalid_duration"
            )
        ends_at = timezone.now() + timedelta(days=days)
    with transaction.atomic():
        target = User.objects.select_for_update().filter(pk=target_id).first()
        if target is None:
            raise AppError(_("Not found."), code="not_found", status_code=404)
        if target.pk == actor.pk:
            raise Forbidden(_("You cannot moderate your own account."), code="self_action_forbidden")
        if target.is_privileged and "super_admin" not in actor.role_codes:
            raise Forbidden(_("Only a super admin can take action on an admin account."), code="forbidden")
        report = None
        if report_id:
            report = Report.objects.filter(pk=report_id, target_user=target).first()
            if report is None:
                raise AppError(_("The report does not match this account."), code="report_mismatch")
            if report.reporter_id == actor.pk:
                raise Forbidden(
                    _("You cannot handle a report that involves you."), code="self_action_forbidden"
                )
        if action in ModerationAction.LIFTABLE and active_actions(target.pk, action).exists():
            raise Conflict(_("This restriction is already active."), code="already_active")
        record = ModerationAction.objects.create(
            target_user=target,
            report=report,
            action=action,
            reason=reason[:1000],
            created_by=actor,
            ends_at=ends_at,
        )
        after = {"action": action, "ends_at": ends_at.isoformat() if ends_at else None}
        if action in ModerationAction.SUSPENSIONS and target.status == User.Status.ACTIVE:
            target.status = User.Status.SUSPENDED
            target.save(update_fields=["status", "updated_at"])
            after["sessions_revoked"] = tokens.revoke_all_sessions(target, "suspended")
        audit(
            f"moderation.{action}",
            actor=actor,
            actor_role=actor_role,
            target=target,
            reason_text=reason,
            after={
                **after,
                "moderation_action_id": str(record.pk),
                "report_id": str(report.pk) if report else None,
            },
            request=request,
        )
        title, body = ACTION_NOTICES[action]
        params = {"date": ends_at.date().isoformat()} if ends_at else {}
        notify(target, "account", title, body, params=params)
        if action in ModerationAction.SUSPENSIONS:
            # The member is signed out and cannot sign in, so the appeal path travels as a link
            # (moderation/appeal_links.py). Essential category: always emailed.
            from moderation.appeal_links import link_for

            notify(
                target,
                "moderation.appeal_link",
                "moderation.appeal_link.title",
                "moderation.appeal_link.body",
                params={"url": link_for(record), "days": ps.get("moderation.appeal_window_days")},
                dedupe_key=f"moderation.appeal_link:{record.pk}",
            )
    return record


def lift_action(action_id, *, reason: str, actor, actor_role: str, request=None) -> ModerationAction:
    reason = (reason or "").strip()
    if not reason:
        raise AppError(_("Give a reason for this decision."), code="reason_required")
    with transaction.atomic():
        record = (
            ModerationAction.objects.select_for_update()
            .select_related("target_user")
            .filter(pk=action_id)
            .first()
        )
        if record is None:
            raise AppError(_("Not found."), code="not_found", status_code=404)
        if record.action not in ModerationAction.LIFTABLE or record.lifted_at:
            raise Conflict(_("This action is not active."), code="invalid_state")
        if record.target_user_id == actor.pk:
            raise Forbidden(_("You cannot moderate your own account."), code="self_action_forbidden")
        record.lifted_at = timezone.now()
        record.lifted_by = actor
        record.lift_reason = reason[:1000]
        record.save(update_fields=["lifted_at", "lifted_by", "lift_reason", "updated_at"])
        audit(
            "moderation.action_lifted",
            actor=actor,
            actor_role=actor_role,
            target=record.target_user,
            reason_text=reason,
            after={"action": record.action, "moderation_action_id": str(record.pk)},
            request=request,
        )
        if record.action in ModerationAction.SUSPENSIONS:
            _reinstate_if_clear(record.target_user)
    return record


def lift_suspensions_on_reactivation(user: User, *, actor, reason: str) -> None:
    """Admin reactivation (users.suspend) also closes any open suspension actions."""
    active_actions(user.pk, *ModerationAction.SUSPENSIONS).update(
        lifted_at=timezone.now(), lifted_by=actor, lift_reason=reason[:1000] or "reactivated"
    )
