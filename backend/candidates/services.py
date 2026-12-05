"""Candidate profile services. All writes go through here so that versioning (optimistic
concurrency), change history, completeness and audit are applied the same way whether the
change comes from the candidate, a guardian (within scope) or an accepted suggestion."""

from datetime import date

from django.db import transaction
from django.db.models import Model
from django.utils import timezone
from django.utils.translation import gettext_lazy as _

from candidates import fields as F
from candidates.models import CandidateProfile, PartnerPreferences, ProfileChange, ProfilePrivacySettings
from core.audit import audit
from core.exceptions import AppError, Conflict, Forbidden


class EditConflict(Conflict):
    default_code = "edit_conflict"
    default_detail = _("This profile was changed by someone else. Reload it and try again.")


def age_on(dob: date | None, today: date | None = None) -> int | None:
    if dob is None:
        return None
    today = today or timezone.localdate()
    return today.year - dob.year - ((today.month, today.day) < (dob.month, dob.day))


def get_or_create_profile(user, *, created_via: str = CandidateProfile.CreatedVia.SELF) -> CandidateProfile:
    profile = CandidateProfile.objects.filter(owner_user=user).first()
    if profile is not None:
        return profile
    with transaction.atomic():
        profile, _created = CandidateProfile.objects.get_or_create(
            owner_user=user,
            defaults={
                "created_by": user,
                "created_via": created_via,
                "display_name": _default_display_name(user.full_name),
            },
        )
        PartnerPreferences.objects.get_or_create(profile=profile)
        ProfilePrivacySettings.objects.get_or_create(profile=profile)
    return profile


def _default_display_name(full_name: str) -> str:
    """P2D provisional: first name + initial of the last name."""
    parts = (full_name or "").split()
    if not parts:
        return ""
    return parts[0] if len(parts) == 1 else f"{parts[0]} {parts[-1][0]}."


def preferences_of(profile: CandidateProfile) -> PartnerPreferences:
    prefs, _ = PartnerPreferences.objects.get_or_create(profile=profile)
    return prefs


def privacy_of(profile: CandidateProfile) -> ProfilePrivacySettings:
    privacy, _ = ProfilePrivacySettings.objects.get_or_create(profile=profile)
    return privacy


def value_repr(value):
    """JSON-safe representation for the change history."""
    if isinstance(value, Model):
        return {"id": str(value.pk), "label": str(value)}
    if isinstance(value, date):
        return value.isoformat()
    if hasattr(value, "all"):  # related manager
        return sorted(str(v.pk) for v in value.all())
    if isinstance(value, list | tuple | set):
        return sorted(str(getattr(v, "pk", v)) for v in value)
    return value


def compute_completeness(profile: CandidateProfile) -> int:
    filled = sum(1 for f in F.COMPLETENESS_FIELDS if getattr(profile, f) not in (None, ""))
    if profile.photos.exists():
        filled += 1
    return round(100 * filled / (len(F.COMPLETENESS_FIELDS) + 1))


def _check_version(current: int, expected: int | None):
    if expected is not None and int(expected) != current:
        raise EditConflict(details={"current_version": current})


def update_profile(
    profile: CandidateProfile,
    changes: dict,
    *,
    actor,
    actor_role: str,
    expected_version: int | None,
    suggestion_id=None,
    request=None,
) -> list[str]:
    """Apply validated field values. Returns the names of fields that actually changed."""
    with transaction.atomic():
        locked = CandidateProfile.objects.select_for_update().get(pk=profile.pk)
        _check_version(locked.version, expected_version)
        changed = []
        for field, new in changes.items():
            if field not in F.FIELD_TO_SECTION:
                continue
            old = getattr(locked, field)
            if old == new:
                continue
            ProfileChange.objects.create(
                profile=locked,
                changed_by=actor,
                actor_role=actor_role,
                area="profile",
                section=F.FIELD_TO_SECTION[field],
                field=field,
                old_value=value_repr(old),
                new_value=value_repr(new),
                suggestion_id=suggestion_id,
            )
            setattr(locked, field, new)
            changed.append(field)
        if changed:
            locked.version += 1
            locked.completeness_pct = compute_completeness(locked)
            locked.save()
            audit(
                "profile.updated",
                actor=actor,
                actor_role=actor_role,
                target=locked,
                after={"fields": changed},
                request=request,
            )
        profile.refresh_from_db()
    return changed


def update_preferences(
    prefs: PartnerPreferences,
    changes: dict,
    *,
    actor,
    actor_role: str,
    expected_version: int | None,
    suggestion_id=None,
    request=None,
) -> list[str]:
    with transaction.atomic():
        locked = PartnerPreferences.objects.select_for_update().get(pk=prefs.pk)
        _check_version(locked.version, expected_version)
        changed = []
        for field, new in changes.items():
            if field not in F.PREFERENCE_FIELDS:
                continue
            if field in F.PREFERENCE_M2M:
                old_ids = sorted(str(pk) for pk in getattr(locked, field).values_list("pk", flat=True))
                new_ids = sorted(str(getattr(v, "pk", v)) for v in new)
                if old_ids == new_ids:
                    continue
                getattr(locked, field).set(new)
                old_repr, new_repr = old_ids, new_ids
            else:
                old = getattr(locked, field)
                if old == new:
                    continue
                setattr(locked, field, new)
                old_repr, new_repr = value_repr(old), value_repr(new)
            ProfileChange.objects.create(
                profile_id=locked.profile_id,
                changed_by=actor,
                actor_role=actor_role,
                area="preferences",
                field=field,
                old_value=old_repr,
                new_value=new_repr,
                suggestion_id=suggestion_id,
            )
            changed.append(field)
        if changed:
            locked.version += 1
            locked.save()
            audit(
                "preferences.updated",
                actor=actor,
                actor_role=actor_role,
                target_type="candidate_profile",
                target_id=locked.profile_id,
                after={"fields": changed},
                request=request,
            )
        prefs.refresh_from_db()
    return changed


