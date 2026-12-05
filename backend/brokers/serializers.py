"""Input validation and output shapes for the broker system.

Inputs name every writable field explicitly (no mass assignment). Outputs are hand-built
dicts per audience: a broker never receives a candidate's phone, email, date of birth,
conversations or documents unless the candidate granted view_contact_details (contact only).
"""

from rest_framework import serializers

from brokers.models import (
    BrokerClient,
    BrokerInvitation,
    BrokerMatchSuggestion,
    BrokerPermission,
    BrokerProfile,
    BrokerReport,
    BrokerScope,
)
from candidates.serializers import member_card
from matchmaking.services import relationship_level
from subscriptions.models import Plan, PlanPrice, Subscription


def iso(dt):
    return dt.isoformat() if dt else None


# ------------------------------------------------------------------ inputs


class BrokerProfileWriteSerializer(serializers.Serializer):
    business_name = serializers.CharField(max_length=120, required=False, allow_blank=True)
    service_areas = serializers.ListField(
        child=serializers.CharField(max_length=100), required=False, max_length=10
    )
    languages = serializers.ListField(child=serializers.UUIDField(), required=False, max_length=10)
    office_address = serializers.CharField(max_length=300, required=False, allow_blank=True)
    about = serializers.CharField(max_length=1000, required=False, allow_blank=True)


class InvitationCreateSerializer(serializers.Serializer):
    channel = serializers.ChoiceField(BrokerInvitation.Channel.choices)
    contact = serializers.CharField(max_length=254)
    client_label = serializers.CharField(max_length=80)
    message = serializers.CharField(max_length=300, required=False, allow_blank=True, default="")


class ResendSerializer(serializers.Serializer):
    contact = serializers.CharField(max_length=254)


class TokenSerializer(serializers.Serializer):
    token = serializers.CharField(max_length=100, required=False, allow_blank=True, default="")


class PermissionGrantSerializer(serializers.Serializer):
    scope = serializers.ChoiceField(BrokerScope.choices)
    fields = serializers.ListField(child=serializers.CharField(max_length=30), required=False, default=list)


class PermissionsSerializer(serializers.Serializer):
    grants = PermissionGrantSerializer(many=True, max_length=len(BrokerScope.values))


class TargetSerializer(serializers.Serializer):
    profile_id = serializers.UUIDField()
    note = serializers.CharField(max_length=300, required=False, allow_blank=True, default="")


class CheckoutSerializer(serializers.Serializer):
    price_id = serializers.UUIDField()


class ReportSerializer(serializers.Serializer):
    reason = serializers.ChoiceField(BrokerReport.Reason.choices)
    details = serializers.CharField(max_length=1000, required=False, allow_blank=True, default="")


class AdminDecisionSerializer(serializers.Serializer):
    action = serializers.ChoiceField(["approve", "reject", "suspend", "reinstate", "deactivate"])
    reason = serializers.CharField(max_length=500, required=False, allow_blank=True, default="")


class AdminReportSerializer(serializers.Serializer):
    status = serializers.ChoiceField(["reviewing", "actioned", "dismissed"])
    note = serializers.CharField(max_length=1000, required=False, allow_blank=True, default="")


class PlanWriteSerializer(serializers.Serializer):
    name_en = serializers.CharField(max_length=80, required=False)
    name_ml = serializers.CharField(max_length=120, required=False, allow_blank=True)
    description_en = serializers.CharField(max_length=300, required=False, allow_blank=True)
    description_ml = serializers.CharField(max_length=500, required=False, allow_blank=True)
    is_active = serializers.BooleanField(required=False)
    sort_order = serializers.IntegerField(min_value=0, max_value=1000, required=False)
    max_clients = serializers.IntegerField(min_value=0, max_value=100000, required=False, allow_null=True)
    daily_profile_views = serializers.IntegerField(
        min_value=0, max_value=100000, required=False, allow_null=True
    )
    monthly_suggestions = serializers.IntegerField(
        min_value=0, max_value=100000, required=False, allow_null=True
    )


