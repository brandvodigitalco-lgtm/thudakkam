"""Sign-in matrix (D-16): mobile OTP is always required; a password is an optional extra factor."""

from datetime import timedelta

import pytest
from django.utils import timezone

from authentication.models import User, UserSession
from core import platform_settings as ps

from .conftest import last_code, make_user, next_phone


def send_login_otp(api, phone):
    res = api.post("/api/v1/auth/send-otp/", {"phone": phone, "purpose": "login"}, format="json")
    assert res.status_code == 200


def login(api, phone, code=None, **extra):
    if code is None:
        send_login_otp(api, phone)
        code = last_code(phone)
    return api.post("/api/v1/auth/login/", {"phone": phone, "code": code, **extra}, format="json")


def test_otp_login_returns_tokens_and_creates_session(api, candidate):
    res = login(api, candidate.phone, device_name="Pixel", platform="android")
    assert res.status_code == 200, res.json()
    data = res.json()["data"]["tokens"]
    session = UserSession.objects.get(id=data["session_id"])
    assert session.amr == ["otp"] and session.platform == "android"
    candidate.refresh_from_db()
    assert candidate.last_login is not None


def test_login_without_valid_otp_fails(api, candidate):
    send_login_otp(api, candidate.phone)
    wrong = "000000" if last_code(candidate.phone) != "000000" else "111111"
    res = login(api, candidate.phone, code=wrong)
    assert res.status_code == 400
    assert res.json()["error"]["code"] == "otp_invalid"


def test_unknown_number_gets_generic_error(api):
    res = login(api, next_phone(), code="123456")
    assert res.status_code == 400
    assert res.json()["error"]["code"] == "otp_invalid"


def test_password_alone_never_signs_in(api):
    """Even with a correct password, no OTP means no session."""
    ps.set_value("auth.password_mode", "optional")
    user = make_user(password="A-strong-pass-2026")
    res = api.post(
        "/api/v1/auth/login/",
        {"phone": user.phone, "code": "", "password": "A-strong-pass-2026"},
        format="json",
    )
    assert res.status_code == 400
    assert not UserSession.objects.filter(user=user).exists()


def test_password_mode_disabled_ignores_password(api, candidate):
    res = login(api, candidate.phone, password="anything")
    assert res.status_code == 200


def test_optional_mode_user_with_password_must_supply_it(api):
    ps.set_value("auth.password_mode", "optional")
    user = make_user(password="A-strong-pass-2026")
    send_login_otp(api, user.phone)
    missing = login(api, user.phone, code=last_code(user.phone))
    assert missing.status_code == 403
    assert missing.json()["error"]["code"] == "password_required"
    ok = login(api, user.phone, code=last_code(user.phone), password="A-strong-pass-2026")
    assert ok.status_code == 200
    assert UserSession.objects.get(id=ok.json()["data"]["tokens"]["session_id"]).amr == ["otp", "pwd"]


def test_optional_mode_user_without_password_uses_otp_only(api, candidate):
    ps.set_value("auth.password_mode", "optional")
    assert login(api, candidate.phone).status_code == 200


def test_required_for_roles(api):
    ps.set_value("auth.password_mode", "required_for_roles")
    ps.set_value("auth.password_required_roles", ["broker_owner"])
    broker = make_user("broker_owner")
    res = login(api, broker.phone)
    assert res.status_code == 403
    assert res.json()["error"]["code"] == "password_required"
    candidate = make_user("candidate")
    assert login(api, candidate.phone).status_code == 200


def test_wrong_password_counts_towards_lockout(api):
    ps.set_value("auth.password_mode", "optional")
    user = make_user(password="A-strong-pass-2026")
    send_login_otp(api, user.phone)
    code = last_code(user.phone)
    for _ in range(5):
        res = login(api, user.phone, code=code, password="wrong-password")
        assert res.json()["error"]["code"] == "credentials_invalid"
    user.refresh_from_db()
    assert user.locked_until and user.locked_until > timezone.now()
    res = login(api, user.phone, code=code, password="A-strong-pass-2026")
    assert res.status_code == 429
    assert res.json()["error"]["code"] == "account_locked"


def test_wrong_otps_lock_account(api, candidate):
    for _ in range(5):
        login(api, candidate.phone, code="000001")
    candidate.refresh_from_db()
    assert candidate.is_locked()


def test_lock_expires(api, candidate):
    User.objects.filter(id=candidate.id).update(locked_until=timezone.now() - timedelta(minutes=1))
    assert login(api, candidate.phone).status_code == 200


@pytest.mark.parametrize("status", [User.Status.SUSPENDED, User.Status.DEACTIVATED])
def test_inactive_accounts_cannot_sign_in(api, status):
    user = make_user()
    User.objects.filter(id=user.id).update(status=status)
    res = login(api, user.phone, code="123456")
    assert res.status_code == 403
    assert res.json()["error"]["code"] == "account_suspended"


def test_auth_config_is_public(api):
    res = api.get("/api/v1/auth/config/")
    assert res.status_code == 200
    data = res.json()["data"]
    assert data["allowed_phone_regions"] == ["IN"]
    assert data["password_mode"] == "disabled"
    assert data["languages"] == ["en", "ml"]
