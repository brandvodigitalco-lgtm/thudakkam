"""Broker onboarding, client invitations, consent-based permissions, profile assistance,
match suggestions, broker-submitted interests and reports (Phase 4).

Invariants:
* Nothing links automatically. A client link is created only by `accept_invitation`, called by
  the signed-in candidate (own password + mobile OTP) whose verified contact matches.
* Accepting grants zero permissions. `set_permissions` / `revoke_scope` are candidate-only;
  every change writes an immutable consent record, an audit entry and a broker notification.
* Brokers never decide for a candidate: they cannot accept or decline interests, approve a
  profile or verification, change privacy, credentials or consent.
* Every broker query is filtered by `broker=<the signed-in broker>` (tenant separation).
* Plan limits are checked on the server inside the same transaction that uses capacity,
  with the broker profile row locked so concurrent requests cannot overshoot.
"""

import logging
import secrets
from datetime import timedelta

from django.conf import settings
from django.core.cache import cache
from django.db import IntegrityError, transaction
from django.db.models import Q
from django.utils import timezone
from django.utils.translation import gettext_lazy as _

from brokers.models import (
    BROKER_SCOPE_REQUIRES,
    BrokerActivity,
    BrokerClient,
    BrokerInvitation,
    BrokerMatchSuggestion,
    BrokerPermission,
    BrokerProfile,
    BrokerProfileView,
    BrokerReport,
    BrokerScope,
)
from candidates import fields as F
from candidates import services as profiles
from candidates.models import CandidateProfile
from core import platform_settings as ps
from core.audit import audit
from core.exceptions import AppError, Conflict, Forbidden, RateLimited
from core.models import ConsentRecord, Language
from core.request_meta import client_ip
from guardians.services import contact_hash, mask_contact, normalize_contact, token_hash, user_contact_hashes
from matchmaking import services as matching
from matchmaking.eligibility import ensure_can_discover, is_eligible
from matchmaking.models import InterestRequest
from notifications.services import notify
from subscriptions import services as subs

logger = logging.getLogger(__name__)

INVALID_INVITATION = _("This invitation is not valid or has expired.")
ROLE = "broker"


# --------------------------------------------------------------------------- helpers


def throttle(user, action: str) -> None:
    """Per-broker rate limit on sensitive actions (no personal data in the cache key)."""
    limit = ps.get("broker.actions_per_minute")
    key = f"rl:broker:{user.pk}:{timezone.now():%Y%m%d%H%M}"
    if cache.add(key, 1, 70):
        return
    try:
        count = cache.incr(key)
    except ValueError:
        cache.set(key, 1, 70)
        return
    if count > limit:
        raise RateLimited(_("Too many requests. Please slow down."), code="rate_limited")


def record_activity(client: BrokerClient, actor, action: str, *, target=None, details=None):
    BrokerActivity.objects.create(
        candidate_profile_id=client.candidate_profile_id,
        client=client,
        actor=actor,
        action=action,
        target_type=target._meta.model_name if target is not None else "",
        target_id=str(target.pk) if target is not None else "",
        details=details or {},
    )


def _consent(client: BrokerClient, actor, action: str, scopes: list, request=None):
    ConsentRecord.objects.create(
        candidate_profile_id=client.candidate_profile_id,
        actor=actor,
        grantee_type=ConsentRecord.GranteeType.BROKER,
        grantee_id=client.pk,
        action=action,
        scopes=scopes,
        policy_version=ps.get("auth.terms_version"),
        ip=client_ip(request) if request is not None else None,
        user_agent=(request.META.get("HTTP_USER_AGENT", "")[:300] if request is not None else ""),
    )


def broker_name(user) -> str:
    bp = getattr(user, "broker_profile", None)
    return (bp.business_name if bp and bp.business_name else "") or user.full_name


# --------------------------------------------------------------------------- broker profile


def broker_profile_of(user) -> BrokerProfile:
    profile, _created = BrokerProfile.objects.get_or_create(user=user)
    return profile


EDITABLE_STATUSES = (
    BrokerProfile.Status.PENDING,
    BrokerProfile.Status.REJECTED,
    BrokerProfile.Status.APPROVED,
)


def update_broker_profile(user, data: dict, *, request=None) -> BrokerProfile:
    bp = broker_profile_of(user)
    if bp.status not in EDITABLE_STATUSES:
        raise Forbidden(_("Your broker account cannot be edited right now."), code="broker_locked")
    areas = data.get("service_areas")
    if areas is not None:
        cleaned = []
        for area in areas:
            area = str(area).strip()
            if area and area.lower() not in {a.lower() for a in cleaned}:
                cleaned.append(area[:100])
        if len(cleaned) > ps.get("broker.max_service_areas"):
            raise AppError(_("Too many service areas."), code="too_many_service_areas")
        bp.service_areas = cleaned
    for field in ("business_name", "office_address", "about"):
        if field in data:
            setattr(bp, field, (data[field] or "").strip())
    with transaction.atomic():
        bp.save()
        if "languages" in data:
            bp.languages.set(Language.objects.filter(pk__in=data["languages"], is_active=True))
        audit("broker.profile.updated", actor=user, actor_role=ROLE, target=bp, request=request)
    return bp


