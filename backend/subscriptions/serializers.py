"""Plan, price and subscription representations shared by the member billing API, the broker
endpoints and the admin API (one definition, no duplicates)."""

from rest_framework import serializers

from core import platform_settings as ps
from subscriptions import entitlements
from subscriptions.models import Plan, PlanPrice, Subscription

LIMIT_FIELDS = tuple(f.code for f in entitlements.FEATURES.values() if f.kind == "limit")


def iso(dt):
    return dt.isoformat() if dt else None


# ------------------------------------------------------------------ inputs


class CheckoutSerializer(serializers.Serializer):
    price_id = serializers.UUIDField()


def _limit():
    return serializers.IntegerField(min_value=0, max_value=100000, required=False, allow_null=True)


class PlanWriteSerializer(serializers.Serializer):
    name_en = serializers.CharField(max_length=80, required=False)
    name_ml = serializers.CharField(max_length=120, required=False, allow_blank=True)
    description_en = serializers.CharField(max_length=300, required=False, allow_blank=True)
    description_ml = serializers.CharField(max_length=500, required=False, allow_blank=True)
    is_active = serializers.BooleanField(required=False)
    sort_order = serializers.IntegerField(min_value=0, max_value=1000, required=False)
    max_clients = _limit()
    daily_profile_views = _limit()
    monthly_suggestions = _limit()
    daily_interests = _limit()
    max_shortlist = _limit()
    advanced_search = serializers.BooleanField(required=False)

    def validate(self, attrs):
        # A limit that does not belong to the plan's audience cannot be set.
        audience = attrs.get("audience") or getattr(self.context.get("plan"), "audience", None)
        if audience:
            wrong = [
                code
                for code, f in entitlements.FEATURES.items()
                if code in attrs and f.audience != audience and attrs[code] not in (None, True)
            ]
            if wrong:
                raise serializers.ValidationError({k: "Not a feature of this plan type." for k in wrong})
        return attrs


class PlanCreateSerializer(PlanWriteSerializer):
    code = serializers.SlugField(max_length=40)
    audience = serializers.ChoiceField(Plan.Audience.choices, default=Plan.Audience.BROKER)
    name_en = serializers.CharField(max_length=80)
    is_free = serializers.BooleanField(default=False)


class PriceWriteSerializer(serializers.Serializer):
    period_months = serializers.IntegerField(min_value=1, max_value=36)
    amount = serializers.DecimalField(max_digits=12, decimal_places=2, min_value=1)
    currency = serializers.RegexField(r"^[A-Z]{3}$")
    market = serializers.RegexField(r"^[A-Z]{2}$")
    is_active = serializers.BooleanField(default=True)
    is_placeholder = serializers.BooleanField(default=False)

    def validate_currency(self, value):
        if value not in ps.get("billing.enabled_currencies"):
            raise serializers.ValidationError("This currency is not enabled (billing.enabled_currencies).")
        return value


# ------------------------------------------------------------------ outputs


def price_data(p: PlanPrice) -> dict:
    return {
        "id": str(p.pk),
        "period_months": p.period_months,
        "amount": str(p.amount),
        "currency": p.currency,
        "market": p.market,
        "is_active": p.is_active,
        "is_placeholder": p.is_placeholder,
    }


def plan_data(plan: Plan, *, all_prices: bool = False, prices=None) -> dict:
    if prices is None:
        prices = plan.prices.all() if all_prices else plan.prices.filter(is_active=True)
        prices = prices.order_by("period_months")
    data = {
        "id": str(plan.pk),
        "code": plan.code,
        "audience": plan.audience,
        "name_en": plan.name_en,
        "name_ml": plan.name_ml,
        "description_en": plan.description_en,
        "description_ml": plan.description_ml,
        "is_free": plan.is_free,
        "is_active": plan.is_active,
        "is_archived": plan.is_archived,
        "sort_order": plan.sort_order,
        "features": [
            {"code": f.code, "kind": f.kind, "window": f.window, "value": getattr(plan, f.code)}
            for f in entitlements.features_for(plan.audience)
        ],
        "prices": [price_data(p) for p in prices],
    }
    # Flat limit fields kept for Phase 4 clients.
    for f in entitlements.features_for(plan.audience):
        data[f.code] = getattr(plan, f.code)
    return data


def subscription_data(sub: Subscription | None) -> dict | None:
    if sub is None:
        return None
    return {
        "id": str(sub.pk),
        "plan_code": sub.plan.code,
        "plan": {"code": sub.plan.code, "name_en": sub.plan.name_en, "name_ml": sub.plan.name_ml},
        "status": sub.status,
        "source": sub.source,
        "started_at": iso(sub.started_at),
        "current_period_end": iso(sub.current_period_end),
        "scheduled_for": iso(sub.scheduled_for),
        "grace_until": iso(sub.grace_until),
        "cancel_at_period_end": sub.cancel_at_period_end,
        "price": price_data(sub.price) if sub.price else None,
        "ended_at": iso(sub.ended_at),
        "end_reason": sub.end_reason,
    }
