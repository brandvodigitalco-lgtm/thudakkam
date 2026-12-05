"""Admin broker management (/api/v1/admin/brokers/..., /admin/plans/...).

Every route requires a privileged role AND a session that completed authenticator MFA
(HasAdminRole → IsPrivilegedWithMFA). Reviewers see broker business details and usage
counts, never candidate profile data, contact details or messages. Every decision is audited.
"""

from django.db import IntegrityError, transaction
from django.db.models import Count, Q
from django.http import Http404
from django.utils.translation import gettext_lazy as _
from drf_spectacular.utils import extend_schema
from rest_framework.views import APIView

from authentication.permissions import HasAdminRole
from brokers import services
from brokers.models import BrokerActivity, BrokerClient, BrokerProfile, BrokerReport
from brokers.serializers import (
    AdminDecisionSerializer,
    AdminReportSerializer,
    PlanCreateSerializer,
    PlanWriteSerializer,
    PriceWriteSerializer,
    broker_profile_data,
    plan_data,
    report_data,
    subscription_data,
)
from core.audit import audit
from core.exceptions import AppError, Conflict
from core.models import AuditLog
from core.pagination import paginate
from core.responses import ok
from subscriptions import services as subs
from subscriptions.models import Plan, PlanPrice

REVIEWERS = HasAdminRole("verification_officer", "support_admin")
VIEWERS = HasAdminRole("verification_officer", "support_admin", "finance_admin")
FINANCE = HasAdminRole("finance_admin")
SUPPORT = HasAdminRole("support_admin")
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


# ------------------------------------------------------------------ plans


def _plan(pk) -> Plan:
    plan = Plan.objects.filter(pk=pk).first()
    if plan is None:
        raise Http404
    return plan


def _check_activation(plan: Plan):
    if plan.is_active and not plan.is_free and not plan.prices.filter(is_active=True).exists():
        raise AppError(_("Add an active price before activating a paid plan."), code="price_required")


@extend_schema(tags=TAG)
class AdminPlanList(APIView):
    permission_classes = [FINANCE]

    def get(self, request):
        qs = Plan.objects.prefetch_related("prices")
        if audience := request.query_params.get("audience"):
            qs = qs.filter(audience=audience)
        return ok([plan_data(p, all_prices=True) for p in qs])

    def post(self, request):
        ser = PlanCreateSerializer(data=request.data)
        ser.is_valid(raise_exception=True)
        data = {**ser.validated_data, "audience": Plan.Audience.BROKER}
        plan = Plan(**data)
        if plan.is_active and not plan.is_free:  # a new paid plan has no price yet
            raise AppError(_("Add an active price before activating a paid plan."), code="price_required")
        try:
            with transaction.atomic():
                plan.save()
                audit(
                    "admin.plan.created",
                    actor=request.user,
                    actor_role="admin",
                    target=plan,
                    after=_plan_audit(plan),
                    request=request,
                )
        except IntegrityError as exc:
            raise Conflict(
                _("A plan with this code already exists, or another free plan is active."),
                code="plan_conflict",
            ) from exc
        return ok(plan_data(plan, all_prices=True), status=201)


def _plan_audit(plan: Plan) -> dict:
    return {
        k: getattr(plan, k)
        for k in ("code", "is_active", "is_free", "max_clients", "daily_profile_views", "monthly_suggestions")
    }


@extend_schema(tags=TAG)
class AdminPlanDetail(APIView):
    permission_classes = [FINANCE]

    def patch(self, request, pk):
        plan = _plan(pk)
        ser = PlanWriteSerializer(data=request.data, partial=True)
        ser.is_valid(raise_exception=True)
        before = _plan_audit(plan)
        for key, value in ser.validated_data.items():
            setattr(plan, key, value)
        _check_activation(plan)
        try:
            with transaction.atomic():
                plan.save()
                audit(
                    "admin.plan.updated",
                    actor=request.user,
                    actor_role="admin",
                    target=plan,
                    before=before,
                    after=_plan_audit(plan),
                    request=request,
                )
        except IntegrityError as exc:
            raise Conflict(_("Only one free plan can be active."), code="plan_conflict") from exc
        return ok(plan_data(plan, all_prices=True))


@extend_schema(tags=TAG)
class AdminPlanPriceList(APIView):
    """Adding a price for an existing period/market deactivates the previous one (prices are
    never edited in place, so past orders keep the price they were charged)."""

    permission_classes = [FINANCE]

    def post(self, request, pk):
        plan = _plan(pk)
        if plan.is_free:
            raise AppError(_("A free plan has no price."), code="free_plan")
        ser = PriceWriteSerializer(data=request.data)
        ser.is_valid(raise_exception=True)
        v = ser.validated_data
        with transaction.atomic():
            if v["is_active"]:
                plan.prices.filter(
                    period_months=v["period_months"],
                    currency=v["currency"],
                    market=v["market"],
                    is_active=True,
                ).update(is_active=False)
            price = PlanPrice.objects.create(plan=plan, **v)
            audit(
                "admin.plan.price_added",
                actor=request.user,
                actor_role="admin",
                target=price,
                after={
                    "plan": plan.code,
                    "amount": str(price.amount),
                    "currency": price.currency,
                    "period_months": price.period_months,
                    "market": price.market,
                },
                request=request,
            )
        return ok(plan_data(plan, all_prices=True), status=201)


@extend_schema(tags=TAG)
class AdminPlanPriceDeactivate(APIView):
    permission_classes = [FINANCE]

    def post(self, request, pk, price_id):
        plan = _plan(pk)
        price = plan.prices.filter(pk=price_id).first()
        if price is None:
            raise Http404
        with transaction.atomic():
            price.is_active = False
            price.save(update_fields=["is_active", "updated_at"])
            if plan.is_active and not plan.is_free and not plan.prices.filter(is_active=True).exists():
                plan.is_active = False
                plan.save(update_fields=["is_active", "updated_at"])
            audit(
                "admin.plan.price_deactivated",
                actor=request.user,
                actor_role="admin",
                target=price,
                request=request,
            )
        return ok(plan_data(plan, all_prices=True))
