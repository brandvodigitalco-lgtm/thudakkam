"""Verification admin endpoints (/api/v1/admin/verification/...).

* `verification.review`: the queue and case details (the data needed to compare the document
  with the account: name, date of birth, document type, earlier decisions).
* `verification.documents`: opening document images — and only for the reviewer the case is
  assigned to. Images are streamed through the API (no storage URL is ever returned),
  `Cache-Control: no-store`, and every opening is audited.
"""

from django.db.models import Q
from django.http import HttpResponse
from django.utils.translation import gettext_lazy as _
from drf_spectacular.utils import extend_schema
from rest_framework import serializers
from rest_framework.views import APIView

from authentication.admin_permissions import admin_permissions_for
from authentication.models import PRIVILEGED_ROLES
from authentication.permissions import HasAdminPermission
from candidates.models import CandidateProfile
from core.exceptions import AppError
from core.pagination import paginate
from core.responses import ok
from verification import services
from verification.models import VerificationCase

REVIEW = HasAdminPermission("verification.review")
DOCUMENTS = HasAdminPermission("verification.documents")


def _role(user) -> str:
    return ",".join(sorted(user.role_codes.intersection(PRIVILEGED_ROLES)))


def _case_row(case: VerificationCase) -> dict:
    profile = CandidateProfile.objects.filter(owner_user_id=case.user_id).only("profile_code").first()
    return {
        "id": str(case.pk),
        "profile_code": profile.profile_code if profile else None,
        "document_type": case.document_type,
        "status": case.status,
        "submitted_at": case.submitted_at,
        "assigned_to": {"id": str(case.assigned_to_id), "name": case.assigned_to.full_name}
        if case.assigned_to_id
        else None,
        "decided_at": case.decided_at,
        "version": case.version,
    }


def _case_detail(case: VerificationCase, viewer) -> dict:
    profile = CandidateProfile.objects.filter(owner_user_id=case.user_id).first()
    can_open = (
        "verification.documents" in admin_permissions_for(viewer)
        and case.assigned_to_id == viewer.pk
        and case.status == VerificationCase.Status.PENDING
        and not case.documents_purged_at
    )
    earlier = (
        VerificationCase.objects.filter(user_id=case.user_id).exclude(pk=case.pk).order_by("-submitted_at")
    )
    return {
        **_case_row(case),
        "decision_reason": case.decision_reason,
        "decided_by": case.decided_by.full_name if case.decided_by_id else None,
        # Only what is needed to compare with the document.
        "applicant": {
            "full_name": case.user.full_name,
            "date_of_birth": profile.date_of_birth if profile else None,
            "profile_status": profile.status if profile else None,
        },
        "documents": [
            {"id": str(d.pk), "side": d.side, "content_type": d.content_type, "size_bytes": d.size_bytes}
            for d in case.documents.order_by("side")
        ]
        if can_open
        else [],
        "document_count": case.documents.count(),
        "can_open_documents": can_open,
        "documents_purged": bool(case.documents_purged_at),
        "history": [
            {
                "status": c.status,
                "document_type": c.document_type,
                "submitted_at": c.submitted_at,
                "decided_at": c.decided_at,
                "reason": c.decision_reason,
            }
            for c in earlier[:10]
        ],
    }


def _get(pk) -> VerificationCase:
    case = VerificationCase.objects.select_related("user", "assigned_to", "decided_by").filter(pk=pk).first()
    if case is None:
        raise AppError(_("Not found."), code="not_found", status_code=404)
    return case


@extend_schema(tags=["admin"])
class AdminVerificationList(APIView):
    permission_classes = [REVIEW]

    def get(self, request):
        p = request.query_params
        qs = VerificationCase.objects.select_related("assigned_to").order_by("submitted_at")
        qs = qs.filter(status=p.get("status", VerificationCase.Status.PENDING))
        assigned = p.get("assigned")
        if assigned == "me":
            qs = qs.filter(assigned_to=request.user)
        elif assigned == "unassigned":
            qs = qs.filter(assigned_to__isnull=True)
        if doc_type := p.get("document_type"):
            qs = qs.filter(document_type=doc_type)
        if search := p.get("search", "").strip():
            codes = CandidateProfile.objects.filter(profile_code__iexact=search).values("owner_user_id")
            qs = qs.filter(Q(user_id__in=codes))
        return paginate(request, self, qs, _case_row)


@extend_schema(tags=["admin"])
class AdminVerificationDetail(APIView):
    permission_classes = [REVIEW]

    def get(self, request, pk):
        return ok(_case_detail(_get(pk), request.user))


class AssignSerializer(serializers.Serializer):
    release = serializers.BooleanField(required=False, default=False)


@extend_schema(tags=["admin"])
class AdminVerificationAssign(APIView):
    permission_classes = [REVIEW]

    @extend_schema(request=AssignSerializer)
    def post(self, request, pk):
        ser = AssignSerializer(data=request.data)
        ser.is_valid(raise_exception=True)
        services.assign(
            pk,
            actor=request.user,
            actor_role=_role(request.user),
            release=ser.validated_data["release"],
            request=request,
        )
        return ok(_case_detail(_get(pk), request.user))


class DecisionSerializer(serializers.Serializer):
    decision = serializers.ChoiceField(choices=list(services.DECISIONS))
    reason = serializers.CharField(max_length=500, required=False, allow_blank=True, default="")
    version = serializers.IntegerField(required=False, min_value=1)


@extend_schema(tags=["admin"])
class AdminVerificationDecision(APIView):
    permission_classes = [REVIEW]

    @extend_schema(request=DecisionSerializer)
    def post(self, request, pk):
        ser = DecisionSerializer(data=request.data)
        ser.is_valid(raise_exception=True)
        services.decide(
            pk, actor=request.user, actor_role=_role(request.user), request=request, **ser.validated_data
        )
        return ok(_case_detail(_get(pk), request.user))


@extend_schema(tags=["admin"])
class AdminVerificationDocument(APIView):
    permission_classes = [DOCUMENTS]

    def get(self, request, pk, document_id):
        data, content_type = services.read_document(
            _get(pk), document_id, actor=request.user, actor_role=_role(request.user), request=request
        )
        response = HttpResponse(data, content_type=content_type)
        response["Cache-Control"] = "private, no-store"
        response["X-Content-Type-Options"] = "nosniff"
        response["Content-Disposition"] = "inline"
        return response
