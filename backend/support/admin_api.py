"""Support admin endpoints (/api/v1/admin/support/...). `support.view` reads cases with internal
notes; `support.manage` assigns, changes status or priority, replies and adds internal notes."""

from django.db.models import Q
from django.utils.translation import gettext_lazy as _
from drf_spectacular.utils import extend_schema
from rest_framework import serializers
from rest_framework.views import APIView

from authentication.models import PRIVILEGED_ROLES
from authentication.permissions import HasAdminPermission
from core.exceptions import AppError
from core.pagination import paginate
from core.responses import ok
from support import services
from support.models import SupportCase

VIEW = HasAdminPermission("support.view")
MANAGE = HasAdminPermission("support.manage")


def _role(user) -> str:
    return ",".join(sorted(user.role_codes.intersection(PRIVILEGED_ROLES)))


def case_row(case: SupportCase) -> dict:
    return {
        "id": str(case.pk),
        "category": case.category,
        "subject": case.subject,
        "reference": case.reference,
        "status": case.status,
        "priority": case.priority,
        "requester": {
            "id": str(case.requester_id),
            "name": case.requester.full_name,
            "roles": sorted(case.requester.role_codes - PRIVILEGED_ROLES),
        },
        "assigned_to": {"id": str(case.assigned_to_id), "name": case.assigned_to.full_name}
        if case.assigned_to_id
        else None,
        "created_at": case.created_at,
        "updated_at": case.updated_at,
        "resolved_at": case.resolved_at,
    }


def case_detail(case: SupportCase) -> dict:
    return {
        **case_row(case),
        "description": case.description,
        "requester_status": case.requester.status,
        "messages": [
            {
                "id": str(m.pk),
                "author": m.author.full_name,
                "from_staff": m.from_staff,
                "is_internal": m.is_internal,
                "body": m.body,
                "created_at": m.created_at,
            }
            for m in case.messages.select_related("author").order_by("created_at")
        ],
    }


def _get(pk) -> SupportCase:
    case = SupportCase.objects.select_related("requester", "assigned_to").filter(pk=pk).first()
    if case is None:
        raise AppError(_("Not found."), code="not_found", status_code=404)
    return case


@extend_schema(tags=["admin"])
class AdminSupportList(APIView):
    permission_classes = [VIEW]

    def get(self, request):
        p = request.query_params
        qs = SupportCase.objects.select_related("requester", "assigned_to").order_by("created_at")
        status = p.get("status", "active")
        qs = (
            qs.filter(status__in=SupportCase.OPEN_STATUSES)
            if status == "active"
            else qs.filter(status=status)
        )
        for key in ("category", "priority"):
            if value := p.get(key):
                qs = qs.filter(**{key: value})
        if p.get("assigned") == "me":
            qs = qs.filter(assigned_to=request.user)
        elif p.get("assigned") == "unassigned":
            qs = qs.filter(assigned_to__isnull=True)
        if user_id := p.get("user"):
            qs = qs.filter(requester_id=user_id)
        if search := p.get("search", "").strip():
            qs = qs.filter(Q(subject__icontains=search) | Q(reference__iexact=search))
        return paginate(request, self, qs, case_row)


@extend_schema(tags=["admin"])
class AdminSupportDetail(APIView):
    permission_classes = [VIEW]

    def get(self, request, pk):
        return ok(case_detail(_get(pk)))


class CaseUpdateSerializer(serializers.Serializer):
    status = serializers.ChoiceField(choices=SupportCase.Status.choices, required=False)
    priority = serializers.ChoiceField(choices=SupportCase.Priority.choices, required=False)
    assignee_id = serializers.UUIDField(required=False)
    assign_to_me = serializers.BooleanField(required=False, default=False)
    unassign = serializers.BooleanField(required=False, default=False)


@extend_schema(tags=["admin"])
class AdminSupportUpdate(APIView):
    permission_classes = [MANAGE]

    @extend_schema(request=CaseUpdateSerializer)
    def patch(self, request, pk):
        ser = CaseUpdateSerializer(data=request.data)
        ser.is_valid(raise_exception=True)
        d = ser.validated_data
        assignee = request.user.pk if d.get("assign_to_me") else d.get("assignee_id")
        services.update_case(
            pk,
            actor=request.user,
            actor_role=_role(request.user),
            status=d.get("status"),
            priority=d.get("priority"),
            assignee_id=assignee,
            unassign=d["unassign"],
            request=request,
        )
        return ok(case_detail(_get(pk)))


class StaffMessageSerializer(serializers.Serializer):
    body = serializers.CharField(max_length=4000)
    internal = serializers.BooleanField(required=False, default=False)


@extend_schema(tags=["admin"])
class AdminSupportMessage(APIView):
    permission_classes = [MANAGE]

    @extend_schema(request=StaffMessageSerializer)
    def post(self, request, pk):
        ser = StaffMessageSerializer(data=request.data)
        ser.is_valid(raise_exception=True)
        services.staff_message(
            pk,
            actor=request.user,
            actor_role=_role(request.user),
            request=request,
            body=ser.validated_data["body"],
            internal=ser.validated_data["internal"],
        )
        return ok(case_detail(_get(pk)), status=201)
