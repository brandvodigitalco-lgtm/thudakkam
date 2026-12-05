"""Phase 4 — plans, payments boundary, tenant separation and admin controls for brokers."""

from datetime import timedelta
from decimal import Decimal

import pytest
from django.utils import timezone
from rest_framework.test import APIClient

from brokers import services as bs
from brokers.models import BrokerClient, BrokerProfile
from payments.models import PaymentEvent, PaymentOrder
from subscriptions.models import Plan, PlanPrice, Subscription

from .conftest import admin_client, client_for, make_user, next_phone
from .phase3_helpers import make_candidate
from .phase4_helpers import broker_api, captured, link_client, make_broker, sandbox_post

B = "/api/v1/brokers/"


def invite(api, contact):
    return api.post(
        B + "invitations/", {"channel": "phone", "contact": contact, "client_label": "C"}, format="json"
    )


def starter_with_price(amount="1999.00", months=1):
    plan = Plan.objects.get(code="broker_starter")
    price = PlanPrice.objects.create(
        plan=plan, period_months=months, amount=Decimal(amount), currency="INR", market="IN", is_active=True
    )
    plan.is_active = True
    plan.save()
    return plan, price


def checkout(c, price):
    r = c.post(B + "subscription/checkout/", {"price_id": str(price.pk)}, format="json")
    assert r.status_code == 201, r.json()
    return PaymentOrder.objects.get(pk=r.json()["data"]["order_id"])


# ------------------------------------------------------------------ plans and limits


def test_free_plan_applies_and_subscription_page_shows_plan_usage_and_offers():
    c = broker_api(make_broker())
    data = c.get(B + "subscription/").json()["data"]
    assert data["plan"]["code"] == "broker_free" and data["subscription"] is None
    assert data["usage"]["active_clients"] == 0
    assert [p["code"] for p in data["available_plans"]] == ["broker_free"]  # paid plans inactive, no prices
    starter_with_price()
    codes = [p["code"] for p in c.get(B + "subscription/").json()["data"]["available_plans"]]
    assert "broker_starter" in codes


def test_client_limit_counts_active_clients_and_pending_invitations():
    broker = make_broker()
    c = broker_api(broker)
    assert invite(c, next_phone()).status_code == 201
    assert invite(c, next_phone()).status_code == 201
    r = invite(c, next_phone())
    assert r.status_code == 403 and r.json()["error"]["code"] == "plan_limit_reached"
    assert r.json()["error"]["details"] == {"limit": "max_clients", "allowed": 2, "used": 2}


def test_acceptance_refused_when_broker_has_no_capacity():
    broker = make_broker()
    cand = make_user("candidate")
    inv = bs.create_invitation(broker, channel="phone", contact=cand.phone, client_label="X")
    Plan.objects.filter(code="broker_free").update(max_clients=0)
    r = client_for(cand).post(f"/api/v1/candidate/brokers/invitations/{inv.pk}/accept/", {}, format="json")
    assert r.status_code == 409 and r.json()["error"]["code"] == "broker_client_limit"
    assert not BrokerClient.objects.exists()


def test_no_plan_means_no_broker_features():
    Plan.objects.filter(code="broker_free").update(is_active=False)
    r = invite(broker_api(make_broker()), next_phone())
    assert r.status_code == 403 and r.json()["error"]["code"] == "subscription_required"


def test_daily_profile_view_cap_blocks_scraping():
    Plan.objects.filter(code="broker_free").update(daily_profile_views=1)
    broker = make_broker()
    cand, _ = make_candidate(gender="woman", seeking=("man",))
    _a, m1 = make_candidate(gender="man", seeking=("woman",), name="Arun Test")
    _b, m2 = make_candidate(gender="man", seeking=("woman",), name="Biju Test")
    client = link_client(broker, cand, ["suggest_matches"])
    c = broker_api(broker)
    assert c.get(f"{B}clients/{client.pk}/profiles/{m1.pk}/").status_code == 200
    assert (
        c.get(f"{B}clients/{client.pk}/profiles/{m1.pk}/").status_code == 200
    )  # same profile again: not new
    r = c.get(f"{B}clients/{client.pk}/profiles/{m2.pk}/")
    assert r.status_code == 403 and r.json()["error"]["details"]["limit"] == "daily_profile_views"


def test_monthly_suggestion_limit():
    Plan.objects.filter(code="broker_free").update(monthly_suggestions=1)
    broker = make_broker()
    cand, _ = make_candidate(gender="woman", seeking=("man",))
    _a, m1 = make_candidate(gender="man", seeking=("woman",), name="Arun Test")
    _b, m2 = make_candidate(gender="man", seeking=("woman",), name="Biju Test")
    client = link_client(broker, cand, ["suggest_matches"])
    c = broker_api(broker)
    assert (
        c.post(f"{B}clients/{client.pk}/suggestions/", {"profile_id": str(m1.pk)}, format="json").status_code
        == 201
    )
    r = c.post(f"{B}clients/{client.pk}/suggestions/", {"profile_id": str(m2.pk)}, format="json")
    assert r.json()["error"]["details"]["limit"] == "monthly_suggestions"


