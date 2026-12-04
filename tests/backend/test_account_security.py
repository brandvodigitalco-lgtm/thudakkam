"""Password change, email change and account recovery (D-15, D-16).

Every account has a password. Changing it needs the current password and a step-up OTP; recovery
needs a code sent by SMS AND a code sent by email."""

import re

from django.core import mail
from rest_framework.test import APIClient

from authentication.models import OTPVerification, User, UserSession
from core.models import AuditLog

from .conftest import TEST_PASSWORD, client_for, last_code, make_user, next_phone, sign_in, tokens_for

NEW_PASSWORD = "A-brand-new-pass-2027"  # noqa: S105 - synthetic test value
RESET_REQUEST = "/api/v1/auth/password/reset/request/"
RESET = "/api/v1/auth/password/reset/"


def step_up_code(client, user):
    assert client.post("/api/v1/auth/send-otp/", {"purpose": "step_up"}, format="json").status_code == 200
    return last_code(user.phone)


def last_email_code(address: str) -> str:
    for message in reversed(mail.outbox):
        if address in message.to:
            return re.search(r"\b(\d{6})\b", message.body).group(1)
    raise AssertionError(f"No email sent to {address}")


# ------------------------------------------------------------------ change password


def change_password(client, user, **overrides):
    body = {
        "code": step_up_code(client, user),
        "current_password": TEST_PASSWORD,
        "new_password": NEW_PASSWORD,
        **overrides,
    }
    return client.post("/api/v1/auth/password/", body, format="json")


def test_change_password_signs_out_other_devices(candidate):
    other = tokens_for(candidate)
    client = client_for(candidate)
    res = change_password(client, candidate)
    assert res.status_code == 200, res.json()
    assert res.json()["data"]["other_sessions_signed_out"] == 1
    candidate.refresh_from_db()
    assert candidate.check_password(NEW_PASSWORD)
    assert UserSession.objects.get(id=other["session_id"]).revoked_at is not None
    assert client.get("/api/v1/auth/me/").status_code == 200  # this device stays signed in
    assert AuditLog.objects.filter(action="auth.password_changed", target_id=str(candidate.id)).exists()


def test_change_password_needs_the_current_password(candidate_client, candidate):
    res = change_password(candidate_client, candidate, current_password="not-my-password-1")
    assert res.status_code == 400
    assert "current_password" in res.json()["error"]["details"]
    candidate.refresh_from_db()
    assert candidate.check_password(TEST_PASSWORD)


def test_weak_new_password_rejected(candidate_client, candidate):
    res = change_password(candidate_client, candidate, new_password="12345678")
    assert res.status_code == 400
    assert "password" in res.json()["error"]["details"]


def test_change_password_requires_valid_step_up(candidate_client):
    res = candidate_client.post(
        "/api/v1/auth/password/",
        {"code": "000000", "current_password": TEST_PASSWORD, "new_password": NEW_PASSWORD},
        format="json",
    )
    assert res.status_code == 400
    assert res.json()["error"]["code"] == "otp_invalid"


def test_password_cannot_be_removed(candidate_client):
    res = candidate_client.delete("/api/v1/auth/password/", {"code": "123456"}, format="json")
    assert res.status_code == 405


# ------------------------------------------------------------------ change email


def test_change_email_with_password_and_step_up(candidate_client, candidate):
    code = step_up_code(candidate_client, candidate)
    res = candidate_client.post(
        "/api/v1/auth/email/change/",
        {"code": code, "email": "New.Address@Example.test", "current_password": TEST_PASSWORD},
        format="json",
    )
    assert res.status_code == 200, res.json()
    candidate.refresh_from_db()
    assert candidate.email == "new.address@example.test" and candidate.email_verified_at is None


def test_change_email_needs_the_current_password(candidate_client, candidate):
    code = step_up_code(candidate_client, candidate)
    res = candidate_client.post(
        "/api/v1/auth/email/change/",
        {"code": code, "email": "other@example.test", "current_password": "wrong-password-1"},
        format="json",
    )
    assert res.status_code == 400
    assert "current_password" in res.json()["error"]["details"]


