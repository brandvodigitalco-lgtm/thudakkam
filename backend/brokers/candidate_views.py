"""Candidate-side broker & consent API (/api/v1/candidate/brokers/...).

Only the candidate who owns the profile reaches these routes (IsCandidate + ownership filter on
every lookup). Here the candidate accepts or declines broker invitations, grants and revokes
each permission, ends links, decides on shared suggestions, reads what each broker did and can
report a broker."""

from django.contrib.auth import get_user_model
from django.http import Http404
from django.utils.translation import gettext_lazy as _
from drf_spectacular.utils import extend_schema
from rest_framework.views import APIView

from authentication.permissions import IsCandidate
from brokers import services
from brokers.models import BrokerActivity, BrokerClient, BrokerMatchSuggestion, BrokerScope
from brokers.serializers import (
    PermissionsSerializer,
    ReportSerializer,
    TokenSerializer,
    activity_row,
    client_for_candidate,
    invitation_for_candidate,
    suggestion_for_candidate,
)
from candidates.services import get_or_create_profile
from core.pagination import paginate
from core.responses import ok

TAG = ["candidate-brokers"]


@extend_schema(tags=TAG)
class CandidateBrokerInvitationListView(APIView):
    permission_classes = [IsCandidate]

    def get(self, request):
        return ok([invitation_for_candidate(i) for i in services.invitations_for_candidate(request.user)])


@extend_schema(tags=TAG)
class CandidateBrokerInvitationResolveView(APIView):
    """Look up an invitation from the emailed/SMS link token (signed-in candidate only)."""

    permission_classes = [IsCandidate]

    def post(self, request):
        ser = TokenSerializer(data=request.data)
        ser.is_valid(raise_exception=True)
        inv = services.resolve_invitation(request.user, token=ser.validated_data["token"])
        return ok(invitation_for_candidate(inv))


@extend_schema(tags=TAG)
class CandidateBrokerInvitationDecisionView(APIView):
    permission_classes = [IsCandidate]

    def post(self, request, invitation_id, decision):
        if decision not in ("accept", "decline"):
            raise Http404
        ser = TokenSerializer(data=request.data)
        ser.is_valid(raise_exception=True)
        token = ser.validated_data["token"]
        inv = services.resolve_invitation(
            request.user, invitation_id=None if token else invitation_id, token=token or None
        )
        if str(inv.pk) != str(invitation_id):
            raise Http404
        if decision == "accept":
            client = services.accept_invitation(request.user, inv, request=request)
            return ok(
                client_for_candidate(client),
                _("The broker is linked. They have no permissions until you grant them."),
            )
        services.decline_invitation(request.user, inv, request=request)
        return ok({"id": str(inv.pk), "status": inv.status})


def _own_client(request, client_id) -> BrokerClient:
    profile = get_or_create_profile(request.user)
    client = (
        BrokerClient.objects.filter(pk=client_id, candidate_profile=profile).select_related("broker").first()
    )
    if client is None:
        raise Http404
    return client


@extend_schema(tags=TAG)
class CandidateBrokerListView(APIView):
    permission_classes = [IsCandidate]

    def get(self, request):
        profile = get_or_create_profile(request.user)
        qs = (
            BrokerClient.objects.filter(candidate_profile=profile)
            .select_related("broker", "broker__broker_profile")
            .order_by("-linked_at")
        )
        return ok([client_for_candidate(c) for c in qs])


@extend_schema(tags=TAG)
class CandidateBrokerPermissionsView(APIView):
    """PUT replaces this broker's grants with exactly the list sent."""

    permission_classes = [IsCandidate]

    def put(self, request, client_id):
        client = _own_client(request, client_id)
        ser = PermissionsSerializer(data=request.data)
        ser.is_valid(raise_exception=True)
        grants = {g["scope"]: g.get("fields", []) for g in ser.validated_data["grants"]}
        result = services.set_permissions(request.user, client, grants, request=request)
        return ok({**client_for_candidate(client), "changes": result})


@extend_schema(tags=TAG)
class CandidateBrokerScopeRevokeView(APIView):
    permission_classes = [IsCandidate]

    def delete(self, request, client_id, scope):
        if scope not in BrokerScope.values:
            raise Http404
        client = _own_client(request, client_id)
        result = services.revoke_scope(request.user, client, scope, request=request)
        return ok({**client_for_candidate(client), "changes": result})


@extend_schema(tags=TAG)
class CandidateBrokerRevokeView(APIView):
    permission_classes = [IsCandidate]

    def post(self, request, client_id):
        client = services.end_relationship(
            request.user, _own_client(request, client_id), by_candidate=True, request=request
        )
        return ok(client_for_candidate(client), _("The broker no longer has access to your profile."))


@extend_schema(tags=TAG)
class CandidateBrokerActivityView(APIView):
    permission_classes = [IsCandidate]

    def get(self, request):
        profile = get_or_create_profile(request.user)
        qs = (
            BrokerActivity.objects.filter(candidate_profile=profile)
            .select_related("actor")
            .order_by("-created_at")
        )
        return paginate(request, self, qs, activity_row)


@extend_schema(tags=TAG)
class CandidateBrokerSuggestionListView(APIView):
    """Suggestions a broker shared with the candidate. Saved-but-unshared ones stay private
    to the broker until shared."""

    permission_classes = [IsCandidate]

    def get(self, request):
        profile = get_or_create_profile(request.user)
        qs = (
            BrokerMatchSuggestion.objects.filter(
                candidate_profile=profile, status__in=["shared", "approved", "dismissed", "unavailable"]
            )
            .select_related("broker", "suggested_profile")
            .order_by("-shared_at")
        )
        return paginate(request, self, qs, suggestion_for_candidate)


@extend_schema(tags=TAG)
class CandidateBrokerSuggestionDecisionView(APIView):
    permission_classes = [IsCandidate]

    def post(self, request, suggestion_id, decision):
        if decision not in ("approve", "dismiss"):
            raise Http404
        profile = get_or_create_profile(request.user)
        s = BrokerMatchSuggestion.objects.filter(pk=suggestion_id, candidate_profile=profile).first()
        if s is None or s.status == BrokerMatchSuggestion.Status.SAVED:
            raise Http404
        s = services.decide_suggestion(request.user, s, approve=decision == "approve", request=request)
        return ok(suggestion_for_candidate(s))


@extend_schema(tags=TAG)
class CandidateBrokerReportView(APIView):
    permission_classes = [IsCandidate]

    def post(self, request, broker_id):
        broker = get_user_model().objects.filter(pk=broker_id, user_roles__role__code="broker_owner").first()
        if broker is None:
            raise Http404
        ser = ReportSerializer(data=request.data)
        ser.is_valid(raise_exception=True)
        report = services.report_broker(request.user, broker, request=request, **ser.validated_data)
        return ok(
            {"id": str(report.pk), "status": report.status},
            _("Thank you. Our team will review this."),
            status=201,
        )
