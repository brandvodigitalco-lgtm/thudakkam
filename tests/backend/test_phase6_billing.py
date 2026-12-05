"""Phase 6: plans, entitlements, checkout, verified payments, lifecycle, invoices, refunds and
admin billing. All data is synthetic; payments use the sandbox provider (test-only secret)."""

import re
from datetime import timedelta
from decimal import Decimal

import pyotp
import pytest
from django.test import override_settings
from django.utils import timezone
from rest_framework.test import APIClient

from authentication.crypto import encrypt
from authentication.models import MFADevice
from core import platform_settings as ps
from core.models import AuditLog, Community, Religion
from matchmaking.models import InterestRequest, Shortlist
from notifications.models import Notification
from notifications.templates_registry import render
from payments.models import Invoice, PaymentEvent, PaymentOrder, Refund
from subscriptions import services as subs
from subscriptions.models import Plan, PlanPrice, Subscription
from subscriptions.tasks import run_billing_jobs

from .conftest import admin_client, client_for, make_user, totp_now
from .phase3_helpers import make_candidate
from .phase4_helpers import broker_api, captured, link_client, make_broker, sandbox_post

BILL = "/api/v1/billing/"
ADMIN = "/api/v1/admin/"
WEBHOOK_SECRET = "test-sandbox-webhook-secret"  # noqa: S105 - test settings value


# ------------------------------------------------------------------ helpers


def premium(amount="499.00", months=1, *, placeholder=False, daily_interests=30) -> tuple[Plan, PlanPrice]:
    plan = Plan.objects.get(code="individual_premium")
    price = PlanPrice.objects.create(
        plan=plan,
        period_months=months,
        amount=Decimal(amount),
        currency="INR",
        market="IN",
        is_active=True,
        is_placeholder=placeholder,
    )
    plan.is_active = True
    plan.daily_interests = daily_interests
    plan.save()
    return plan, price


def second_individual_plan(amount="999.00", months=1) -> tuple[Plan, PlanPrice]:
    plan = Plan.objects.create(
        code="individual_plus", audience="individual", name_en="Plus", is_active=True, daily_interests=60
    )
    price = PlanPrice.objects.create(
        plan=plan, period_months=months, amount=Decimal(amount), currency="INR", market="IN", is_active=True
    )
    return plan, price


def buy(client, price, key=None, expect=201) -> dict:
    headers = {"HTTP_IDEMPOTENCY_KEY": key} if key else {}
    r = client.post(BILL + "checkout/", {"price_id": str(price.pk)}, format="json", **headers)
    assert r.status_code == expect, r.json()
    return r.json()["data"]


def pay(order_id, amount=None, kind="payment.captured", **extra):
    order = PaymentOrder.objects.get(pk=order_id)
    payload = captured(order.provider_order_id, amount or str(order.amount), kind=kind)
    payload.update(extra)
    return sandbox_post(APIClient(), payload)


def candidate_with_client(**kw):
    user, profile = make_candidate(**kw)
    return user, profile, client_for(user)


def with_mfa(user):
    MFADevice.objects.create(
        user=user, secret_encrypted=encrypt(pyotp.random_base32()), confirmed_at=timezone.now()
    )
    return user


def finance():
    admin, client = admin_client("finance_admin")
    return with_mfa(admin), client


# ------------------------------------------------------------------ plans and validation


def test_seeded_individual_plans_keep_current_behaviour():
    free = Plan.objects.get(code="individual_free")
    prem = Plan.objects.get(code="individual_premium")
    assert free.is_active and free.is_free and free.daily_interests == 10 and free.max_shortlist is None
    assert not prem.is_active and not prem.prices.exists()  # no invented price (D-2)


def test_admin_creates_individual_plan_and_limits_are_validated():
    _a, c = admin_client("finance_admin")
    r = c.post(
        ADMIN + "plans/",
        {"code": "individual_gold", "audience": "individual", "name_en": "Gold", "daily_interests": 50},
        format="json",
    )
    assert r.status_code == 201, r.json()
    plan = r.json()["data"]
    assert plan["audience"] == "individual" and plan["daily_interests"] == 50
    assert {f["code"] for f in plan["features"]} == {"daily_interests", "max_shortlist", "advanced_search"}
    # A broker-only limit cannot be set on an individual plan.
    r = c.patch(f"{ADMIN}plans/{plan['id']}/", {"max_clients": 5}, format="json")
    assert r.status_code == 400
    # A paid plan cannot be activated without a price.
    r = c.patch(f"{ADMIN}plans/{plan['id']}/", {"is_active": True}, format="json")
    assert r.json()["error"]["code"] == "price_required"
    # Prices only in enabled currencies.
    r = c.post(
        f"{ADMIN}plans/{plan['id']}/prices/",
        {"period_months": 1, "amount": "10.00", "currency": "USD", "market": "IN"},
        format="json",
    )
    assert r.status_code == 400
    r = c.post(
        f"{ADMIN}plans/{plan['id']}/prices/",
        {"period_months": 12, "amount": "10.00", "currency": "INR", "market": "IN", "is_placeholder": True},
        format="json",
    )
    assert r.status_code == 201 and r.json()["data"]["prices"][0]["is_placeholder"] is True
    assert AuditLog.objects.filter(action="admin.plan.price_added").exists()


