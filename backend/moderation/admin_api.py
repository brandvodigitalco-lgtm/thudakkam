"""Moderation admin endpoints (/api/v1/admin/reports/, /api/v1/admin/moderation/...).

`reports.review` sees the queue and case details; `moderation.act` warns, restricts, suspends and
lifts actions. Contact details of reporters and reported members are never included, and there is
no access to private conversations.
"""

from django.db.models import Count, Q
from django.utils import timezone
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
from moderation import appeals, services
from moderation.models import Appeal, ModerationAction, Report

REVIEW = HasAdminPermission("reports.review")
ACT = HasAdminPermission("moderation.act")
REVIEW_OR_ACT = HasAdminPermission("reports.review", "moderation.act")


def _role(user) -> str:
    return ",".join(sorted(user.role_codes.intersection(PRIVILEGED_ROLES)))


def _person(user) -> dict:
    profile = CandidateProfile.objects.filter(owner_user=user).only("profile_code").first()
    return {
        "id": str(user.pk),
        "name": user.full_name,
        "status": user.status,
        "roles": sorted(user.role_codes - PRIVILEGED_ROLES),
        "profile_code": profile.profile_code if profile else None,
    }


def report_row(report: Report) -> dict:
    return {
        "id": str(report.pk),
        "category": report.category,
        "target_kind": report.target_kind,
        "target": {"id": str(report.target_user_id), "name": report.target_user.full_name},
        "status": report.status,
        "assigned_to": report.assigned_to.full_name if report.assigned_to_id else None,
        "created_at": report.created_at,
    }


def action_row(action: ModerationAction) -> dict:
    return {
        "id": str(action.pk),
        "user_id": str(action.target_user_id),
        "action": action.action,
        "reason": action.reason,
        "report_id": str(action.report_id) if action.report_id else None,
        "created_by": action.created_by.full_name,
        "created_at": action.created_at,
        "ends_at": action.ends_at,
        "lifted_at": action.lifted_at,
        "lift_reason": action.lift_reason,
        "active": action.lifted_at is None
        and action.action in ModerationAction.LIFTABLE
        and (action.ends_at is None or action.ends_at > timezone.now()),
    }


def _report_detail(report: Report) -> dict:
    against = dict(
        Report.objects.filter(target_user=report.target_user)
        .exclude(pk=report.pk)
        .values_list("status")
        .annotate(n=Count("id"))
        .values_list("status", "n")
    )
    return {
        **report_row(report),
        "description": report.description,
        "content_ref": report.content_ref,
        "profile_code": report.target_profile.profile_code if report.target_profile_id else None,
        "reporter": {
            **_person(report.reporter),
            "dismissed_in_bad_faith": Report.objects.filter(reporter=report.reporter, malicious=True).count(),
        },
        "target": _person(report.target_user),
        "resolution_note": report.resolution_note,
        "resolved_by": report.resolved_by.full_name if report.resolved_by_id else None,
        "resolved_at": report.resolved_at,
        "malicious": report.malicious,
        "other_reports_against_target": against,
        "actions_on_target": [
            action_row(a)
            for a in ModerationAction.objects.filter(target_user=report.target_user)
            .select_related("created_by")
            .order_by("-created_at")[:20]
        ],
    }


def _get(pk) -> Report:
    report = (
        Report.objects.select_related(
            "reporter", "target_user", "target_profile", "assigned_to", "resolved_by"
        )
        .filter(pk=pk)
        .first()
    )
    if report is None:
        raise AppError(_("Not found."), code="not_found", status_code=404)
    return report


@extend_schema(tags=["admin"])
class AdminReportList(APIView):
    permission_classes = [REVIEW]

    def get(self, request):
        p = request.query_params
        qs = Report.objects.select_related("target_user", "assigned_to").order_by("created_at")
        status = p.get("status", "active")
        qs = qs.filter(status__in=Report.OPEN_STATUSES) if status == "active" else qs.filter(status=status)
        if category := p.get("category"):
            qs = qs.filter(category=category)
        if kind := p.get("target_kind"):
            qs = qs.filter(target_kind=kind)
        if p.get("assigned") == "me":
            qs = qs.filter(assigned_to=request.user)
        elif p.get("assigned") == "unassigned":
            qs = qs.filter(assigned_to__isnull=True)
        if user_id := p.get("user"):
            qs = qs.filter(Q(target_user_id=user_id) | Q(reporter_id=user_id))
        if search := p.get("search", "").strip():
            qs = qs.filter(target_profile__profile_code__iexact=search)
        return paginate(request, self, qs, report_row)


@extend_schema(tags=["admin"])
class AdminReportDetail(APIView):
    permission_classes = [REVIEW]

    def get(self, request, pk):
        return ok(_report_detail(_get(pk)))


@extend_schema(tags=["admin"])
class AdminReportTake(APIView):
    permission_classes = [REVIEW]

    def post(self, request, pk):
        services.take_report(pk, actor=request.user, actor_role=_role(request.user), request=request)
        return ok(_report_detail(_get(pk)))


class CloseSerializer(serializers.Serializer):
    outcome = serializers.ChoiceField(choices=["resolved", "dismissed"])
    note = serializers.CharField(max_length=1000, allow_blank=True)
    malicious = serializers.BooleanField(required=False, default=False)


