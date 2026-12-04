"""Sign-in (D-16, final): mobile number or email + password, then a mobile OTP. Both are required;
neither alone signs anyone in. Privileged roles add an authenticator (test_mfa.py)."""

from datetime import timedelta

import pytest
from django.utils import timezone

from authentication.models import OTPVerification, User, UserSession
from notifications.providers import ConsoleSMSProvider

from .conftest import TEST_PASSWORD, last_code, make_user, next_phone, sign_in, start_sign_in

VERIFY = "/api/v1/auth/login/verify/"


def test_password_then_otp_returns_tokens_and_creates_session(api, candidate):
    res = sign_in(api, candidate, device_name="Pixel", platform="android")
    assert res.status_code == 200, res.json()
    data = res.json()["data"]["tokens"]
    session = UserSession.objects.get(id=data["session_id"])
    assert sorted(session.amr) == ["otp", "pwd"] and session.platform == "android"
    candidate.refresh_from_db()
    assert candidate.last_login is not None


@pytest.mark.parametrize("identifier", ["phone", "national", "email", "EMAIL"])
def test_identifier_can_be_mobile_or_email(api, identifier):
    user = make_user(email="asha.sign-in@example.test")
    value = {
        "phone": user.phone,
        "national": user.phone[3:],
        "email": user.email,
        "EMAIL": user.email.upper(),
    }[identifier]
    assert sign_in(api, user, identifier=value).status_code == 200


def test_password_step_sends_otp_and_returns_a_challenge(api, candidate):
    res = start_sign_in(api, candidate.email)
    assert res.status_code == 200
    data = res.json()["data"]
    assert data["otp_required"] is True and data["challenge"]
    assert data["phone_hint"].endswith(candidate.phone[-3:]) and candidate.phone not in data["phone_hint"]
    assert ConsoleSMSProvider.outbox[-1]["to"] == candidate.phone
    assert "tokens" not in data
    assert not UserSession.objects.filter(user=candidate).exists()


def test_correct_password_without_otp_never_signs_in(api, candidate):
    challenge = start_sign_in(api, candidate.phone).json()["data"]["challenge"]
    res = api.post(VERIFY, {"challenge": challenge, "code": ""}, format="json")
    assert res.status_code == 400
    assert not UserSession.objects.filter(user=candidate).exists()


def test_otp_alone_never_signs_in(api, candidate):
    """There is no OTP-only route: login OTPs cannot be requested directly and verify needs a challenge."""
    res = api.post("/api/v1/auth/send-otp/", {"phone": candidate.phone, "purpose": "login"}, format="json")
    assert res.status_code == 400
    assert ConsoleSMSProvider.outbox == []
    res = api.post(VERIFY, {"challenge": "forged", "code": "123456"}, format="json")
    assert res.status_code == 400
    assert res.json()["error"]["code"] == "login_challenge_invalid"


def test_wrong_password_gets_generic_error_and_sends_no_sms(api, candidate):
    res = start_sign_in(api, candidate.phone, "wrong-password-123")
    assert res.status_code == 400
    assert res.json()["error"]["code"] == "credentials_invalid"
    assert ConsoleSMSProvider.outbox == []


@pytest.mark.parametrize("identifier", ["unknown-phone", "unknown-email", "not-an-identifier"])
def test_unknown_identifier_gets_the_same_generic_error(api, identifier):
    value = {
        "unknown-phone": next_phone(),
        "unknown-email": "nobody@example.test",
        "not-an-identifier": "12345",
    }[identifier]
    res = start_sign_in(api, value)
    assert res.status_code == 400
    assert res.json()["error"]["code"] == "credentials_invalid"
    assert ConsoleSMSProvider.outbox == []


def test_account_without_password_cannot_sign_in(api):
    """Accounts created before passwords became mandatory must use account recovery first."""
    legacy = make_user(password=None)
    res = start_sign_in(api, legacy.phone, "anything-at-all-1")
    assert res.json()["error"]["code"] == "credentials_invalid"


