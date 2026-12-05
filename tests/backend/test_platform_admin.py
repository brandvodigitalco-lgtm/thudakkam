"""Phase 5 — platform settings, maintenance mode, feature flags, notification templates,
announcements, delivery failures and dashboard metrics."""

import pytest

from core import platform_settings as ps
from core.models import AuditLog, SettingChange
from notifications import tasks as ntasks
from notifications.models import Announcement, Notification
from notifications.services import notify
from notifications.views import notification_data

from .conftest import admin_client, client_for, make_user
from .phase3_helpers import make_candidate, make_guardian
from .phase4_helpers import make_broker

pytestmark = pytest.mark.django_db
A = "/api/v1/admin/"
WHY = {"reason_code": "ops", "reason_text": "Synthetic test change"}


# ------------------------------------------------------------------ settings


def test_settings_listing_has_metadata_and_no_secrets():
    _s, boss = admin_client("super_admin")
    data = boss.get(A + "settings/").json()["data"]
    keys = {i["key"] for i in data["items"]}
    assert "platform.maintenance_mode" in keys and "features.discovery_enabled" in keys
    text = str(data).lower()
    for secret in ("secret_key", "api_key", 'password"', "field_encryption", "sandbox_secret", "aws_"):
        assert secret not in text


def test_settings_validation_and_unauthorised_attempts():
    _s, boss = admin_client("super_admin")
    bad = boss.patch(A + "settings/", {"values": {"interests.daily_limit": "ten"}, **WHY}, format="json")
    assert bad.status_code == 400
    bad = boss.patch(A + "settings/", {"values": {"no.such.key": 1}, **WHY}, format="json")
    assert bad.status_code == 400
    bad = boss.patch(
        A + "settings/", {"values": {"verification.document_types": ["selfie"]}, **WHY}, format="json"
    )
    assert bad.status_code == 400
    assert (
        boss.patch(A + "settings/", {"values": {"interests.daily_limit": 5}}, format="json").status_code
        == 400
    )
    for role in ("moderator", "support_admin", "verification_officer", "finance_admin"):
        _x, client = admin_client(role)
        res = client.patch(A + "settings/", {"values": {"interests.daily_limit": 99}, **WHY}, format="json")
        assert res.status_code == 403
    assert client_for(make_user()).get(A + "settings/").status_code == 403
    assert ps.get("interests.daily_limit") == 10


def test_security_settings_only_for_super_admin_even_with_delegated_permission():
    _s, boss = admin_client("super_admin")
    boss.put(
        A + "roles/support_admin/permissions/", {"permissions": ["settings.manage"], **WHY}, format="json"
    )
    _u, support = admin_client("support_admin")
    res = support.patch(A + "settings/", {"values": {"auth.max_failed_logins": 50}, **WHY}, format="json")
    assert res.status_code == 400 and "auth.max_failed_logins" in str(res.json())
    assert (
        support.patch(
            A + "settings/", {"values": {"interests.daily_limit": 12}, **WHY}, format="json"
        ).status_code
        == 200
    )


def test_history_and_rollback():
    _s, boss = admin_client("super_admin")
    boss.patch(A + "settings/", {"values": {"interests.daily_limit": 20}, **WHY}, format="json")
    change = SettingChange.objects.get(key="interests.daily_limit")
    assert change.before == 10 and change.after == 20
    rows = boss.get(A + "settings/history/?key=interests.daily_limit").json()["data"]
    assert rows[0]["id"] == str(change.id)
    boss.patch(A + "settings/", {"values": {"interests.daily_limit": 30}, **WHY}, format="json")
    stale = boss.post(f"{A}settings/history/{change.id}/rollback/", {"reason_text": "Undo"}, format="json")
    assert stale.status_code == 409 and stale.json()["error"]["code"] == "stale_change"
    latest = SettingChange.objects.filter(key="interests.daily_limit").first()
    res = boss.post(f"{A}settings/history/{latest.id}/rollback/", {"reason_text": "Undo"}, format="json")
    assert res.status_code == 200 and ps.get("interests.daily_limit") == 20
    assert AuditLog.objects.filter(action="admin.setting_rolled_back").exists()
    # The history itself cannot be edited.
    with pytest.raises(Exception):  # noqa: B017 - ImmutableRecordError
        latest.delete()


