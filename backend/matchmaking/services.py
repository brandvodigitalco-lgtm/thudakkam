"""Interests, mutual connections, shortlists and blocks.

Candidate control (Phase 3 rules):
* Only the receiving candidate can accept or decline an interest (`respond`).
* An interest prepared by a guardian is not delivered until the sending candidate approves it.
* A mutual connection exists only after both candidates approved: the sender (by sending or
  approving) and the receiver (by accepting). Phase 7: it opens a private conversation
  (messaging) between the two candidates; it never shares contact details (D-11 open).
"""

from datetime import timedelta

from django.db import IntegrityError, transaction
from django.db.models import Q
from django.utils import timezone
from django.utils.translation import gettext_lazy as _

from candidates.models import CandidateProfile
from core import platform_settings as ps
from core.audit import audit
from core.exceptions import AppError, Conflict, Forbidden, RateLimited
from matchmaking.eligibility import ensure_can_discover, is_eligible
from matchmaking.models import BlockedProfile, InterestRequest, MatchConnection, Shortlist


def expire_stale_interests() -> int:
    return InterestRequest.objects.filter(
        status=InterestRequest.Status.SENT, expires_at__lt=timezone.now()
    ).update(status=InterestRequest.Status.EXPIRED)


def active_connection(a: CandidateProfile, b: CandidateProfile) -> MatchConnection | None:
    lo, hi = sorted([a, b], key=lambda p: p.pk)
    return MatchConnection.objects.filter(
        profile_a=lo, profile_b=hi, status=MatchConnection.Status.ACTIVE
    ).first()


class Relations:
    """Relationship facts between one viewer and many other profiles, loaded in three queries
    (Phase 8: the lists used to run several queries per row). `level()` gives the same answer
    as `relationship_level()` for each profile."""

    def __init__(self, viewer: CandidateProfile, others):
        ids = {o.pk for o in others if o is not None}
        self.connected = set()
        self.open_interest = set()
        self.latest_status = {}
        self.shortlisted = set()
        if not ids:
            return
        for a, b in MatchConnection.objects.filter(
            Q(profile_a=viewer, profile_b_id__in=ids) | Q(profile_b=viewer, profile_a_id__in=ids),
            status=MatchConnection.Status.ACTIVE,
        ).values_list("profile_a_id", "profile_b_id"):
            self.connected.add(b if a == viewer.pk else a)
        rows = (
            InterestRequest.objects.filter(
                Q(from_profile=viewer, to_profile_id__in=ids) | Q(to_profile=viewer, from_profile_id__in=ids)
            )
            .order_by("created_at", "pk")
            .values_list("from_profile_id", "to_profile_id", "status")
        )
        for frm, to, status in rows:
            other = to if frm == viewer.pk else frm
            self.latest_status[other] = status  # ascending order: the newest wins
            if status in (InterestRequest.Status.SENT, InterestRequest.Status.ACCEPTED):
                self.open_interest.add(other)
        self.shortlisted = set(
            Shortlist.objects.filter(owner_profile=viewer, profile_id__in=ids).values_list(
                "profile_id", flat=True
            )
        )

    def level(self, other: CandidateProfile) -> str:
        if other.pk in self.connected:
            return "after_mutual"
        return "after_interest" if other.pk in self.open_interest else "members"


def relationship_level(viewer: CandidateProfile, target: CandidateProfile) -> str:
    """members < after_interest < after_mutual — used by the privacy-aware profile card."""
    if active_connection(viewer, target):
        return "after_mutual"
    has_interest = InterestRequest.objects.filter(
        Q(from_profile=viewer, to_profile=target) | Q(from_profile=target, to_profile=viewer),
        status__in=[InterestRequest.Status.SENT, InterestRequest.Status.ACCEPTED],
    ).exists()
    return "after_interest" if has_interest else "members"


def _check_can_send(from_profile: CandidateProfile, to_profile: CandidateProfile):
    from core import features
    from moderation.services import is_restricted

    features.require("interests")
    ensure_can_discover(from_profile)
    if from_profile.owner_user_id and is_restricted(from_profile.owner_user_id, "restrict_interests"):
        raise Forbidden(
            _("Sending interests is paused on this account. Contact support for help."),
            code="interests_restricted",
        )
    if not is_eligible(from_profile, to_profile):
        raise AppError(_("This profile is not available."), code="profile_unavailable", status_code=404)
    privacy = getattr(to_profile, "privacy", None)
    if privacy is not None and privacy.interest_permission == "nobody":
        raise Forbidden(_("This member is not accepting interests right now."), code="interests_closed")
    if active_connection(from_profile, to_profile):
        raise Conflict(_("You are already connected with this member."), code="already_connected")
    if InterestRequest.objects.filter(
        from_profile=to_profile, to_profile=from_profile, status=InterestRequest.Status.SENT
    ).exists():
        raise Conflict(
            _("This member has already sent you an interest. Respond to it instead."),
            code="interest_received",
        )
    if InterestRequest.objects.filter(
        from_profile=from_profile, to_profile=to_profile, status__in=InterestRequest.OPEN_STATUSES
    ).exists():
        raise Conflict(_("An interest to this member is already open."), code="interest_exists")