def test_change_email_to_taken_address(candidate_client):
    make_user(email="taken2@example.test")
    res = candidate_client.post(
        "/api/v1/auth/email/change/",
        {"code": "123456", "email": "TAKEN2@example.test", "current_password": TEST_PASSWORD},
        format="json",
    )
    assert res.status_code == 409
    assert res.json()["error"]["code"] == "email_taken"


# ------------------------------------------------------------------ account recovery


def request_reset(api, identifier):
    res = api.post(RESET_REQUEST, {"identifier": identifier}, format="json")
    assert res.status_code == 200
    return res


def test_reset_sends_one_code_by_sms_and_another_by_email(api, candidate):
    request_reset(api, candidate.email)
    assert last_code(candidate.phone) and last_email_code(candidate.email)
    records = OTPVerification.objects.filter(user=candidate, purpose="password_reset")
    assert sorted(records.values_list("channel", flat=True)) == ["email", "sms"]


def test_reset_with_both_codes_sets_password_and_signs_out_everywhere(candidate):
    existing = tokens_for(candidate)
    User.objects.filter(id=candidate.id).update(failed_login_count=3)
    api = APIClient()
    request_reset(api, candidate.phone)
    res = api.post(
        RESET,
        {
            "identifier": candidate.phone,
            "sms_code": last_code(candidate.phone),
            "email_code": last_email_code(candidate.email),
            "new_password": NEW_PASSWORD,
        },
        format="json",
    )
    assert res.status_code == 200, res.json()
    candidate.refresh_from_db()
    assert candidate.check_password(NEW_PASSWORD) and candidate.failed_login_count == 0
    assert UserSession.objects.get(id=existing["session_id"]).revoked_at is not None
    assert AuditLog.objects.filter(action="auth.password_reset", target_id=str(candidate.id)).exists()
    # Signing in still needs the new password AND a mobile OTP.
    assert sign_in(APIClient(), candidate, password=NEW_PASSWORD).status_code == 200


def test_reset_needs_both_codes(api, candidate):
    request_reset(api, candidate.phone)
    res = api.post(
        RESET,
        {
            "identifier": candidate.phone,
            "sms_code": last_code(candidate.phone),
            "email_code": "000000" if last_email_code(candidate.email) != "000000" else "111111",
            "new_password": NEW_PASSWORD,
        },
        format="json",
    )
    assert res.status_code == 400
    assert res.json()["error"]["code"] == "otp_invalid"
    candidate.refresh_from_db()
    assert candidate.check_password(TEST_PASSWORD)


def test_reset_request_looks_the_same_for_unknown_accounts(api):
    known = make_user()
    a = request_reset(api, known.phone).json()
    b = request_reset(api, next_phone()).json()
    c = request_reset(api, "nobody@example.test").json()
    assert a["message"] == b["message"] == c["message"]
    assert a["data"] == b["data"] == c["data"]


def test_reset_for_unknown_account_fails_generically(api):
    res = api.post(
        RESET,
        {
            "identifier": next_phone(),
            "sms_code": "123456",
            "email_code": "123456",
            "new_password": NEW_PASSWORD,
        },
        format="json",
    )
    assert res.status_code == 400
    assert res.json()["error"]["code"] == "otp_invalid"


def test_suspended_accounts_get_no_reset_codes(api):
    user = make_user()
    User.objects.filter(id=user.id).update(status=User.Status.SUSPENDED)
    mail.outbox.clear()
    request_reset(api, user.email)
    assert not OTPVerification.objects.filter(user=user, purpose="password_reset").exists()
    assert mail.outbox == []


def test_reset_lets_a_legacy_account_without_password_sign_in(api):
    legacy = make_user(password=None)
    request_reset(api, legacy.email)
    res = api.post(
        RESET,
        {
            "identifier": legacy.email,
            "sms_code": last_code(legacy.phone),
            "email_code": last_email_code(legacy.email),
            "new_password": NEW_PASSWORD,
        },
        format="json",
    )
    assert res.status_code == 200
    assert sign_in(APIClient(), legacy, password=NEW_PASSWORD).status_code == 200


def test_reset_codes_never_returned_outside_development(api, candidate):
    data = request_reset(api, candidate.phone).json()["data"]
    assert "dev_codes" not in data
