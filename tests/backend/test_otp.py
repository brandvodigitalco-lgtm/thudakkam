from datetime import timedelta

import pytest
from django.utils import timezone

from authentication import otp
from authentication.models import OTPVerification
from core.exceptions import AppError, RateLimited
from notifications.providers import ConsoleSMSProvider

from .conftest import last_code, next_phone

REG = OTPVerification.Purpose.REGISTER


def _allow_resend(phone):
    OTPVerification.objects.filter(destination=phone).update(resend_available_at=timezone.now())


def test_code_is_hashed_and_delivered():
    phone = next_phone()
    record, code = otp.issue_otp(phone, REG)
    assert len(code) == 6 and code.isdigit()
    assert code not in record.code_hash
    assert record.code_hash == otp._hash(phone, REG, code)
    assert last_code(phone) == code
    assert ConsoleSMSProvider.outbox[-1]["template_id"] == "otp"


def test_verify_succeeds_once():
    phone = next_phone()
    _r, code = otp.issue_otp(phone, REG)
    assert otp.verify_otp(phone, REG, code).consumed_at is not None
    with pytest.raises(AppError) as exc:
        otp.verify_otp(phone, REG, code)
    assert exc.value.error_code == "otp_invalid"


def test_wrong_purpose_does_not_verify():
    phone = next_phone()
    _r, code = otp.issue_otp(phone, REG)
    with pytest.raises(AppError):
        otp.verify_otp(phone, OTPVerification.Purpose.LOGIN, code)


def test_expired_code_rejected():
    phone = next_phone()
    record, code = otp.issue_otp(phone, REG)
    OTPVerification.objects.filter(id=record.id).update(expires_at=timezone.now() - timedelta(seconds=1))
    with pytest.raises(AppError) as exc:
        otp.verify_otp(phone, REG, code)
    assert exc.value.error_code == "otp_expired"


def test_attempts_are_counted_and_lock_after_five():
    phone = next_phone()
    record, code = otp.issue_otp(phone, REG)
    wrong = "000000" if code != "000000" else "111111"
    for expected in range(1, 5):
        with pytest.raises(AppError):
            otp.verify_otp(phone, REG, wrong)
        record.refresh_from_db()
        assert record.attempts == expected  # committed even though an error was raised
    with pytest.raises(AppError):
        otp.verify_otp(phone, REG, wrong)
    record.refresh_from_db()
    assert record.consumed_at is not None
    with pytest.raises(AppError):
        otp.verify_otp(phone, REG, code)  # correct code no longer works


def test_resend_cooldown():
    phone = next_phone()
    otp.issue_otp(phone, REG)
    with pytest.raises(RateLimited) as exc:
        otp.issue_otp(phone, REG)
    assert exc.value.error_code == "otp_resend_too_soon"
    assert exc.value.retry_after > 0


def test_new_code_invalidates_previous():
    phone = next_phone()
    _r, first = otp.issue_otp(phone, REG)
    _allow_resend(phone)
    _r, second = otp.issue_otp(phone, REG)
    if first != second:
        with pytest.raises(AppError):
            otp.verify_otp(phone, REG, first)
    assert otp.verify_otp(phone, REG, second)


def test_per_phone_send_limit():
    phone = next_phone()
    for _ in range(3):
        otp.issue_otp(phone, REG)
        _allow_resend(phone)
    with pytest.raises(RateLimited) as exc:
        otp.issue_otp(phone, REG)
    assert exc.value.error_code == "otp_rate_limited"


def test_per_ip_send_limit():
    for _ in range(10):
        otp.issue_otp(next_phone(), REG, ip="203.0.113.7")
    with pytest.raises(RateLimited):
        otp.issue_otp(next_phone(), REG, ip="203.0.113.7")


def test_send_otp_endpoint_does_not_return_code_outside_development(api):
    phone = next_phone()
    res = api.post("/api/v1/auth/send-otp/", {"phone": phone, "purpose": "register"}, format="json")
    assert res.status_code == 200
    assert "dev_code" not in res.json()["data"]
    assert res.json()["data"]["expires_in"] == 300


def test_send_otp_rate_limit_returns_429_with_retry_after(api):
    phone = next_phone()
    api.post("/api/v1/auth/send-otp/", {"phone": phone, "purpose": "register"}, format="json")
    res = api.post("/api/v1/auth/send-otp/", {"phone": phone, "purpose": "register"}, format="json")
    assert res.status_code == 429
    assert res.json()["error"]["code"] == "otp_resend_too_soon"
    assert "Retry-After" in res.headers


def test_login_otp_does_not_reveal_unregistered_numbers(api, candidate):
    unknown = next_phone()
    a = api.post("/api/v1/auth/send-otp/", {"phone": unknown, "purpose": "login"}, format="json")
    b = api.post("/api/v1/auth/send-otp/", {"phone": candidate.phone, "purpose": "login"}, format="json")
    assert a.status_code == b.status_code == 200
    assert a.json()["message"] == b.json()["message"]
    assert not [m for m in ConsoleSMSProvider.outbox if m["to"] == unknown]


def test_step_up_otp_requires_authentication(api):
    res = api.post("/api/v1/auth/send-otp/", {"purpose": "step_up"}, format="json")
    assert res.status_code == 401