def _check_daily_limit(from_profile: CandidateProfile):
    """Interests sent in the last 24 hours, against the candidate's plan (Phase 6 entitlement
    `daily_interests`; the platform setting is the fallback when no individual plan exists)."""
    from subscriptions import entitlements

    limit = entitlements.daily_interest_limit(from_profile)
    if limit is None:
        return
    if entitlements.interests_sent_last_day(from_profile) >= limit:
        raise RateLimited(
            _("You have reached today's interest limit. Try again tomorrow."), code="interest_limit"
        )


def _deliver(interest: InterestRequest):
    from notifications.services import notify

    owner = interest.to_profile.owner_user
    if owner is not None:
        notify(
            owner,
            "interest.received",
            "interest.received.title",
            "interest.received.body",
            params={"name": interest.from_profile.display_name},
            data={"path": "/candidate/interests", "interest_id": str(interest.pk)},
            dedupe_key=f"interest.received:{interest.pk}",
        )


def _notify_delegates_of_match(profile: CandidateProfile, connection: MatchConnection) -> None:
    """Guardians and brokers holding view_interest_status for this candidate (and allowed to act
    right now) learn that a mutual match exists. No other member, message or contact detail."""
    from django.http import Http404

    from brokers.access import authorize as broker_authorize
    from brokers.models import BrokerClient, BrokerScope
    from guardians.access import authorize as guardian_authorize
    from guardians.models import CandidateGuardian, Scope
    from notifications.services import notify

    for rel in CandidateGuardian.objects.filter(
        candidate_profile=profile, status=CandidateGuardian.Status.ACTIVE
    ).select_related("guardian"):
        try:
            guardian_authorize(rel.guardian, rel.pk, Scope.VIEW_INTEREST_STATUS)
        except (Forbidden, Http404):
            continue
        notify(
            rel.guardian,
            "guardian.match.mutual",
            "guardian.match.mutual.title",
            "guardian.match.mutual.body",
            params={"candidate": profile.display_name},
            data={"path": f"/guardian/candidates/{rel.pk}"},
            dedupe_key=f"mutual:{connection.pk}:g:{rel.pk}",
        )
    for client in BrokerClient.objects.filter(
        candidate_profile=profile, status=BrokerClient.Status.ACTIVE
    ).select_related("broker"):
        try:
            broker_authorize(client.broker, client.pk, BrokerScope.VIEW_INTEREST_STATUS)
        except (Forbidden, Http404):
            continue
        notify(
            client.broker,
            "broker.match.mutual",
            "broker.match.mutual.title",
            "broker.match.mutual.body",
            params={"candidate": profile.display_name},
            data={"path": f"/dashboard/clients/{client.pk}"},
            dedupe_key=f"mutual:{connection.pk}:b:{client.pk}",
        )


def send_interest(
    from_profile: CandidateProfile,
    to_profile: CandidateProfile,
    *,
    actor,
    source: str = InterestRequest.Source.DIRECT,
    prepared_by_guardian: bool = False,
    actor_role: str | None = None,
    request=None,
) -> InterestRequest:
    _check_can_send(from_profile, to_profile)
    now = timezone.now()
    if prepared_by_guardian:
        status, sent_at, expires_at = InterestRequest.Status.AWAITING_CANDIDATE, None, None
    else:
        _check_daily_limit(from_profile)
        status, sent_at = InterestRequest.Status.SENT, now
        expires_at = now + timedelta(days=ps.get("interests.expiry_days"))
    try:
        with transaction.atomic():
            interest = InterestRequest.objects.create(
                from_profile=from_profile,
                to_profile=to_profile,
                initiated_by=actor,
                approved_by=None if prepared_by_guardian else actor,
                source=source,
                status=status,
                sent_at=sent_at,
                expires_at=expires_at,
            )
            audit(
                "interest.prepared" if prepared_by_guardian else "interest.sent",
                actor=actor,
                actor_role=actor_role or ("guardian" if prepared_by_guardian else "candidate"),
                target=interest,
                request=request,
            )
    except IntegrityError as exc:
        raise Conflict(_("An interest to this member is already open."), code="interest_exists") from exc
    if not prepared_by_guardian:
        _deliver(interest)
    return interest