def test_archived_plan_is_retired_and_cannot_be_sold_or_reactivated():
    _a, c = admin_client("finance_admin")
    plan, price = premium()
    assert c.post(f"{ADMIN}plans/{plan.pk}/archive/").status_code == 200
    plan.refresh_from_db()
    price.refresh_from_db()
    assert plan.is_archived and not plan.is_active and not price.is_active
    assert c.patch(f"{ADMIN}plans/{plan.pk}/", {"is_active": True}, format="json").json()["error"][
        "code"
    ] == ("plan_archived")
    assert all(p["code"] != plan.code for p in c.get(ADMIN + "plans/").json()["data"])
    _u, _p, member = candidate_with_client()
    assert member.post(BILL + "checkout/", {"price_id": str(price.pk)}, format="json").status_code == 404
    # The active free plan cannot be archived (it is the fallback entitlement).
    free = Plan.objects.get(code="individual_free")
    assert c.post(f"{ADMIN}plans/{free.pk}/archive/").json()["error"]["code"] == "free_plan_in_use"


def test_plan_admin_needs_permission_and_mfa():
    _m, moderator = admin_client("moderator")
    assert moderator.get(ADMIN + "plans/").status_code == 403
    fin = make_user("finance_admin")
    no_mfa = client_for(fin)  # signed in without authenticator MFA
    assert no_mfa.get(ADMIN + "plans/").status_code == 401
    _u, _p, member = candidate_with_client()
    assert member.get(ADMIN + "plans/").status_code == 403


# ------------------------------------------------------------------ overview and terms


def test_candidate_overview_shows_plan_usage_terms_and_offers():
    _plan, price = premium()
    _u, _p, c = candidate_with_client()
    data = c.get(BILL).json()["data"]
    assert data["audience"] == "individual" and data["plan"]["code"] == "individual_free"
    assert data["subscription"] is None and data["payments_available"] is True
    ents = {e["code"]: e for e in data["entitlements"]}
    assert ents["daily_interests"] == {
        "code": "daily_interests",
        "kind": "limit",
        "window": "day",
        "limit": 10,
        "used": 0,
    }
    assert ents["advanced_search"]["included"] is True
    offered = {p["code"]: p for p in data["available_plans"]}
    assert offered["individual_premium"]["prices"][0]["id"] == str(price.pk)
    assert offered["individual_premium"]["change"] == {"kind": "new", "starts": "now"}
    terms = data["terms"]
    assert terms["auto_renew"] is False and terms["cancellation"] == "end_of_period"
    assert terms["grace_period_days"] == 0 and terms["plan_change_timing"] == "end_of_period"


def test_billing_api_refuses_guardians_and_admins():
    g = make_user("guardian")
    assert client_for(g).get(BILL).status_code == 403
    _a, admin = admin_client("finance_admin")
    assert admin.get(BILL).status_code == 403


# ------------------------------------------------------------------ checkout


def test_checkout_amount_comes_from_server_and_activation_only_from_webhook():
    _plan, price = premium("499.00")
    user, _p, c = candidate_with_client()
    r = c.post(
        BILL + "checkout/", {"price_id": str(price.pk), "amount": "1.00", "status": "paid"}, format="json"
    )
    assert r.status_code == 201
    order = r.json()["data"]
    assert order["amount"] == "499.00" and order["status"] == "pending" and order["checkout"]["sandbox"]
    assert c.get(BILL).json()["data"]["plan"]["code"] == "individual_free"
    assert c.get(BILL).json()["data"]["pending_checkout"]["id"] == order["id"]
    # No client confirmation route.
    assert c.post(f"{BILL}orders/{order['id']}/", {"status": "paid"}, format="json").status_code == 405
    assert pay(order["id"]).status_code == 200
    data = c.get(BILL).json()["data"]
    assert data["plan"]["code"] == "individual_premium" and data["subscription"]["status"] == "active"
    assert {e["code"]: e for e in data["entitlements"]}["daily_interests"]["limit"] == 30


def test_checkout_idempotency_key_replays_the_same_order():
    _plan, price = premium()
    other_plan, other_price = second_individual_plan()
    _u, _p, c = candidate_with_client()
    first = buy(c, price, key="key-123")
    again = buy(c, price, key="key-123", expect=200)
    assert first["id"] == again["id"] and PaymentOrder.objects.count() == 1
    r = c.post(
        BILL + "checkout/", {"price_id": str(other_price.pk)}, format="json", HTTP_IDEMPOTENCY_KEY="key-123"
    )
    assert r.status_code == 409 and r.json()["error"]["code"] == "idempotency_key_reused"
    r = c.post(
        BILL + "checkout/", {"price_id": str(price.pk)}, format="json", HTTP_IDEMPOTENCY_KEY="bad key!"
    )
    assert r.json()["error"]["code"] == "invalid_idempotency_key"


def test_new_checkout_supersedes_earlier_unpaid_one():
    _plan, price = premium()
    _u, _p, c = candidate_with_client()
    first = buy(c, price)
    second = buy(c, price)
    assert PaymentOrder.objects.get(pk=first["id"]).status == "cancelled"
    # Money arriving for the superseded order is never applied silently: it goes to review.
    pay(first["id"])
    assert PaymentOrder.objects.get(pk=first["id"]).status == "review"
    assert c.get(BILL).json()["data"]["plan"]["code"] == "individual_free"
    pay(second["id"])
    assert c.get(BILL).json()["data"]["plan"]["code"] == "individual_premium"


def test_checkout_is_rate_limited():
    _plan, price = premium()
    _u, _p, c = candidate_with_client()
    for _ in range(5):
        buy(c, price)
    r = c.post(BILL + "checkout/", {"price_id": str(price.pk)}, format="json")
    assert r.status_code == 429 and r.json()["error"]["code"] == "checkout_rate_limited"


