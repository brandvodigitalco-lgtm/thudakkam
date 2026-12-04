"""Admin API: role scoping, reasons, audit trail, self-protection (rule 13 / SECURITY.md §4)."""

import pytest
from django.core import mail

from authentication.models import User, UserSession
from core import platform_settings as ps
from core.models import AuditLog, CMSPage, Religion, TranslationString
from notifications.models import Notification

from .conftest import admin_client, make_user, tokens_for

REASON = {"reason_code": "policy_violation", "reason_text": "Synthetic test case"}


def test_dashboard_counts(super_admin):
    _admin, client = super_admin
    make_user("candidate")
    data = client.get("/api/v1/admin/dashboard/").json()["data"]
    assert data["users_total"] >= 2 and data["users_by_role"]["candidate"] >= 1


@pytest.mark.parametrize("role", ["support_admin", "moderator", "verification_officer", "finance_admin"])
def test_any_privileged_role_sees_dashboard(role):
    _u, client = admin_client(role)
    assert client.get("/api/v1/admin/dashboard/").status_code == 200


@pytest.mark.parametrize(
    "role,expected",
    [("support_admin", 200), ("moderator", 200), ("finance_admin", 403), ("verification_officer", 403)],
)
def test_user_list_role_scoping(role, expected):
    _u, client = admin_client(role)
    assert client.get("/api/v1/admin/users/").status_code == expected


def test_user_list_masks_contact_details_and_detail_is_audited():
    admin, client = admin_client("support_admin")
    target = make_user(email="private.person@example.test")
    listed = client.get(f"/api/v1/admin/users/?search={target.phone[-6:]}").json()["data"]
    assert len(listed) == 1
    assert listed[0]["phone"] != target.phone and "******" in listed[0]["phone"]
    assert listed[0]["email"] == "p***@example.test"

    detail = client.get(f"/api/v1/admin/users/{target.id}/").json()["data"]
    assert detail["phone"] == target.phone and detail["email"] == target.email
    log = AuditLog.objects.get(action="admin.user_viewed", target_id=str(target.id))
    assert log.actor_id == admin.id and log.actor_role == "support_admin"


def test_user_list_filters(super_admin):
    _a, client = super_admin
    broker = make_user("broker_owner")
    User.objects.filter(id=broker.id).update(status=User.Status.SUSPENDED)
    ids = [
        u["id"] for u in client.get("/api/v1/admin/users/?role=broker_owner&status=suspended").json()["data"]
    ]
    assert ids == [str(broker.id)]


def test_suspend_requires_reason():
    _a, client = admin_client("moderator")
    target = make_user()
    res = client.post(f"/api/v1/admin/users/{target.id}/suspend/", {}, format="json")
    assert res.status_code == 400 and "reason_code" in res.json()["error"]["details"]


def test_suspend_revokes_sessions_notifies_and_audits(django_capture_on_commit_callbacks):
    admin, client = admin_client("moderator")
    target = make_user()
    target_tokens = tokens_for(target)
    with django_capture_on_commit_callbacks(execute=True):
        res = client.post(f"/api/v1/admin/users/{target.id}/suspend/", REASON, format="json")
    assert res.status_code == 200
    target.refresh_from_db()
    assert target.status == User.Status.SUSPENDED
    assert UserSession.objects.get(id=target_tokens["session_id"]).revoked_reason == "suspended"
    assert Notification.objects.filter(user=target, title_key="account.suspended.title").exists()
    assert mail.outbox and mail.outbox[-1].to == [target.email]
    log = AuditLog.objects.get(action="admin.user_suspended")
    assert log.reason_code == "policy_violation" and log.before == {"status": "active"}

    again = client.post(f"/api/v1/admin/users/{target.id}/suspend/", REASON, format="json")
    assert again.status_code == 409 and again.json()["error"]["code"] == "invalid_transition"

    back = client.post(f"/api/v1/admin/users/{target.id}/reactivate/", REASON, format="json")
    assert back.status_code == 200
    target.refresh_from_db()
    assert target.status == User.Status.ACTIVE
    assert AuditLog.objects.filter(action="admin.user_reactivated").exists()


def test_cannot_suspend_self():
    admin, client = admin_client("moderator")
    res = client.post(f"/api/v1/admin/users/{admin.id}/suspend/", REASON, format="json")
    assert res.status_code == 403 and res.json()["error"]["code"] == "self_action_forbidden"


def test_moderator_cannot_suspend_super_admin():
    _m, client = admin_client("moderator")
    boss = make_user("super_admin")
    assert client.post(f"/api/v1/admin/users/{boss.id}/suspend/", REASON, format="json").status_code == 403


def test_support_admin_cannot_suspend():
    _s, client = admin_client("support_admin")
    target = make_user()
    assert client.post(f"/api/v1/admin/users/{target.id}/suspend/", REASON, format="json").status_code == 403