def approve_prepared(interest: InterestRequest, *, actor, request=None) -> InterestRequest:
    """The sending candidate approves an interest a guardian prepared for them."""
    if interest.status != InterestRequest.Status.AWAITING_CANDIDATE:
        raise AppError(_("This interest is no longer awaiting your approval."), code="invalid_state")
    from_profile, to_profile = interest.from_profile, interest.to_profile
    ensure_can_discover(from_profile)
    if not is_eligible(from_profile, to_profile):
        interest.status = InterestRequest.Status.DISCARDED
        interest.save(update_fields=["status", "updated_at"])
        raise AppError(_("This profile is not available."), code="profile_unavailable", status_code=404)
    if InterestRequest.objects.filter(
        from_profile=to_profile, to_profile=from_profile, status=InterestRequest.Status.SENT
    ).exists():
        raise Conflict(
            _("This member has already sent you an interest. Respond to it instead."),
            code="interest_received",
        )
    _check_daily_limit(from_profile)
    now = timezone.now()
    interest.status = InterestRequest.Status.SENT
    interest.approved_by = actor
    interest.sent_at = now
    interest.expires_at = now + timedelta(days=ps.get("interests.expiry_days"))
    interest.save(update_fields=["status", "approved_by", "sent_at", "expires_at", "updated_at"])
    audit("interest.approved_and_sent", actor=actor, actor_role="candidate", target=interest, request=request)
    _deliver(interest)
    return interest


def discard_prepared(interest: InterestRequest, *, actor, request=None) -> InterestRequest:
    if interest.status != InterestRequest.Status.AWAITING_CANDIDATE:
        raise AppError(_("This interest is no longer awaiting your approval."), code="invalid_state")
    interest.status = InterestRequest.Status.DISCARDED
    interest.save(update_fields=["status", "updated_at"])
    audit("interest.discarded", actor=actor, actor_role="candidate", target=interest, request=request)
    return interest


def respond(interest: InterestRequest, *, actor, accept: bool, request=None) -> InterestRequest:
    """Only the receiving candidate (owner of to_profile) may call this — enforced by callers
    through `interest.to_profile.owner_user == actor` and re-checked here."""
    from notifications.services import notify

    if interest.to_profile.owner_user_id != actor.pk:
        raise Forbidden(code="not_recipient")
    expire_stale_interests()
    interest.refresh_from_db()
    if interest.status != InterestRequest.Status.SENT:
        raise AppError(_("This interest can no longer be answered."), code="invalid_state")
    if (
        accept
        and BlockedProfile.objects.filter(
            Q(blocker=interest.from_profile, blocked=interest.to_profile)
            | Q(blocker=interest.to_profile, blocked=interest.from_profile)
        ).exists()
    ):
        raise AppError(_("This profile is not available."), code="profile_unavailable", status_code=404)
    with transaction.atomic():
        interest.status = InterestRequest.Status.ACCEPTED if accept else InterestRequest.Status.DECLINED
        interest.responded_at = timezone.now()
        interest.save(update_fields=["status", "responded_at", "updated_at"])
        connection = None
        if accept:
            from messaging.services import open_for_connection

            lo, hi = sorted([interest.from_profile, interest.to_profile], key=lambda p: p.pk)
            connection = MatchConnection.objects.create(profile_a=lo, profile_b=hi, interest=interest)
            open_for_connection(connection)
        audit(
            "interest.accepted" if accept else "interest.declined",
            actor=actor,
            actor_role="candidate",
            target=interest,
            request=request,
        )
    sender = interest.from_profile.owner_user
    if accept and sender is not None:
        notify(
            sender,
            "interest.accepted",
            "interest.accepted.title",
            "interest.accepted.body",
            params={"name": interest.to_profile.display_name},
            data={"path": "/candidate/messages", "interest_id": str(interest.pk)},
            dedupe_key=f"interest.accepted:{interest.pk}",
        )
    elif not accept and sender is not None:
        # The sender already knows whom they asked; the receiver's reason is never shared.
        notify(
            sender,
            "interest.declined",
            "interest.declined.title",
            "interest.declined.body",
            params={"name": interest.to_profile.display_name},
            data={"path": "/candidate/interests", "interest_id": str(interest.pk)},
            dedupe_key=f"interest.declined:{interest.pk}",
        )
    if connection is not None:
        for profile in (interest.from_profile, interest.to_profile):
            _notify_delegates_of_match(profile, connection)
    return interest