@extend_schema(tags=["admin"])
class AdminReportClose(APIView):
    permission_classes = [REVIEW]

    @extend_schema(request=CloseSerializer)
    def post(self, request, pk):
        ser = CloseSerializer(data=request.data)
        ser.is_valid(raise_exception=True)
        services.close_report(
            pk, actor=request.user, actor_role=_role(request.user), request=request, **ser.validated_data
        )
        return ok(_report_detail(_get(pk)))


class ActionSerializer(serializers.Serializer):
    user_id = serializers.UUIDField()
    action = serializers.ChoiceField(choices=ModerationAction.Action.choices)
    reason = serializers.CharField(max_length=1000, allow_blank=True)
    days = serializers.IntegerField(required=False, allow_null=True, min_value=1)
    report_id = serializers.UUIDField(required=False, allow_null=True)


@extend_schema(tags=["admin"])
class AdminModerationActions(APIView):
    def get_permissions(self):
        return [(REVIEW_OR_ACT if self.request.method == "GET" else ACT)()]

    permission_classes = [ACT]  # declared for the route audit; GET also allows reports.review

    def get(self, request):
        qs = ModerationAction.objects.select_related("created_by").order_by("-created_at")
        if user_id := request.query_params.get("user"):
            qs = qs.filter(target_user_id=user_id)
        return paginate(request, self, qs, action_row)

    @extend_schema(request=ActionSerializer)
    def post(self, request):
        ser = ActionSerializer(data=request.data)
        ser.is_valid(raise_exception=True)
        data = ser.validated_data
        record = services.take_action(
            target_id=data["user_id"],
            action=data["action"],
            reason=data["reason"],
            days=data.get("days"),
            report_id=data.get("report_id"),
            actor=request.user,
            actor_role=_role(request.user),
            request=request,
        )
        record = ModerationAction.objects.select_related("created_by").get(pk=record.pk)
        return ok(action_row(record), status=201)


class LiftSerializer(serializers.Serializer):
    reason = serializers.CharField(max_length=1000, allow_blank=True)


@extend_schema(tags=["admin"])
class AdminModerationActionLift(APIView):
    permission_classes = [ACT]

    @extend_schema(request=LiftSerializer)
    def post(self, request, pk):
        ser = LiftSerializer(data=request.data)
        ser.is_valid(raise_exception=True)
        record = services.lift_action(
            pk,
            reason=ser.validated_data["reason"],
            actor=request.user,
            actor_role=_role(request.user),
            request=request,
        )
        record = ModerationAction.objects.select_related("created_by").get(pk=record.pk)
        return ok(action_row(record))


# ------------------------------------------------------------------ appeals

APPEALS = HasAdminPermission("moderation.act", "profiles.review")


def _appeal_kinds(user) -> list[str]:
    perms = admin_permissions_for(user)
    return [kind for kind, perm in appeals.PERMISSION_FOR_KIND.items() if perm in perms]


def appeal_row(appeal: Appeal) -> dict:
    action = appeal.moderation_action
    return {
        "id": str(appeal.pk),
        "kind": appeal.kind,
        "status": appeal.status,
        "member": _person(appeal.user),
        "profile_code": appeal.profile.profile_code if appeal.profile_id else None,
        "moderation_action": action_row(action) if action else None,
        "statement": appeal.statement,
        "decided_by": _person(appeal.decided_by) if appeal.decided_by_id else None,
        "decision_reason": appeal.decision_reason,
        "created_at": appeal.created_at,
        "decided_at": appeal.decided_at,
    }


def _appeals_for(user):
    return Appeal.objects.filter(kind__in=_appeal_kinds(user)).select_related(
        "user", "profile", "decided_by", "moderation_action__created_by", "moderation_action__target_user"
    )


@extend_schema(tags=["admin"])
class AdminAppealList(APIView):
    """Moderators see appeals against moderation actions; profile reviewers see appeals against
    profile rejections. Oldest open first."""

    permission_classes = [APPEALS]

    def get(self, request):
        qs = _appeals_for(request.user)
        status = request.query_params.get("status", "open")
        if status in Appeal.Status.values:
            qs = qs.filter(status=status)
        return paginate(request, self, qs.order_by("created_at"), appeal_row)


@extend_schema(tags=["admin"])
class AdminAppealDetail(APIView):
    permission_classes = [APPEALS]

    def get(self, request, pk):
        appeal = _appeals_for(request.user).filter(pk=pk).first()
        if appeal is None:
            raise AppError(_("Not found."), code="not_found", status_code=404)
        return ok(appeal_row(appeal))


class AppealDecisionSerializer(serializers.Serializer):
    decision = serializers.ChoiceField(choices=[("uphold", "uphold"), ("overturn", "overturn")])
    reason = serializers.CharField(max_length=1000, allow_blank=True)


@extend_schema(tags=["admin"])
class AdminAppealDecision(APIView):
    permission_classes = [APPEALS]

    @extend_schema(request=AppealDecisionSerializer)
    def post(self, request, pk):
        if not _appeals_for(request.user).filter(pk=pk).exists():
            raise AppError(_("Not found."), code="not_found", status_code=404)
        ser = AppealDecisionSerializer(data=request.data)
        ser.is_valid(raise_exception=True)
        appeal = appeals.decide(
            pk,
            decision=ser.validated_data["decision"],
            reason=ser.validated_data["reason"],
            actor=request.user,
            actor_role=_role(request.user),
            request=request,
        )
        return ok(appeal_row(_appeals_for(request.user).get(pk=appeal.pk)))