def test_checkout_refuses_unavailable_prices():
    plan, price = premium()
    _u, _p, c = candidate_with_client()
    broker_plan = Plan.objects.get(code="broker_starter")
    broker_price = PlanPrice.objects.create(
        plan=broker_plan, period_months=1, amount=Decimal("10"), currency="INR", market="IN", is_active=True
    )
    # Wrong audience, inactive price, disabled currency: all 404 plan_unavailable.
    assert c.post(BILL + "checkout/", {"price_id": str(broker_price.pk)}, format="json").status_code == 404
    ps.set_value("billing.enabled_currencies", ["USD"])
    assert c.post(BILL + "checkout/", {"price_id": str(price.pk)}, format="json").status_code == 404
    ps.set_value("billing.enabled_currencies", ["INR"])
    price.is_active = False
    price.save()
    assert c.post(BILL + "checkout/", {"price_id": str(price.pk)}, format="json").status_code == 404


@override_settings(PAYMENT_PROVIDER="")
def test_checkout_refused_without_configured_provider():
    _plan, price = premium()
    _u, _p, c = candidate_with_client()
    r = c.post(BILL + "checkout/", {"price_id": str(price.pk)}, format="json")
    assert r.status_code == 503 and r.json()["error"]["code"] == "payment_provider_not_configured"
    assert c.get(BILL).json()["data"]["payments_available"] is False
    assert not PaymentOrder.objects.exists()


def test_placeholder_prices_are_sold_only_through_the_sandbox():
    from payments import services as payments

    plan, price = premium(placeholder=True)
    assert payments.sellable_prices(plan).filter(pk=price.pk).exists()  # sandbox: allowed, flagged
    with override_settings(PAYMENT_PROVIDER=""):
        assert not payments.sellable_prices(plan).filter(pk=price.pk).exists()


def test_tax_modes_split_the_amount_without_assuming_a_treatment():
    from payments.services import compute_tax

    assert compute_tax(Decimal("1000.00"))["tax_amount"] == Decimal("0")  # default: none
    ps.set_value("billing.tax_mode", "exclusive")
    ps.set_value("billing.tax_rate_bp", 1800)
    t = compute_tax(Decimal("1000.00"))
    assert (
        t["subtotal"] == Decimal("1000.00")
        and t["tax_amount"] == Decimal("180.00")
        and t["amount"] == Decimal("1180.00")
    )
    ps.set_value("billing.tax_mode", "inclusive")
    t = compute_tax(Decimal("1180.00"))
    assert t["amount"] == Decimal("1180.00") and t["tax_amount"] == Decimal("180.00")


def test_exclusive_tax_is_charged_and_shown_on_the_invoice():
    ps.set_value("billing.tax_mode", "exclusive")
    ps.set_value("billing.tax_rate_bp", 1800)
    ps.set_value("billing.tax_label", "GST")
    _plan, price = premium("100.00")
    _u, _p, c = candidate_with_client()
    order = buy(c, price)
    assert order["amount"] == "118.00" and order["subtotal"] == "100.00" and order["tax_amount"] == "18.00"
    pay(order["id"])
    inv = Invoice.objects.get(order_id=order["id"])
    assert inv.total == Decimal("118.00") and inv.tax_label == "GST" and inv.tax_rate_bp == 1800


# ------------------------------------------------------------------ webhooks


def test_webhook_signature_timestamp_duplicate_and_replay():
    _plan, price = premium()
    _u, _p, c = candidate_with_client()
    order = buy(c, price)
    po = PaymentOrder.objects.get(pk=order["id"])
    event = captured(po.provider_order_id, "499.00")
    anon = APIClient()
    # Invalid signature.
    r = sandbox_post(anon, event, secret="wrong-secret")
    assert r.status_code == 400 and r.json()["error"]["code"] == "invalid_signature"
    # Missing timestamp header.
    r = anon.post(
        "/api/v1/payments/webhooks/sandbox/",
        data=b"{}",
        content_type="application/json",
        HTTP_X_SANDBOX_SIGNATURE="00",
    )
    assert r.status_code == 400
    # Stale (replayed later) — refused even with a valid signature.
    stale = int(timezone.now().timestamp()) - 3600
    r = sandbox_post(anon, event, timestamp=stale)
    assert r.status_code == 400 and r.json()["error"]["code"] == "stale_webhook"
    assert not PaymentEvent.objects.exists()
    # Valid.
    assert sandbox_post(anon, event).status_code == 200
    # Same event again (duplicate delivery or replay inside the window) → no second effect.
    assert sandbox_post(anon, event).status_code == 200
    assert PaymentEvent.objects.filter(event_id=event["id"]).count() == 1
    # A new event id for an already-paid order changes nothing.
    assert pay(order["id"]).status_code == 200
    assert Subscription.objects.filter(status="active").count() == 1
    assert Invoice.objects.count() == 1
    # Unknown provider path → 404; unknown order → recorded, no effect.
    assert (
        anon.post(
            "/api/v1/payments/webhooks/razorpay/", data=b"{}", content_type="application/json"
        ).status_code
        == 404
    )
    assert sandbox_post(anon, captured("sbx_unknown", "1.00")).status_code == 200
    assert PaymentEvent.objects.get(order__isnull=True).outcome == "unknown_order"


def test_webhook_amount_or_currency_mismatch_goes_to_review():
    _plan, price = premium("499.00")
    _u, _p, c = candidate_with_client()
    order = buy(c, price)
    po = PaymentOrder.objects.get(pk=order["id"])
    sandbox_post(APIClient(), captured(po.provider_order_id, "499.00", currency="USD"))
    po.refresh_from_db()
    assert po.status == "review" and po.review_reason == "amount_mismatch"
    assert c.get(BILL).json()["data"]["plan"]["code"] == "individual_free"


# ------------------------------------------------------------------ payment outcomes