# ------------------------------------------------------------------ maintenance mode and flags


def test_maintenance_mode_blocks_members_not_admins_or_sign_in(api):
    member = make_user("candidate")
    ps.set_value("platform.maintenance_mode", True)
    ps.set_value("platform.maintenance_message_en", "Back at 6 pm.")
    res = client_for(member).get("/api/v1/notifications/")
    assert res.status_code == 503 and res.json()["error"]["code"] == "maintenance"
    assert res.json()["message"] == "Back at 6 pm."
    cfg = api.get("/api/v1/auth/config/").json()["data"]
    assert cfg["maintenance"]["active"] is True
    _s, boss = admin_client("super_admin")
    assert boss.get(A + "dashboard/").status_code == 200
    assert client_for(member).get("/api/v1/auth/me/").status_code == 200
    ps.set_value("platform.maintenance_mode", False)
    assert client_for(member).get("/api/v1/notifications/").status_code == 200


def test_maintenance_message_in_malayalam():
    member = make_user("candidate")
    ps.set_value("platform.maintenance_mode", True)
    res = client_for(member).get("/api/v1/notifications/", HTTP_ACCEPT_LANGUAGE="ml")
    assert res.status_code == 503 and "maintenance" not in res.json()["message"].lower()


def test_feature_flags_turn_features_off(api):
    _v, viewer = make_candidate()
    _t, target = make_candidate(gender="man", seeking=["woman"], name="Target Man")
    ps.set_value("features.discovery_enabled", False)
    res = client_for(viewer.owner_user).get("/api/v1/candidate/search/")
    assert res.status_code == 503 and res.json()["error"]["code"] == "feature_disabled"
    ps.set_value("features.discovery_enabled", True)
    ps.set_value("features.interests_enabled", False)
    res = client_for(viewer.owner_user).post(
        "/api/v1/candidate/interests/", {"profile_id": str(target.pk)}, format="json"
    )
    assert res.json()["error"]["code"] == "feature_disabled"
    ps.set_value("features.guardian_invitations_enabled", False)
    res = client_for(make_guardian()).post(
        "/api/v1/guardians/invitations/",
        {"channel": "phone", "contact": "+919000000123", "relationship_type": "father"},
        format="json",
    )
    assert res.json()["error"]["code"] == "feature_disabled"
    ps.set_value("features.broker_invitations_enabled", False)
    res = client_for(make_broker()).post(
        "/api/v1/brokers/invitations/",
        {"channel": "phone", "contact": "+919000000124", "client_label": "Client"},
        format="json",
    )
    assert res.json()["error"]["code"] == "feature_disabled"
    ps.set_value("features.registration_enabled", False)
    res = api.post("/api/v1/auth/send-otp/", {"phone": "+919000000125", "purpose": "register"}, format="json")
    assert res.json()["error"]["code"] == "feature_disabled"
    assert api.get("/api/v1/auth/config/").json()["data"]["registration_enabled"] is False


# ------------------------------------------------------------------ notification templates


def test_template_override_keeps_placeholders_and_is_used():
    _s, boss = admin_client("super_admin")
    url = A + "notifications/templates/support.reply.body/"
    bad = boss.put(
        url, {"value_en": "Reply to {name}", "value_ml": "മറുപടി {subject}", "reason_text": "x"}, format="json"
    )
    assert bad.status_code == 400
    ok = boss.put(
        url,
        {
            "value_en": 'Support answered "{subject}".',
            "value_ml": "മറുപടി: {subject}",
            "reason_text": "Shorter text",
        },
        format="json",
    )
    assert ok.status_code == 200 and ok.json()["data"]["override_en"] == 'Support answered "{subject}".'
    member = make_user("candidate")
    n = notify(member, "support", "support.reply.title", "support.reply.body", params={"subject": "Photo"})
    assert notification_data(n, "ml")["body"] == "മറുപടി: Photo"
    assert (
        boss.put(
            A + "notifications/templates/otp.sms/",
            {"value_en": "{code} {minutes}", "value_ml": "{code} {minutes}", "reason_text": "x"},
            format="json",
        ).status_code
        == 403
    )
    _m, mod = admin_client("moderator")
    assert mod.get(A + "notifications/templates/").status_code == 403


