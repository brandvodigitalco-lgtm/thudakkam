"""Member reporting endpoints (/api/v1/reports/). The reporter sees their own reports' status
only — never moderator notes or actions taken against the other member."""

from django.utils.translation import gettext_lazy as _
from drf_spectacular.utils import extend_schema
from rest_framework import serializers
from rest_framework.permissions import AllowAny
from rest_framework.throttling import ScopedRateThrottle
from rest_framework.views import APIView

from authentication.permissions import IsMember
from core.pagination import paginate
from core.responses import ok
from moderation import appeal_links, appeals, services
from moderation.models import Appeal, Report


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


# ------------------------------------------------------------------ restrictions and appeals


def own_appeal(appeal: Appeal) -> dict:
    """The appellant's view: status and the decision reason, never who decided."""
    return {
        "id": str(appeal.pk),
        "kind": appeal.kind,
        "moderation_action_id": str(appeal.moderation_action_id) if appeal.moderation_action_id else None,
        "status": appeal.status,
        "statement": appeal.statement,
        "decision_reason": appeal.decision_reason if appeal.status != Appeal.Status.OPEN else "",
        "created_at": appeal.created_at,
        "decided_at": appeal.decided_at,
    }


@extend_schema(tags=["reports"])
class OwnRestrictionsView(APIView):
    """Moderation actions currently in force on the member's own account (without the internal
    reason), and whether each can still be appealed."""

    permission_classes = [IsMember]

    def get(self, request):
        appealed = set(
            Appeal.objects.filter(user=request.user, moderation_action__isnull=False).values_list(
                "moderation_action_id", flat=True
            )
        )
        rows = []
        for action in appeals.appealable_actions(request.user).order_by("-created_at"):
            rows.append(
                {
                    "id": str(action.pk),
                    "action": action.action,
                    "created_at": action.created_at,
                    "ends_at": action.ends_at,
                    "appealed": action.pk in appealed,
                    "can_appeal": action.pk not in appealed and appeals._window_open(action.created_at),
                }
            )
        return ok(rows)


class AppealCreateSerializer(serializers.Serializer):
    kind = serializers.ChoiceField(choices=Appeal.Kind.choices)
    moderation_action_id = serializers.UUIDField(required=False, allow_null=True)
    statement = serializers.CharField(max_length=2000)

    def validate(self, attrs):
        if attrs["kind"] == Appeal.Kind.MODERATION_ACTION and not attrs.get("moderation_action_id"):
            raise serializers.ValidationError({"moderation_action_id": [_("Choose the decision to appeal.")]})
        return attrs


@extend_schema(tags=["reports"])
class OwnAppealsView(APIView):
    permission_classes = [IsMember]

    def get(self, request):
        return paginate(
            request, self, Appeal.objects.filter(user=request.user).order_by("-created_at"), own_appeal
        )

    @extend_schema(request=AppealCreateSerializer)
    def post(self, request):
        ser = AppealCreateSerializer(data=request.data)
        ser.is_valid(raise_exception=True)
        appeal = appeals.submit(request.user, request=request, **ser.validated_data)
        return ok(
            own_appeal(appeal), _("Your appeal was received. We will tell you the outcome."), status=201
        )


# ------------------------------------------------------------------ appeal links (suspended members)


class AppealLinkCheckSerializer(serializers.Serializer):
    token = serializers.CharField(max_length=1000)


class AppealLinkSubmitSerializer(AppealLinkCheckSerializer):
    statement = serializers.CharField(max_length=2000)


class _AppealLinkBase(APIView):
    """Public: a suspended member cannot sign in. The signed token from the suspension notice is
    the only credential, and it reaches only its own suspension (moderation/appeal_links.py).
    POST only, so the token never sits in a URL query string or an access log."""

    permission_classes = [AllowAny]
    authentication_classes: list = []
    throttle_classes = [ScopedRateThrottle]
    throttle_scope = "auth"


@extend_schema(tags=["reports"])
class AppealLinkCheckView(_AppealLinkBase):
    @extend_schema(request=AppealLinkCheckSerializer)
    def post(self, request):
        ser = AppealLinkCheckSerializer(data=request.data)
        ser.is_valid(raise_exception=True)
        return ok(appeal_links.describe(appeal_links.action_for(ser.validated_data["token"])))


@extend_schema(tags=["reports"])
class AppealLinkSubmitView(_AppealLinkBase):
    @extend_schema(request=AppealLinkSubmitSerializer)
    def post(self, request):
        ser = AppealLinkSubmitSerializer(data=request.data)
        ser.is_valid(raise_exception=True)
        appeal = appeal_links.submit(
            ser.validated_data["token"], ser.validated_data["statement"], request=request
        )
        return ok(
            own_appeal(appeal), _("Your appeal was received. We will tell you the outcome."), status=201
        )