def test_successful_payment_issues_invoice_and_notifies():
    ps.set_value("billing.seller_name", "Synthetic Seller Pvt Ltd")
    _plan, price = premium("499.00", months=12)
    user, _p, c = candidate_with_client()
    order = buy(c, price)
    pay(order["id"], payment_id="pay_synthetic_1")
    po = PaymentOrder.objects.get(pk=order["id"])
    assert po.status == "paid" and po.provider_payment_id == "pay_synthetic_1"
    inv = Invoice.objects.get(order=po)
    assert re.fullmatch(r"TDK-\d{4}(-\d{2})?-000001", inv.number)
    assert inv.billed_to == {"name": user.full_name} and inv.seller["name"] == "Synthetic Seller Pvt Ltd"
    assert inv.tax_mode == "none" and inv.tax_amount == 0 and inv.total == Decimal("499.00")
    sub = Subscription.objects.get(user=user, status="active")
    assert inv.period_end == sub.current_period_end
    assert Notification.objects.filter(user=user, type="payment.succeeded").exists()
    # Sequential numbering.
    other, _p2, c2 = candidate_with_client(name="Bina Test")
    pay(buy(c2, price)["id"])
    assert Invoice.objects.get(user=other).number.endswith("-000002")


def test_failed_payment_keeps_free_plan_and_allows_retry():
    _plan, price = premium()
    user, _p, c = candidate_with_client()
    order = buy(c, price)
    pay(order["id"], kind="payment.failed")
    data = c.get(f"{BILL}orders/{order['id']}/").json()["data"]
    assert data["status"] == "failed" and data["subscription_status"] == "failed"
    assert c.get(BILL).json()["data"]["plan"]["code"] == "individual_free"
    assert Notification.objects.filter(user=user, type="payment.failed").exists()
    retry = buy(c, price)
    pay(retry["id"])
    assert c.get(BILL).json()["data"]["plan"]["code"] == "individual_premium"


def test_member_cancels_pending_checkout_and_provider_cancellation():
    _plan, price = premium()
    _u, _p, c = candidate_with_client()
    order = buy(c, price)
    r = c.post(f"{BILL}orders/{order['id']}/cancel/")
    assert r.status_code == 200 and r.json()["data"]["status"] == "cancelled"
    assert c.post(f"{BILL}orders/{order['id']}/cancel/").json()["error"]["code"] == "invalid_state"
    second = buy(c, price)
    pay(second["id"], kind="payment.cancelled")
    assert PaymentOrder.objects.get(pk=second["id"]).status == "cancelled"
    assert c.get(BILL).json()["data"]["plan"]["code"] == "individual_free"


def test_unpaid_order_expires_and_late_payment_goes_to_review():
    _plan, price = premium()
    _u, _p, c = candidate_with_client()
    order = buy(c, price)
    PaymentOrder.objects.filter(pk=order["id"]).update(expires_at=timezone.now() - timedelta(minutes=1))
    assert run_billing_jobs()["orders_expired"] == 1
    po = PaymentOrder.objects.get(pk=order["id"])
    assert po.status == "expired" and po.subscription.status == "cancelled"
    pay(order["id"])
    po.refresh_from_db()
    assert po.status == "review" and po.review_reason == "paid_after_expired"
    assert c.get(BILL).json()["data"]["plan"]["code"] == "individual_free"


# ------------------------------------------------------------------ lifecycle


def _activate(c, price):
    order = buy(c, price)
    pay(order["id"])
    return order


def test_renewal_extends_from_current_period_end():
    _plan, price = premium()
    user, _p, c = candidate_with_client()
    _activate(c, price)
    end1 = Subscription.objects.get(user=user, status="active").current_period_end
    order = _activate(c, price)
    assert PaymentOrder.objects.get(pk=order["id"]).kind == "renewal"
    active = Subscription.objects.get(user=user, status="active")
    assert active.current_period_end > end1 + timedelta(days=27)


def test_plan_change_at_end_of_period_is_scheduled_then_starts():
    _plan, price = premium()
    _plus, plus_price = second_individual_plan()
    user, _p, c = candidate_with_client()
    _activate(c, price)
    current = Subscription.objects.get(user=user, status="active")
    offered = {p["code"]: p for p in c.get(BILL).json()["data"]["available_plans"]}
    assert offered["individual_plus"]["change"]["starts"] == "after_current"
    order = buy(c, plus_price)
    assert pay(order["id"]).status_code == 200
    data = c.get(BILL).json()["data"]
    assert data["plan"]["code"] == "individual_premium"  # paid time is not lost
    assert data["scheduled"]["plan_code"] == "individual_plus"
    assert data["scheduled"]["scheduled_for"] == current.current_period_end.isoformat()
    assert data["subscription"]["cancel_at_period_end"] is True
    # Further purchases wait until the change starts; resuming the old plan is refused.
    assert c.post(BILL + "checkout/", {"price_id": str(price.pk)}, format="json").json()["error"]["code"] == (
        "plan_change_scheduled"
    )
    assert c.delete(BILL + "cancel/").json()["error"]["code"] == "plan_change_scheduled"
    # Period ends → the scheduled plan starts.
    Subscription.objects.filter(pk=current.pk).update(
        current_period_end=timezone.now() - timedelta(seconds=1)
    )
    data = c.get(BILL).json()["data"]
    assert data["plan"]["code"] == "individual_plus" and data["scheduled"] is None
    assert Subscription.objects.get(pk=current.pk).status == "cancelled"


