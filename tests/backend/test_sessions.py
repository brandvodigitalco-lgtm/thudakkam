"""JWT sessions: rotation, reuse detection, logout, revocation (SECURITY.md §2)."""

from datetime import timedelta

import pytest
from django.utils import timezone

from authentication.models import User, UserSession
from core.models import AuditLog

from .conftest import client_for, last_code, make_user, tokens_for


def bearer(api, access):
    api.credentials(HTTP_AUTHORIZATION=f"Bearer {access}")
    return api


def test_me_requires_authentication(api):
    res = api.get("/api/v1/auth/me/")
    assert res.status_code == 401
    assert res.json()["success"] is False
    assert res.json()["error"]["code"] == "not_authenticated"


def test_me_returns_profile(candidate_client, candidate):
    res = candidate_client.get("/api/v1/auth/me/")
    assert res.status_code == 200
    data = res.json()["data"]
    assert data["phone"] == candidate.phone
    assert data["has_password"] is False and data["mfa_enabled"] is False


def test_me_update_cannot_change_phone_or_email(candidate_client, candidate):
    res = candidate_client.patch(
        "/api/v1/auth/me/",
        {
            "full_name": "New Name",
            "preferred_language": "ml",
            "phone": "+919999999999",
            "email": "x@example.test",
        },
        format="json",
    )
    assert res.status_code == 200
    candidate.refresh_from_db()
    assert candidate.full_name == "New Name" and candidate.preferred_language == "ml"
    assert candidate.phone != "+919999999999" and candidate.email != "x@example.test"


def test_refresh_rotates_and_detects_reuse(api, candidate):
    issued = tokens_for(candidate)
    first = api.post("/api/v1/auth/refresh/", {"refresh": issued["refresh"]}, format="json")
    assert first.status_code == 200
    new = first.json()["data"]["tokens"]
    assert new["refresh"] != issued["refresh"] and new["session_id"] == issued["session_id"]

    reused = api.post("/api/v1/auth/refresh/", {"refresh": issued["refresh"]}, format="json")
    assert reused.status_code == 401
    assert reused.json()["error"]["code"] == "token_reused"
    session = UserSession.objects.get(id=issued["session_id"])
    assert session.revoked_reason == "refresh_token_reuse"
    assert AuditLog.objects.filter(action="auth.refresh_token_reuse").exists()

    # The thief's rotated token and the access token both stop working.
    assert api.post("/api/v1/auth/refresh/", {"refresh": new["refresh"]}, format="json").status_code == 401
    assert bearer(api, new["access"]).get("/api/v1/auth/me/").status_code == 401


def test_garbage_refresh_token(api):
    res = api.post("/api/v1/auth/refresh/", {"refresh": "not.a.jwt"}, format="json")
    assert res.status_code == 401
    assert res.json()["error"]["code"] == "token_invalid"


def test_access_token_cannot_be_used_as_refresh(api, candidate):
    issued = tokens_for(candidate)
    res = api.post("/api/v1/auth/refresh/", {"refresh": issued["access"]}, format="json")
    assert res.status_code == 401


def test_logout_revokes_session_and_refresh(api, candidate):
    issued = tokens_for(candidate)
    bearer(api, issued["access"])
    assert api.post("/api/v1/auth/logout/", {"refresh": issued["refresh"]}, format="json").status_code == 200
    assert api.get("/api/v1/auth/me/").status_code == 401
    api.credentials()
    assert api.post("/api/v1/auth/refresh/", {"refresh": issued["refresh"]}, format="json").status_code == 401


def test_logout_all_revokes_every_session(api, candidate):
    a, b = tokens_for(candidate), tokens_for(candidate)
    res = bearer(api, a["access"]).post("/api/v1/auth/logout-all/")
    assert res.json()["data"]["sessions_revoked"] == 2
    assert bearer(api, b["access"]).get("/api/v1/auth/me/").status_code == 401


def test_list_and_revoke_own_sessions(api, candidate):
    a, b = tokens_for(candidate), tokens_for(candidate)
    bearer(api, a["access"])
    listed = api.get("/api/v1/auth/sessions/").json()["data"]
    assert {s["id"] for s in listed} == {a["session_id"], b["session_id"]}
    assert [s["current"] for s in listed if s["id"] == a["session_id"]] == [True]
    assert api.delete(f"/api/v1/auth/sessions/{b['session_id']}/").status_code == 200
    assert bearer(api, b["access"]).get("/api/v1/auth/me/").status_code == 401


