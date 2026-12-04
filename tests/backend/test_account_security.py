"""Step-up protected account changes: password (optional factor) and email."""

from core import platform_settings as ps
from core.models import AuditLog

from .conftest import last_code, make_user


def step_up_code(client, user):
    assert client.post("/api/v1/auth/send-otp/", {"purpose": "step_up"}, format="json").status_code == 200
    return last_code(user.phone)


def test_set_password_blocked_when_disabled(candidate_client, candidate):
    res = candidate_client.post(
        "/api/v1/auth/password/", {"code": "123456", "password": "A-strong-pass-2026"}, format="json"
    )
    assert res.status_code == 403
    assert res.json()["error"]["code"] == "password_disabled"


def test_set_and_remove_password_with_step_up(candidate_client, candidate):
    ps.set_value("auth.password_mode", "optional")
    code = step_up_code(candidate_client, candidate)
    res = candidate_client.post(
        "/api/v1/auth/password/", {"code": code, "password": "A-strong-pass-2026"}, format="json"
    )
    assert res.status_code == 200, res.json()
    candidate.refresh_from_db()
    assert candidate.check_password("A-strong-pass-2026")
    assert AuditLog.objects.filter(action="auth.password_set").exists()

    code = step_up_code(candidate_client, candidate)
    assert candidate_client.delete("/api/v1/auth/password/", {"code": code}, format="json").status_code == 200
    candidate.refresh_from_db()
    assert not candidate.has_usable_password()


def test_weak_password_rejected(candidate_client, candidate):
    ps.set_value("auth.password_mode", "optional")
    code = step_up_code(candidate_client, candidate)
    res = candidate_client.post(
        "/api/v1/auth/password/", {"code": code, "password": "12345678"}, format="json"
    )
    assert res.status_code == 400
    assert "password" in res.json()["error"]["details"]


def test_password_change_requires_valid_step_up(candidate_client):
    ps.set_value("auth.password_mode", "optional")
    res = candidate_client.post(
        "/api/v1/auth/password/", {"code": "000000", "password": "A-strong-pass-2026"}, format="json"
    )
    assert res.status_code == 400
    assert res.json()["error"]["code"] == "otp_invalid"


def test_cannot_remove_required_password(candidate):
    from .conftest import client_for

    ps.set_value("auth.password_mode", "required_for_roles")
    ps.set_value("auth.password_required_roles", ["broker_owner"])
    broker = make_user("broker_owner", password="A-strong-pass-2026")
    client = client_for(broker)
    code = step_up_code(client, broker)
    res = client.delete("/api/v1/auth/password/", {"code": code}, format="json")
    assert res.status_code == 403
    assert res.json()["error"]["code"] == "password_required"


def test_change_email_with_step_up(candidate_client, candidate):
    code = step_up_code(candidate_client, candidate)
    res = candidate_client.post(
        "/api/v1/auth/email/change/", {"code": code, "email": "New.Address@Example.test"}, format="json"
    )
    assert res.status_code == 200
    candidate.refresh_from_db()
    assert candidate.email == "new.address@example.test" and candidate.email_verified_at is None


def test_change_email_to_taken_address(candidate_client):
    make_user(email="taken2@example.test")
    res = candidate_client.post(
        "/api/v1/auth/email/change/", {"code": "123456", "email": "TAKEN2@example.test"}, format="json"
    )
    assert res.status_code == 409
    assert res.json()["error"]["code"] == "email_taken"