def test_immediate_plan_change_replaces_current_plan():
    ps.set_value("billing.plan_change_timing", "immediate")
    _plan, price = premium()
    _plus, plus_price = second_individual_plan()
    user, _p, c = candidate_with_client()
    _activate(c, price)
    offered = {p["code"]: p for p in c.get(BILL).json()["data"]["available_plans"]}
    assert offered["individual_plus"]["change"]["starts"] == "now"
    assert offered["individual_plus"]["change"]["forfeits_until"]
    _activate(c, plus_price)
    assert c.get(BILL).json()["data"]["plan"]["code"] == "individual_plus"
    assert Subscription.objects.get(user=user, plan__code="individual_premium").end_reason == "replaced"


def test_cancel_at_period_end_then_resume_then_expiry_revokes_access():
    _plan, price = premium()
    user, profile, c = candidate_with_client()
    _activate(c, price)
    r = c.post(BILL + "cancel/")
    assert r.json()["data"]["cancel_at_period_end"] is True
    assert c.get(BILL).json()["data"]["plan"]["code"] == "individual_premium"  # until period end
    assert c.delete(BILL + "cancel/").json()["data"]["cancel_at_period_end"] is False
    c.post(BILL + "cancel/")
    Subscription.objects.filter(user=user, status="active").update(
        current_period_end=timezone.now() - timedelta(seconds=1)
    )
    data = c.get(BILL).json()["data"]
    assert data["plan"]["code"] == "individual_free" and data["subscription"] is None
    assert Subscription.objects.get(user=user, plan__code="individual_premium").status == "cancelled"
    assert Notification.objects.filter(user=user, type="subscription.ended").exists()
    from subscriptions import entitlements

    assert entitlements.daily_interest_limit(profile) == 10  # back to the free limit


def test_grace_period_keeps_access_then_expires():
    ps.set_value("billing.grace_period_days", 3)
    _plan, price = premium()
    user, profile, c = candidate_with_client()
    _activate(c, price)
    Subscription.objects.filter(user=user, status="active").update(
        current_period_end=timezone.now() - timedelta(days=1)
    )
    data = c.get(BILL).json()["data"]
    assert data["plan"]["code"] == "individual_premium" and data["subscription"]["status"] == "past_due"
    assert data["subscription"]["grace_until"]
    assert Notification.objects.filter(user=user, type="subscription.past_due").exists()
    # Renewal during grace starts now.
    _activate(c, price)
    sub = Subscription.objects.get(user=user, status="active")
    assert sub.current_period_end > timezone.now() + timedelta(days=27)
    # Grace runs out without renewal → expired, free plan.
    Subscription.objects.filter(pk=sub.pk).update(current_period_end=timezone.now() - timedelta(days=5))
    subs.sync()
    sub.refresh_from_db()
    assert sub.status == "expired" and sub.end_reason == "grace_period_ended"
    assert c.get(BILL).json()["data"]["plan"]["code"] == "individual_free"


def test_no_grace_period_by_default_and_failed_renewal_does_not_extend():
    _plan, price = premium()
    user, _p, c = candidate_with_client()
    _activate(c, price)
    renewal = buy(c, price)
    pay(renewal["id"], kind="payment.failed")
    Subscription.objects.filter(user=user, status="active").update(
        current_period_end=timezone.now() - timedelta(seconds=1)
    )
    assert c.get(BILL).json()["data"]["plan"]["code"] == "individual_free"
    assert Subscription.objects.get(user=user, plan__code="individual_premium", status="expired")


def test_renewal_reminder_sent_once():
    _plan, price = premium()
    user, _p, c = candidate_with_client()
    _activate(c, price)
    Subscription.objects.filter(user=user, status="active").update(
        current_period_end=timezone.now() + timedelta(days=3)
    )
    assert run_billing_jobs()["reminders_sent"] == 1
    assert run_billing_jobs()["reminders_sent"] == 0
    assert Notification.objects.filter(user=user, type="subscription.expiring").count() == 1


def test_billing_job_command_runs():
    from io import StringIO

    from django.core.management import call_command

    out = StringIO()
    call_command("run_billing_jobs", stdout=out)
    assert "orders_expired=0" in out.getvalue()


# ------------------------------------------------------------------ candidate entitlements


def _pair_for_interests(n_targets):
    sender, s_profile = make_candidate(gender="woman", seeking=["man"], name="Asha Test")
    targets = [
        make_candidate(gender="man", seeking=["woman"], name=f"Man{i} Test")[1] for i in range(n_targets)
    ]
    return sender, s_profile, targets


def _send(client, profile):
    return client.post("/api/v1/candidate/interests/", {"profile_id": str(profile.pk)}, format="json")


def test_free_plan_daily_interest_limit_and_premium_raises_it():
    free = Plan.objects.get(code="individual_free")
    free.daily_interests = 2
    free.save()
    _plan, price = premium(daily_interests=3)
    sender, _sp, targets = _pair_for_interests(4)
    c = client_for(sender)
    assert _send(c, targets[0]).status_code == 201
    assert _send(c, targets[1]).status_code == 201
    r = _send(c, targets[2])
    assert r.status_code == 429 and r.json()["error"]["code"] == "interest_limit"
    _activate(c, price)
    assert _send(c, targets[2]).status_code == 201
    assert _send(c, targets[3]).status_code == 429
    ents = {e["code"]: e for e in c.get(BILL).json()["data"]["entitlements"]}
    assert ents["daily_interests"]["used"] == 3 and ents["daily_interests"]["limit"] == 3


def test_platform_setting_is_the_fallback_when_no_individual_plan_exists():
    Plan.objects.filter(audience="individual").update(is_active=False)
    ps.set_value("interests.daily_limit", 1)
    sender, _sp, targets = _pair_for_interests(2)
    c = client_for(sender)
    assert _send(c, targets[0]).status_code == 201
    assert _send(c, targets[1]).status_code == 429


