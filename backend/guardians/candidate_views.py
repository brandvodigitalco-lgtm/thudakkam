"""Candidate-side family & consent API (/api/v1/candidate/family/...).

Only the candidate who owns the profile reaches these routes (IsCandidate + ownership filter
on every lookup). Here the candidate accepts or rejects invitations, grants and revokes each
permission scope, ends links, decides on suggestions and reads what each guardian did."""

from django.http import Http404
from drf_spectacular.utils import extend_schema
from rest_framework.views import APIView

from authentication.permissions import IsCandidate
from candidates.services import get_or_create_profile
from core.pagination import paginate
from core.responses import ok
from guardians import services
from guardians.models import (
    CandidateGuardian,
    FamilyNote,
    GuardianActivity,
    GuardianMatchSuggestion,
    ProfileChangeSuggestion,
    Scope,
)
from guardians.serializers import (
    NoteSerializer,
    PermissionsSerializer,
    TokenSerializer,
    change_suggestion_data,
    family_note_data,
    invitation_for_candidate,
    iso,
    match_suggestion_data,
    relationship_for_candidate,
)

TAG = ["candidate-family"]


@extend_schema(tags=TAG)
class CandidateInvitationListView(APIView):
    permission_classes = [IsCandidate]

    def get(self, request):
        return ok([invitation_for_candidate(i) for i in services.invitations_for_candidate(request.user)])


@extend_schema(tags=TAG)
class CandidateInvitationResolveView(APIView):
    """Look up an invitation from the secret link token (shows who invited, nothing else)."""

    permission_classes = [IsCandidate]

    def post(self, request):
        ser = TokenSerializer(data=request.data)
        ser.is_valid(raise_exception=True)
        inv = services.resolve_invitation(request.user, token=ser.validated_data["token"] or "-")
        return ok(invitation_for_candidate(inv))


@extend_schema(tags=TAG)
class CandidateInvitationDecisionView(APIView):
    permission_classes = [IsCandidate]

    def post(self, request, invitation_id, decision):
        if decision not in ("accept", "reject"):
            raise Http404
        ser = TokenSerializer(data=request.data)
        ser.is_valid(raise_exception=True)
        inv = services.resolve_invitation(
            request.user, invitation_id=invitation_id, token=ser.validated_data["token"] or None
        )
        if inv.pk != invitation_id:
            raise Http404
        if decision == "accept":
            rel = services.accept_invitation(request.user, inv, request=request)
            return ok(relationship_for_candidate(rel, history=True), status=201)
        services.reject_invitation(request.user, inv, request=request)
        return ok(None)


def _own_rel(request, rel_id) -> CandidateGuardian:
    profile = get_or_create_profile(request.user)
    rel = (
        CandidateGuardian.objects.select_related("guardian", "candidate_profile")
        .filter(pk=rel_id, candidate_profile=profile)
        .first()
    )
    if rel is None:
        raise Http404
    return rel


@extend_schema(tags=TAG)
class CandidateGuardianListView(APIView):
    permission_classes = [IsCandidate]

    def get(self, request):
        profile = get_or_create_profile(request.user)
        qs = (
            CandidateGuardian.objects.filter(candidate_profile=profile)
            .select_related("guardian")
            .order_by("status", "-linked_at")
        )
        if request.query_params.get("include_ended") != "1":
            qs = qs.filter(status="active")
        return ok(
            {"scopes_available": list(Scope.values), "guardians": [relationship_for_candidate(r) for r in qs]}
        )


@extend_schema(tags=TAG)
class CandidateGuardianDetailView(APIView):
    permission_classes = [IsCandidate]

    def get(self, request, rel_id):
        return ok(relationship_for_candidate(_own_rel(request, rel_id), history=True))


@extend_schema(tags=TAG)
class CandidateGuardianPermissionsView(APIView):
    """PUT replaces this guardian's grants with exactly the list sent. Other guardians'
    grants are untouched (each relationship has its own rows)."""

    permission_classes = [IsCandidate]

    def put(self, request, rel_id):
        rel = _own_rel(request, rel_id)
        ser = PermissionsSerializer(data=request.data)
        ser.is_valid(raise_exception=True)
        grants = {g["scope"]: g.get("fields", []) for g in ser.validated_data["grants"]}
        result = services.set_permissions(request.user, rel, grants, request=request)
        rel.refresh_from_db()
        return ok({**relationship_for_candidate(rel, history=True), "changes": result})


