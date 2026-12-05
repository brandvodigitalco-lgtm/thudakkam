"""Response shapes for the guardian system. Guardian-facing data never includes the
candidate's phone number, email, credentials, verification evidence, privacy settings or
consent records; candidate-facing data never includes the guardian's credentials."""

from rest_framework import serializers

from candidates.serializers import member_card
from guardians.models import (
    CandidateGuardian,
    FamilyNote,
    GuardianInvitation,
    GuardianMatchSuggestion,
    GuardianPermission,
    ProfileChangeSuggestion,
    RelationshipType,
    Scope,
)
from matchmaking.models import InterestRequest
from matchmaking.services import relationship_level


def iso(dt):
    return dt.isoformat() if dt else None


class InvitationCreateSerializer(serializers.Serializer):
    channel = serializers.ChoiceField(GuardianInvitation.Channel.choices)
    contact = serializers.CharField(max_length=254)
    relationship_type = serializers.ChoiceField(RelationshipType.choices)
    message = serializers.CharField(max_length=300, required=False, allow_blank=True, default="")


class ResendSerializer(serializers.Serializer):
    contact = serializers.CharField(max_length=254)


class TokenSerializer(serializers.Serializer):
    token = serializers.CharField(max_length=100, required=False, allow_blank=True, default="")


class PermissionGrantSerializer(serializers.Serializer):
    scope = serializers.ChoiceField(Scope.choices)
    fields = serializers.ListField(child=serializers.CharField(max_length=30), required=False, default=list)


class PermissionsSerializer(serializers.Serializer):
    grants = PermissionGrantSerializer(many=True)


class GuardianProfileSerializer(serializers.Serializer):
    full_name = serializers.CharField(source="user.full_name", read_only=True)
    city = serializers.CharField(max_length=100, required=False, allow_blank=True)
    country = serializers.UUIDField(source="country_id", required=False, allow_null=True)
    about = serializers.CharField(max_length=500, required=False, allow_blank=True)


class SuggestionCreateSerializer(serializers.Serializer):
    area = serializers.ChoiceField(["profile", "preferences"])
    changes = serializers.DictField()
    note = serializers.CharField(max_length=300, required=False, allow_blank=True, default="")


class TargetSerializer(serializers.Serializer):
    profile_id = serializers.UUIDField()
    note = serializers.CharField(max_length=300, required=False, allow_blank=True, default="")


class NoteSerializer(serializers.Serializer):
    body = serializers.CharField(max_length=1000)
    about_profile_id = serializers.UUIDField(required=False, allow_null=True)


def invitation_for_guardian(inv: GuardianInvitation) -> dict:
    return {
        "id": str(inv.pk),
        "channel": inv.channel,
        "contact_masked": inv.contact_masked,
        "relationship_type": inv.relationship_type,
        "message": inv.message,
        "status": inv.status,
        "created_at": iso(inv.created_at),
        "expires_at": iso(inv.expires_at),
        "last_sent_at": iso(inv.last_sent_at),
        "resend_count": inv.resend_count,
        "responded_at": iso(inv.responded_at),
    }


def invitation_for_candidate(inv: GuardianInvitation) -> dict:
    return {
        "id": str(inv.pk),
        "guardian_name": inv.guardian.full_name,
        "relationship_type": inv.relationship_type,
        "message": inv.message,
        "channel": inv.channel,
        "created_at": iso(inv.created_at),
        "expires_at": iso(inv.expires_at),
    }


def permission_row(p: GuardianPermission) -> dict:
    return {
        "scope": p.scope,
        "fields": p.fields,
        "granted_at": iso(p.granted_at),
        "revoked_at": iso(p.revoked_at),
    }


def relationship_for_guardian(rel: CandidateGuardian) -> dict:
    active = rel.status == CandidateGuardian.Status.ACTIVE
    profile = rel.candidate_profile
    return {
        "id": str(rel.pk),
        "relationship_type": rel.relationship_type,
        "status": rel.status,
        "linked_at": iso(rel.linked_at),
        "ended_at": iso(rel.ended_at),
        "candidate": {"display_name": profile.display_name, "profile_code": profile.profile_code},
        "scopes": [permission_row(p) for p in rel.permissions.filter(revoked_at__isnull=True)]
        if active
        else [],
    }


def relationship_for_candidate(rel: CandidateGuardian, *, history: bool = False) -> dict:
    data = {
        "id": str(rel.pk),
        "guardian": {"full_name": rel.guardian.full_name},
        "relationship_type": rel.relationship_type,
        "status": rel.status,
        "linked_at": iso(rel.linked_at),
        "ended_at": iso(rel.ended_at),
        "scopes": [permission_row(p) for p in rel.permissions.filter(revoked_at__isnull=True)],
    }
    if history:
        data["permission_history"] = [permission_row(p) for p in rel.permissions.order_by("-granted_at")]
    return data


def change_suggestion_data(s: ProfileChangeSuggestion) -> dict:
    return {
        "id": str(s.pk),
        "relationship_id": str(s.relationship_id),
        "suggested_by": s.suggested_by.full_name,
        "area": s.area,
        "changes": s.changes,
        "note": s.note,
        "status": s.status,
        "created_at": iso(s.created_at),
        "decided_at": iso(s.decided_at),
    }


def match_suggestion_data(s: GuardianMatchSuggestion) -> dict:
    level = relationship_level(s.candidate_profile, s.suggested_profile)
    return {
        "id": str(s.pk),
        "relationship_id": str(s.relationship_id),
        "suggested_by": s.suggested_by.full_name,
        "note": s.note,
        "status": s.status,
        "profile": member_card(s.suggested_profile, level=level),
        "interest_status": s.interest.status if s.interest_id else None,
        "created_at": iso(s.created_at),
        "decided_at": iso(s.decided_at),
    }


def interest_data(i: InterestRequest, me, relations=None) -> dict:
    """`me` is the candidate profile from whose point of view the interest is shown. A list
    passes `relations` (matchmaking.services.Relations) so the level costs no extra query."""
    outgoing = i.from_profile_id == me.pk
    other = i.to_profile if outgoing else i.from_profile
    owner_id = me.owner_user_id
    return {
        "id": str(i.pk),
        "direction": "sent" if outgoing else "received",
        "status": i.status,
        "source": i.source,
        "prepared_by_family": outgoing and i.initiated_by_id != owner_id,
        "profile": member_card(
            other, level=relations.level(other) if relations else relationship_level(me, other)
        ),
        "sent_at": iso(i.sent_at),
        "responded_at": iso(i.responded_at),
        "expires_at": iso(i.expires_at),
        "created_at": iso(i.created_at),
    }


def family_note_data(n: FamilyNote) -> dict:
    return {
        "id": str(n.pk),
        "author": n.author.full_name,
        "body": n.body,
        "about_profile": (
            {
                "id": str(n.about_profile_id),
                "display_name": n.about_profile.display_name,
                "profile_code": n.about_profile.profile_code,
            }
            if n.about_profile_id
            else None
        ),
        "created_at": iso(n.created_at),
    }
