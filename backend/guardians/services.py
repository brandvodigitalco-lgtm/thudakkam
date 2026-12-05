"""Guardian invitations, relationships, consent-based permissions, profile assistance,
match suggestions and family coordination (Phase 3).

Invariants:
* No automatic linking. A link is created only by `accept_invitation`, called by the signed-in
  candidate whose verified mobile number (or, with the emailed link, account email) matches
  the invitation.
* Accepting grants zero scopes. `set_permissions` / `revoke_scope` are candidate-only and each
  change writes an immutable consent record, an audit entry and a guardian notification.
* Guardians never decide: suggestions and prepared interests wait for the candidate.
"""

import hashlib
import hmac
import secrets
from datetime import timedelta

from django.conf import settings
from django.db import IntegrityError, transaction
from django.utils import timezone
from django.utils.translation import gettext_lazy as _

from authentication.phone import try_normalize_phone
from candidates import fields as F
from candidates import services as profiles
from candidates.models import CandidateProfile
from core import platform_settings as ps
from core.audit import audit
from core.exceptions import AppError, Conflict, Forbidden, RateLimited
from core.models import ConsentRecord
from core.request_meta import client_ip
from guardians.models import (
    SCOPE_REQUIRES,
    CandidateGuardian,
    FamilyNote,
    GuardianActivity,
    GuardianInvitation,
    GuardianMatchSuggestion,
    GuardianPermission,
    GuardianProfile,
    ProfileChangeSuggestion,
    Scope,
)
from matchmaking import services as matching
from matchmaking.eligibility import ensure_can_discover, is_eligible
from matchmaking.models import InterestRequest, MatchConnection
from notifications.services import notify

INVALID_INVITATION = _("This invitation is not valid or has expired.")


# --------------------------------------------------------------------------- helpers


def contact_hash(channel: str, value: str) -> str:
    key = hashlib.sha256(f"guardian-invite|{settings.SECRET_KEY}".encode()).digest()
    return hmac.new(key, f"{channel}|{value}".encode(), hashlib.sha256).hexdigest()