def submit_application(user, *, request=None) -> BrokerProfile:
    bp = broker_profile_of(user)
    if bp.status not in (BrokerProfile.Status.PENDING, BrokerProfile.Status.REJECTED):
        raise AppError(_("Your application has already been decided."), code="invalid_state")
    missing = []
    if not bp.service_areas:
        missing.append("service_areas")
    if not bp.languages.exists():
        missing.append("languages")
    if not user.email:
        missing.append("email")
    if not user.phone_verified_at:
        missing.append("phone")
    if missing:
        raise AppError(
            _("Complete your broker details before submitting."),
            code="application_incomplete",
            details={"missing": missing},
        )
    bp.status = BrokerProfile.Status.PENDING
    bp.submitted_at = timezone.now()
    bp.decision_reason = ""
    bp.save(update_fields=["status", "submitted_at", "decision_reason", "updated_at"])
    audit("broker.application.submitted", actor=user, actor_role=ROLE, target=bp, request=request)
    return bp


ADMIN_TRANSITIONS = {
    "approve": ({BrokerProfile.Status.PENDING}, BrokerProfile.Status.APPROVED, False),
    "reject": ({BrokerProfile.Status.PENDING}, BrokerProfile.Status.REJECTED, True),
    "suspend": ({BrokerProfile.Status.APPROVED}, BrokerProfile.Status.SUSPENDED, True),
    "reinstate": ({BrokerProfile.Status.SUSPENDED}, BrokerProfile.Status.APPROVED, False),
    "deactivate": (
        {
            BrokerProfile.Status.PENDING,
            BrokerProfile.Status.APPROVED,
            BrokerProfile.Status.REJECTED,
            BrokerProfile.Status.SUSPENDED,
        },
        BrokerProfile.Status.DEACTIVATED,
        True,
    ),
}

DECISION_NOTICES = {
    "approve": "broker.application.approved",
    "reject": "broker.application.rejected",
    "suspend": "broker.account.suspended",
    "reinstate": "broker.account.reinstated",
    "deactivate": "broker.account.deactivated",
}


def admin_decide(bp: BrokerProfile, *, action: str, reason: str, actor, request=None) -> BrokerProfile:
    if action not in ADMIN_TRANSITIONS:
        raise AppError(_("Choose a valid action."), code="invalid_action")
    allowed_from, target, needs_reason = ADMIN_TRANSITIONS[action]
    reason = (reason or "").strip()
    if needs_reason and not reason:
        raise AppError(_("A reason is required for this action."), code="reason_required")
    with transaction.atomic():
        bp = BrokerProfile.objects.select_for_update().get(pk=bp.pk)
        if bp.status not in allowed_from:
            raise AppError(_("This action is not possible in the current status."), code="invalid_state")
        if action == "approve" and not bp.submitted_at:
            raise AppError(_("The broker has not submitted an application."), code="not_submitted")
        before = bp.status
        bp.status = target
        bp.decided_at = timezone.now()
        bp.decided_by = actor
        bp.decision_reason = reason
        bp.save(update_fields=["status", "decided_at", "decided_by", "decision_reason", "updated_at"])
        if action == "deactivate":
            _close_all(bp.user, actor)
        audit(
            f"broker.{action}",
            actor=actor,
            actor_role="admin",
            target=bp,
            reason_text=reason,
            before={"status": before},
            after={"status": target},
            request=request,
        )
    key = DECISION_NOTICES[action]
    notify(bp.user, "broker.account", f"{key}.title", f"{key}.body", data={"path": "/dashboard"})
    return bp


def _close_all(broker, actor):
    """Deactivation ends every client link and outstanding invitation of the broker."""
    now = timezone.now()
    BrokerInvitation.objects.filter(broker=broker, status="pending").update(
        status=BrokerInvitation.Status.REVOKED, responded_at=now
    )
    for client in BrokerClient.objects.filter(broker=broker, status="active"):
        _end(client, actor, BrokerClient.Status.CLOSED, now)


# --------------------------------------------------------------------------- usage and limits