def test_cannot_revoke_someone_elses_session(candidate_client):
    other = tokens_for(make_user())
    res = candidate_client.delete(f"/api/v1/auth/sessions/{other['session_id']}/")
    assert res.status_code == 404
    assert UserSession.objects.get(id=other["session_id"]).revoked_at is None


def test_suspension_takes_effect_immediately(api, candidate):
    issued = tokens_for(candidate)
    User.objects.filter(id=candidate.id).update(status=User.Status.SUSPENDED)
    res = bearer(api, issued["access"]).get("/api/v1/auth/me/")
    assert res.status_code == 401
    assert res.json()["error"]["code"] == "account_suspended"


def test_admin_session_idle_timeout(api):
    admin = make_user("support_admin")
    issued = tokens_for(admin, amr=("otp", "mfa", "totp"))
    UserSession.objects.filter(id=issued["session_id"]).update(
        last_used_at=timezone.now() - timedelta(minutes=31)
    )
    res = bearer(api, issued["access"]).get("/api/v1/auth/me/")
    assert res.status_code == 401


def test_candidate_session_has_no_idle_timeout(api, candidate):
    issued = tokens_for(candidate)
    UserSession.objects.filter(id=issued["session_id"]).update(
        last_used_at=timezone.now() - timedelta(days=2)
    )
    assert bearer(api, issued["access"]).get("/api/v1/auth/me/").status_code == 200


def test_device_token_register_and_remove(candidate_client):
    res = candidate_client.post(
        "/api/v1/devices/", {"platform": "android", "token": "synthetic-fcm-token"}, format="json"
    )
    assert res.status_code == 201
    device_id = res.json()["data"]["id"]
    assert candidate_client.delete(f"/api/v1/devices/{device_id}/").status_code == 200
    assert candidate_client.delete(f"/api/v1/devices/{device_id}/").status_code == 404


def test_client_for_helper_works(candidate):
    assert client_for(candidate).get("/api/v1/auth/me/").status_code == 200


@pytest.mark.parametrize(
    ("user_agent", "label"),
    [
        (
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) "
            "Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0",
            "Edge on Windows",
        ),
        (
            "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) "
            "Chrome/131.0.0.0 Mobile Safari/537.36",
            "Chrome on Android",
        ),
        (
            "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 "
            "(KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1",
            "Safari on iPhone",
        ),
        ("Mozilla/5.0 (X11; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0", "Firefox on Linux"),
        ("curl/8.5.0", ""),
        ("", ""),
    ],
)
def test_describe_user_agent(user_agent, label):
    from core.request_meta import describe_user_agent

    assert describe_user_agent(user_agent) == label


def test_session_device_name_falls_back_to_user_agent(api, candidate):
    from authentication.models import UserSession

    phone = candidate.phone
    api.post("/api/v1/auth/send-otp/", {"phone": phone, "purpose": "login"}, format="json")
    res = api.post(
        "/api/v1/auth/login/",
        {"phone": phone, "code": last_code(phone), "platform": "web"},
        format="json",
        HTTP_USER_AGENT="Mozilla/5.0 (X11; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0",
    )
    assert res.status_code == 200
    session = UserSession.objects.get(id=res.json()["data"]["tokens"]["session_id"])
    assert session.device_name == "Firefox on Linux"
    assert session.platform == "web"


def test_explicit_device_name_wins(api, candidate):
    from authentication.models import UserSession

    phone = candidate.phone
    api.post("/api/v1/auth/send-otp/", {"phone": phone, "purpose": "login"}, format="json")
    res = api.post(
        "/api/v1/auth/login/",
        {"phone": phone, "code": last_code(phone), "device_name": "Anu's Pixel", "platform": "android"},
        format="json",
        HTTP_USER_AGENT="Dart/3.6 (dart:io)",
    )
    session = UserSession.objects.get(id=res.json()["data"]["tokens"]["session_id"])
    assert session.device_name == "Anu's Pixel"