def test_role_grant_and_revoke_super_admin_only():
    _m, moderator = admin_client("moderator")
    target = make_user()
    body = {"role": "verification_officer", **REASON}
    assert moderator.post(f"/api/v1/admin/users/{target.id}/roles/", body, format="json").status_code == 403

    _s, client = admin_client("super_admin")
    target_tokens = tokens_for(target)
    res = client.post(f"/api/v1/admin/users/{target.id}/roles/", body, format="json")
    assert res.status_code == 200 and "verification_officer" in res.json()["data"]["roles"]
    # A privilege change forces a fresh sign-in (with MFA) on every device.
    assert UserSession.objects.get(id=target_tokens["session_id"]).revoked_reason == "privilege_change"
    assert client.post(f"/api/v1/admin/users/{target.id}/roles/", body, format="json").status_code == 409

    res = client.delete(f"/api/v1/admin/users/{target.id}/roles/verification_officer/", REASON, format="json")
    assert res.status_code == 200 and res.json()["data"]["roles"] == ["candidate"]
    assert AuditLog.objects.filter(action__in=["admin.role_granted", "admin.role_revoked"]).count() == 2


def test_cannot_remove_own_super_admin_role(super_admin):
    admin, client = super_admin
    res = client.delete(f"/api/v1/admin/users/{admin.id}/roles/super_admin/", REASON, format="json")
    assert res.status_code == 403


def test_unknown_user_404(super_admin):
    _a, client = super_admin
    res = client.get("/api/v1/admin/users/00000000-0000-0000-0000-000000000000/")
    assert res.status_code == 404 and res.json()["error"]["code"] == "not_found"


def test_audit_log_list_super_admin_only(super_admin):
    _a, client = super_admin
    make_user()
    assert client.get("/api/v1/admin/audit-logs/").status_code == 200
    _s, support = admin_client("support_admin")
    assert support.get("/api/v1/admin/audit-logs/").status_code == 403


def test_reference_data_create_and_update_audited(super_admin):
    _a, client = super_admin
    res = client.post(
        "/api/v1/admin/reference/religions/",
        {"code": "synthetic", "name_en": "Synthetic", "name_ml": "", **REASON},
        format="json",
    )
    assert res.status_code == 201, res.json()
    pk = res.json()["data"]["id"]
    res = client.patch(f"/api/v1/admin/reference/religions/{pk}/", {"is_active": False}, format="json")
    assert res.status_code == 200 and Religion.objects.get(pk=pk).is_active is False
    assert AuditLog.objects.filter(
        action="admin.reference_updated.religions", before__is_active=True
    ).exists()
    assert client.get("/api/v1/admin/reference/unknown/").status_code == 404


def test_translations_crud(super_admin):
    _s, client = admin_client("support_admin")
    res = client.post(
        "/api/v1/admin/translations/", {"namespace": "web", "key": "hi", "value_en": "Hi"}, format="json"
    )
    assert res.status_code == 201
    pk = res.json()["data"]["id"]
    assert client.get("/api/v1/admin/translations/?missing_ml=true").json()["meta"]["total"] == 1
    client.patch(f"/api/v1/admin/translations/{pk}/", {"value_ml": "ഹായ്"}, format="json")
    assert TranslationString.objects.get(pk=pk).value_ml == "ഹായ്"


def test_cms_versions_and_publish():
    _s, client = admin_client("support_admin")
    body = {"slug": "privacy", "locale": "en", "title": "Privacy", "body": "v1"}
    first = client.post("/api/v1/admin/cms/pages/", body, format="json").json()["data"]
    second = client.post("/api/v1/admin/cms/pages/", {**body, "body": "v2"}, format="json").json()["data"]
    assert (first["version"], second["version"]) == (1, 2) and second["status"] == "draft"
    res = client.post(f"/api/v1/admin/cms/pages/{second['id']}/publish/", {}, format="json")
    assert res.status_code == 200
    assert CMSPage.objects.get(id=second["id"]).status == "published"


def test_settings_read_and_validated_update(super_admin):
    _a, client = super_admin
    data = client.get("/api/v1/admin/settings/").json()["data"]
    assert data["values"]["i18n.default_language"] == "en"
    assert "auth.password_mode" not in data["values"]  # retired: passwords are mandatory (D-16)

    no_reason = client.patch(
        "/api/v1/admin/settings/", {"values": {"auth.otp_ttl_seconds": 240}}, format="json"
    )
    assert no_reason.status_code == 400

    bad = client.patch(
        "/api/v1/admin/settings/",
        {"values": {"i18n.default_language": "fr", "auth.otp_ttl_seconds": "x", "nope": 1}, **REASON},
        format="json",
    )
    assert bad.status_code == 400
    assert set(bad.json()["error"]["details"]["values"]) == {
        "i18n.default_language",
        "auth.otp_ttl_seconds",
        "nope",
    }

    good = client.patch(
        "/api/v1/admin/settings/", {"values": {"i18n.default_language": "ml"}, **REASON}, format="json"
    )
    assert good.status_code == 200 and ps.get("i18n.default_language") == "ml"
    log = AuditLog.objects.get(action="admin.setting_updated")
    assert log.before == {"value": "en"} and log.after == {"value": "ml"}


def test_settings_super_admin_only():
    _s, client = admin_client("support_admin")
    assert client.get("/api/v1/admin/settings/").status_code == 403
