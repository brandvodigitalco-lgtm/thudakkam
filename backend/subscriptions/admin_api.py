"""Admin plan and subscription management (/api/v1/admin/plans/..., /admin/subscriptions/...).

Privileged role + authenticator MFA on every route (HasAdminPermission). Plans for both
audiences are configured here (moved from brokers.admin_api in Phase 6 — one system). Prices are
never edited in place, so past orders keep the price they were charged. Manual subscription
adjustments need `subscriptions.adjust` and a written reason, and are audited.
"""

import uuid

from django.db import IntegrityError, transaction
from django.db.models import Q
from django.http import Http404
from django.utils.translation import gettext_lazy as _
from drf_spectacular.utils import extend_schema
from rest_framework import serializers
from rest_framework.views import APIView

from authentication.models import User
from authentication.permissions import HasAdminPermission
from core.audit import audit
from core.exceptions import AppError, Conflict
from core.pagination import paginate
from core.responses import ok
from subscriptions import entitlements
from subscriptions import services as subs
from subscriptions.models import Plan, PlanPrice, Subscription
from subscriptions.serializers import (
    LIMIT_FIELDS,
    PlanCreateSerializer,
    PlanWriteSerializer,
    PriceWriteSerializer,
    iso,
    plan_data,
    subscription_data,
)

TAG = ["admin-billing"]
PLANS = HasAdminPermission("plans.manage")
SUBS_VIEW = HasAdminPermission("subscriptions.view")
SUBS_ADJUST = HasAdminPermission("subscriptions.adjust")


# ------------------------------------------------------------------ plans


def _plan(pk) -> Plan:
    plan = Plan.objects.filter(pk=pk).first()
    if plan is None:
        raise Http404
    return plan


def _check_activation(plan: Plan):
    if plan.is_active and plan.is_archived:
        raise AppError(_("An archived plan cannot be activated."), code="plan_archived")
    if plan.is_active and not plan.is_free and not plan.prices.filter(is_active=True).exists():
        raise AppError(_("Add an active price before activating a paid plan."), code="price_required")


def _plan_audit(plan: Plan) -> dict:
    keys = ("code", "audience", "is_active", "is_archived", "is_free", *LIMIT_FIELDS, "advanced_search")
    return {k: getattr(plan, k) for k in keys}


@extend_schema(tags=TAG)
class AdminPlanList(APIView):
    permission_classes = [PLANS]

    def get(self, request):
        qs = Plan.objects.prefetch_related("prices")
        if audience := request.query_params.get("audience"):
            qs = qs.filter(audience=audience)
        if request.query_params.get("archived") != "true":
            qs = qs.filter(is_archived=False)
        return ok([plan_data(p, all_prices=True) for p in qs])

    def post(self, request):
        ser = PlanCreateSerializer(data=request.data)
        ser.is_valid(raise_exception=True)
        plan = Plan(**ser.validated_data)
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


@extend_schema(tags=TAG)
class AdminPlanDetail(APIView):
    permission_classes = [PLANS]

    def get(self, request, pk):
        plan = _plan(pk)
        data = plan_data(plan, all_prices=True)
        data["current_subscribers"] = plan.subscriptions.filter(
            status__in=Subscription.CURRENT_STATUSES
        ).count()
        return ok(data)

    def patch(self, request, pk):
        plan = _plan(pk)
        if plan.is_archived:
            raise AppError(_("An archived plan cannot be changed."), code="plan_archived")
        ser = PlanWriteSerializer(data=request.data, partial=True, context={"plan": plan})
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
class AdminPlanArchive(APIView):
    """Retire a plan: it is deactivated, its prices are deactivated and it is never sold again.
    Current subscribers keep it until their paid period ends (their payment is honoured)."""

    permission_classes = [PLANS]

    def post(self, request, pk):
        with transaction.atomic():
            plan = Plan.objects.select_for_update().filter(pk=pk).first()
            if plan is None:
                raise Http404
            if plan.is_free and plan.is_active:
                raise AppError(
                    _("Activate another free plan before archiving this one."), code="free_plan_in_use"
                )
            before = _plan_audit(plan)
            plan.is_active = False
            plan.is_archived = True
            plan.save(update_fields=["is_active", "is_archived", "updated_at"])
            plan.prices.filter(is_active=True).update(is_active=False)
            audit(
                "admin.plan.archived",
                actor=request.user,
                actor_role="admin",
                target=plan,
                before=before,
                after=_plan_audit(plan),
                request=request,
            )
        return ok(plan_data(plan, all_prices=True))


@extend_schema(tags=TAG)
class AdminPlanPriceList(APIView):
    """Adding a price for an existing period/currency/market deactivates the previous one."""

    permission_classes = [PLANS]

    def post(self, request, pk):
        plan = _plan(pk)
        if plan.is_free:
            raise AppError(_("A free plan has no price."), code="free_plan")
        if plan.is_archived:
            raise AppError(_("An archived plan cannot be changed."), code="plan_archived")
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
                    "is_placeholder": price.is_placeholder,
                },
                request=request,
            )
        return ok(plan_data(plan, all_prices=True), status=201)