def test_wrong_otp_is_rejected(api, candidate):
    challenge = start_sign_in(api, candidate.phone).json()["data"]["challenge"]
    wrong = "000000" if last_code(candidate.phone) != "000000" else "111111"
    res = api.post(VERIFY, {"challenge": challenge, "code": wrong}, format="json")
    assert res.status_code == 400
    assert res.json()["error"]["code"] == "otp_invalid"


def test_challenge_stops_working_after_a_password_change(api, candidate):
    challenge = start_sign_in(api, candidate.phone).json()["data"]["challenge"]
    code = last_code(candidate.phone)
    candidate.set_password("A-different-pass-2027")
    candidate.save()
    res = api.post(VERIFY, {"challenge": challenge, "code": code}, format="json")
    assert res.json()["error"]["code"] == "login_challenge_invalid"


def test_resend_sends_a_new_code_after_the_cool_down(api, candidate):
    challenge = start_sign_in(api, candidate.phone).json()["data"]["challenge"]
    too_soon = api.post("/api/v1/auth/login/resend/", {"challenge": challenge}, format="json")
    assert too_soon.status_code == 429
    OTPVerification.objects.filter(destination=candidate.phone).update(resend_available_at=timezone.now())
    res = api.post("/api/v1/auth/login/resend/", {"challenge": challenge}, format="json")
    assert res.status_code == 200
    ok = api.post(VERIFY, {"challenge": challenge, "code": last_code(candidate.phone)}, format="json")
    assert ok.status_code == 200


def test_wrong_passwords_lock_the_account(api, candidate):
    for _ in range(5):
        res = start_sign_in(api, candidate.phone, "wrong-password-123")
        assert res.json()["error"]["code"] == "credentials_invalid"
    candidate.refresh_from_db()
    assert candidate.locked_until and candidate.locked_until > timezone.now()
    res = start_sign_in(api, candidate.phone, TEST_PASSWORD)
    assert res.status_code == 429
    assert res.json()["error"]["code"] == "account_locked"


def test_wrong_otps_lock_the_account(api, candidate):
    challenge = start_sign_in(api, candidate.phone).json()["data"]["challenge"]
    for _ in range(5):
        api.post(VERIFY, {"challenge": challenge, "code": "000001"}, format="json")
    candidate.refresh_from_db()
    assert candidate.is_locked()


def test_lock_expires(api, candidate):
    User.objects.filter(id=candidate.id).update(locked_until=timezone.now() - timedelta(minutes=1))
    assert sign_in(api, candidate).status_code == 200


@pytest.mark.parametrize("status", [User.Status.SUSPENDED, User.Status.DEACTIVATED])
def test_inactive_accounts_cannot_sign_in(api, status):
    user = make_user()
    User.objects.filter(id=user.id).update(status=status)
    res = start_sign_in(api, user.phone)
    assert res.status_code == 403
    assert res.json()["error"]["code"] == "account_suspended"
    assert ConsoleSMSProvider.outbox == []


def test_suspension_between_steps_blocks_sign_in(api, candidate):
    challenge = start_sign_in(api, candidate.phone).json()["data"]["challenge"]
    code = last_code(candidate.phone)
    User.objects.filter(id=candidate.id).update(status=User.Status.SUSPENDED)
    res = api.post(VERIFY, {"challenge": challenge, "code": code}, format="json")
    assert res.json()["error"]["code"] == "account_suspended"


def test_auth_config_is_public(api):
    res = api.get("/api/v1/auth/config/")
    assert res.status_code == 200
    data = res.json()["data"]
    assert data["allowed_phone_regions"] == ["IN"]
    assert data["password_required"] is True
    assert data["login_identifiers"] == ["phone", "email"]
    assert data["password_min_length"] == 10
    assert data["languages"] == ["en", "ml"]
