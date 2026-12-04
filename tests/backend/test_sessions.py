"""JWT sessions: rotation, reuse detection, logout, revocation (SECURITY.md §2)."""

from datetime import timedelta

from django.utils import timezone

from authentication.models import User, UserSession
from core.models import AuditLog

from .conftest import client_for, make_user, tokens_for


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