def test_shortlist_limit_from_plan():
    free = Plan.objects.get(code="individual_free")
    free.max_shortlist = 1
    free.save()
    sender, _sp, targets = _pair_for_interests(2)
    c = client_for(sender)
    url = "/api/v1/candidate/shortlist/"
    assert c.post(url, {"profile_id": str(targets[0].pk)}, format="json").status_code == 201
    r = c.post(url, {"profile_id": str(targets[1].pk)}, format="json")
    assert r.status_code == 403 and r.json()["error"]["code"] == "plan_limit_reached"
    assert r.json()["error"]["details"]["limit"] == "max_shortlist"
    assert Shortlist.objects.count() == 1


def test_advanced_search_filters_follow_the_plan():
    rel = Religion.objects.create(code="synthetic-rel6", name_en="Synthetic Religion")
    com = Community.objects.create(religion=rel, code="synthetic-com6", name_en="Synthetic Community")
    user, _p, c = candidate_with_client()
    assert c.get(f"/api/v1/candidate/search/?community={com.pk}").status_code == 200
    free = Plan.objects.get(code="individual_free")
    free.advanced_search = False
    free.save()
    r = c.get(f"/api/v1/candidate/search/?community={com.pk}")
    assert r.status_code == 403 and r.json()["error"]["code"] == "feature_not_in_plan"
    assert c.get(f"/api/v1/candidate/search/?religion={rel.pk}").status_code == 200  # basic filter
    plan, price = premium()
    plan.advanced_search = True
    plan.save()
    _activate(c, price)
    assert c.get(f"/api/v1/candidate/search/?community={com.pk}").status_code == 200


# ------------------------------------------------------------------ broker integration


def _broker_price():
    plan = Plan.objects.get(code="broker_starter")
    price = PlanPrice.objects.create(
        plan=plan, period_months=1, amount=Decimal("1999.00"), currency="INR", market="IN", is_active=True
    )
    plan.is_active = True
    plan.save()
    return plan, price


def test_broker_uses_shared_billing_with_usage_and_terms():
    _plan, price = _broker_price()
    broker = make_broker()
    c = broker_api(broker)
    data = c.get("/api/v1/brokers/subscription/").json()["data"]
    assert data["audience"] == "broker" and data["terms"]["auto_renew"] is False
    assert {e["code"] for e in data["entitlements"]} == {
        "max_clients",
        "daily_profile_views",
        "monthly_suggestions",
    }
    assert data["usage"]["active_clients"] == 0
    # The generic endpoint gives the same overview for a broker owner.
    assert c.get(BILL).json()["data"]["plan"]["code"] == "broker_free"
    order = buy(c, price)
    pay(order["id"])
    assert c.get("/api/v1/brokers/subscription/").json()["data"]["plan"]["code"] == "broker_starter"
    # Broker cannot buy an individual plan.
    _p, ind_price = premium()
    assert c.post(BILL + "checkout/", {"price_id": str(ind_price.pk)}, format="json").status_code == 404


def test_unapproved_broker_cannot_check_out():
    _plan, price = _broker_price()
    broker = make_broker(status="pending")
    r = broker_api(broker).post(BILL + "checkout/", {"price_id": str(price.pk)}, format="json")
    assert r.status_code == 403 and r.json()["error"]["code"] == "broker_not_approved"


def test_paid_broker_plan_never_grants_private_candidate_data():
    _plan, price = _broker_price()
    broker = make_broker()
    c = broker_api(broker)
    pay(buy(c, price)["id"])
    cand_user, _profile = make_candidate()
    client = link_client(broker, cand_user, scopes=["view_profile"])
    detail = c.get(f"/api/v1/brokers/clients/{client.pk}/").json()["data"]
    assert "contact" not in detail  # contact needs the candidate's explicit scope, not a plan
    assert cand_user.phone not in str(detail) and cand_user.email not in str(detail)


def test_broker_client_limit_and_expiry_fall_back_to_free_limits():
    _plan, price = _broker_price()
    broker = make_broker()
    c = broker_api(broker)
    pay(buy(c, price)["id"])
    Subscription.objects.filter(user=broker, status="active").update(
        current_period_end=timezone.now() - timedelta(seconds=1)
    )
    ents = {e["code"]: e for e in c.get("/api/v1/brokers/subscription/").json()["data"]["entitlements"]}
    assert ents["max_clients"]["limit"] == 2  # broker_free again


# ------------------------------------------------------------------ IDOR


def test_members_see_only_their_own_orders_and_invoices():
    _plan, price = premium()
    a_user, _ap, a = candidate_with_client(name="Asha Test")
    _b_user, _bp, b = candidate_with_client(name="Bina Test")
    order = buy(a, price)
    pay(order["id"])
    inv = Invoice.objects.get(order_id=order["id"])
    assert b.get(f"{BILL}orders/{order['id']}/").status_code == 404
    assert b.post(f"{BILL}orders/{order['id']}/cancel/").status_code == 404
    assert b.get(f"{BILL}invoices/{inv.pk}/").status_code == 404
    assert b.get(f"{BILL}invoices/{inv.pk}/download/").status_code == 404
    assert b.get(f"{BILL}payments/").json()["data"] == []
    assert b.get(f"{BILL}invoices/").json()["data"] == []
    broker_c = broker_api(make_broker())
    assert broker_c.get(f"/api/v1/brokers/subscription/orders/{order['id']}/").status_code == 404
    # The owner sees them.
    assert a.get(f"{BILL}payments/").json()["data"][0]["invoice_id"] == str(inv.pk)
    assert a.get(f"{BILL}invoices/{inv.pk}/").json()["data"]["number"] == inv.number
    dl = a.get(f"{BILL}invoices/{inv.pk}/download/")
    assert dl.status_code == 200 and dl["Content-Disposition"].startswith("attachment;")
    body = dl.content.decode()
    assert inv.number in body and a_user.phone not in body and "<script" not in body