@extend_schema(tags=TAG)
class CandidateGuardianScopeRevokeView(APIView):
    permission_classes = [IsCandidate]

    def delete(self, request, rel_id, scope):
        if scope not in Scope.values:
            raise Http404
        rel = _own_rel(request, rel_id)
        result = services.revoke_scope(request.user, rel, scope, request=request)
        return ok({**relationship_for_candidate(rel, history=True), "changes": result})


@extend_schema(tags=TAG)
class CandidateGuardianRevokeView(APIView):
    permission_classes = [IsCandidate]

    def post(self, request, rel_id):
        rel = services.end_relationship(
            request.user, _own_rel(request, rel_id), by_candidate=True, request=request
        )
        return ok(relationship_for_candidate(rel, history=True))


def activity_data(a: GuardianActivity) -> dict:
    return {
        "id": str(a.pk),
        "guardian": a.actor.full_name,
        "relationship_id": str(a.relationship_id),
        "action": a.action,
        "details": a.details,
        "created_at": iso(a.created_at),
    }


@extend_schema(tags=TAG)
class CandidateGuardianActivityView(APIView):
    permission_classes = [IsCandidate]

    def get(self, request):
        profile = get_or_create_profile(request.user)
        qs = (
            GuardianActivity.objects.filter(candidate_profile=profile)
            .select_related("actor")
            .order_by("-created_at")
        )
        if rel_id := request.query_params.get("relationship"):
            qs = qs.filter(relationship_id=rel_id)
        return paginate(request, self, qs, activity_data)


@extend_schema(tags=TAG)
class CandidateChangeSuggestionListView(APIView):
    permission_classes = [IsCandidate]

    def get(self, request):
        profile = get_or_create_profile(request.user)
        qs = ProfileChangeSuggestion.objects.filter(candidate_profile=profile).select_related("suggested_by")
        if status := request.query_params.get("status"):
            qs = qs.filter(status=status)
        return paginate(request, self, qs.order_by("-created_at"), change_suggestion_data)


@extend_schema(tags=TAG)
class CandidateChangeSuggestionDecisionView(APIView):
    permission_classes = [IsCandidate]

    def post(self, request, suggestion_id, decision):
        if decision not in ("accept", "reject"):
            raise Http404
        profile = get_or_create_profile(request.user)
        s = (
            ProfileChangeSuggestion.objects.select_related("suggested_by", "candidate_profile")
            .filter(pk=suggestion_id, candidate_profile=profile)
            .first()
        )
        if s is None:
            raise Http404
        services.decide_change_suggestion(request.user, s, accept=decision == "accept", request=request)
        return ok(change_suggestion_data(s))


@extend_schema(tags=TAG)
class CandidateMatchSuggestionListView(APIView):
    permission_classes = [IsCandidate]

    def get(self, request):
        profile = get_or_create_profile(request.user)
        qs = GuardianMatchSuggestion.objects.filter(candidate_profile=profile).select_related(
            "suggested_profile", "candidate_profile", "suggested_by", "interest"
        )
        if status := request.query_params.get("status"):
            qs = qs.filter(status=status)
        return paginate(request, self, qs.order_by("-created_at"), match_suggestion_data)


@extend_schema(tags=TAG)
class CandidateMatchSuggestionDecisionView(APIView):
    permission_classes = [IsCandidate]

    def post(self, request, suggestion_id, decision):
        if decision not in ("approve", "dismiss"):
            raise Http404
        profile = get_or_create_profile(request.user)
        s = (
            GuardianMatchSuggestion.objects.select_related(
                "candidate_profile", "suggested_profile", "suggested_by"
            )
            .filter(pk=suggestion_id, candidate_profile=profile)
            .first()
        )
        if s is None:
            raise Http404
        services.decide_match_suggestion(request.user, s, approve=decision == "approve", request=request)
        return ok(match_suggestion_data(s))


@extend_schema(tags=TAG)
class CandidateFamilyNoteView(APIView):
    permission_classes = [IsCandidate]

    def get(self, request):
        profile = get_or_create_profile(request.user)
        qs = FamilyNote.objects.filter(candidate_profile=profile).select_related("author", "about_profile")
        return paginate(request, self, qs, family_note_data)

    def post(self, request):
        profile = get_or_create_profile(request.user)
        ser = NoteSerializer(data=request.data)
        ser.is_valid(raise_exception=True)
        about = None
        if pid := ser.validated_data.get("about_profile_id"):
            from matchmaking.views import visible_target

            about = visible_target(profile, pid)
        note = services.add_family_note(
            profile, request.user, body=ser.validated_data["body"], about_profile=about
        )
        return ok(family_note_data(note), status=201)
