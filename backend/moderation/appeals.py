"""Appeals (PRD §6). Members appeal a moderation action taken against their account or the
rejection of their profile; an admin other than the original decision-maker upholds or
overturns it with a reason. Views stay thin; every rule lives here.

* Window: `moderation.appeal_window_days` after the action or rejection (platform setting).
* One appeal per moderation action; one open appeal per profile. Lifted or expired actions
  cannot be appealed: there is nothing left to overturn.
* Suspended members cannot sign in, so they appeal through the signed link sent with the
  suspension notice (moderation/appeal_links.py), which calls `submit` for that one action.
* The member never sees the internal reason of the original action or who decided.
"""

from datetime import timedelta

from django.db import IntegrityError, transaction
from django.utils import timezone
from django.utils.translation import gettext_lazy as _

from candidates.models import CandidateProfile, ProfileReview
from core import platform_settings as ps
from core.audit import audit
from core.exceptions import AppError, Conflict, Forbidden
from moderation.models import Appeal, ModerationAction

PERMISSION_FOR_KIND = {
    Appeal.Kind.MODERATION_ACTION: "moderation.act",
    Appeal.Kind.PROFILE_REJECTION: "profiles.review",
}


def _window_open(since) -> bool:
    return timezone.now() - since <= timedelta(days=ps.get("moderation.appeal_window_days"))


def _latest_rejection(profile: CandidateProfile) -> ProfileReview | None:
    return (
        ProfileReview.objects.filter(profile=profile, decision=ProfileReview.Decision.REJECT)
        .order_by("-created_at")
        .first()
    )


def appealable_actions(user):
    return ModerationAction.objects.filter(target_user=user, lifted_at__isnull=True).exclude(
        ends_at__lte=timezone.now()
    )


def submit(user, *, kind: str, statement: str, moderation_action_id=None, request=None) -> Appeal:
    statement = (statement or "").strip()
    if len(statement) < 20:
        raise AppError(_("Explain your appeal in at least 20 characters."), code="statement_too_short")
    action = profile = None
    if kind == Appeal.Kind.MODERATION_ACTION:
        action = appealable_actions(user).filter(pk=moderation_action_id).first()
        if action is None:
            raise AppError(_("Not found."), code="not_found", status_code=404)
        since = action.created_at
    elif kind == Appeal.Kind.PROFILE_REJECTION:
        profile = CandidateProfile.objects.filter(owner_user=user).first()
        rejection = _latest_rejection(profile) if profile else None
        if profile is None or profile.status != CandidateProfile.Status.REJECTED or rejection is None:
            raise AppError(_("There is no profile rejection to appeal."), code="nothing_to_appeal")
        since = rejection.created_at
    else:
        raise AppError(_("Choose what you are appealing."), code="invalid_kind")
    if not _window_open(since):
        raise AppError(_("The time to appeal this decision has passed."), code="appeal_window_closed")
    try:
        with transaction.atomic():
            if (
                kind == Appeal.Kind.PROFILE_REJECTION
                and Appeal.objects.filter(profile=profile, kind=kind, created_at__gte=since).exists()
            ):
                raise Conflict(_("You have already appealed this decision."), code="already_appealed")
            appeal = Appeal.objects.create(
                user=user, kind=kind, moderation_action=action, profile=profile, statement=statement
            )
    except IntegrityError as exc:
        raise Conflict(_("You have already appealed this decision."), code="already_appealed") from exc
    audit(
        "appeal.submitted",
        actor=user,
        actor_role="member",
        target=appeal,
        after={"kind": kind},
        request=request,
    )
    return appeal


def _original_decider_id(appeal: Appeal):
    if appeal.kind == Appeal.Kind.MODERATION_ACTION:
        return appeal.moderation_action.created_by_id
    rejection = _latest_rejection(appeal.profile) if appeal.profile_id else None
    return rejection.reviewer_id if rejection else None


def decide(appeal_id, *, decision: str, reason: str, actor, actor_role: str, request=None) -> Appeal:
    from moderation.services import lift_action
    from notifications.services import notify

    if decision not in ("uphold", "overturn"):
        raise AppError(_("Choose a valid decision."), code="invalid_decision")
    reason = (reason or "").strip()
    if not reason:
        raise AppError(_("Give a reason for this decision."), code="reason_required")
    with transaction.atomic():
        appeal = (
            Appeal.objects.select_for_update(of=("self",))
            .select_related("moderation_action", "profile", "user")
            .filter(pk=appeal_id)
            .first()
        )
        if appeal is None:
            raise AppError(_("Not found."), code="not_found", status_code=404)
        if appeal.status != Appeal.Status.OPEN:
            raise Conflict(_("This appeal has already been decided."), code="invalid_state")
        if actor.pk in (appeal.user_id, _original_decider_id(appeal)):
            raise Forbidden(
                _("An appeal must be decided by someone other than the original decision-maker."),
                code="independent_review_required",
            )
        appeal.status = Appeal.Status.UPHELD if decision == "uphold" else Appeal.Status.OVERTURNED
        appeal.decided_by, appeal.decided_at, appeal.decision_reason = actor, timezone.now(), reason[:1000]
        appeal.save(update_fields=["status", "decided_by", "decided_at", "decision_reason", "updated_at"])
        if decision == "overturn":
            action = appeal.moderation_action
            if action is not None and action.action in ModerationAction.LIFTABLE and action.lifted_at is None:
                lift_action(
                    action.pk, reason=f"Appeal overturned: {reason}", actor=actor, actor_role=actor_role
                )
            if appeal.profile_id:
                profile = CandidateProfile.objects.select_for_update().get(pk=appeal.profile_id)
                if profile.status == CandidateProfile.Status.REJECTED:
                    profile.status = CandidateProfile.Status.CHANGES_REQUIRED
                    profile.status_reason_text = reason[:500]
                    profile.version += 1
                    profile.save(update_fields=["status", "status_reason_text", "version", "updated_at"])
        audit(
            f"appeal.{appeal.status}",
            actor=actor,
            actor_role=actor_role,
            target=appeal,
            reason_text=reason,
            after={"kind": appeal.kind, "appellant": str(appeal.user_id)},
            request=request,
        )
    key = "moderation.appeal_upheld" if decision == "uphold" else "moderation.appeal_overturned"
    notify(
        appeal.user,
        key,
        f"{key}.title",
        f"{key}.body",
        data={"path": "/account"},
        dedupe_key=f"{key}:{appeal.pk}",
    )
    return appeal