def usage(broker) -> dict:
    return {
        "active_clients": BrokerClient.objects.filter(broker=broker, status="active").count(),
        "pending_invitations": BrokerInvitation.objects.filter(
            broker=broker, status="pending", expires_at__gt=timezone.now()
        ).count(),
        "profile_views_today": BrokerProfileView.objects.filter(
            broker=broker, viewed_on=timezone.localdate()
        ).count(),
        "suggestions_this_month": BrokerMatchSuggestion.objects.filter(
            broker=broker, created_at__gte=subs.month_start()
        ).count(),
    }


def _client_capacity_used(broker) -> int:
    u = usage(broker)
    return u["active_clients"] + u["pending_invitations"]


def record_profile_views(broker, plan, profile_ids: list) -> None:
    """Anti-scraping cap: distinct member profiles shown to a broker per day."""
    today = timezone.localdate()
    seen = set(
        BrokerProfileView.objects.filter(broker=broker, viewed_on=today).values_list("profile_id", flat=True)
    )
    new = [pid for pid in dict.fromkeys(profile_ids) if pid not in seen]
    if new:
        subs.check_limit(plan, "daily_profile_views", len(seen), adding=1)
        BrokerProfileView.objects.bulk_create(
            [BrokerProfileView(broker=broker, profile_id=pid, viewed_on=today) for pid in new],
            ignore_conflicts=True,
        )


# --------------------------------------------------------------------------- invitations (broker side)


def expire_invitations():
    BrokerInvitation.objects.filter(status="pending", expires_at__lt=timezone.now()).update(
        status=BrokerInvitation.Status.EXPIRED
    )


def _deliver_invitation(invitation: BrokerInvitation, contact: str, token: str) -> bool:
    """Send the invitation link. The invitation is already saved, so a provider outage must not
    turn into an error for a row that exists: it is logged (never the contact or the token),
    the broker is told, and the broker can resend. Returns whether the message was handed over."""
    try:
        _send_invitation(invitation, contact, token)
    except Exception:  # noqa: BLE001 — any provider failure; details go to the log only
        logger.warning(
            "broker invitation delivery failed",
            extra={"invitation_id": str(invitation.pk), "channel": invitation.channel},
            exc_info=True,
        )
        return False
    return True


def _send_invitation(invitation: BrokerInvitation, contact: str, token: str):
    from notifications.providers import send_email, sms_provider
    from notifications.templates_registry import render

    lang = invitation.broker.preferred_language or "en"
    link = f"{settings.PORTAL_URL}/{lang}/brokers/invitation?token={token}"
    params = {"name": broker_name(invitation.broker), "link": link}
    text = render("broker.invitation.sms", lang, params)
    if invitation.channel == BrokerInvitation.Channel.EMAIL:
        send_email(contact, str(render("broker.invitation.email_subject", lang, params)), text)
    else:
        sms_provider().send(contact, text, template_id="broker_invitation")


def _notify_matching_candidate(invitation: BrokerInvitation, value: str):
    from authentication.models import User

    users = User.objects.filter(
        status="active", user_roles__role__code="candidate", user_roles__revoked_at__isnull=True
    ).exclude(pk=invitation.broker_id)
    if invitation.channel == BrokerInvitation.Channel.PHONE:
        users = users.filter(phone=value)
    else:
        users = users.filter(email__iexact=value, email_verified_at__isnull=False)
    for user in users.distinct():
        notify(
            user,
            "broker.invitation",
            "broker.invitation.received.title",
            "broker.invitation.received.body",
            params={"name": broker_name(invitation.broker)},
            data={"path": "/candidate/brokers", "invitation_id": str(invitation.pk)},
        )


def create_invitation(
    broker, *, channel: str, contact: str, client_label: str, message: str = "", request=None
):
    from brokers.access import require_approved_broker

    require_approved_broker(broker)
    from core import features

    features.require("broker_invitations")
    throttle(broker, "invite")
    plan = subs.require_plan(broker)
    value = normalize_contact(channel, contact)
    own = broker.phone if channel == "phone" else (broker.email or "").lower()
    if value == own:
        raise AppError(_("You cannot invite yourself."), code="cannot_invite_self")
    since = timezone.now() - timedelta(days=1)
    if BrokerInvitation.objects.filter(broker=broker, created_at__gte=since).count() >= ps.get(
        "broker.invitations_per_day"
    ):
        raise RateLimited(
            _("You have sent too many invitations today. Try again tomorrow."), code="invitation_limit"
        )
    expire_invitations()
    digest = contact_hash(channel, value)
    if BrokerInvitation.objects.filter(broker=broker, contact_hash=digest, status="pending").exists():
        raise Conflict(
            _("You already have a pending invitation for this contact."), code="invitation_pending"
        )
    if _linked_contact(broker, channel, digest):
        raise Conflict(_("This person is already your client."), code="already_linked")
    token = secrets.token_urlsafe(32)
    now = timezone.now()
    try:
        with transaction.atomic():
            BrokerProfile.objects.select_for_update().get(user=broker)  # serialise capacity checks
            subs.check_limit(plan, "max_clients", _client_capacity_used(broker))
            invitation = BrokerInvitation.objects.create(
                broker=broker,
                client_label=client_label.strip(),
                channel=channel,
                contact_hash=digest,
                contact_masked=mask_contact(channel, value),
                token_hash=token_hash(token),
                message=message.strip(),
                expires_at=now + timedelta(days=ps.get("broker.invitation_expiry_days")),
                last_sent_at=now,
            )
            audit(
                "broker.invitation.created", actor=broker, actor_role=ROLE, target=invitation, request=request
            )
            _notify_matching_candidate(invitation, value)
    except IntegrityError as exc:
        raise Conflict(
            _("You already have a pending invitation for this contact."), code="invitation_pending"
        ) from exc
    invitation.delivered = _deliver_invitation(invitation, value, token)
    return invitation


