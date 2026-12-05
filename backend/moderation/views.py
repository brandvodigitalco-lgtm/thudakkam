"""Member reporting endpoints (/api/v1/reports/). The reporter sees their own reports' status
only — never moderator notes or actions taken against the other member."""

from django.utils.translation import gettext_lazy as _
from drf_spectacular.utils import extend_schema
from rest_framework import serializers
from rest_framework.views import APIView

from authentication.permissions import IsMember
from core.pagination import paginate
from core.responses import ok
from moderation import services
from moderation.models import Report


class ReportCreateSerializer(serializers.Serializer):
    category = serializers.ChoiceField(choices=Report.Category.choices)
    description = serializers.CharField(max_length=2000)
    profile_id = serializers.UUIDField(required=False)
    user_id = serializers.UUIDField(required=False)
    content_ref = serializers.CharField(max_length=100, required=False, allow_blank=True, default="")

    def validate(self, attrs):
        if bool(attrs.get("profile_id")) == bool(attrs.get("user_id")):
            raise serializers.ValidationError({"profile_id": [_("Give either a profile or an account.")]})
        return attrs


def own_report(report: Report) -> dict:
    return {
        "id": str(report.pk),
        "category": report.category,
        "target_kind": report.target_kind,
        "profile_code": report.target_profile.profile_code if report.target_profile_id else None,
        "status": report.status,
        "created_at": report.created_at,
        "closed_at": report.resolved_at,
    }


@extend_schema(tags=["reports"])
class MemberReportView(APIView):
    permission_classes = [IsMember]

    def get(self, request):
        qs = (
            Report.objects.filter(reporter=request.user)
            .select_related("target_profile")
            .order_by("-created_at")
        )
        return paginate(request, self, qs, own_report)

    @extend_schema(request=ReportCreateSerializer)
    def post(self, request):
        ser = ReportCreateSerializer(data=request.data)
        ser.is_valid(raise_exception=True)
        report = services.create_report(request.user, request=request, **ser.validated_data)

        return ok(own_report(report), _("Thank you. Our team will review your report."), status=201)