class PlanCreateSerializer(PlanWriteSerializer):
    code = serializers.SlugField(max_length=40)
    name_en = serializers.CharField(max_length=80)
    is_free = serializers.BooleanField(default=False)


class PriceWriteSerializer(serializers.Serializer):
    period_months = serializers.IntegerField(min_value=1, max_value=36)
    amount = serializers.DecimalField(max_digits=12, decimal_places=2, min_value=1)
    currency = serializers.RegexField(r"^[A-Z]{3}$")
    market = serializers.RegexField(r"^[A-Z]{2}$")
    is_active = serializers.BooleanField(default=True)


# ------------------------------------------------------------------ outputs


def broker_profile_data(bp: BrokerProfile) -> dict:
    user = bp.user
    return {
        "id": str(bp.pk),
        "full_name": user.full_name,
        "business_name": bp.business_name,
        "service_areas": bp.service_areas,
        "languages": [
            {"id": str(lang.pk), "code": lang.code, "name_en": lang.name_en, "name_ml": lang.name_ml}
            for lang in bp.languages.all()
        ],
        "office_address": bp.office_address,
        "about": bp.about,
        "phone": user.phone,  # the broker's own contact
        "email": user.email,
        "phone_verified": bool(user.phone_verified_at),
        "email_verified": bool(user.email_verified_at),
        "status": bp.status,
        "submitted_at": iso(bp.submitted_at),
        "decided_at": iso(bp.decided_at),
        "decision_reason": bp.decision_reason
        if bp.status in ("rejected", "suspended", "deactivated")
        else "",
        "created_at": iso(bp.created_at),
    }


def broker_public(user) -> dict:
    """What a candidate sees about a broker who invited them or is linked to them."""
    bp = getattr(user, "broker_profile", None)
    return {
        "id": str(user.pk),
        "full_name": user.full_name,
        "business_name": bp.business_name if bp else "",
        "service_areas": bp.service_areas if bp else [],
        "status": bp.status if bp else "pending",
    }


def invitation_for_broker(inv: BrokerInvitation) -> dict:
    return {
        "id": str(inv.pk),
        "client_label": inv.client_label,
        "channel": inv.channel,
        "contact_masked": inv.contact_masked,
        "message": inv.message,
        "status": inv.status,
        "created_at": iso(inv.created_at),
        "expires_at": iso(inv.expires_at),
        "last_sent_at": iso(inv.last_sent_at),
        "resend_count": inv.resend_count,
        "responded_at": iso(inv.responded_at),
    }


def invitation_for_candidate(inv: BrokerInvitation) -> dict:
    return {
        "id": str(inv.pk),
        "broker": broker_public(inv.broker),
        "message": inv.message,
        "channel": inv.channel,
        "created_at": iso(inv.created_at),
        "expires_at": iso(inv.expires_at),
    }


def permission_row(p: BrokerPermission) -> dict:
    return {
        "scope": p.scope,
        "fields": p.fields,
        "granted_at": iso(p.granted_at),
        "revoked_at": iso(p.revoked_at),
    }


def client_for_broker(client: BrokerClient, *, contact: bool = False) -> dict:
    profile = client.candidate_profile
    active = client.status == BrokerClient.Status.ACTIVE
    data = {
        "id": str(client.pk),
        "client_label": client.client_label,
        "status": client.status,
        "linked_at": iso(client.linked_at),
        "ended_at": iso(client.ended_at),
        "candidate": {
            "display_name": profile.display_name,
            "profile_code": profile.profile_code,
            "profile_status": profile.status,
            "completeness": profile.completeness_pct,
        },
        "scopes": [permission_row(p) for p in client.permissions.filter(revoked_at__isnull=True)]
        if active
        else [],
    }
    if contact and active:
        owner = profile.owner_user
        data["contact"] = {"phone": owner.phone, "email": owner.email}
    return data


def client_for_candidate(client: BrokerClient) -> dict:
    return {
        "id": str(client.pk),
        "broker": broker_public(client.broker),
        "status": client.status,
        "linked_at": iso(client.linked_at),
        "ended_at": iso(client.ended_at),
        "scopes": [permission_row(p) for p in client.permissions.filter(revoked_at__isnull=True)],
    }