def submit_profile(profile: CandidateProfile, *, actor, request=None) -> CandidateProfile:
    if profile.status not in (CandidateProfile.Status.DRAFT, CandidateProfile.Status.CHANGES_REQUIRED):
        raise AppError(_("This profile cannot be submitted in its current state."), code="invalid_state")
    missing = [f for f in F.REQUIRED_FOR_SUBMISSION if getattr(profile, f) in (None, "")]
    if missing:
        raise AppError(
            _("Complete the required details before submitting."),
            code="profile_incomplete",
            details={"missing": missing},
        )
    age = age_on(profile.date_of_birth)
    if age is None or age < 18:
        raise AppError(_("You must be 18 or older to use THUDAKKAM."), code="underage")
    profile.status = CandidateProfile.Status.SUBMITTED
    profile.submitted_at = timezone.now()
    profile.version += 1
    profile.save(update_fields=["status", "submitted_at", "version", "updated_at"])
    audit("profile.submitted", actor=actor, actor_role="candidate", target=profile, request=request)
    return profile


def pause_profile(profile: CandidateProfile, *, actor, request=None) -> CandidateProfile:
    """Candidate-only (PRD §3 account controls). A paused profile leaves discovery, cannot be sent
    new interests and cannot send them (both need an approved profile). Existing connections and
    conversations continue, and interests already received can still be answered."""
    with transaction.atomic():
        locked = CandidateProfile.objects.select_for_update().get(pk=profile.pk)
        if locked.status != CandidateProfile.Status.APPROVED:
            raise AppError(_("Only an approved profile can be paused."), code="invalid_state")
        locked.status = CandidateProfile.Status.PAUSED
        locked.version += 1
        locked.save(update_fields=["status", "version", "updated_at"])
        audit("profile.paused", actor=actor, actor_role="candidate", target=locked, request=request)
    profile.refresh_from_db()
    return profile


def resume_profile(profile: CandidateProfile, *, actor, request=None) -> CandidateProfile:
    """Return a paused profile to discovery. It was approved before it was paused, so no new
    review is needed."""
    with transaction.atomic():
        locked = CandidateProfile.objects.select_for_update().get(pk=profile.pk)
        if locked.status != CandidateProfile.Status.PAUSED:
            raise AppError(_("This profile is not paused."), code="invalid_state")
        locked.status = CandidateProfile.Status.APPROVED
        locked.version += 1
        locked.save(update_fields=["status", "version", "updated_at"])
        audit("profile.resumed", actor=actor, actor_role="candidate", target=locked, request=request)
    profile.refresh_from_db()
    return profile


def moderate_profile(
    profile: CandidateProfile,
    *,
    decision: str,
    reason: str,
    actor,
    request=None,
    version: int | None = None,
    actor_role: str = "moderator",
):
    """Approve, request changes or reject a submitted profile. Transaction-safe: the row is locked,
    the status re-checked and an optional `version` compared, so two reviewers cannot both decide."""
    from candidates.models import ProfileReview
    from notifications.services import notify

    allowed = {
        "approve": CandidateProfile.Status.APPROVED,
        "request_changes": CandidateProfile.Status.CHANGES_REQUIRED,
        "reject": CandidateProfile.Status.REJECTED,
    }
    if decision not in allowed:
        raise AppError(_("Choose a valid decision."), code="invalid_decision")
    reason = (reason or "").strip()
    if decision != "approve" and not reason:
        raise AppError(_("Give a reason for this decision."), code="reason_required")
    with transaction.atomic():
        profile = CandidateProfile.objects.select_for_update().get(pk=profile.pk)
        if profile.status != CandidateProfile.Status.SUBMITTED:
            raise Conflict(_("Only submitted profiles can be reviewed."), code="invalid_state")
        if version is not None and int(version) != profile.version:
            raise Conflict(
                _("This profile changed while you were reviewing it. Reload it."), code="version_conflict"
            )
        if profile.owner_user_id == actor.pk:
            raise Forbidden(_("You cannot review your own profile."), code="self_action_forbidden")
        before = profile.status
        profile.status = allowed[decision]
        profile.status_reason_text = reason
        if decision == "approve":
            profile.approved_at = timezone.now()
        reviewed_version = profile.version
        profile.version += 1
        profile.save()
        ProfileReview.objects.create(
            profile=profile,
            reviewer=actor,
            decision=decision,
            reason=reason,
            profile_version=reviewed_version,
        )
        audit(
            f"profile.{decision}",
            actor=actor,
            actor_role=actor_role,
            target=profile,
            before={"status": before},
            after={"status": profile.status},
            reason_text=reason,
            request=request,
        )
        if profile.owner_user_id:
            notify(
                profile.owner_user,
                "profile.review",
                f"profile.{decision}.title",
                f"profile.{decision}.body",
                data={"path": "/candidate/profile"},
            )
    return profile