# ------------------------------------------------------------------ payments boundary


def test_checkout_refused_when_no_provider_configured(settings):
    settings.PAYMENT_PROVIDER = ""
    _plan, price = starter_with_price()
    r = broker_api(make_broker()).post(
        B + "subscription/checkout/", {"price_id": str(price.pk)}, format="json"
    )
    assert r.status_code == 503 and r.json()["error"]["code"] == "payment_provider_not_configured"
    assert not PaymentOrder.objects.exists() and not Subscription.objects.exists()


def test_checkout_only_for_active_priced_plans_and_approved_brokers():
    plan = Plan.objects.get(code="broker_professional")
    price = PlanPrice.objects.create(
        plan=plan, period_months=1, amount=Decimal("10"), currency="INR", market="IN", is_active=True
    )  # plan itself still inactive
    c = broker_api(make_broker())
    assert c.post(B + "subscription/checkout/", {"price_id": str(price.pk)}, format="json").status_code == 404
    _p, active_price = starter_with_price()
    pending = broker_api(make_broker(status="pending"))
    r = pending.post(B + "subscription/checkout/", {"price_id": str(active_price.pk)}, format="json")
    assert r.json()["error"]["code"] == "broker_not_approved"


def test_paid_plan_activates_only_from_verified_matching_webhook():
    broker = make_broker()
    c = broker_api(broker)
    _plan, price = starter_with_price("1999.00")
    order = checkout(c, price)
    # The checkout alone changes nothing; the broker is still on the free plan.
    assert order.status == "pending"
    assert c.get(B + "subscription/").json()["data"]["plan"]["code"] == "broker_free"
    # No client-side confirmation route exists.
    assert c.post(f"{B}subscription/orders/{order.pk}/", {"status": "paid"}, format="json").status_code == 405
    anon = APIClient()
    # Forged signature → rejected, nothing recorded.
    r = sandbox_post(anon, captured(order.provider_order_id, "1999.00"), secret="wrong")
    assert r.status_code == 400 and not PaymentEvent.objects.exists()
    # Amount mismatch → recorded, not activated; the order goes to finance review (Phase 6).
    assert sandbox_post(anon, captured(order.provider_order_id, "1.00")).status_code == 200
    order.refresh_from_db()
    assert order.status == "review" and order.review_reason == "amount_mismatch"
    assert c.get(B + "subscription/").json()["data"]["plan"]["code"] == "broker_free"
    # A later "valid" event for an order under review is not applied either.
    assert sandbox_post(anon, captured(order.provider_order_id, "1999.00")).status_code == 200
    order.refresh_from_db()
    assert order.status == "review"
    # A fresh checkout with a valid event → activated.
    order = checkout(c, price)
    event = captured(order.provider_order_id, "1999.00")
    assert sandbox_post(anon, event).status_code == 200
    order.refresh_from_db()
    assert order.status == "paid"
    data = c.get(B + "subscription/").json()["data"]
    assert data["plan"]["code"] == "broker_starter" and data["subscription"]["status"] == "active"
    assert data["subscription"]["current_period_end"]
    # Replay is idempotent.
    assert sandbox_post(anon, event).status_code == 200
    assert PaymentEvent.objects.filter(event_id=event["id"]).count() == 1
    assert Subscription.objects.filter(user=broker, status="active").count() == 1
    # The new limit (20) applies at once.
    for _ in range(3):
        assert invite(c, next_phone()).status_code == 201


def test_failed_payment_keeps_free_plan():
    broker = make_broker()
    c = broker_api(broker)
    _plan, price = starter_with_price()
    order = checkout(c, price)
    sandbox_post(APIClient(), captured(order.provider_order_id, "1999.00", kind="payment.failed"))
    order.refresh_from_db()
    assert order.status == "failed" and order.subscription.status == "failed"
    assert c.get(B + "subscription/").json()["data"]["plan"]["code"] == "broker_free"


def test_expired_and_cancelled_subscriptions_fall_back_to_free_plan():
    broker = make_broker()
    c = broker_api(broker)
    _plan, price = starter_with_price()
    order = checkout(c, price)
    sandbox_post(APIClient(), captured(order.provider_order_id, "1999.00"))
    r = c.post(B + "subscription/cancel/")
    assert r.json()["data"]["cancel_at_period_end"] is True
    assert c.get(B + "subscription/").json()["data"]["plan"]["code"] == "broker_starter"  # until period end
    Subscription.objects.filter(user=broker, status="active").update(
        current_period_end=timezone.now() - timedelta(seconds=1)
    )
    data = c.get(B + "subscription/").json()["data"]
    assert data["plan"]["code"] == "broker_free" and data["subscription"] is None
    assert Subscription.objects.get(user=broker, plan__code="broker_starter").status == "cancelled"


def test_renewal_of_same_plan_extends_from_current_period_end():
    broker = make_broker()
    c = broker_api(broker)
    _plan, price = starter_with_price()
    first = checkout(c, price)
    sandbox_post(APIClient(), captured(first.provider_order_id, "1999.00"))
    end1 = Subscription.objects.get(user=broker, status="active").current_period_end
    second = checkout(c, price)
    sandbox_post(APIClient(), captured(second.provider_order_id, "1999.00"))
    active = Subscription.objects.get(user=broker, status="active")
    assert active.current_period_end > end1 + timedelta(days=27)