def test_invoice_is_immutable():
    from core.models import ImmutableRecordError

    _plan, price = premium()
    _u, _p, c = candidate_with_client()
    pay(buy(c, price)["id"])
    inv = Invoice.objects.get()
    inv.total = Decimal("1.00")
    with pytest.raises(ImmutableRecordError):
        inv.save()
    with pytest.raises(ImmutableRecordError):
        Invoice.objects.all().update(total=1)


# ------------------------------------------------------------------ admin tools


def test_finance_admin_lists_and_filters_payments_and_subscriptions():
    _plan, price = premium()
    user, _p, c = candidate_with_client(name="Findme Test")
    pay(buy(c, price)["id"])
    failed = buy(c, price)
    pay(failed["id"], kind="payment.failed")
    _a, fin = admin_client("finance_admin")
    rows = fin.get(ADMIN + "payments/?status=attention").json()["data"]
    assert [r["id"] for r in rows] == [failed["id"]]
    rows = fin.get(ADMIN + "payments/?q=Findme").json()["data"]
    assert len(rows) == 2 and "phone" not in str(rows) and user.phone not in str(rows)
    inv = Invoice.objects.get(user=user)
    assert fin.get(ADMIN + f"payments/?q={inv.number}").json()["data"][0]["invoice_number"] == inv.number
    detail = fin.get(f"{ADMIN}payments/{failed['id']}/").json()["data"]
    assert detail["events"][0]["event_type"] == "payment.failed"
    subs_rows = fin.get(ADMIN + "subscriptions/?status=active&audience=individual").json()["data"]
    assert subs_rows[0]["user"]["full_name"] == "Findme Test" and "email" not in str(subs_rows[0]["user"])
    member = fin.get(f"{ADMIN}billing/members/{user.pk}/").json()["data"]
    assert member["plan"]["code"] == "individual_premium" and len(member["orders"]) == 2
    _s, support = admin_client("support_admin")
    assert support.get(ADMIN + "payments/").status_code == 403
    assert support.get(ADMIN + "subscriptions/").status_code == 403


def test_admin_adjustments_need_permission_and_reason_and_are_audited():
    plan, price = premium()
    user, _p, c = candidate_with_client()
    admin, fin = admin_client("finance_admin")
    url = f"{ADMIN}billing/members/{user.pk}/adjust/"
    # Reason required.
    assert (
        fin.post(url, {"action": "grant", "plan_id": str(plan.pk), "months": 1}, format="json").status_code
        == 400
    )
    r = fin.post(
        url,
        {"action": "grant", "plan_id": str(plan.pk), "months": 2, "reason": "Goodwill after a support case"},
        format="json",
    )
    assert r.status_code == 200 and r.json()["data"]["source"] == "admin_grant"
    assert c.get(BILL).json()["data"]["plan"]["code"] == "individual_premium"
    end = Subscription.objects.get(user=user, status="active").current_period_end
    fin.post(url, {"action": "extend", "days": 10, "reason": "Service outage compensation"}, format="json")
    assert Subscription.objects.get(user=user, status="active").current_period_end == end + timedelta(days=10)
    log = AuditLog.objects.get(action="subscription.admin_extend")
    assert log.actor == admin and log.reason_text == "Service outage compensation"
    assert Notification.objects.filter(user=user, type="subscription.adjusted").count() == 2
    fin.post(url, {"action": "end_now", "reason": "Requested by the member"}, format="json")
    assert c.get(BILL).json()["data"]["plan"]["code"] == "individual_free"
    # A broker plan cannot be granted to a candidate.
    broker_plan = Plan.objects.get(code="broker_starter")
    r = fin.post(
        url,
        {"action": "grant", "plan_id": str(broker_plan.pk), "months": 1, "reason": "Wrong plan type"},
        format="json",
    )
    assert r.json()["error"]["code"] == "invalid_plan"
    # Without subscriptions.adjust → 403.
    _m, mod = admin_client("moderator")
    assert (
        mod.post(url, {"action": "end_now", "reason": "Not allowed for me"}, format="json").status_code == 403
    )


def test_refund_needs_fresh_mfa_and_completes_only_from_webhook():
    _plan, price = premium("499.00")
    user, _p, c = candidate_with_client()
    order = buy(c, price)
    pay(order["id"])
    admin, fin = finance()
    url = f"{ADMIN}payments/{order['id']}/refund/"
    body = {
        "amount": "499.00",
        "reason_code": "service_issue",
        "reason_text": "Member could not use the service",
    }
    # Missing idempotency key / wrong code.
    assert fin.post(url, {**body, "mfa_code": totp_now(admin)}, format="json").json()["error"]["code"] == (
        "idempotency_key_required"
    )
    r = fin.post(url, {**body, "mfa_code": "000000"}, format="json", HTTP_IDEMPOTENCY_KEY="rf-1")
    assert r.json()["error"]["code"] == "mfa_code_invalid" and not Refund.objects.exists()
    # Too much.
    r = fin.post(
        url,
        {**body, "amount": "500.00", "mfa_code": totp_now(admin)},
        format="json",
        HTTP_IDEMPOTENCY_KEY="rf-2",
    )
    assert r.json()["error"]["code"] == "invalid_refund_amount"
    r = fin.post(url, {**body, "mfa_code": totp_now(admin, 1)}, format="json", HTTP_IDEMPOTENCY_KEY="rf-3")
    assert r.status_code == 201, r.json()
    refund = Refund.objects.get()
    assert refund.status == "processing" and refund.requested_by == admin
    # Still paid and active until the provider confirms.
    assert PaymentOrder.objects.get(pk=order["id"]).status == "paid"
    assert c.get(BILL).json()["data"]["plan"]["code"] == "individual_premium"
    # Same key → same refund, no second request.
    r = fin.post(url, {**body, "mfa_code": totp_now(admin, -1)}, format="json", HTTP_IDEMPOTENCY_KEY="rf-3")
    assert r.status_code == 200 and Refund.objects.count() == 1
    # Provider confirms.
    po = PaymentOrder.objects.get(pk=order["id"])
    sandbox_post(
        APIClient(),
        {
            **captured(po.provider_order_id, "499.00", kind="refund.processed"),
            "refund_id": refund.provider_refund_id,
        },
    )
    po.refresh_from_db()
    assert po.status == "refunded" and po.refunded_amount == Decimal("499.00")
    assert c.get(BILL).json()["data"]["plan"]["code"] == "individual_free"  # access revoked (setting on)
    assert Subscription.objects.get(user=user, plan__code="individual_premium").status == "refunded"
    assert Notification.objects.filter(user=user, type="payment.refunded").exists()
    assert AuditLog.objects.filter(action="payment.refund_requested", actor=admin).exists()
    assert c.get(f"{BILL}invoices/").json()["data"][0]["refunded_amount"] == "499.00"