def _linked_contact(broker, channel: str, digest: str) -> bool:
    for client in BrokerClient.objects.filter(broker=broker, status="active").select_related(
        "candidate_profile__owner_user"
    ):
        owner = client.candidate_profile.owner_user
        if (
            owner
            and contact_hash(channel, owner.phone if channel == "phone" else owner.email.lower()) == digest
        ):
            return True
    return False


def resend_invitation(invitation: BrokerInvitation, *, contact: str, request=None) -> BrokerInvitation:
    from brokers.access import require_approved_broker

    require_approved_broker(invitation.broker)
    throttle(invitation.broker, "resend")
    expire_invitations()
    invitation.refresh_from_db()
    if invitation.status != BrokerInvitation.Status.PENDING:
        raise AppError(_("Only a pending invitation can be resent."), code="invalid_state")
    value = normalize_contact(invitation.channel, contact)
    if contact_hash(invitation.channel, value) != invitation.contact_hash:
        raise AppError(_("Enter the same contact the invitation was sent to."), code="contact_mismatch")
    now = timezone.now()
    if invitation.resend_count >= ps.get("broker.invitation_max_resends"):
        raise RateLimited(_("This invitation cannot be resent again."), code="resend_limit")
    if now - invitation.last_sent_at < timedelta(minutes=ps.get("broker.invitation_resend_cooldown_minutes")):
        raise RateLimited(_("Please wait before resending."), code="resend_cooldown")
    token = secrets.token_urlsafe(32)
    invitation.token_hash = token_hash(token)
    invitation.last_sent_at = now
    invitation.resend_count += 1
    invitation.expires_at = now + timedelta(days=ps.get("broker.invitation_expiry_days"))
    invitation.save(update_fields=["token_hash", "last_sent_at", "resend_count", "expires_at", "updated_at"])
    audit(
        "broker.invitation.resent",
        actor=invitation.broker,
        actor_role=ROLE,
        target=invitation,
        request=request,
    )
    invitation.delivered = _deliver_invitation(invitation, value, token)
    return invitation


def revoke_invitation(invitation: BrokerInvitation, *, request=None) -> BrokerInvitation:
    expire_invitations()
    invitation.refresh_from_db()
    if invitation.status != BrokerInvitation.Status.PENDING:
        raise AppError(_("Only a pending invitation can be revoked."), code="invalid_state")
    invitation.status = BrokerInvitation.Status.REVOKED
    invitation.responded_at = timezone.now()
    invitation.save(update_fields=["status", "responded_at", "updated_at"])
    audit(
        "broker.invitation.revoked",
        actor=invitation.broker,
        actor_role=ROLE,
        target=invitation,
        request=request,
    )
    return invitation


# --------------------------------------------------------------------------- invitations (candidate side)


def invitations_for_candidate(user):
    expire_invitations()
    q = Q()
    for channel, digest in user_contact_hashes(user).items():
        q |= Q(channel=channel, contact_hash=digest)
    return (
        BrokerInvitation.objects.filter(q, status="pending", broker__broker_profile__status="approved")
        .exclude(broker=user)
        .select_related("broker", "broker__broker_profile")
        .order_by("-created_at")
    )


def resolve_invitation(user, *, invitation_id=None, token: str | None = None) -> BrokerInvitation:
    """Same 404 for every failure, so tokens and IDs cannot be probed. An invitation from a
    broker who is no longer approved cannot be accepted."""
    expire_invitations()
    if token:
        invitation = (
            BrokerInvitation.objects.filter(token_hash=token_hash(token)).select_related("broker").first()
        )
        hashes = user_contact_hashes(user, include_unverified_email=True)
    else:
        invitation = BrokerInvitation.objects.filter(pk=invitation_id).select_related("broker").first()
        hashes = user_contact_hashes(user)
    if (
        invitation is None
        or invitation.status != BrokerInvitation.Status.PENDING
        or invitation.broker_id == user.pk
        or hashes.get(invitation.channel) != invitation.contact_hash
        or not BrokerProfile.objects.filter(user_id=invitation.broker_id, status="approved").exists()
    ):
        raise AppError(INVALID_INVITATION, code="invitation_invalid", status_code=404)
    return invitation