# ------------------------------------------------------------------ tenant separation


@pytest.mark.parametrize(
    "method,path",
    [
        ("get", ""),
        ("post", "end/"),
        ("get", "profile/"),
        ("patch", "profile/"),
        ("get", "search/"),
        ("get", "suggestions/"),
        ("post", "suggestions/"),
        ("get", "interests/"),
        ("post", "interests/"),
    ],
)
def test_broker_cannot_reach_another_brokers_client(method, path):
    owner = make_broker("Owner Broker")
    intruder = make_broker("Other Broker")
    cand, _ = make_candidate()
    client = link_client(
        owner,
        cand,
        [
            "view_profile",
            "edit_profile",
            "suggest_matches",
            "send_interest",
            "view_interest_status",
            "view_contact_details",
        ],
    )
    r = getattr(broker_api(intruder), method)(f"{B}clients/{client.pk}/{path}", {}, format="json")
    assert r.status_code == 404


def test_broker_cannot_touch_another_brokers_invitations_or_suggestions():
    owner = make_broker("Owner Broker")
    intruder = make_broker("Other Broker")
    inv = bs.create_invitation(owner, channel="phone", contact=next_phone(), client_label="X")
    c = broker_api(intruder)
    assert c.post(f"{B}invitations/{inv.pk}/revoke/").status_code == 404
    assert c.post(f"{B}invitations/{inv.pk}/resend/", {"contact": "x"}, format="json").status_code == 404
    assert c.get(B + "invitations/").json()["data"] == []
    cand, _ = make_candidate(gender="woman", seeking=("man",))
    _m, mp = make_candidate(gender="man", seeking=("woman",), name="Arun Test")
    own_client = link_client(intruder, make_candidate(name="Mine Test")[0], ["suggest_matches"])
    client = link_client(owner, cand, ["suggest_matches"])
    s = bs.save_suggestion(client, owner, mp)
    assert c.post(f"{B}clients/{own_client.pk}/suggestions/{s.pk}/share/").status_code == 404


def test_non_brokers_and_broker_staff_cannot_use_broker_routes():
    for user in (make_user("candidate"), make_user("guardian"), make_user("broker_staff")):
        assert client_for(user).get(B + "me/").status_code == 403
    _, admin = admin_client("super_admin")
    assert admin.get(B + "me/").status_code == 403


# ------------------------------------------------------------------ admin controls and MFA


def test_admin_broker_tools_require_mfa_and_role():
    broker = make_broker()
    bp = BrokerProfile.objects.get(user=broker)
    officer = make_user("verification_officer")
    no_mfa = client_for(officer)  # password + OTP only
    r = no_mfa.get("/api/v1/admin/brokers/")
    assert r.status_code == 401 and r.json()["error"]["code"] == "mfa_required"
    assert broker_api(broker).get("/api/v1/admin/brokers/").status_code == 403
    _, moderator = admin_client("moderator")
    assert moderator.get("/api/v1/admin/brokers/").status_code == 403
    _, officer_mfa = admin_client("verification_officer")
    detail = officer_mfa.get(f"/api/v1/admin/brokers/{bp.pk}/").json()["data"]
    assert detail["plan"]["code"] == "broker_free" and "usage" in detail
    _, finance = admin_client("finance_admin")
    assert (
        finance.post(
            f"/api/v1/admin/brokers/{bp.pk}/decision/", {"action": "suspend", "reason": "x"}, format="json"
        ).status_code
        == 403
    )


def test_finance_admin_configures_plans_without_unapproved_prices():
    _, finance = admin_client("finance_admin")
    _, support = admin_client("support_admin")
    plans = finance.get("/api/v1/admin/plans/").json()["data"]
    assert all(p["prices"] == [] for p in plans)  # nothing seeded: prices are decision D-2
    starter = next(p for p in plans if p["code"] == "broker_starter")
    url = f"/api/v1/admin/plans/{starter['id']}/"
    assert support.patch(url, {"max_clients": 25}, format="json").status_code == 403
    r = finance.patch(url, {"is_active": True}, format="json")
    assert r.status_code == 400 and r.json()["error"]["code"] == "price_required"
    r = finance.post(
        url + "prices/",
        {"period_months": 1, "amount": "2500.00", "currency": "INR", "market": "IN"},
        format="json",
    )
    assert r.status_code == 201
    r = finance.patch(url, {"is_active": True, "max_clients": 25}, format="json")
    assert r.status_code == 200 and r.json()["data"]["max_clients"] == 25
    from core.models import AuditLog

    assert AuditLog.objects.filter(action="admin.plan.price_added").exists()
    assert AuditLog.objects.filter(action="admin.plan.updated").exists()
    # A second active free plan is refused.
    r = finance.post(
        "/api/v1/admin/plans/",
        {"code": "broker_free_2", "name_en": "Free 2", "is_free": True, "is_active": True},
        format="json",
    )
    assert r.status_code == 409