def broker_member_card(viewer_profile, target) -> dict:
    """Another member as seen through a broker's client: the target's own privacy settings
    decide each field (relationship level of the *client*, never wider). Photos are not
    served to brokers in Phase 4."""
    card = member_card(target, level=relationship_level(viewer_profile, target))
    card["primary_photo_id"] = None
    return card


def suggestion_for_broker(s: BrokerMatchSuggestion) -> dict:
    return {
        "id": str(s.pk),
        "status": s.status,
        "note": s.note,
        "profile": broker_member_card(s.candidate_profile, s.suggested_profile),
        "shared_at": iso(s.shared_at),
        "decided_at": iso(s.decided_at),
        "created_at": iso(s.created_at),
    }


def suggestion_for_candidate(s: BrokerMatchSuggestion) -> dict:
    return {
        "id": str(s.pk),
        "status": s.status,
        "note": s.note,
        "broker": broker_public(s.broker),
        "profile": member_card(
            s.suggested_profile, level=relationship_level(s.candidate_profile, s.suggested_profile)
        ),
        "shared_at": iso(s.shared_at),
        "decided_at": iso(s.decided_at),
    }


def interest_status(i, me) -> dict:
    """Interest status for a broker with view_interest_status: status metadata only — no
    conversation, contact or connection details."""
    outgoing = i.from_profile_id == me.pk
    other = i.to_profile if outgoing else i.from_profile
    return {
        "id": str(i.pk),
        "direction": "sent" if outgoing else "received",
        "status": i.status,
        "source": i.source,
        "submitted_by_broker": outgoing and i.source == "broker_submitted",
        "profile": broker_member_card(me, other),
        "sent_at": iso(i.sent_at),
        "responded_at": iso(i.responded_at),
        "expires_at": iso(i.expires_at),
    }


def activity_row(a) -> dict:
    return {
        "id": str(a.pk),
        "action": a.action,
        "actor": a.actor.full_name,
        "details": a.details,
        "created_at": iso(a.created_at),
    }


def price_data(p: PlanPrice) -> dict:
    return {
        "id": str(p.pk),
        "period_months": p.period_months,
        "amount": str(p.amount),
        "currency": p.currency,
        "market": p.market,
        "is_active": p.is_active,
    }


def plan_data(plan: Plan, *, all_prices: bool = False) -> dict:
    prices = plan.prices.all() if all_prices else plan.prices.filter(is_active=True)
    return {
        "id": str(plan.pk),
        "code": plan.code,
        "audience": plan.audience,
        "name_en": plan.name_en,
        "name_ml": plan.name_ml,
        "description_en": plan.description_en,
        "description_ml": plan.description_ml,
        "is_free": plan.is_free,
        "is_active": plan.is_active,
        "sort_order": plan.sort_order,
        "max_clients": plan.max_clients,
        "daily_profile_views": plan.daily_profile_views,
        "monthly_suggestions": plan.monthly_suggestions,
        "prices": [price_data(p) for p in prices.order_by("period_months")],
    }


def subscription_data(sub: Subscription | None) -> dict | None:
    if sub is None:
        return None
    return {
        "id": str(sub.pk),
        "plan_code": sub.plan.code,
        "status": sub.status,
        "started_at": iso(sub.started_at),
        "current_period_end": iso(sub.current_period_end),
        "cancel_at_period_end": sub.cancel_at_period_end,
        "price": price_data(sub.price) if sub.price else None,
        "end_reason": sub.end_reason,
    }


def report_data(r: BrokerReport) -> dict:
    return {
        "id": str(r.pk),
        "reason": r.reason,
        "details": r.details,
        "status": r.status,
        "admin_note": r.admin_note,
        "broker": {"id": str(r.broker_id), "full_name": r.broker.full_name},
        "reporter": {"id": str(r.reporter_id), "full_name": r.reporter.full_name},
        "client_id": str(r.client_id) if r.client_id else None,
        "created_at": iso(r.created_at),
        "resolved_at": iso(r.resolved_at),
    }