def accept_invitation(user, invitation: BrokerInvitation, *, request=None) -> BrokerClient:
    if not user.has_role("candidate"):
        raise Forbidden(_("Only a candidate account can accept a broker invitation."), code="not_candidate")
    profile = profiles.get_or_create_profile(user)
    if BrokerClient.objects.filter(
        candidate_profile=profile, broker=invitation.broker, status="active"
    ).exists():
        raise Conflict(_("This broker is already linked to your profile."), code="already_linked")
    if BrokerClient.objects.filter(candidate_profile=profile, status="active").count() >= ps.get(
        "broker.max_active_per_candidate"
    ):
        raise Conflict(_("You have reached the maximum number of linked brokers."), code="broker_limit")
    now = timezone.now()
    with transaction.atomic():
        BrokerProfile.objects.select_for_update().get(user=invitation.broker)
        locked = BrokerInvitation.objects.select_for_update().get(pk=invitation.pk)
        if locked.status != BrokerInvitation.Status.PENDING or locked.expires_at < now:
            raise AppError(INVALID_INVITATION, code="invitation_invalid", status_code=404)
        plan, _sub = subs.effective_plan(invitation.broker)
        active = BrokerClient.objects.filter(broker=invitation.broker, status="active").count()
        if plan is None or (plan.max_clients is not None and active >= plan.max_clients):
            raise Conflict(_("This broker cannot take new clients right now."), code="broker_client_limit")
        locked.status = BrokerInvitation.Status.ACCEPTED
        locked.responded_at = now
        locked.responded_by = user
        locked.save(update_fields=["status", "responded_at", "responded_by", "updated_at"])
        client = BrokerClient.objects.create(
            candidate_profile=profile,
            broker=invitation.broker,
            invitation=locked,
            client_label=locked.client_label,
            linked_at=now,
        )
        # Accepting is consent to the relationship only — no permission scopes.
        _consent(client, user, ConsentRecord.Action.GRANTED, ["relationship"], request)
        audit("broker.link.accepted", actor=user, actor_role="candidate", target=client, request=request)
    notify(
        invitation.broker,
        "broker.invitation",
        "broker.invitation.accepted.title",
        "broker.invitation.accepted.body",
        params={"name": locked.client_label},
        data={"path": f"/dashboard/clients/{client.pk}"},
    )
    return client


def decline_invitation(user, invitation: BrokerInvitation, *, request=None) -> BrokerInvitation:
    invitation.status = BrokerInvitation.Status.DECLINED
    invitation.responded_at = timezone.now()
    invitation.responded_by = user
    invitation.save(update_fields=["status", "responded_at", "responded_by", "updated_at"])
    audit(
        "broker.invitation.declined", actor=user, actor_role="candidate", target=invitation, request=request
    )
    notify(
        invitation.broker,
        "broker.invitation",
        "broker.invitation.declined.title",
        "broker.invitation.declined.body",
        params={"name": invitation.client_label},
        data={"path": "/dashboard/invitations"},
    )
    return invitation


# --------------------------------------------------------------------------- permissions (candidate only)


def _validate_grants(grants: dict[str, list]) -> dict[str, list]:
    clean: dict[str, list] = {}
    for scope, fields in grants.items():
        if scope not in BrokerScope.values:
            raise AppError(_("Choose a valid permission."), code="invalid_scope", details={"scope": scope})
        fields = sorted(set(fields or []))
        if scope == BrokerScope.EDIT_PROFILE:
            bad = [f for f in fields if f not in F.DELEGATE_EDITABLE_SECTIONS]
            if bad:
                raise AppError(
                    _("These details cannot be edited by a broker."),
                    code="invalid_fields",
                    details={"fields": bad},
                )
        elif fields:
            raise AppError(_("Only profile editing can be limited to sections."), code="invalid_fields")
        clean[scope] = fields
    for scope in clean:
        base = BROKER_SCOPE_REQUIRES.get(scope)
        if base and base not in clean:
            raise AppError(
                _("This permission needs another permission first."),
                code="scope_dependency",
                details={"scope": scope, "requires": base},
            )
    return clean