def token_hash(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def mask_contact(channel: str, value: str) -> str:
    if channel == GuardianInvitation.Channel.EMAIL:
        local, _sep, domain = value.partition("@")
        return f"{local[:1]}•••@{domain}"
    return f"{value[:5]}•••••{value[-2:]}"


def normalize_contact(channel: str, raw: str) -> str:
    raw = (raw or "").strip()
    if channel == GuardianInvitation.Channel.PHONE:
        phone = try_normalize_phone(raw)
        if not phone:
            raise AppError(_("Enter a valid mobile number."), code="invalid_phone")
        return phone
    if channel == GuardianInvitation.Channel.EMAIL:
        email = raw.lower()
        local, sep, domain = email.partition("@")
        if not (sep and local and "." in domain and len(email) <= 254):
            raise AppError(_("Enter a valid email address."), code="invalid_email")
        return email
    raise AppError(_("Choose mobile number or email."), code="invalid_channel")


def user_contact_hashes(user, *, include_unverified_email: bool = False) -> dict[str, str]:
    hashes = {GuardianInvitation.Channel.PHONE: contact_hash("phone", user.phone)}
    if user.email and (user.email_verified_at or include_unverified_email):
        hashes[GuardianInvitation.Channel.EMAIL] = contact_hash("email", user.email.lower())
    return hashes


def record_activity(rel: CandidateGuardian, actor, action: str, *, target=None, details=None):
    GuardianActivity.objects.create(
        candidate_profile_id=rel.candidate_profile_id,
        relationship=rel,
        actor=actor,
        action=action,
        target_type=target._meta.model_name if target is not None else "",
        target_id=str(target.pk) if target is not None else "",
        details=details or {},
    )


def _consent(rel: CandidateGuardian, actor, action: str, scopes: list, request=None):
    ConsentRecord.objects.create(
        candidate_profile_id=rel.candidate_profile_id,
        actor=actor,
        grantee_type=ConsentRecord.GranteeType.GUARDIAN,
        grantee_id=rel.pk,
        action=action,
        scopes=scopes,
        policy_version=ps.get("auth.terms_version"),
        ip=client_ip(request) if request is not None else None,
        user_agent=(request.META.get("HTTP_USER_AGENT", "")[:300] if request is not None else ""),
    )


def _deliver_invitation(invitation: GuardianInvitation, contact: str, token: str):
    from notifications.providers import send_email, sms_provider
    from notifications.templates_registry import render

    lang = invitation.guardian.preferred_language or "en"
    link = f"{settings.PORTAL_URL}/{lang}/family/invitation?token={token}"
    params = {"name": invitation.guardian.full_name, "link": link}
    text = render("guardian.invitation.sms", lang, params)
    if invitation.channel == GuardianInvitation.Channel.EMAIL:
        send_email(contact, str(render("guardian.invitation.email_subject", lang, params)), text)
    else:
        sms_provider().send(contact, text, template_id="guardian_invitation")


def _notify_matching_candidate(invitation: GuardianInvitation, value: str):
    """In-app notice to a registered candidate whose verified contact matches. Nothing is
    revealed to the guardian either way (no account-existence oracle)."""
    from authentication.models import User

    users = User.objects.filter(
        status="active", user_roles__role__code="candidate", user_roles__revoked_at__isnull=True
    ).exclude(pk=invitation.guardian_id)
    if invitation.channel == GuardianInvitation.Channel.PHONE:
        users = users.filter(phone=value)
    else:
        users = users.filter(email__iexact=value, email_verified_at__isnull=False)
    for user in users.distinct():
        notify(
            user,
            "guardian.invitation",
            "guardian.invitation.received.title",
            "guardian.invitation.received.body",
            params={"name": invitation.guardian.full_name},
            data={"path": "/candidate/family", "invitation_id": str(invitation.pk)},
        )


def expire_invitations():
    GuardianInvitation.objects.filter(
        status=GuardianInvitation.Status.PENDING, expires_at__lt=timezone.now()
    ).update(status=GuardianInvitation.Status.EXPIRED)


# --------------------------------------------------------------------------- guardian profile


def guardian_profile_of(user) -> GuardianProfile:
    profile, _ = GuardianProfile.objects.get_or_create(user=user)
    return profile


# --------------------------------------------------------------------------- invitations (guardian side)


def create_invitation(
    guardian, *, channel: str, contact: str, relationship_type: str, message: str = "", request=None
):
    from core import features

    features.require("guardian_invitations")
    value = normalize_contact(channel, contact)
    own = guardian.phone if channel == "phone" else (guardian.email or "").lower()
    if value == own:
        raise AppError(_("You cannot invite yourself."), code="cannot_invite_self")
    since = timezone.now() - timedelta(days=1)
    if GuardianInvitation.objects.filter(guardian=guardian, created_at__gte=since).count() >= ps.get(
        "guardian.invitations_per_day"
    ):
        raise RateLimited(
            _("You have sent too many invitations today. Try again tomorrow."), code="invitation_limit"
        )
    expire_invitations()
    digest = contact_hash(channel, value)
    if GuardianInvitation.objects.filter(guardian=guardian, contact_hash=digest, status="pending").exists():
        raise Conflict(
            _("You already have a pending invitation for this contact."), code="invitation_pending"
        )
    if _linked_contact(guardian, channel, digest):
        raise Conflict(_("You are already linked with this candidate."), code="already_linked")
    token = secrets.token_urlsafe(32)
    now = timezone.now()
    try:
        with transaction.atomic():
            invitation = GuardianInvitation.objects.create(
                guardian=guardian,
                relationship_type=relationship_type,
                channel=channel,
                contact_hash=digest,
                contact_masked=mask_contact(channel, value),
                token_hash=token_hash(token),
                message=message.strip(),
                expires_at=now + timedelta(days=ps.get("guardian.invitation_expiry_days")),
                last_sent_at=now,
            )
            audit(
                "guardian.invitation.created",
                actor=guardian,
                actor_role="guardian",
                target=invitation,
                request=request,
            )
            _notify_matching_candidate(invitation, value)
    except IntegrityError as exc:
        raise Conflict(
            _("You already have a pending invitation for this contact."), code="invitation_pending"
        ) from exc
    _deliver_invitation(invitation, value, token)
    return invitation


def _linked_contact(guardian, channel: str, digest: str) -> bool:
    for rel in CandidateGuardian.objects.filter(guardian=guardian, status="active").select_related(
        "candidate_profile__owner_user"
    ):
        owner = rel.candidate_profile.owner_user
        if (
            owner
            and contact_hash(channel, owner.phone if channel == "phone" else owner.email.lower()) == digest
        ):
            return True
    return False


def resend_invitation(invitation: GuardianInvitation, *, contact: str, request=None) -> GuardianInvitation:
    """The guardian re-enters the contact (we never stored it in clear); it must match."""
    expire_invitations()
    invitation.refresh_from_db()
    if invitation.status != GuardianInvitation.Status.PENDING:
        raise AppError(_("Only a pending invitation can be resent."), code="invalid_state")
    value = normalize_contact(invitation.channel, contact)
    if contact_hash(invitation.channel, value) != invitation.contact_hash:
        raise AppError(_("This does not match the invited contact."), code="contact_mismatch")
    if invitation.resend_count >= ps.get("guardian.invitation_max_resends"):
        raise RateLimited(_("This invitation cannot be resent again."), code="resend_limit")
    wait = invitation.last_sent_at + timedelta(minutes=ps.get("guardian.invitation_resend_cooldown_minutes"))
    now = timezone.now()
    if now < wait:
        raise RateLimited(
            _("Please wait before resending."),
            code="resend_cooldown",
            retry_after=int((wait - now).total_seconds()) + 1,
        )
    token = secrets.token_urlsafe(32)  # rotate: the previous link stops working
    invitation.token_hash = token_hash(token)
    invitation.resend_count += 1
    invitation.last_sent_at = now
    invitation.save(update_fields=["token_hash", "resend_count", "last_sent_at", "updated_at"])
    audit(
        "guardian.invitation.resent",
        actor=invitation.guardian,
        actor_role="guardian",
        target=invitation,
        request=request,
    )
    _deliver_invitation(invitation, value, token)
    return invitation


def cancel_invitation(invitation: GuardianInvitation, *, request=None) -> GuardianInvitation:
    if invitation.status != GuardianInvitation.Status.PENDING:
        raise AppError(_("Only a pending invitation can be cancelled."), code="invalid_state")
    invitation.status = GuardianInvitation.Status.CANCELLED
    invitation.save(update_fields=["status", "updated_at"])
    audit(
        "guardian.invitation.cancelled",
        actor=invitation.guardian,
        actor_role="guardian",
        target=invitation,
        request=request,
    )
    return invitation


# --------------------------------------------------------------------------- invitations (candidate side)


def invitations_for_candidate(user):
    expire_invitations()
    hashes = user_contact_hashes(user)
    from django.db.models import Q

    q = Q()
    for channel, digest in hashes.items():
        q |= Q(channel=channel, contact_hash=digest)
    return (
        GuardianInvitation.objects.filter(q, status=GuardianInvitation.Status.PENDING)
        .exclude(guardian=user)
        .select_related("guardian")
        .order_by("-created_at")
    )


def resolve_invitation(user, *, invitation_id=None, token: str | None = None) -> GuardianInvitation:
    """Find a pending invitation addressed to `user`. With the secret token, the account email
    may be unverified (holding the emailed token proves control of that address). Every
    failure gives the same 404 so tokens and IDs cannot be probed."""
    expire_invitations()
    if token:
        invitation = (
            GuardianInvitation.objects.filter(token_hash=token_hash(token)).select_related("guardian").first()
        )
        hashes = user_contact_hashes(user, include_unverified_email=True)
    else:
        invitation = GuardianInvitation.objects.filter(pk=invitation_id).select_related("guardian").first()
        hashes = user_contact_hashes(user)
    if (
        invitation is None
        or invitation.status != GuardianInvitation.Status.PENDING
        or invitation.guardian_id == user.pk
        or hashes.get(invitation.channel) != invitation.contact_hash
    ):
        raise AppError(INVALID_INVITATION, code="invitation_invalid", status_code=404)
    return invitation


def accept_invitation(user, invitation: GuardianInvitation, *, request=None) -> CandidateGuardian:
    if not user.has_role("candidate"):
        raise Forbidden(_("Only a candidate account can accept a family invitation."), code="not_candidate")
    profile = profiles.get_or_create_profile(user)
    if CandidateGuardian.objects.filter(
        candidate_profile=profile, guardian=invitation.guardian, status="active"
    ).exists():
        raise Conflict(_("This family member is already linked to your profile."), code="already_linked")
    if CandidateGuardian.objects.filter(candidate_profile=profile, status="active").count() >= ps.get(
        "guardian.max_active_per_candidate"
    ):
        raise Conflict(
            _("You have reached the maximum number of linked family members."), code="guardian_limit"
        )
    now = timezone.now()
    with transaction.atomic():
        locked = GuardianInvitation.objects.select_for_update().get(pk=invitation.pk)
        if locked.status != GuardianInvitation.Status.PENDING:
            raise AppError(INVALID_INVITATION, code="invitation_invalid", status_code=404)
        locked.status = GuardianInvitation.Status.ACCEPTED
        locked.responded_at = now
        locked.responded_by = user
        locked.save(update_fields=["status", "responded_at", "responded_by", "updated_at"])
        rel = CandidateGuardian.objects.create(
            candidate_profile=profile,
            guardian=invitation.guardian,
            relationship_type=invitation.relationship_type,
            invitation=locked,
            linked_at=now,
        )
        # Linking is consent to the relationship only — no permission scopes (Phase 3 rule).
        _consent(rel, user, ConsentRecord.Action.GRANTED, ["relationship"], request)
        audit("guardian.link.accepted", actor=user, actor_role="candidate", target=rel, request=request)
    notify(
        invitation.guardian,
        "guardian.invitation",
        "guardian.invitation.accepted.title",
        "guardian.invitation.accepted.body",
        params={"name": profile.display_name or user.full_name},
        data={"path": f"/guardian/candidates/{rel.pk}"},
    )
    return rel


def reject_invitation(user, invitation: GuardianInvitation, *, request=None) -> GuardianInvitation:
    invitation.status = GuardianInvitation.Status.REJECTED
    invitation.responded_at = timezone.now()
    invitation.responded_by = user
    invitation.save(update_fields=["status", "responded_at", "responded_by", "updated_at"])
    audit(
        "guardian.invitation.rejected", actor=user, actor_role="candidate", target=invitation, request=request
    )
    notify(
        invitation.guardian,
        "guardian.invitation",
        "guardian.invitation.declined.title",
        "guardian.invitation.declined.body",
        data={"path": "/guardian/invitations"},
    )
    return invitation


# --------------------------------------------------------------------------- permissions (candidate only)


def _validate_grants(grants: dict[str, list]) -> dict[str, list]:
    clean: dict[str, list] = {}
    for scope, fields in grants.items():
        if scope not in Scope.values:
            raise AppError(_("Choose a valid permission."), code="invalid_scope", details={"scope": scope})
        fields = sorted(set(fields or []))
        if scope == Scope.EDIT_PROFILE:
            bad = [f for f in fields if f not in F.DELEGATE_EDITABLE_SECTIONS]
            if bad:
                raise AppError(
                    _("These details cannot be edited by family members."),
                    code="invalid_fields",
                    details={"fields": bad},
                )
        elif fields:
            raise AppError(_("Only profile editing can be limited to sections."), code="invalid_fields")
        clean[scope] = fields
    for scope in clean:
        base = SCOPE_REQUIRES.get(scope)
        if base and base not in clean:
            raise AppError(
                _("This permission needs another permission first."),
                code="scope_dependency",
                details={"scope": scope, "requires": base},
            )
    return clean


def set_permissions(candidate_user, rel: CandidateGuardian, grants: dict[str, list], *, request=None) -> dict:
    """Make the active grants equal `grants` ({scope: fields}). Only the candidate who owns the
    profile may call this; it never touches another guardian's relationship."""
    if (
        rel.candidate_profile.owner_user_id != candidate_user.pk
        or rel.status != CandidateGuardian.Status.ACTIVE
    ):
        raise Forbidden(code="permission_denied")
    wanted = _validate_grants(grants)
    now = timezone.now()
    granted, revoked, modified = [], [], []
    with transaction.atomic():
        current = {p.scope: p for p in rel.permissions.select_for_update().filter(revoked_at__isnull=True)}
        for scope, perm in current.items():
            if scope not in wanted:
                perm.revoked_at, perm.revoked_by = now, candidate_user
                perm.save(update_fields=["revoked_at", "revoked_by", "updated_at"])
                revoked.append(scope)
            elif sorted(perm.fields or []) != wanted[scope]:
                perm.revoked_at, perm.revoked_by = now, candidate_user
                perm.save(update_fields=["revoked_at", "revoked_by", "updated_at"])
                GuardianPermission.objects.create(
                    relationship=rel,
                    scope=scope,
                    fields=wanted[scope],
                    granted_at=now,
                    granted_by=candidate_user,
                )
                modified.append(scope)
        for scope, fields in wanted.items():
            if scope not in current:
                GuardianPermission.objects.create(
                    relationship=rel, scope=scope, fields=fields, granted_at=now, granted_by=candidate_user
                )
                granted.append(scope)
        if granted:
            _consent(rel, candidate_user, ConsentRecord.Action.GRANTED, sorted(granted), request)
        if modified:
            _consent(
                rel,
                candidate_user,
                ConsentRecord.Action.MODIFIED,
                [f"{s}:{','.join(wanted[s]) or 'all'}" for s in sorted(modified)],
                request,
            )
        if revoked:
            _consent(rel, candidate_user, ConsentRecord.Action.REVOKED, sorted(revoked), request)
        if revoked:
            _on_scopes_revoked(rel, set(revoked))
        if granted or revoked or modified:
            audit(
                "guardian.permissions.changed",
                actor=candidate_user,
                actor_role="candidate",
                target=rel,
                after={"granted": granted, "revoked": revoked, "modified": modified},
                request=request,
            )
    if granted or revoked or modified:
        notify(
            rel.guardian,
            "guardian.permissions",
            "guardian.permissions.changed.title",
            "guardian.permissions.changed.body",
            params={"name": rel.candidate_profile.display_name},
            data={"path": f"/guardian/candidates/{rel.pk}"},
        )
    return {"granted": granted, "revoked": revoked, "modified": modified}


def revoke_scope(candidate_user, rel: CandidateGuardian, scope: str, *, request=None) -> dict:
    current = {p.scope: p.fields for p in rel.permissions.filter(revoked_at__isnull=True)}
    if scope not in current:
        return {"granted": [], "revoked": [], "modified": []}
    remove = {scope} | {s for s, base in SCOPE_REQUIRES.items() if base == scope}
    return set_permissions(
        candidate_user, rel, {s: f for s, f in current.items() if s not in remove}, request=request
    )


def _on_scopes_revoked(rel: CandidateGuardian, revoked: set):
    """Withdraw pending work that depended on a revoked scope."""
    if Scope.SUGGEST_MATCHES in revoked:
        rel.match_suggestions.filter(status="pending").update(status=GuardianMatchSuggestion.Status.WITHDRAWN)
    if Scope.VIEW_PROFILE in revoked or Scope.EDIT_PROFILE in revoked:
        rel.profile_suggestions.filter(status="pending", area="profile").update(
            status=ProfileChangeSuggestion.Status.WITHDRAWN
        )
    if Scope.MANAGE_PREFERENCES in revoked:
        rel.profile_suggestions.filter(status="pending", area="preferences").update(
            status=ProfileChangeSuggestion.Status.WITHDRAWN
        )
    if Scope.SEND_INTEREST in revoked:
        InterestRequest.objects.filter(
            from_profile=rel.candidate_profile, initiated_by=rel.guardian, status="awaiting_candidate"
        ).update(status=InterestRequest.Status.DISCARDED)


def end_relationship(actor, rel: CandidateGuardian, *, by_candidate: bool, request=None) -> CandidateGuardian:
    if rel.status != CandidateGuardian.Status.ACTIVE:
        raise AppError(_("This family link has already ended."), code="invalid_state")
    now = timezone.now()
    with transaction.atomic():
        scopes = list(rel.permissions.filter(revoked_at__isnull=True).values_list("scope", flat=True))
        rel.permissions.filter(revoked_at__isnull=True).update(revoked_at=now, revoked_by=actor)
        _on_scopes_revoked(rel, set(Scope.values))
        rel.profile_suggestions.filter(status="pending").update(
            status=ProfileChangeSuggestion.Status.WITHDRAWN
        )
        rel.status = CandidateGuardian.Status.REVOKED if by_candidate else CandidateGuardian.Status.LEFT
        rel.ended_at, rel.ended_by = now, actor
        rel.save(update_fields=["status", "ended_at", "ended_by", "updated_at"])
        _consent(rel, actor, ConsentRecord.Action.REVOKED, ["relationship", *sorted(scopes)], request)
        audit(
            "guardian.link.revoked" if by_candidate else "guardian.link.left",
            actor=actor,
            actor_role="candidate" if by_candidate else "guardian",
            target=rel,
            request=request,
        )
    other = rel.guardian if by_candidate else rel.candidate_profile.owner_user
    if other is not None:
        notify(
            other,
            "guardian.link",
            "guardian.link.ended.title",
            "guardian.link.ended.body",
            params={"name": actor.full_name if not by_candidate else rel.candidate_profile.display_name},
            data={"path": "/guardian" if by_candidate else "/candidate/family"},
        )
    return rel


# --------------------------------------------------------------------------- profile assistance


def guardian_edit_profile(rel: CandidateGuardian, guardian, changes: dict, *, expected_version, request=None):
    profile = rel.candidate_profile
    changed = profiles.update_profile(
        profile,
        changes,
        actor=guardian,
        actor_role="guardian",
        expected_version=expected_version,
        request=request,
    )
    if changed:
        record_activity(rel, guardian, "profile.edited", target=profile, details={"fields": changed})
        notify(
            profile.owner_user,
            "guardian.profile",
            "guardian.profile.edited.title",
            "guardian.profile.edited.body",
            params={"name": guardian.full_name},
            data={"path": "/candidate/history"},
        )
    return changed


def guardian_edit_preferences(
    rel: CandidateGuardian, guardian, changes: dict, *, expected_version, request=None
):
    profile = rel.candidate_profile
    changed = profiles.update_preferences(
        profiles.preferences_of(profile),
        changes,
        actor=guardian,
        actor_role="guardian",
        expected_version=expected_version,
        request=request,
    )
    if changed:
        record_activity(rel, guardian, "preferences.edited", target=profile, details={"fields": changed})
        notify(
            profile.owner_user,
            "guardian.profile",
            "guardian.preferences.edited.title",
            "guardian.preferences.edited.body",
            params={"name": guardian.full_name},
            data={"path": "/candidate/history"},
        )
    return changed


def create_change_suggestion(rel, guardian, *, area: str, changes: dict, note: str, request=None):
    profile = rel.candidate_profile
    if not changes:
        raise AppError(_("Suggest at least one change."), code="empty_suggestion")
    base_version = profile.version if area == "profile" else profiles.preferences_of(profile).version
    suggestion = ProfileChangeSuggestion.objects.create(
        relationship=rel,
        candidate_profile=profile,
        suggested_by=guardian,
        area=area,
        changes=changes,
        base_version=base_version,
        note=note,
    )
    record_activity(
        rel, guardian, "suggestion.created", target=suggestion, details={"fields": sorted(changes)}
    )
    notify(
        profile.owner_user,
        "guardian.suggestion",
        "guardian.suggestion.created.title",
        "guardian.suggestion.created.body",
        params={"name": guardian.full_name},
        data={"path": "/candidate/family/suggestions", "suggestion_id": str(suggestion.pk)},
    )
    return suggestion


def decide_change_suggestion(
    candidate_user, suggestion: ProfileChangeSuggestion, *, accept: bool, request=None
):
    from candidates.serializers import PreferencesWriteSerializer, ProfileWriteSerializer

    if suggestion.status != ProfileChangeSuggestion.Status.PENDING:
        raise AppError(_("This suggestion has already been decided."), code="invalid_state")
    profile = suggestion.candidate_profile
    if accept:
        if suggestion.area == "profile":
            ser = ProfileWriteSerializer(data=suggestion.changes, partial=True, instance_profile=profile)
        else:
            ser = PreferencesWriteSerializer(
                data=suggestion.changes, partial=True, instance_prefs=profiles.preferences_of(profile)
            )
        ser.is_valid(raise_exception=True)
        try:
            if suggestion.area == "profile":
                profiles.update_profile(
                    profile,
                    ser.validated_data,
                    actor=candidate_user,
                    actor_role="candidate",
                    expected_version=suggestion.base_version,
                    suggestion_id=suggestion.pk,
                    request=request,
                )
            else:
                profiles.update_preferences(
                    profiles.preferences_of(profile),
                    ser.validated_data,
                    actor=candidate_user,
                    actor_role="candidate",
                    expected_version=suggestion.base_version,
                    suggestion_id=suggestion.pk,
                    request=request,
                )
        except profiles.EditConflict:
            suggestion.status = ProfileChangeSuggestion.Status.CONFLICT
            suggestion.decided_at = timezone.now()
            suggestion.save(update_fields=["status", "decided_at", "updated_at"])
            raise
    suggestion.status = (
        ProfileChangeSuggestion.Status.ACCEPTED if accept else ProfileChangeSuggestion.Status.REJECTED
    )
    suggestion.decided_at = timezone.now()
    suggestion.save(update_fields=["status", "decided_at", "updated_at"])
    audit(
        "guardian.suggestion.accepted" if accept else "guardian.suggestion.rejected",
        actor=candidate_user,
        actor_role="candidate",
        target=suggestion,
        request=request,
    )
    notify(
        suggestion.suggested_by,
        "guardian.suggestion",
        "guardian.suggestion.decided.title",
        "guardian.suggestion.accepted.body" if accept else "guardian.suggestion.rejected.body",
        params={"name": profile.display_name},
        data={"path": f"/guardian/candidates/{suggestion.relationship_id}"},
    )
    return suggestion


# --------------------------------------------------------------------------- match suggestions


def suggest_match(rel, guardian, target: CandidateProfile, *, note: str = "", request=None):
    profile = rel.candidate_profile
    ensure_can_discover(profile)
    if not is_eligible(profile, target):
        raise AppError(_("This profile is not available."), code="profile_unavailable", status_code=404)
    if matching.active_connection(profile, target):
        raise Conflict(_("The candidate is already connected with this member."), code="already_connected")
    if InterestRequest.objects.filter(
        from_profile=profile, to_profile=target, status__in=InterestRequest.OPEN_STATUSES
    ).exists():
        raise Conflict(_("An interest to this member is already open."), code="interest_exists")
    try:
        suggestion = GuardianMatchSuggestion.objects.create(
            relationship=rel,
            candidate_profile=profile,
            suggested_profile=target,
            suggested_by=guardian,
            note=note,
        )
    except IntegrityError as exc:
        raise Conflict(_("This profile has already been suggested."), code="already_suggested") from exc
    record_activity(
        rel, guardian, "match.suggested", target=suggestion, details={"profile_code": target.profile_code}
    )
    notify(
        profile.owner_user,
        "guardian.match",
        "guardian.match.suggested.title",
        "guardian.match.suggested.body",
        params={"name": guardian.full_name},
        data={"path": "/candidate/family/suggestions", "suggestion_id": str(suggestion.pk)},
    )
    return suggestion


def withdraw_match_suggestion(suggestion: GuardianMatchSuggestion, guardian):
    if suggestion.suggested_by_id != guardian.pk:
        raise Forbidden(code="permission_denied")
    if suggestion.status != GuardianMatchSuggestion.Status.PENDING:
        raise AppError(_("Only a pending suggestion can be withdrawn."), code="invalid_state")
    suggestion.status = GuardianMatchSuggestion.Status.WITHDRAWN
    suggestion.decided_at = timezone.now()
    suggestion.save(update_fields=["status", "decided_at", "updated_at"])
    return suggestion


def decide_match_suggestion(
    candidate_user, suggestion: GuardianMatchSuggestion, *, approve: bool, request=None
):
    """Candidate decision. Approving sends an interest *from the candidate* — the guardian
    never sends it and can never accept the other side's reply."""
    if suggestion.status != GuardianMatchSuggestion.Status.PENDING:
        raise AppError(_("This suggestion has already been decided."), code="invalid_state")
    now = timezone.now()
    if approve:
        try:
            interest = matching.send_interest(
                suggestion.candidate_profile,
                suggestion.suggested_profile,
                actor=candidate_user,
                source=InterestRequest.Source.GUARDIAN_SUGGESTION,
                request=request,
            )
        except AppError as exc:
            if getattr(exc, "status_code", 400) == 404:
                suggestion.status = GuardianMatchSuggestion.Status.UNAVAILABLE
                suggestion.decided_at = now
                suggestion.save(update_fields=["status", "decided_at", "updated_at"])
            raise
        suggestion.interest = interest
        suggestion.status = GuardianMatchSuggestion.Status.APPROVED
    else:
        suggestion.status = GuardianMatchSuggestion.Status.DISMISSED
    suggestion.decided_at = now
    suggestion.save(update_fields=["status", "interest", "decided_at", "updated_at"])
    audit(
        "guardian.match_suggestion.approved" if approve else "guardian.match_suggestion.dismissed",
        actor=candidate_user,
        actor_role="candidate",
        target=suggestion,
        request=request,
    )
    notify(
        suggestion.suggested_by,
        "guardian.match",
        "guardian.match.decided.title",
        "guardian.match.approved.body" if approve else "guardian.match.dismissed.body",
        params={"name": suggestion.candidate_profile.display_name},
        data={"path": f"/guardian/candidates/{suggestion.relationship_id}"},
    )
    return suggestion


def prepare_interest(rel, guardian, target: CandidateProfile, *, request=None) -> InterestRequest:
    interest = matching.send_interest(
        rel.candidate_profile,
        target,
        actor=guardian,
        source=InterestRequest.Source.GUARDIAN_PREPARED,
        prepared_by_guardian=True,
        request=request,
    )
    record_activity(
        rel, guardian, "interest.prepared", target=interest, details={"profile_code": target.profile_code}
    )
    notify(
        rel.candidate_profile.owner_user,
        "guardian.interest",
        "guardian.interest.prepared.title",
        "guardian.interest.prepared.body",
        params={"name": guardian.full_name},
        data={"path": "/candidate/interests", "interest_id": str(interest.pk)},
    )
    return interest


# --------------------------------------------------------------------------- family coordination


def add_family_note(
    profile: CandidateProfile, author, *, body: str, about_profile=None, rel=None
) -> FamilyNote:
    body = (body or "").strip()
    if not body:
        raise AppError(_("Write a note first."), code="empty_note")
    note = FamilyNote.objects.create(
        candidate_profile=profile, author=author, body=body, about_profile=about_profile
    )
    recipients = {
        r.guardian
        for r in CandidateGuardian.objects.filter(candidate_profile=profile, status="active").select_related(
            "guardian"
        )
        if r.permissions.filter(scope=Scope.COORDINATE_FAMILY, revoked_at__isnull=True).exists()
    }
    if profile.owner_user:
        recipients.add(profile.owner_user)
    recipients.discard(author)
    for user in recipients:
        notify(
            user,
            "guardian.family",
            "guardian.family.note.title",
            "guardian.family.note.body",
            params={"name": author.full_name},
            data={"path": "/candidate/family/notes"},
        )
    if rel is not None:
        record_activity(rel, author, "family.note_added", target=note)
    return note


def connection_count(profile: CandidateProfile) -> int:
    from django.db.models import Q

    return MatchConnection.objects.filter(
        Q(profile_a=profile) | Q(profile_b=profile), status="active"
    ).count()