def withdraw(interest: InterestRequest, *, actor, request=None) -> InterestRequest:
    if interest.from_profile.owner_user_id != actor.pk:
        raise Forbidden(code="not_sender")
    if interest.status != InterestRequest.Status.SENT:
        raise AppError(_("Only an open interest can be withdrawn."), code="invalid_state")
    interest.status = InterestRequest.Status.WITHDRAWN
    interest.save(update_fields=["status", "updated_at"])
    audit("interest.withdrawn", actor=actor, actor_role="candidate", target=interest, request=request)
    return interest


def add_to_shortlist(
    owner: CandidateProfile, target: CandidateProfile, *, actor, note: str = ""
) -> Shortlist:
    from subscriptions import entitlements

    ensure_can_discover(owner)
    if not is_eligible(owner, target):
        raise AppError(_("This profile is not available."), code="profile_unavailable", status_code=404)
    if Shortlist.objects.filter(owner_profile=owner, profile=target).exists():
        raise Conflict(_("This profile is already in the shortlist."), code="already_shortlisted")
    entitlements.check_shortlist_capacity(owner)
    entry, created = Shortlist.objects.get_or_create(
        owner_profile=owner, profile=target, defaults={"added_by": actor, "note": note}
    )
    if not created:
        raise Conflict(_("This profile is already in the shortlist."), code="already_shortlisted")
    return entry


def end_connection(connection: MatchConnection, viewer: CandidateProfile, *, actor, request=None):
    """Either member may end a mutual connection without blocking (PRD §3 "end a connection").
    The conversation is locked at once; the other member is told it ended, never why. Neither is
    blocked, so either may later send a new interest, which needs a fresh mutual acceptance."""
    from messaging.services import lock_for_pair
    from notifications.services import notify

    if viewer.pk not in (connection.profile_a_id, connection.profile_b_id):
        raise AppError(_("Not found."), code="not_found", status_code=404)
    with transaction.atomic():
        locked = MatchConnection.objects.select_for_update().get(pk=connection.pk)
        if locked.status != MatchConnection.Status.ACTIVE:
            raise AppError(_("This connection has already ended."), code="invalid_state")
        locked.status = MatchConnection.Status.ENDED
        locked.ended_at = timezone.now()
        locked.save(update_fields=["status", "ended_at", "updated_at"])
        other = locked.profile_b if locked.profile_a_id == viewer.pk else locked.profile_a
        lock_for_pair(viewer, other)
        audit("connection.ended", actor=actor, actor_role="candidate", target=locked, request=request)
    if other.owner_user_id:
        notify(
            other.owner_user,
            "interest.connection_ended",
            "interest.connection_ended.title",
            "interest.connection_ended.body",
            params={"name": viewer.display_name},
            data={"path": "/candidate/interests"},
            dedupe_key=f"connection.ended:{locked.pk}",
        )
    return locked


def block(blocker: CandidateProfile, blocked: CandidateProfile, *, actor, request=None) -> BlockedProfile:
    from guardians.models import GuardianMatchSuggestion

    if blocker.pk == blocked.pk:
        raise AppError(_("You cannot block yourself."), code="invalid")
    with transaction.atomic():
        row, _created = BlockedProfile.objects.get_or_create(blocker=blocker, blocked=blocked)
        pair = Q(from_profile=blocker, to_profile=blocked) | Q(from_profile=blocked, to_profile=blocker)
        InterestRequest.objects.filter(pair, status__in=InterestRequest.OPEN_STATUSES).update(
            status=InterestRequest.Status.WITHDRAWN
        )
        lo, hi = sorted([blocker, blocked], key=lambda p: p.pk)
        MatchConnection.objects.filter(
            profile_a=lo, profile_b=hi, status=MatchConnection.Status.ACTIVE
        ).update(status=MatchConnection.Status.BLOCKED, ended_at=timezone.now())
        from messaging.services import lock_for_pair

        lock_for_pair(blocker, blocked)
        Shortlist.objects.filter(
            Q(owner_profile=blocker, profile=blocked) | Q(owner_profile=blocked, profile=blocker)
        ).delete()
        GuardianMatchSuggestion.objects.filter(
            Q(candidate_profile=blocker, suggested_profile=blocked)
            | Q(candidate_profile=blocked, suggested_profile=blocker),
            status=GuardianMatchSuggestion.Status.PENDING,
        ).update(status=GuardianMatchSuggestion.Status.UNAVAILABLE)
        audit("profile.blocked", actor=actor, actor_role="candidate", target=row, request=request)
    return row