def set_permissions(candidate_user, client: BrokerClient, grants: dict[str, list], *, request=None) -> dict:
    """Make the active grants equal `grants`. Candidate-only; the broker has no path here."""
    if (
        client.candidate_profile.owner_user_id != candidate_user.pk
        or client.status != BrokerClient.Status.ACTIVE
    ):
        raise Forbidden(code="permission_denied")
    wanted = _validate_grants(grants)
    now = timezone.now()
    granted, revoked, modified = [], [], []
    with transaction.atomic():
        current = {p.scope: p for p in client.permissions.select_for_update().filter(revoked_at__isnull=True)}
        for scope, perm in current.items():
            if scope not in wanted or sorted(perm.fields or []) != wanted[scope]:
                perm.revoked_at, perm.revoked_by = now, candidate_user
                perm.save(update_fields=["revoked_at", "revoked_by", "updated_at"])
                if scope in wanted:
                    BrokerPermission.objects.create(
                        client=client,
                        scope=scope,
                        fields=wanted[scope],
                        granted_at=now,
                        granted_by=candidate_user,
                    )
                    modified.append(scope)
                else:
                    revoked.append(scope)
        for scope, fields in wanted.items():
            if scope not in current:
                BrokerPermission.objects.create(
                    client=client, scope=scope, fields=fields, granted_at=now, granted_by=candidate_user
                )
                granted.append(scope)
        if granted:
            _consent(client, candidate_user, ConsentRecord.Action.GRANTED, sorted(granted), request)
        if modified:
            _consent(
                client,
                candidate_user,
                ConsentRecord.Action.MODIFIED,
                [f"{s}:{','.join(wanted[s]) or 'all'}" for s in sorted(modified)],
                request,
            )
        if revoked:
            _consent(client, candidate_user, ConsentRecord.Action.REVOKED, sorted(revoked), request)
            _on_scopes_revoked(client, set(revoked))
        if granted or revoked or modified:
            audit(
                "broker.permissions.changed",
                actor=candidate_user,
                actor_role="candidate",
                target=client,
                after={"granted": granted, "revoked": revoked, "modified": modified},
                request=request,
            )
    if granted or revoked or modified:
        notify(
            client.broker,
            "broker.permissions",
            "broker.permissions.changed.title",
            "broker.permissions.changed.body",
            params={"name": client.client_label},
            data={"path": f"/dashboard/clients/{client.pk}"},
        )
    return {"granted": granted, "revoked": revoked, "modified": modified}


def revoke_scope(candidate_user, client: BrokerClient, scope: str, *, request=None) -> dict:
    current = {p.scope: p.fields for p in client.permissions.filter(revoked_at__isnull=True)}
    if scope not in current:
        return {"granted": [], "revoked": [], "modified": []}
    remove = {scope} | {s for s, base in BROKER_SCOPE_REQUIRES.items() if base == scope}
    return set_permissions(
        candidate_user, client, {s: f for s, f in current.items() if s not in remove}, request=request
    )


def _on_scopes_revoked(client: BrokerClient, revoked: set):
    """Suggestions the broker had saved privately are removed when suggest_matches goes.
    Suggestions already shared stay with the candidate: deciding on them is the candidate's."""
    if BrokerScope.SUGGEST_MATCHES in revoked:
        client.match_suggestions.filter(status="saved").update(
            status=BrokerMatchSuggestion.Status.REMOVED, decided_at=timezone.now()
        )


def _end(client: BrokerClient, actor, status: str, now):
    scopes = list(client.permissions.filter(revoked_at__isnull=True).values_list("scope", flat=True))
    client.permissions.filter(revoked_at__isnull=True).update(revoked_at=now, revoked_by=actor)
    _on_scopes_revoked(client, set(BrokerScope.values))
    client.status = status
    client.ended_at = now
    client.ended_by = actor
    client.save(update_fields=["status", "ended_at", "ended_by", "updated_at"])
    _consent(client, actor, ConsentRecord.Action.REVOKED, sorted(scopes) + ["relationship"])


def end_relationship(actor, client: BrokerClient, *, by_candidate: bool, request=None) -> BrokerClient:
    if client.status != BrokerClient.Status.ACTIVE:
        raise AppError(_("This broker link has already ended."), code="invalid_state")
    with transaction.atomic():
        _end(
            client,
            actor,
            BrokerClient.Status.REVOKED if by_candidate else BrokerClient.Status.ENDED,
            timezone.now(),
        )
        audit(
            "broker.link.revoked" if by_candidate else "broker.link.ended",
            actor=actor,
            actor_role="candidate" if by_candidate else ROLE,
            target=client,
            request=request,
        )
    other = client.broker if by_candidate else client.candidate_profile.owner_user
    name = client.client_label if by_candidate else broker_name(client.broker)
    if other is not None:
        notify(
            other,
            "broker.link",
            "broker.link.ended.title",
            "broker.link.ended.body",
            params={"name": name},
            data={"path": "/dashboard/clients" if by_candidate else "/candidate/brokers"},
        )
    return client


