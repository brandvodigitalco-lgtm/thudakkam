"""Phase 5 — configurable admin role permissions and anti-escalation rules."""

import pytest

from authentication.admin_permissions import CATALOGUE, DEFAULT_MATRIX
from authentication.models import RolePermission
from core.models import AuditLog

from .conftest import admin_client, client_for, make_user

pytestmark = pytest.mark.django_db
REASON = {"reason_code": "policy_change", "reason_text": "Synthetic test"}


def test_seeded_matrix_matches_catalogue_defaults():
    for role, perms in DEFAULT_MATRIX.items():
        stored = set(RolePermission.objects.filter(role__code=role).values_list("permission", flat=True))
        assert stored == set(perms), role
        assert stored <= set(CATALOGUE)


def test_me_lists_admin_permissions_only_for_admins():
    _a, client = admin_client("finance_admin")
    perms = client.get("/api/v1/auth/me/").json()["data"]["admin_permissions"]
    assert set(perms) == set(DEFAULT_MATRIX["finance_admin"])
    _s, boss = admin_client("super_admin")
    assert set(boss.get("/api/v1/auth/me/").json()["data"]["admin_permissions"]) == set(CATALOGUE)
    assert (
        client_for(make_user("candidate")).get("/api/v1/auth/me/").json()["data"]["admin_permissions"] == []
    )


def test_only_super_admin_reads_and_changes_role_permissions():
    for role in ("moderator", "verification_officer", "support_admin", "finance_admin"):
        _u, client = admin_client(role)
        assert client.get("/api/v1/admin/roles/").status_code == 403
        res = client.put(
            "/api/v1/admin/roles/finance_admin/permissions/", {"permissions": [], **REASON}, format="json"
        )
        assert res.status_code == 403
    _s, boss = admin_client("super_admin")
    data = boss.get("/api/v1/admin/roles/").json()["data"]
    assert {r["code"] for r in data["roles"]} >= {"super_admin", "moderator", "support_admin"}
    assert {c["code"] for c in data["catalogue"] if c["locked"]} == {"roles.manage", "permissions.manage"}


def test_permission_change_applies_on_next_request_and_is_audited():
    _f, finance = admin_client("finance_admin")
    assert finance.get("/api/v1/admin/plans/").status_code == 200
    _s, boss = admin_client("super_admin")
    res = boss.put(
        "/api/v1/admin/roles/finance_admin/permissions/",
        {"permissions": ["dashboard.view", "payments.view"], **REASON},
        format="json",
    )
    assert res.status_code == 200 and res.json()["data"]["permissions"] == ["dashboard.view", "payments.view"]
    assert finance.get("/api/v1/admin/plans/").status_code == 403
    log = AuditLog.objects.get(action="admin.role_permissions_changed")
    assert "plans.manage" in log.before["permissions"] and "plans.manage" not in log.after["permissions"]
    assert log.reason_code == "policy_change"


def test_locked_unknown_and_super_admin_role_refused():
    _s, boss = admin_client("super_admin")
    url = "/api/v1/admin/roles/support_admin/permissions/"
    res = boss.put(url, {"permissions": ["roles.manage"], **REASON}, format="json")
    assert res.status_code == 403 and res.json()["error"]["code"] == "permission_locked"
    res = boss.put(url, {"permissions": ["everything"], **REASON}, format="json")
    assert res.status_code == 400 and res.json()["error"]["code"] == "unknown_permission"
    res = boss.put(
        "/api/v1/admin/roles/super_admin/permissions/", {"permissions": [], **REASON}, format="json"
    )
    assert res.status_code == 403 and res.json()["error"]["code"] == "role_not_editable"
    res = boss.put("/api/v1/admin/roles/candidate/permissions/", {"permissions": [], **REASON}, format="json")
    assert res.status_code == 404
    assert boss.put(url, {"permissions": []}, format="json").status_code == 400  # reason required


def test_admin_cannot_change_a_role_they_hold_or_grant_themselves_roles():
    boss_user, boss = admin_client("super_admin", "support_admin")
    res = boss.put(
        "/api/v1/admin/roles/support_admin/permissions/", {"permissions": [], **REASON}, format="json"
    )
    assert res.status_code == 403 and res.json()["error"]["code"] == "self_action_forbidden"
    res = boss.post(
        f"/api/v1/admin/users/{boss_user.id}/roles/", {"role": "moderator", **REASON}, format="json"
    )
    assert res.status_code == 403 and res.json()["error"]["code"] == "self_action_forbidden"


def test_user_detail_masks_contact_without_view_contact_permission():
    target = make_user("candidate")
    _m, moderator = admin_client("moderator")  # users.view only
    data = moderator.get(f"/api/v1/admin/users/{target.id}/").json()["data"]
    assert data["phone"] != target.phone and "***" in data["email"]
    _s, support = admin_client("support_admin")  # users.view_contact
    data = support.get(f"/api/v1/admin/users/{target.id}/").json()["data"]
    assert data["phone"] == target.phone and data["email"] == target.email
    assert AuditLog.objects.filter(action="admin.user_viewed", after__contact_shown=True).count() == 1


def test_admin_without_mfa_session_is_refused_even_with_permission():
    admin = make_user("super_admin")
    res = client_for(admin, amr=("pwd", "otp")).get("/api/v1/admin/roles/")
    assert res.status_code == 401 and res.json()["error"]["code"] == "mfa_required"
