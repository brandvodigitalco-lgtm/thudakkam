"""Self-service data export (Phase 8; product report §9 account controls, §14 privacy rights,
§16 acceptance; PRIVACY_AND_DATA_PROTECTION "Access").

`build_export(user)` returns one JSON-serialisable document with the personal data the platform
holds about the signed-in user, built from the same member-facing serializers the app already
uses, so nothing appears here that the member could not already see in the app.

Deliberately left out (owner / counsel questions, PHASE_8_REPORT OD-6):
* messages other members sent to the user (only the user's own messages are included);
* reports other members filed about the user, moderation evidence and internal staff notes
  (moderation actions on the account and the member's own appeals are included, without the
  internal reason or who decided);
* identity document files (only the verification case status is included);
* other members' personal data held by a broker or guardian account (counts only);
* hashes, secrets, encrypted fields and IP addresses.
"""

from __future__ import annotations

from django.db.models import Q
from django.utils import timezone

EXPORT_FORMAT_VERSION = 1


def _iso(dt):
    return dt.isoformat() if dt else None


def _account(user) -> dict:
    from authentication import serializers as s
    from authentication.models import UserSession

    data = dict(s.MeSerializer(user).data)
    data["sessions"] = [
        {
            "device_name": x.device_name,
            "platform": x.platform,
            "signed_in_at": _iso(x.created_at),
            "last_used_at": _iso(x.last_used_at),
            "signed_out_at": _iso(x.revoked_at),
        }
        for x in UserSession.objects.filter(user=user).order_by("-created_at")
    ]
    return data


def _candidate(user) -> dict | None:
    from candidates.models import CandidateProfile
    from candidates.serializers import PrivacySerializer, photo_data, preferences_data, profile_data
    from candidates.services import preferences_of
    from matchmaking.models import BlockedProfile, InterestRequest, MatchConnection, RecentlyViewed, Shortlist
    from messaging.models import Message
    from messaging.services import body_of

    profile = CandidateProfile.objects.filter(owner_user=user).first()
    if profile is None:
        return None
    privacy = getattr(profile, "privacy", None)
    interests = InterestRequest.objects.filter(
        Q(from_profile=profile) | Q(to_profile=profile)
    ).select_related("from_profile", "to_profile")
    connections = MatchConnection.objects.filter(Q(profile_a=profile) | Q(profile_b=profile)).select_related(
        "profile_a", "profile_b"
    )
    return {
        "profile": profile_data(profile),
        "partner_preferences": preferences_data(preferences_of(profile)),
        "privacy": PrivacySerializer(privacy).data if privacy else None,
        "photos": [photo_data(p) for p in profile.photos.order_by("created_at")],
        "interests": [
            {
                "direction": "sent" if i.from_profile_id == profile.pk else "received",
                "profile_code": (
                    i.to_profile if i.from_profile_id == profile.pk else i.from_profile
                ).profile_code,
                "status": i.status,
                "created_at": _iso(i.created_at),
                "responded_at": _iso(i.responded_at),
            }
            for i in interests.order_by("created_at")
        ],
        "connections": [
            {
                "profile_code": (c.profile_b if c.profile_a_id == profile.pk else c.profile_a).profile_code,
                "status": c.status,
                "since": _iso(c.created_at),
            }
            for c in connections.order_by("created_at")
        ],
        "shortlist": [
            {"profile_code": e.profile.profile_code, "note": e.note, "added_at": _iso(e.created_at)}
            for e in Shortlist.objects.filter(owner_profile=profile)
            .select_related("profile")
            .order_by("created_at")
        ],
        "recently_viewed": [
            {"profile_code": r.profile.profile_code, "last_viewed_at": _iso(r.last_viewed_at)}
            for r in RecentlyViewed.objects.filter(viewer=profile)
            .select_related("profile")
            .order_by("-last_viewed_at")
        ],
        "blocked_profiles": [
            {"profile_code": b.blocked.profile_code, "blocked_at": _iso(b.created_at)}
            for b in BlockedProfile.objects.filter(blocker=profile)
            .select_related("blocked")
            .order_by("created_at")
        ],
        "messages_sent": [
            {"conversation_id": str(m.conversation_id), "body": body_of(m), "sent_at": _iso(m.created_at)}
            for m in Message.objects.filter(sender_profile=profile).order_by("created_at")
        ],
    }