# --------------------------------------------------------------------------- profile assistance


def broker_edit_profile(client: BrokerClient, broker, changes: dict, *, expected_version, request=None):
    throttle(broker, "edit")
    profile = client.candidate_profile
    changed = profiles.update_profile(
        profile, changes, actor=broker, actor_role=ROLE, expected_version=expected_version, request=request
    )
    if changed:
        record_activity(client, broker, "profile.edited", target=profile, details={"fields": changed})
        notify(
            profile.owner_user,
            "broker.profile",
            "broker.profile.edited.title",
            "broker.profile.edited.body",
            params={"name": broker_name(broker)},
            data={"path": "/candidate/history"},
        )
    return changed


# --------------------------------------------------------------------------- match suggestions


def _check_target(profile: CandidateProfile, target: CandidateProfile):
    """Both candidates' preferences, privacy and blocks (Phase 2 rules) — never widened."""
    ensure_can_discover(profile)
    if target.pk == profile.pk or not is_eligible(profile, target):
        raise AppError(_("This profile is not available."), code="profile_unavailable", status_code=404)


def save_suggestion(client: BrokerClient, broker, target: CandidateProfile, *, note: str = "", request=None):
    throttle(broker, "suggest")
    plan = subs.require_plan(broker)
    profile = client.candidate_profile
    _check_target(profile, target)
    if matching.active_connection(profile, target):
        raise Conflict(_("Your client is already connected with this member."), code="already_connected")
    with transaction.atomic():
        BrokerProfile.objects.select_for_update().get(user=broker)
        subs.check_limit(plan, "monthly_suggestions", usage(broker)["suggestions_this_month"])
        try:
            with transaction.atomic():
                suggestion = BrokerMatchSuggestion.objects.create(
                    client=client,
                    candidate_profile=profile,
                    suggested_profile=target,
                    broker=broker,
                    note=note.strip(),
                )
        except IntegrityError as exc:
            raise Conflict(
                _("This profile is already in your suggestions."), code="already_suggested"
            ) from exc
        record_activity(
            client, broker, "match.saved", target=suggestion, details={"profile_code": target.profile_code}
        )
    return suggestion


def share_suggestion(suggestion: BrokerMatchSuggestion, broker, *, request=None):
    if suggestion.broker_id != broker.pk:
        raise Forbidden(code="permission_denied")
    if suggestion.status != BrokerMatchSuggestion.Status.SAVED:
        raise AppError(_("Only a saved suggestion can be shared."), code="invalid_state")
    profile = suggestion.candidate_profile
    if not is_eligible(profile, suggestion.suggested_profile):
        suggestion.status = BrokerMatchSuggestion.Status.UNAVAILABLE
        suggestion.decided_at = timezone.now()
        suggestion.save(update_fields=["status", "decided_at", "updated_at"])
        raise AppError(_("This profile is not available."), code="profile_unavailable", status_code=404)
    suggestion.status = BrokerMatchSuggestion.Status.SHARED
    suggestion.shared_at = timezone.now()
    suggestion.save(update_fields=["status", "shared_at", "updated_at"])
    record_activity(
        suggestion.client,
        broker,
        "match.shared",
        target=suggestion,
        details={"profile_code": suggestion.suggested_profile.profile_code},
    )
    notify(
        profile.owner_user,
        "broker.match",
        "broker.match.shared.title",
        "broker.match.shared.body",
        params={"name": broker_name(broker)},
        data={"path": "/candidate/brokers", "suggestion_id": str(suggestion.pk)},
    )
    return suggestion


def remove_suggestion(suggestion: BrokerMatchSuggestion, broker):
    if suggestion.broker_id != broker.pk:
        raise Forbidden(code="permission_denied")
    if suggestion.status not in BrokerMatchSuggestion.OPEN_STATUSES:
        raise AppError(_("This suggestion can no longer be removed."), code="invalid_state")
    suggestion.status = BrokerMatchSuggestion.Status.REMOVED
    suggestion.decided_at = timezone.now()
    suggestion.save(update_fields=["status", "decided_at", "updated_at"])
    record_activity(suggestion.client, broker, "match.removed", target=suggestion)
    return suggestion


