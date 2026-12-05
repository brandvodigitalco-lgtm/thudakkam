"""Admin broker management (/api/v1/admin/brokers/..., /admin/plans/...).

Every route requires a privileged role AND a session that completed authenticator MFA
(HasAdminPermission → IsPrivilegedWithMFA). Reviewers see broker business details and usage
counts, never candidate profile data, contact details or messages. Every decision is audited.
"""

from django.db.models import Count, Q
from django.http import Http404
from drf_spectacular.utils import extend_schema
from rest_framework.views import APIView

from authentication.permissions import HasAdminPermission
from brokers import services
from brokers.models import BrokerActivity, BrokerClient, BrokerProfile, BrokerReport
from brokers.serializers import (
    AdminDecisionSerializer,
    AdminReportSerializer,
    broker_profile_data,
    plan_data,
    report_data,
    subscription_data,
)
from core.audit import audit
from core.models import AuditLog
from core.pagination import paginate
from core.responses import ok
from subscriptions import services as subs

REVIEWERS = HasAdminPermission("brokers.decide")
VIEWERS = HasAdminPermission("brokers.view")
SUPPORT = HasAdminPermission("brokers.reports")
TAG = ["admin"]


def _broker(pk) -> BrokerProfile:
    bp = BrokerProfile.objects.select_related("user").filter(pk=pk).first()
    if bp is None:
        raise Http404
    return bp


def _admin_row(bp: BrokerProfile) -> dict:
    data = broker_profile_data(bp)
    data["decision_reason"] = bp.decision_reason  # admins always see the recorded reason
    data["user_id"] = str(bp.user_id)
    data["account_status"] = bp.user.status
    return data


@extend_schema(tags=TAG)
class AdminBrokerList(APIView):
    permission_classes = [VIEWERS]

    def get(self, request):
        qs = BrokerProfile.objects.select_related("user").prefetch_related("languages")
        p = request.query_params
        status = p.get("status")
        if status in BrokerProfile.Status.values:
            qs = qs.filter(status=status)
        if p.get("submitted") == "1":
            qs = qs.filter(submitted_at__isnull=False)
        if search := (p.get("search") or "").strip()[:80]:
            qs = qs.filter(Q(user__full_name__icontains=search) | Q(business_name__icontains=search))
        qs = qs.order_by("submitted_at" if status == "pending" else "-created_at")
        return paginate(request, self, qs, _admin_row)


@extend_schema(tags=TAG)
class AdminBrokerDetail(APIView):
    permission_classes = [VIEWERS]

    def get(self, request, pk):
        bp = _broker(pk)
        broker = bp.user
        plan, sub = subs.effective_plan(broker)
        audit("admin.broker.viewed", actor=request.user, actor_role="admin", target=bp, request=request)
        clients = BrokerClient.objects.filter(broker=broker).values("status").annotate(n=Count("id"))
        return ok(
            {
                **_admin_row(bp),
                "plan": plan_data(plan) if plan else None,
                "subscription": subscription_data(sub),
                "subscriptions": [
                    subscription_data(s)
                    for s in broker.subscriptions.select_related("plan", "price").order_by("-created_at")[:10]
                ],
                "usage": services.usage(broker),
                "clients_by_status": {row["status"]: row["n"] for row in clients},
                "open_reports": BrokerReport.objects.filter(
                    broker=broker, status__in=["open", "reviewing"]
                ).count(),
            }
        )


@extend_schema(tags=TAG)
class AdminBrokerDecision(APIView):
    permission_classes = [REVIEWERS]

    def post(self, request, pk):
        ser = AdminDecisionSerializer(data=request.data)
        ser.is_valid(raise_exception=True)
        bp = services.admin_decide(_broker(pk), actor=request.user, request=request, **ser.validated_data)
        return ok(_admin_row(bp))


@extend_schema(tags=TAG)
class AdminBrokerActivity(APIView):
    """Broker actions for investigation: the broker's own activity log plus audit entries.
    Candidate identity is shown only as the profile code."""

    permission_classes = [REVIEWERS]

    def get(self, request, pk):
        bp = _broker(pk)
        audit(
            "admin.broker.activity_viewed", actor=request.user, actor_role="admin", target=bp, request=request
        )
        kind = request.query_params.get("kind", "activity")
        if kind == "audit":
            qs = AuditLog.objects.filter(
                Q(actor=bp.user) | Q(target_type="brokers.brokerprofile", target_id=str(bp.pk))
            ).order_by("-occurred_at")
            return paginate(
                request,
                self,
                qs,
                lambda a: {
                    "id": str(a.pk),
                    "action": a.action,
                    "actor_role": a.actor_role,
                    "target_type": a.target_type,
                    "target_id": a.target_id,
                    "reason_text": a.reason_text,
                    "occurred_at": a.occurred_at.isoformat(),
                },
            )
        qs = (
            BrokerActivity.objects.filter(actor=bp.user)
            .select_related("candidate_profile")
            .order_by("-created_at")
        )
        return paginate(
            request,
            self,
            qs,
            lambda a: {
                "id": str(a.pk),
                "action": a.action,
                "profile_code": a.candidate_profile.profile_code,
                "details": a.details,
                "created_at": a.created_at.isoformat(),
            },
        )


@extend_schema(tags=TAG)
class AdminBrokerReportList(APIView):
    permission_classes = [SUPPORT]

    def get(self, request):
        qs = BrokerReport.objects.select_related("broker", "reporter").order_by("-created_at")
        status = request.query_params.get("status")
        if status in BrokerReport.Status.values:
            qs = qs.filter(status=status)
        if broker := request.query_params.get("broker"):
            qs = qs.filter(broker__broker_profile__pk=broker)
        return paginate(request, self, qs, report_data)


@extend_schema(tags=TAG)
class AdminBrokerReportDetail(APIView):
    permission_classes = [SUPPORT]

    def post(self, request, pk):
        report = BrokerReport.objects.select_related("broker", "reporter").filter(pk=pk).first()
        if report is None:
            raise Http404
        ser = AdminReportSerializer(data=request.data)
        ser.is_valid(raise_exception=True)
        report = services.resolve_report(
            report,
            status=ser.validated_data["status"],
            note=ser.validated_data["note"],
            actor=request.user,
            request=request,
        )
        return ok(report_data(report))
