"""Candidate identity verification endpoints (/api/v1/candidate/verification/...)."""

from drf_spectacular.utils import extend_schema
from rest_framework.parsers import FormParser, JSONParser, MultiPartParser
from rest_framework.views import APIView

from authentication.permissions import IsCandidate
from core.responses import ok
from verification import services


@extend_schema(tags=["candidate"])
class CandidateVerificationView(APIView):
    """Only the candidate themselves: guardians and brokers have no route here."""

    permission_classes = [IsCandidate]
    parser_classes = [MultiPartParser, FormParser, JSONParser]

    def get(self, request):
        return ok(services.status_for(request.user))

    def post(self, request):
        services.submit_case(
            request.user,
            document_type=str(request.data.get("document_type", ""))[:30],
            front=request.FILES.get("front"),
            back=request.FILES.get("back"),
            request=request,
        )
        return ok(services.status_for(request.user), status=201)


@extend_schema(tags=["candidate"])
class CandidateVerificationWithdrawView(APIView):
    permission_classes = [IsCandidate]

    def post(self, request, case_id):
        services.withdraw_case(request.user, case_id, request=request)
        return ok(services.status_for(request.user))