def decide_suggestion(candidate_user, suggestion: BrokerMatchSuggestion, *, approve: bool, request=None):
    """Candidate decision. Approving sends an interest *from the candidate*, not the broker."""
    if suggestion.candidate_profile.owner_user_id != candidate_user.pk:
        raise Forbidden(code="permission_denied")
    if suggestion.status != BrokerMatchSuggestion.Status.SHARED:
        raise AppError(_("This suggestion has already been decided."), code="invalid_state")
    now = timezone.now()
    if approve:
        try:
            interest = matching.send_interest(
                suggestion.candidate_profile,
                suggestion.suggested_profile,
                actor=candidate_user,
                source=InterestRequest.Source.BROKER_SUGGESTION,
                request=request,
            )
        except AppError as exc:
            if getattr(exc, "status_code", 400) == 404:
                suggestion.status = BrokerMatchSuggestion.Status.UNAVAILABLE
                suggestion.decided_at = now
                suggestion.save(update_fields=["status", "decided_at", "updated_at"])
            raise
        suggestion.interest = interest
        suggestion.status = BrokerMatchSuggestion.Status.APPROVED
    else:
        suggestion.status = BrokerMatchSuggestion.Status.DISMISSED
    suggestion.decided_at = now
    suggestion.save(update_fields=["status", "interest", "decided_at", "updated_at"])
    audit(
        "broker.match_suggestion.approved" if approve else "broker.match_suggestion.dismissed",
        actor=candidate_user,
        actor_role="candidate",
        target=suggestion,
        request=request,
    )
    notify(
        suggestion.broker,
        "broker.match",
        "broker.match.decided.title",
        "broker.match.approved.body" if approve else "broker.match.dismissed.body",
        params={"name": suggestion.client.client_label},
        data={"path": f"/dashboard/clients/{suggestion.client_id}"},
    )
    return suggestion


# --------------------------------------------------------------------------- broker-submitted interest


def submit_interest(
    client: BrokerClient, broker, target: CandidateProfile, *, request=None
) -> InterestRequest:
    """Requires the candidate's explicit send_interest grant (checked by the caller through
    brokers.access.authorize). The interest is recorded as broker-submitted with the broker as
    `initiated_by`. Only the receiving candidate can answer it; chat stays closed until they
    accept (Phase 2/5 rules)."""
    throttle(broker, "interest")
    subs.require_plan(broker)
    _check_target(client.candidate_profile, target)
    interest = matching.send_interest(
        client.candidate_profile,
        target,
        actor=broker,
        source=InterestRequest.Source.BROKER_SUBMITTED,
        actor_role=ROLE,
        request=request,
    )
    record_activity(
        client, broker, "interest.submitted", target=interest, details={"profile_code": target.profile_code}
    )
    notify(
        client.candidate_profile.owner_user,
        "broker.interest",
        "broker.interest.submitted.title",
        "broker.interest.submitted.body",
        params={"name": broker_name(broker)},
        data={"path": "/candidate/interests", "interest_id": str(interest.pk)},
    )
    return interest


# --------------------------------------------------------------------------- reports


def report_broker(reporter, broker_user, *, reason: str, details: str = "", request=None) -> BrokerReport:
    """A candidate may report a broker who invited them or is/was linked to them."""
    profile = CandidateProfile.objects.filter(owner_user=reporter).first()
    client = (
        BrokerClient.objects.filter(broker=broker_user, candidate_profile=profile)
        .order_by("-linked_at")
        .first()
        if profile
        else None
    )
    invited = any(
        BrokerInvitation.objects.filter(broker=broker_user, channel=ch, contact_hash=digest).exists()
        for ch, digest in user_contact_hashes(reporter).items()
    )
    if client is None and not invited:
        raise AppError(
            _("You can only report a broker you have dealt with."), code="report_not_allowed", status_code=404
        )
    if reason not in BrokerReport.Reason.values:
        raise AppError(_("Choose a reason."), code="invalid_reason")
    since = timezone.now() - timedelta(days=1)
    if BrokerReport.objects.filter(reporter=reporter, created_at__gte=since).count() >= 5:
        raise RateLimited(_("You have sent too many reports today."), code="report_limit")
    report = BrokerReport.objects.create(
        reporter=reporter,
        broker=broker_user,
        client=client,
        reason=reason,
        details=(details or "").strip()[:1000],
    )
    audit("broker.reported", actor=reporter, actor_role="candidate", target=report, request=request)
    return report


def resolve_report(report: BrokerReport, *, status: str, note: str, actor, request=None) -> BrokerReport:
    if status not in (
        BrokerReport.Status.REVIEWING,
        BrokerReport.Status.ACTIONED,
        BrokerReport.Status.DISMISSED,
    ):
        raise AppError(_("Choose a valid status."), code="invalid_status")
    report.status = status
    report.admin_note = (note or "").strip()[:1000]
    if status != BrokerReport.Status.REVIEWING:
        report.resolved_by = actor
        report.resolved_at = timezone.now()
    report.save(update_fields=["status", "admin_note", "resolved_by", "resolved_at", "updated_at"])
    audit(
        "broker.report.updated",
        actor=actor,
        actor_role="admin",
        target=report,
        after={"status": status},
        request=request,
    )
    return report
