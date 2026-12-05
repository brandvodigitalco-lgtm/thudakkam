"""Synthetic builders for Phase 4 (broker) tests. No real personal data."""

import hashlib
import hmac
import json
import time
import uuid

from django.utils import timezone

from brokers import services as bs
from brokers.models import BrokerProfile
from core.models import Language

from .conftest import client_for, make_user

BROKER_SCOPES = [
    "view_profile",
    "edit_profile",
    "suggest_matches",
    "view_interest_status",
    "send_interest",
    "view_contact_details",
]


def malayalam() -> Language:
    lang, _ = Language.objects.get_or_create(code="ml", defaults={"name_en": "Malayalam", "name_ml": "മലയാളം"})
    return lang


def make_broker(
    name="Joseph Broker", *, status="approved", business="Kerala Alliances (synthetic)", roles=()
):
    user = make_user("broker_owner", *roles)
    user.full_name = name
    user.save(update_fields=["full_name"])
    bp = bs.broker_profile_of(user)
    bp.business_name = business
    bp.service_areas = ["Kochi", "Thrissur"]
    if status != "pending":
        bp.submitted_at = timezone.now()
    bp.status = status
    bp.save()
    bp.languages.set([malayalam()])
    return user


def broker_api(broker):
    return client_for(broker)


def link_client(broker, candidate_user, scopes=None, label="Client A"):
    """Full real flow: broker invites by phone, candidate accepts, candidate grants scopes."""
    inv = bs.create_invitation(broker, channel="phone", contact=candidate_user.phone, client_label=label)
    client = bs.accept_invitation(candidate_user, bs.resolve_invitation(candidate_user, invitation_id=inv.pk))
    if scopes:
        grants = scopes if isinstance(scopes, dict) else {s: [] for s in scopes}
        bs.set_permissions(candidate_user, client, grants)
    client.refresh_from_db()
    return client


def sandbox_post(api, payload: dict, secret="test-sandbox-webhook-secret", timestamp=None):  # noqa: S107
    """Signs like the sandbox provider: HMAC-SHA256 over "{timestamp}." + raw body (test-only secret)."""
    body = json.dumps(payload).encode()
    stamp = str(int(time.time()) if timestamp is None else timestamp)
    sig = hmac.new(secret.encode(), f"{stamp}.".encode() + body, hashlib.sha256).hexdigest()
    return api.post(
        "/api/v1/payments/webhooks/sandbox/",
        data=body,
        content_type="application/json",
        HTTP_X_SANDBOX_SIGNATURE=sig,
        HTTP_X_SANDBOX_TIMESTAMP=stamp,
    )


def captured(order_id_provider: str, amount: str, currency="INR", kind="payment.captured", event_id=None):
    return {
        "id": event_id or f"evt_{uuid.uuid4().hex}",
        "type": kind,
        "order_id": order_id_provider,
        "amount": amount,
        "currency": currency,
    }


def approved_profile(user) -> BrokerProfile:
    return BrokerProfile.objects.get(user=user)