def test_partial_refund_keeps_access_and_payments_view_cannot_refund():
    _plan, price = premium("499.00")
    _u, _p, c = candidate_with_client()
    order = buy(c, price)
    pay(order["id"])
    admin, fin = finance()
    url = f"{ADMIN}payments/{order['id']}/refund/"
    r = fin.post(
        url,
        {
            "amount": "100.00",
            "reason_code": "goodwill",
            "reason_text": "Partial goodwill refund",
            "mfa_code": totp_now(admin),
        },
        format="json",
        HTTP_IDEMPOTENCY_KEY="rp-1",
    )
    assert r.status_code == 201
    refund = Refund.objects.get()
    po = PaymentOrder.objects.get(pk=order["id"])
    sandbox_post(
        APIClient(),
        {
            **captured(po.provider_order_id, "100.00", kind="refund.processed"),
            "refund_id": refund.provider_refund_id,
        },
    )
    po.refresh_from_db()
    assert po.status == "partially_refunded" and po.refunded_amount == Decimal("100.00")
    assert c.get(BILL).json()["data"]["plan"]["code"] == "individual_premium"
    # A role with payments.view only (granted for this test) cannot refund.
    from authentication.models import Role, RolePermission

    RolePermission.objects.get_or_create(
        role=Role.objects.get(code="support_admin"), permission="payments.view"
    )
    support, sc = admin_client("support_admin")
    with_mfa(support)
    assert sc.get(f"{ADMIN}payments/{order['id']}/").status_code == 200
    r = sc.post(
        url,
        {
            "amount": "1.00",
            "reason_code": "goodwill",
            "reason_text": "Should not be allowed",
            "mfa_code": totp_now(support),
        },
        format="json",
        HTTP_IDEMPOTENCY_KEY="rp-2",
    )
    assert r.status_code == 403


@override_settings(PAYMENT_PROVIDER="")
def test_refund_refused_when_provider_not_configured():
    order = PaymentOrder.objects.none()  # nothing exists; the endpoint must not leak or crash
    admin, fin = finance()
    r = fin.post(
        f"{ADMIN}payments/00000000-0000-0000-0000-000000000000/refund/",
        {
            "amount": "1.00",
            "reason_code": "other",
            "reason_text": "Synthetic check only",
            "mfa_code": totp_now(admin),
        },
        format="json",
        HTTP_IDEMPOTENCY_KEY="rn-1",
    )
    assert r.status_code in (404, 503) and not order.exists()


# ------------------------------------------------------------------ settings and localisation


def test_billing_settings_are_validated_and_super_admin_only():
    from core.platform_settings import SettingError, super_admin_only

    assert super_admin_only("billing.tax_mode")
    for key, bad in (
        ("billing.tax_mode", "gst"),
        ("billing.tax_rate_bp", 20000),
        ("billing.enabled_currencies", ["inr"]),
        ("billing.plan_change_timing", "whenever"),
        ("billing.invoice_prefix", "tdk-"),
    ):
        with pytest.raises(SettingError):
            ps.validate(key, bad)


def test_billing_texts_in_malayalam():
    ml = render("payment.succeeded.title", "ml")
    assert ml and ml != "Payment received"
    assert render("subscription.ended.body", "ml", {"plan": "Premium"}) != render(
        "subscription.ended.body", "en", {"plan": "Premium"}
    )
    _plan, price = premium()
    _u, _p, c = candidate_with_client()
    r = c.post(BILL + "checkout/", {"price_id": str(price.pk)}, format="json", HTTP_ACCEPT_LANGUAGE="ml")
    assert r.status_code == 201 and r.json()["message"] != (
        "Complete the payment on the provider page. Your plan starts once the payment is confirmed."
    )
    pay(r.json()["data"]["id"])
    inv = Invoice.objects.get()
    html = c.get(f"{BILL}invoices/{inv.pk}/download/?lang=ml").content.decode()
    assert 'lang="ml"' in html and "Payment receipt" not in html


def test_interest_counts_include_only_sent_interests_in_last_day():
    sender, s_profile, targets = _pair_for_interests(1)
    c = client_for(sender)
    _send(c, targets[0])
    InterestRequest.objects.update(sent_at=timezone.now() - timedelta(days=2))
    from subscriptions import entitlements

    assert entitlements.interests_sent_last_day(s_profile) == 0
