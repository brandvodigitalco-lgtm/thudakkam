"""Member support endpoints (/api/v1/support/cases/...). Members see only their own cases and
never internal notes or which admin handles the case."""

from django.utils.translation import gettext_lazy as _
from drf_spectacular.utils import extend_schema
from rest_framework import serializers
from rest_framework.views import APIView

from authentication.permissions import IsMember
from core.exceptions import AppError
from core.pagination import paginate
from core.responses import ok
from support import services
from support.models import SupportCase


class CaseCreateSerializer(serializers.Serializer):
    category = serializers.ChoiceField(choices=SupportCase.Category.choices)
    subject = serializers.CharField(max_length=150)
    description = serializers.CharField(max_length=4000)
    reference = serializers.CharField(max_length=100, required=False, allow_blank=True, default="")


class MessageSerializer(serializers.Serializer):
    body = serializers.CharField(max_length=4000)


def member_case(case: SupportCase, *, messages: bool = False) -> dict:
    out = {
        "id": str(case.pk),
        "category": case.category,
        "subject": case.subject,
        "reference": case.reference,
        "status": case.status,
        "created_at": case.created_at,
        "updated_at": case.updated_at,
    }
    if messages:
        out["description"] = case.description
        out["messages"] = [
            {"id": str(m.pk), "from_staff": m.from_staff, "body": m.body, "created_at": m.created_at}
            for m in case.messages.filter(is_internal=False).order_by("created_at")
        ]
    return out


def _own(request, pk) -> SupportCase:
    case = SupportCase.objects.filter(pk=pk, requester=request.user).first()
    if case is None:
        raise AppError(_("Not found."), code="not_found", status_code=404)
    return case


@extend_schema(tags=["support"])
class MemberCaseList(APIView):
    permission_classes = [IsMember]

    def get(self, request):
        qs = SupportCase.objects.filter(requester=request.user).order_by("-updated_at")
        return paginate(request, self, qs, member_case)

    @extend_schema(request=CaseCreateSerializer)
    def post(self, request):
        ser = CaseCreateSerializer(data=request.data)
        ser.is_valid(raise_exception=True)
        case = services.open_case(request.user, request=request, **ser.validated_data)
        return ok(member_case(case, messages=True), status=201)


@extend_schema(tags=["support"])
class MemberCaseDetail(APIView):
    permission_classes = [IsMember]

    def get(self, request, pk):
        return ok(member_case(_own(request, pk), messages=True))


@extend_schema(tags=["support"])
class MemberCaseMessages(APIView):
    permission_classes = [IsMember]

    @extend_schema(request=MessageSerializer)
    def post(self, request, pk):
        ser = MessageSerializer(data=request.data)
        ser.is_valid(raise_exception=True)
        services.member_reply(request.user, pk, ser.validated_data["body"], request=request)
        return ok(member_case(_own(request, pk), messages=True), status=201)


@extend_schema(tags=["support"])
class MemberCaseClose(APIView):
    permission_classes = [IsMember]

    def post(self, request, pk):
        services.member_close(request.user, pk, request=request)
        return ok(member_case(_own(request, pk), messages=True))