@extend_schema(tags=TAG)
class AdminPlanPriceDeactivate(APIView):
    permission_classes = [PLANS]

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


# ------------------------------------------------------------------ subscriptions


def member_ref(user) -> dict:
    """Who a subscription belongs to, as finance staff see it: name and role only — no phone or
    email (that needs users.view_contact, on the account pages)."""
    return {"id": str(user.pk), "full_name": user.full_name, "roles": sorted(user.role_codes)}


def admin_subscription_row(sub: Subscription) -> dict:
    return {
        **subscription_data(sub),
        "user": member_ref(sub.user),
        "audience": sub.plan.audience,
        "created_at": iso(sub.created_at),
    }


@extend_schema(tags=TAG)
class AdminSubscriptionList(APIView):
    """Search by member name or user id; filter by status, plan, audience and source."""

    permission_classes = [SUBS_VIEW]

    def get(self, request):
        subs.sync()
        qs = Subscription.objects.select_related("plan", "price", "user").order_by("-created_at")
        p = request.query_params
        if status := p.get("status"):
            qs = qs.filter(status=status)
        else:
            qs = qs.exclude(status=Subscription.Status.PENDING)
        if plan := p.get("plan"):
            qs = qs.filter(plan__code=plan)
        if audience := p.get("audience"):
            qs = qs.filter(plan__audience=audience)
        if source := p.get("source"):
            qs = qs.filter(source=source)
        if q := (p.get("q") or "").strip()[:100]:
            cond = Q(user__full_name__icontains=q)
            try:
                cond |= Q(user_id=uuid.UUID(q))
            except ValueError:
                pass
            qs = qs.filter(cond)
        return paginate(request, self, qs, admin_subscription_row)


@extend_schema(tags=TAG)
class AdminMemberBilling(APIView):
    """One member's plan, entitlements, subscription history and orders."""

    permission_classes = [SUBS_VIEW]

    def get(self, request, user_id):
        from payments.admin_api import admin_order_row
        from payments.models import PaymentOrder

        user = User.objects.filter(pk=user_id).first()
        if user is None:
            raise Http404
        audience = Plan.Audience.BROKER if user.has_role("broker_owner") else Plan.Audience.INDIVIDUAL
        plan, sub = subs.effective_plan(user, audience)
        audit("admin.billing.viewed", actor=request.user, actor_role="admin", target=user, request=request)
        return ok(
            {
                "user": member_ref(user),
                "audience": audience,
                "plan": plan_data(plan) if plan else None,
                "subscription": subscription_data(sub),
                "scheduled": subscription_data(subs.scheduled_subscription(user)),
                "entitlements": entitlements.summary(user, audience, plan),
                "subscriptions": [
                    subscription_data(s)
                    for s in user.subscriptions.select_related("plan", "price").order_by("-created_at")[:20]
                ],
                "orders": [
                    admin_order_row(o)
                    for o in PaymentOrder.objects.filter(user=user)
                    .select_related("price__plan", "user", "subscription")
                    .order_by("-created_at")[:20]
                ],
            }
        )


class AdjustmentSerializer(serializers.Serializer):
    action = serializers.ChoiceField(["extend", "end_now", "grant", "cancel_at_period_end", "resume"])
    reason = serializers.CharField(min_length=10, max_length=500)
    days = serializers.IntegerField(min_value=1, max_value=365, required=False)
    plan_id = serializers.UUIDField(required=False)
    months = serializers.IntegerField(min_value=1, max_value=36, required=False)

    def validate(self, attrs):
        if attrs["action"] == "extend" and not attrs.get("days"):
            raise serializers.ValidationError({"days": "Required to extend."})
        if attrs["action"] == "grant" and not (attrs.get("plan_id") and attrs.get("months")):
            raise serializers.ValidationError({"plan_id": "A plan and a number of months are required."})
        return attrs


@extend_schema(tags=TAG)
class AdminMemberAdjust(APIView):
    """Manual adjustment (extend, end now, grant a plan, cancel at period end, resume).
    Requires `subscriptions.adjust` and a reason; audited; the member is notified."""

    permission_classes = [SUBS_ADJUST]

    def post(self, request, user_id):
        user = User.objects.filter(pk=user_id).first()
        if user is None or not (user.has_role("candidate") or user.has_role("broker_owner")):
            raise Http404
        ser = AdjustmentSerializer(data=request.data)
        ser.is_valid(raise_exception=True)
        v = ser.validated_data
        plan = None
        if v["action"] == "grant":
            plan = Plan.objects.filter(pk=v["plan_id"]).first()
            expected = Plan.Audience.BROKER if user.has_role("broker_owner") else Plan.Audience.INDIVIDUAL
            if plan is None or plan.audience != expected:
                raise AppError(_("Choose a plan for this type of account."), code="invalid_plan")
        sub = subs.admin_adjust(
            user,
            v["action"],
            actor=request.user,
            reason=v["reason"],
            days=v.get("days", 0),
            plan=plan,
            months=v.get("months", 0),
            request=request,
        )
        return ok(subscription_data(sub), _("The subscription was updated."))