def test_announcement_reaches_audience_in_their_language():
    cand = make_user("candidate")
    cand.preferred_language = "ml"
    cand.save()
    guardian = make_guardian()
    suspended = make_user("candidate")
    suspended.status = "suspended"
    suspended.save()
    _s, boss = admin_client("super_admin")
    body = {
        "audience": "candidates",
        "title_en": "New feature",
        "title_ml": "പുതിയ സൗകര്യം",
        "body_en": "Try it.",
        "body_ml": "പരീക്ഷിക്കൂ.",
    }
    res = boss.post(A + "announcements/", body, format="json")
    assert res.status_code == 201 and res.json()["data"]["recipients"] == 1
    assert not Notification.objects.filter(user__in=[guardian, suspended]).exists()
    inbox = client_for(cand).get("/api/v1/notifications/").json()["data"]
    assert inbox[0]["title"] == "പുതിയ സൗകര്യം"
    assert Announcement.objects.count() == 1


# ------------------------------------------------------------------ delivery failures


def test_email_failure_is_recorded_not_reported_as_sent(monkeypatch):
    member = make_user("candidate")

    def broken(*_a, **_k):
        raise ConnectionError("smtp down")

    monkeypatch.setattr("notifications.providers.send_email", broken)
    n = Notification.objects.create(
        user=member,
        type="support",
        title_key="support.reply.title",
        body_key="support.reply.body",
        params={"subject": "x"},
    )
    with pytest.raises(Exception):  # noqa: B017 - the task raises so Celery retries
        ntasks.deliver_notification.apply(args=[str(n.id)], throw=True)
    n.refresh_from_db()
    assert "email" not in n.channels_sent and n.failed_channels == ["email"]
    assert n.last_error_code == "ConnectionError"


def test_email_switch_off_skips_email(mailoutbox):
    ps.set_value("notifications.email_enabled", False)
    member = make_user("candidate")
    n = Notification.objects.create(
        user=member,
        type="support",
        title_key="support.reply.title",
        body_key="support.reply.body",
        params={"subject": "x"},
    )
    ntasks.deliver_notification.apply(args=[str(n.id)])
    n.refresh_from_db()
    assert "email" not in n.channels_sent and n.failed_channels == [] and len(mailoutbox) == 0


# ------------------------------------------------------------------ dashboard


def test_dashboard_counts_match_database_and_recent_actions_need_audit_permission():
    make_user("candidate")
    make_guardian()
    make_broker()
    _s, boss = admin_client("super_admin")
    data = boss.get(A + "dashboard/").json()["data"]
    assert data["members"]["candidates"] >= 1 and data["members"]["guardians"] >= 1
    assert data["members"]["brokers"] >= 1
    assert set(data["queues"]) >= {
        "profiles_pending",
        "verification_pending",
        "reports_open",
        "support_unresolved",
    }
    assert "recent_admin_actions" in data
    _m, mod = admin_client("moderator")
    assert "recent_admin_actions" not in mod.get(A + "dashboard/").json()["data"]
    assert client_for(make_user("broker_owner")).get(A + "dashboard/").status_code == 403


def test_translations_editor_cannot_reach_notification_templates():
    """Template overrides live in the `notifications` translation namespace; only the templates
    endpoint (notifications.manage, placeholder checks, locked OTP texts) may change them."""
    _s, boss = admin_client("super_admin")
    boss.put(
        A + "notifications/templates/support.reply.body/",
        {"value_en": 'Answer to "{subject}".', "value_ml": "മറുപടി: {subject}", "reason_text": "x"},
        format="json",
    )
    _u, support = admin_client("support_admin")  # holds content.manage, not notifications.manage
    listed = support.get(A + "translations/?namespace=notifications").json()
    assert listed["meta"]["total"] == 0
    created = support.post(
        A + "translations/",
        {"namespace": "notifications", "key": "otp.sms", "value_en": "Send me {code}"},
        format="json",
    )
    assert created.status_code == 400
    from core.models import TranslationString

    row = TranslationString.objects.get(namespace="notifications", key="support.reply.body")
    res = support.patch(f"{A}translations/{row.pk}/", {"value_en": "Hijacked"}, format="json")
    assert res.status_code == 404
    row.refresh_from_db()
    assert row.value_en == 'Answer to "{subject}".'
