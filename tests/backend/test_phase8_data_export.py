"""Phase 8 — self-service data export (product report §9, §14, §16). Synthetic data only.

The export needs a step-up OTP, is limited per day, is audited, contains the member's own data,
and never contains secrets, other members' contact details or messages other members sent."""

import json
import re

import pytest
from django.core.cache import cache
from rest_framework.test import APIClient

from core import platform_settings as ps
from core.models import AuditLog

from .conftest import client_for, last_code
from .phase3_helpers import make_candidate, make_guardian

pytestmark = pytest.mark.django_db
EXPORT = "/api/v1/account/export/"
C = "/api/v1/candidate/"


@pytest.fixture(autouse=True)
def _clear_cache():
    cache.clear()


def _code(api, user):
    assert api.post("/api/v1/auth/send-otp/", {"purpose": "step_up"}, format="json").status_code == 200
    return last_code(user.phone)


def _export(api, user):
    return api.post(EXPORT, {"code": _code(api, user)}, format="json")


def _matched_pair():
    au, alice = make_candidate(gender="woman", seeking=["man"], name="Alice Export")
    bu, bob = make_candidate(gender="man", seeking=["woman"], name="Bobby Export")
    a, b = client_for(au), client_for(bu)
    iid = a.post(C + "interests/", {"profile_id": str(bob.pk)}, format="json").json()["data"]["id"]
    assert b.post(f"{C}interests/{iid}/accept/").status_code == 200
    conv = a.get(C + "conversations/").json()["data"][0]["id"]
    assert a.post(
        f"{C}conversations/{conv}/messages/", {"body": "Hello from Alice"}, format="json"
    ).status_code in (200, 201)
    assert b.post(
        f"{C}conversations/{conv}/messages/", {"body": "Private reply from Bobby"}, format="json"
    ).status_code in (200, 201)
    return (au, alice, a), (bu, bob, b)


SENSITIVE = re.compile(r"(password$|hash|secret|encrypted|token|^ip$|user_agent|fingerprint|otp)", re.I)


def _sensitive_keys(obj) -> set:
    found = set()
    if isinstance(obj, dict):
        for k, v in obj.items():
            if SENSITIVE.search(k) and k != "has_password":
                found.add(k)
            found |= _sensitive_keys(v)
    elif isinstance(obj, list):
        for v in obj:
            found |= _sensitive_keys(v)
    return found


def test_export_requires_sign_in_and_a_step_up_code():
    assert APIClient().post(EXPORT, {"code": "123456"}, format="json").status_code == 401
    au, _alice = make_candidate(name="Alice Export")
    api = client_for(au)
    assert api.post(EXPORT, {}, format="json").status_code == 400
    res = api.post(EXPORT, {"code": "000000"}, format="json")
    assert res.status_code == 400 and res.json()["error"]["code"] == "otp_invalid"
    assert not AuditLog.objects.filter(action="account.data_exported").exists()


def test_candidate_export_contains_own_data_only():
    (au, alice, a), (bu, bob, _b) = _matched_pair()
    _cu, carl = make_candidate(gender="man", seeking=["woman"], name="Carl Export")
    a.post(C + "shortlist/", {"profile_id": str(carl.pk), "note": "Synthetic note"}, format="json")
    res = _export(a, au)
    assert res.status_code == 200, res.content
    data = res.json()["data"]
    assert data["format_version"] == 1
    assert data["account"]["phone"] == au.phone
    assert data["candidate"]["profile"]["id"] == str(alice.pk)
    assert data["candidate"]["connections"][0]["profile_code"] == bob.profile_code
    assert [i["direction"] for i in data["candidate"]["interests"]] == ["sent"]
    assert data["candidate"]["shortlist"][0]["note"] == "Synthetic note"
    assert [m["body"] for m in data["candidate"]["messages_sent"]] == ["Hello from Alice"]
    text = json.dumps(data)
    # Never: the other member's messages, contact details or name; never secrets or hashes.
    for absent in ("Private reply from Bobby", bu.phone, bu.email, bob.owner_user.full_name):
        assert absent not in text
    assert _sensitive_keys(data) == set()
    log = AuditLog.objects.get(action="account.data_exported")
    assert log.target_id == str(au.pk)


def test_export_is_limited_per_day():
    ps.set_value("account.data_exports_per_day", 1)
    au, _alice = make_candidate(name="Alice Export")
    api = client_for(au)
    assert _export(api, au).status_code == 200
    res = api.post(EXPORT, {"code": "123456"}, format="json")
    assert res.status_code == 429 and res.json()["error"]["code"] == "export_limit"


def test_guardian_can_export_their_own_account():
    guardian = make_guardian()
    api = client_for(guardian)
    res = _export(api, guardian)
    assert res.status_code == 200
    data = res.json()["data"]
    assert data["candidate"] is None and data["account"]["phone"] == guardian.phone


def test_export_message_in_malayalam():
    au, _alice = make_candidate(name="Alice Export")
    api = client_for(au)
    res = api.post(EXPORT, {"code": _code(api, au)}, format="json", HTTP_ACCEPT_LANGUAGE="ml")
    assert res.status_code == 200
    assert any("ഀ" <= ch <= "ൿ" for ch in res.json()["message"])


def test_export_includes_moderation_actions_and_own_appeals_without_internal_details():
    from moderation import services as ms

    from .conftest import admin_client

    au, _alice = make_candidate(name="Alice Export")
    mod_user, _mod = admin_client("moderator")
    action = ms.take_action(
        target_id=au.pk,
        action="restrict_interests",
        reason="Internal note: synthetic spam signal",
        actor=mod_user,
        actor_role="moderator",
    )
    api = client_for(au)
    statement = "I believe this restriction was a mistake; please look again at my account."
    assert (
        api.post(
            "/api/v1/account/appeals/",
            {"kind": "moderation_action", "moderation_action_id": str(action.pk), "statement": statement},
            format="json",
        ).status_code
        == 201
    )
    res = _export(api, au)
    assert res.status_code == 200, res.content
    body = res.json()["data"]
    actions = body["moderation_actions_on_my_account"]
    assert [a["id"] for a in actions] == [str(action.pk)]
    assert actions[0]["action"] == "restrict_interests" and actions[0]["lifted_at"] is None
    appeals = body["my_appeals"]
    assert len(appeals) == 1 and appeals[0]["statement"] == statement and appeals[0]["status"] == "open"
    text = json.dumps(body)
    assert "Internal note" not in text
    assert str(mod_user.pk) not in text
    assert "decided_by" not in appeals[0] and "reason" not in actions[0]