def _family_and_brokers(user, profile_id) -> dict:
    from brokers.models import BrokerClient, BrokerProfile
    from brokers.serializers import broker_profile_data, client_for_candidate
    from guardians.models import CandidateGuardian
    from guardians.serializers import relationship_for_candidate, relationship_for_guardian

    out = {}
    if profile_id:
        out["guardians_of_my_profile"] = [
            relationship_for_candidate(r, history=True)
            for r in CandidateGuardian.objects.filter(candidate_profile_id=profile_id).order_by("created_at")
        ]
        out["brokers_of_my_profile"] = [
            client_for_candidate(c)
            for c in BrokerClient.objects.filter(candidate_profile_id=profile_id).order_by("created_at")
        ]
    as_guardian = CandidateGuardian.objects.filter(guardian=user).order_by("created_at")
    if as_guardian.exists():
        out["as_guardian"] = [relationship_for_guardian(r) for r in as_guardian]
    broker = BrokerProfile.objects.filter(user=user).first()
    if broker is not None:
        out["broker_profile"] = broker_profile_data(broker)
        out["broker_client_count"] = BrokerClient.objects.filter(broker=user).count()
    return out


def _consents(user, profile_id) -> list[dict]:
    from core.models import ConsentRecord

    rows = ConsentRecord.objects.filter(
        Q(actor=user) | Q(candidate_profile_id=profile_id) if profile_id else Q(actor=user)
    )
    return [
        {
            "action": r.action,
            "grantee_type": r.grantee_type,
            "scopes": r.scopes,
            "policy_version": r.policy_version,
            "by_me": r.actor_id == user.pk,
            "occurred_at": _iso(r.occurred_at),
        }
        for r in rows.order_by("occurred_at")
    ]


def _billing(user) -> dict:
    from payments.invoices import invoice_data
    from payments.models import Invoice, PaymentOrder
    from subscriptions.billing_api import order_data
    from subscriptions.models import Subscription
    from subscriptions.serializers import subscription_data

    return {
        "subscriptions": [
            subscription_data(s) for s in Subscription.objects.filter(user=user).order_by("created_at")
        ],
        "orders": [order_data(o) for o in PaymentOrder.objects.filter(user=user).order_by("created_at")],
        "invoices": [invoice_data(i) for i in Invoice.objects.filter(user=user).order_by("created_at")],
    }


def _moderation(user) -> dict:
    """Actions taken on the account and the member's own appeals. The internal reason, the lift
    reason and who acted or decided stay out, as they do in the app."""
    from moderation.models import Appeal, ModerationAction
    from moderation.views import own_appeal

    return {
        "moderation_actions_on_my_account": [
            {
                "id": str(a.pk),
                "action": a.action,
                "created_at": _iso(a.created_at),
                "ends_at": _iso(a.ends_at),
                "lifted_at": _iso(a.lifted_at),
            }
            for a in ModerationAction.objects.filter(target_user=user).order_by("created_at")
        ],
        "my_appeals": [
            {
                **own_appeal(a),
                "created_at": _iso(a.created_at),
                "decided_at": _iso(a.decided_at),
            }
            for a in Appeal.objects.filter(user=user).order_by("created_at")
        ],
    }


def _activity(user) -> dict:
    from moderation.models import Report
    from moderation.views import own_report
    from notifications.models import Notification
    from notifications.services import preferences_for
    from notifications.views import notification_data
    from support.models import SupportCase
    from support.views import member_case
    from verification.models import VerificationCase

    lang = user.preferred_language
    return {
        "notifications": [
            notification_data(n, lang) for n in Notification.objects.filter(user=user).order_by("created_at")
        ],
        "notification_preferences": preferences_for(user),
        "support_cases": [
            member_case(c, messages=True)
            for c in SupportCase.objects.filter(requester=user).order_by("created_at")
        ],
        "reports_i_filed": [
            own_report(r) for r in Report.objects.filter(reporter=user).order_by("created_at")
        ],
        "identity_verification": [
            {
                "document_type": c.document_type,
                "status": c.status,
                "submitted_at": _iso(c.submitted_at),
                "decided_at": _iso(c.decided_at),
                "documents_deleted_at": _iso(c.documents_purged_at),
            }
            for c in VerificationCase.objects.filter(user=user).order_by("submitted_at")
        ],
    }


def build_export(user) -> dict:
    candidate = _candidate(user)
    profile_id = candidate["profile"]["id"] if candidate else None
    return {
        "format_version": EXPORT_FORMAT_VERSION,
        "generated_at": timezone.now().isoformat(),
        "account": _account(user),
        "candidate": candidate,
        **_family_and_brokers(user, profile_id),
        "consent_history": _consents(user, profile_id),
        "billing": _billing(user),
        **_activity(user),
        **_moderation(user),
        "not_included": [
            "Messages other members sent to you",
            "Reports about you, moderation evidence, internal reasons and staff notes",
            "Identity document files",
            "Personal data of other members",
        ],
    }
