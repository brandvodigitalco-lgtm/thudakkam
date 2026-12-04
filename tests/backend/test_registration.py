"""Registration: mobile OTP first, then account details (D-1, D-15, D-16)."""

import pytest

from authentication.models import User
from core.models import AuditLog as CoreAuditLog

from .conftest import last_code, make_user, next_phone

TERMS = "2026-12-01"


def verify_phone(api, phone):
    api.post("/api/v1/auth/send-otp/", {"phone": phone, "purpose": "register"}, format="json")
    res = api.post(
        "/api/v1/auth/verify-otp/",
        {"phone": phone, "purpose": "register", "code": last_code(phone)},
        format="json",
    )
    assert res.status_code == 200, res.json()
    return res.json()["data"]["verification_token"]


def register(api, token, **overrides):
    body = {
        "verification_token": token,
        "full_name": "Anu Test",
        "email": f"anu{next_phone()[-6:]}@Example.test",
        "account_type": "candidate",
        "preferred_language": "ml",
        "is_adult_confirmed": True,
        "terms_version": TERMS,
        **overrides,
    }
    return api.post("/api/v1/auth/register/", body, format="json")


def test_full_registration_flow(api):
    phone = next_phone()
    res = register(api, verify_phone(api, phone), email="Anu.Mixed@Example.TEST")
    assert res.status_code == 201, res.json()
    body = res.json()
    assert body["success"] is True
    user = User.objects.get(phone=phone)
    assert user.email == "anu.mixed@example.test"  # normalised, unique case-insensitively
    assert user.phone_verified_at and user.is_adult_confirmed_at
    assert user.terms_version_accepted == TERMS
    assert not user.has_usable_password()  # password is optional and off by default
    assert body["data"]["user"]["roles"] == ["candidate"]
    assert body["data"]["user"]["workspaces"] == ["candidate"]
    assert set(body["data"]["tokens"]) >= {"access", "refresh", "session_id"}
    assert CoreAuditLog.objects.filter(action="auth.register", target_id=str(user.id)).exists()


@pytest.mark.parametrize("account_type,workspace", [("guardian", "guardian"), ("broker_owner", "broker")])
def test_other_self_registration_roles(api, account_type, workspace):
    res = register(api, verify_phone(api, next_phone()), account_type=account_type)
    assert res.status_code == 201
    assert res.json()["data"]["user"]["workspaces"] == [workspace]


@pytest.mark.parametrize("account_type", ["super_admin", "moderator", "broker_staff", "finance_admin"])
def test_privileged_roles_cannot_self_register(api, account_type):
    res = register(api, verify_phone(api, next_phone()), account_type=account_type)
    assert res.status_code == 400
    assert res.json()["error"]["code"] == "validation_error"


def test_email_is_mandatory(api):
    token = verify_phone(api, next_phone())
    res = register(api, token, email="")
    assert res.status_code == 400
    assert "email" in res.json()["error"]["details"]


def test_invalid_email_rejected(api):
    res = register(api, verify_phone(api, next_phone()), email="not-an-email")
    assert res.status_code == 400


def test_adult_confirmation_required(api):
    res = register(api, verify_phone(api, next_phone()), is_adult_confirmed=False)
    assert res.status_code == 400
    assert "is_adult_confirmed" in res.json()["error"]["details"]


def test_current_terms_version_required(api):
    res = register(api, verify_phone(api, next_phone()), terms_version="2020-01-01")
    assert res.status_code == 400
    assert "terms_version" in res.json()["error"]["details"]


def test_registration_requires_verified_phone(api):
    res = register(api, "forged-token")
    assert res.status_code == 400
    assert res.json()["error"]["code"] == "verification_token_invalid"


def test_verification_token_single_use(api):
    token = verify_phone(api, next_phone())
    assert register(api, token).status_code == 201
    again = register(api, token)
    assert again.status_code == 400
    assert again.json()["error"]["code"] == "verification_token_invalid"


def test_duplicate_email_case_insensitive(api):
    make_user(email="taken@example.test")
    res = register(api, verify_phone(api, next_phone()), email="TAKEN@example.test")
    assert res.status_code == 409
    assert res.json()["error"]["code"] == "email_taken"


def test_duplicate_phone(api):
    existing = make_user()
    res = register(api, verify_phone(api, existing.phone))
    assert res.status_code == 409
    assert res.json()["error"]["code"] == "phone_taken"


def test_password_rejected_when_password_mode_disabled(api):
    res = register(api, verify_phone(api, next_phone()), password="A-strong-pass-2026")
    assert res.status_code == 400
    assert "password" in res.json()["error"]["details"]


def test_password_accepted_when_optional(api):
    from core import platform_settings as ps

    ps.set_value("auth.password_mode", "optional")
    phone = next_phone()
    res = register(api, verify_phone(api, phone), password="A-strong-pass-2026")
    assert res.status_code == 201
    assert User.objects.get(phone=phone).has_usable_password()


def test_wrong_registration_code_rejected(api):
    phone = next_phone()
    api.post("/api/v1/auth/send-otp/", {"phone": phone, "purpose": "register"}, format="json")
    wrong = "000000" if last_code(phone) != "000000" else "111111"
    res = api.post(
        "/api/v1/auth/verify-otp/", {"phone": phone, "purpose": "register", "code": wrong}, format="json"
    )
    assert res.status_code == 400
    assert res.json()["error"]["code"] == "otp_invalid"
