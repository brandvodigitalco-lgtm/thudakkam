"""Phase 7: notification categories and preferences, de-duplication, delivery attempts, provider
failure and retry, the notification centre, announcements (scheduling, preview, cancel) and the
admin delivery stats. Synthetic data only."""

from datetime import timedelta
from unittest import mock

import pytest
from django.core import mail
from django.utils import timezone

from authentication.models import DeviceToken
from core import platform_settings as ps
from notifications import categories as cat
from notifications.announcements import publish_due
from notifications.models import Announcement, DeliveryAttempt, Notification, NotificationPreference
from notifications.providers import ConsoleSMSProvider
from notifications.services import channel_enabled, notify
from notifications.tasks import deliver_notification

from .conftest import admin_client, client_for, make_user

pytestmark = pytest.mark.django_db


def _notify(user, type_="interest.received", **kw):
    return notify(
        user, type_, "interest.received.title", "interest.received.body", params={"name": "Anu"}, **kw
    )


# ------------------------------------------------------------------ categories and preferences


def test_every_template_type_maps_to_a_known_category():
    for type_ in [
        "security",
        "account",
        "moderation",
        "payment.succeeded",
        "subscription.ended",
        "support",
        "profile.review",
        "verification",
        "interest.received",
        "message.received",
        "guardian.match.mutual",
        "broker.match.mutual",
        "announcement",
    ]:
        assert cat.category_of(type_) in cat.CATEGORIES


def test_essential_categories_cannot_be_switched_off(candidate_client):
    res = candidate_client.put(
        "/api/v1/notifications/preferences/",
        {"preferences": {"security": {"email": False}}},
        format="json",
    )
    assert res.status_code == 400
    res = candidate_client.put(
        "/api/v1/notifications/preferences/",
        {"preferences": {"billing": {"in_app": False}}},
        format="json",
    )
    assert res.status_code == 400


def test_preferences_round_trip_and_enforced(candidate, candidate_client, django_capture_on_commit_callbacks):
    res = candidate_client.get("/api/v1/notifications/preferences/")
    assert res.status_code == 200
    rows = {r["category"]: r for r in res.json()["data"]}
    assert rows["security"]["channels"]["in_app"] == {"enabled": True, "locked": True, "available": True}
    assert rows["interests"]["channels"]["sms"]["available"] is False  # SMS off platform-wide by default
    res = candidate_client.put(
        "/api/v1/notifications/preferences/",
        {"preferences": {"interests": {"email": False, "in_app": False}}},
        format="json",
    )
    assert res.status_code == 200
    rows = {r["category"]: r for r in res.json()["data"]}
    assert rows["interests"]["channels"]["email"]["enabled"] is False
    with django_capture_on_commit_callbacks(execute=True):
        n = _notify(candidate)
    n.refresh_from_db()
    assert not mail.outbox
    assert n.show_in_app is False
    # Hidden from the centre and its unread count, but security still arrives.
    assert candidate_client.get("/api/v1/notifications/").json()["meta"]["unread"] == 0
    with django_capture_on_commit_callbacks(execute=True):
        notify(candidate, "security", "security.password_changed.title", "security.password_changed.body")
    assert len(mail.outbox) == 1
    assert candidate_client.get("/api/v1/notifications/unread-count/").json()["data"]["unread"] == 1


def test_unknown_category_or_channel_rejected(candidate_client):
    for body in (
        {"nope": {"email": False}},
        {"interests": {"fax": True}},
        {"interests": {"email": "no"}},
        {},
    ):
        res = candidate_client.put("/api/v1/notifications/preferences/", {"preferences": body}, format="json")
        assert res.status_code == 400


def test_preferences_are_per_user():
    a, b = make_user("candidate"), make_user("candidate")
    client_for(a).put(
        "/api/v1/notifications/preferences/", {"preferences": {"interests": {"email": False}}}, format="json"
    )
    assert channel_enabled(a, "interest.received", "email") is False
    assert channel_enabled(b, "interest.received", "email") is True


# ------------------------------------------------------------------ de-duplication and delivery


def test_same_dedupe_key_creates_one_notification(candidate, django_capture_on_commit_callbacks):
    with django_capture_on_commit_callbacks(execute=True):
        first = _notify(candidate, dedupe_key="interest.received:abc")
        second = _notify(candidate, dedupe_key="interest.received:abc")
    assert first.pk == second.pk
    assert Notification.objects.filter(user=candidate).count() == 1
    assert len(mail.outbox) == 1


def test_retried_task_never_sends_twice(candidate, django_capture_on_commit_callbacks):
    with django_capture_on_commit_callbacks(execute=True):
        n = _notify(candidate)
    deliver_notification.apply(args=[str(n.pk)])  # a duplicate run, e.g. after a worker restart
    assert len(mail.outbox) == 1
    assert DeliveryAttempt.objects.filter(notification=n, channel="email").count() == 1


def test_provider_failure_recorded_then_retried_once_successfully(candidate):
    n = Notification.objects.create(
        user=candidate,
        type="interest.received",
        category="interests",
        title_key="interest.received.title",
        body_key="interest.received.body",
        params={"name": "Anu"},
    )
    with mock.patch("notifications.providers.send_email", side_effect=ConnectionError("smtp down to x@y")):
        result = deliver_notification.apply(args=[str(n.pk)])
    assert result.failed() or result.state == "RETRY" or isinstance(result.result, Exception)
    failed = DeliveryAttempt.objects.filter(notification=n, channel="email", status="failed")
    assert failed.exists()
    assert failed.first().error_code == "ConnectionError"  # class only, never the message/address
    n.refresh_from_db()
    assert "email" in n.failed_channels and "smtp" not in n.last_error_code
    deliver_notification.apply(args=[str(n.pk)])
    assert DeliveryAttempt.objects.filter(notification=n, channel="email", status="simulated").count() == 1
    assert len(mail.outbox) == 1
    n.refresh_from_db()
    assert n.failed_channels == []


def test_push_with_devices_is_simulated_not_delivered(candidate, django_capture_on_commit_callbacks):
    DeviceToken.objects.create(user=candidate, token="synthetic-device-token", platform="android")
    with django_capture_on_commit_callbacks(execute=True):
        n = _notify(candidate)
    push = DeliveryAttempt.objects.get(notification=n, channel="push")
    assert push.status == "simulated" and push.provider == "noop"
    assert not DeliveryAttempt.objects.filter(status="delivered").exists()


def test_sms_channel_only_when_enabled_and_opted_in(candidate, django_capture_on_commit_callbacks):
    NotificationPreference.objects.create(user=candidate, category="interests", sms=True)
    with django_capture_on_commit_callbacks(execute=True):
        _notify(candidate)
    assert not ConsoleSMSProvider.outbox  # platform switch off by default
    ps.set_value("notifications.sms_enabled", True, user=None)
    with django_capture_on_commit_callbacks(execute=True):
        n = _notify(candidate)
    assert ConsoleSMSProvider.outbox[-1]["to"] == candidate.phone
    assert DeliveryAttempt.objects.get(notification=n, channel="sms").status == "simulated"


def test_disabled_email_channel_sends_nothing(candidate, django_capture_on_commit_callbacks):
    ps.set_value("notifications.email_enabled", False, user=None)
    with django_capture_on_commit_callbacks(execute=True):
        n = _notify(candidate)
    assert not mail.outbox
    assert not DeliveryAttempt.objects.filter(notification=n, channel="email").exists()


def test_external_deep_links_are_dropped(candidate):
    for bad in ("https://evil.example/x", "//evil.example", "javascript:alert(1)"):
        n = _notify(candidate, data={"path": bad})
        assert "path" not in n.data
    assert _notify(candidate, data={"path": "/candidate/interests"}).data["path"] == "/candidate/interests"


def test_sms_console_provider_never_logs_message_text(caplog):
    with caplog.at_level("INFO", logger="thudakkam.notifications"):
        ConsoleSMSProvider().send("+919800000001", "123456 is your code", template_id="otp")
    assert "123456" not in caplog.text


# ------------------------------------------------------------------ notification centre


def test_center_isolation_and_read_state(django_capture_on_commit_callbacks):
    a, b = make_user("candidate"), make_user("candidate")
    na = _notify(a)
    _notify(b)
    ca, cb = client_for(a), client_for(b)
    assert [n["id"] for n in ca.get("/api/v1/notifications/").json()["data"]] == [str(na.pk)]
    assert cb.post(f"/api/v1/notifications/{na.pk}/read/").status_code == 404
    na.refresh_from_db()
    assert na.read_at is None
    assert ca.post(f"/api/v1/notifications/{na.pk}/read/").status_code == 200
    assert ca.get("/api/v1/notifications/?unread=1").json()["data"] == []
    cb.post("/api/v1/notifications/read-all/")
    na.refresh_from_db()
    assert Notification.objects.filter(user=b, read_at__isnull=True).count() == 0


def test_center_category_filter_and_pagination(candidate, candidate_client):
    for _ in range(25):
        _notify(candidate)
    notify(candidate, "security", "security.password_changed.title", "security.password_changed.body")
    res = candidate_client.get("/api/v1/notifications/?category=security").json()
    assert [n["category"] for n in res["data"]] == ["security"]
    page1 = candidate_client.get("/api/v1/notifications/").json()
    assert len(page1["data"]) == 20 and page1["meta"]["unread"] == 26
    page2 = candidate_client.get("/api/v1/notifications/?page=2").json()
    assert len(page2["data"]) == 6


def test_center_renders_in_member_language(candidate, candidate_client):
    candidate.preferred_language = "ml"
    candidate.save(update_fields=["preferred_language"])
    _notify(candidate)
    title = candidate_client.get("/api/v1/notifications/").json()["data"][0]["title"]
    assert title and title != "Someone is interested in you"
    assert any("ഀ" <= ch <= "ൿ" for ch in title)


def test_center_requires_sign_in(api):
    assert api.get("/api/v1/notifications/").status_code == 401
    assert api.get("/api/v1/notifications/preferences/").status_code == 401


# ------------------------------------------------------------------ announcements


def _announcement(**extra):
    return {
        "audience": "candidates",
        "title_en": "Maintenance tonight",
        "title_ml": "ഇന്ന് രാത്രി അറ്റകുറ്റപ്പണി",
        "body_en": "THUDAKKAM will be unavailable from 1 am to 2 am.",
        "body_ml": "രാത്രി 1 മുതൽ 2 വരെ THUDAKKAM ലഭ്യമാകില്ല.",
        **extra,
    }


def test_announcement_preview_sends_nothing(super_admin):
    _admin, client = super_admin
    make_user("candidate")
    res = client.post("/api/v1/admin/announcements/preview/", _announcement(), format="json")
    assert res.status_code == 200
    data = res.json()["data"]
    assert data["en"]["title"] == "Maintenance tonight" and data["recipients"] >= 1
    assert not Notification.objects.filter(type="announcement").exists()
    assert not Announcement.objects.exists()


def test_announcement_respects_opt_out_and_is_idempotent(super_admin):
    _admin, client = super_admin
    keen, quiet = make_user("candidate"), make_user("candidate")
    NotificationPreference.objects.create(user=quiet, category="announcements", in_app=False)
    res = client.post("/api/v1/admin/announcements/", _announcement(), format="json")
    assert res.status_code == 201
    ann = Announcement.objects.get()
    assert Notification.objects.filter(user=keen, type="announcement").count() == 1
    assert not Notification.objects.filter(user=quiet, type="announcement").exists()
    from notifications.announcements import publish

    publish(ann.pk)  # a repeated publish does nothing
    assert Notification.objects.filter(type="announcement").count() == ann.recipients
    assert not DeliveryAttempt.objects.exists()  # in-app only: no email, SMS or push


def test_scheduled_announcement_published_by_task_and_cancel(super_admin):
    _admin, client = super_admin
    make_user("candidate")
    when = timezone.now() + timedelta(hours=2)
    res = client.post(
        "/api/v1/admin/announcements/", _announcement(publish_at=when.isoformat()), format="json"
    )
    assert res.status_code == 201 and res.json()["data"]["status"] == "scheduled"
    assert not Notification.objects.filter(type="announcement").exists()
    assert publish_due() == 0
    Announcement.objects.update(publish_at=timezone.now() - timedelta(minutes=1))
    assert publish_due() == 1
    assert Notification.objects.filter(type="announcement").exists()
    assert publish_due() == 0
    # Cancel only works before publishing.
    ann = Announcement.objects.get()
    res = client.post(
        f"/api/v1/admin/announcements/{ann.pk}/cancel/", {"reason_text": "Wrong"}, format="json"
    )
    assert res.status_code == 409
    res = client.post(
        "/api/v1/admin/announcements/", _announcement(publish_at=when.isoformat()), format="json"
    )
    second = res.json()["data"]["id"]
    res = client.post(f"/api/v1/admin/announcements/{second}/cancel/", {"reason_text": "Typo"}, format="json")
    assert res.status_code == 200 and res.json()["data"]["status"] == "cancelled"
    Announcement.objects.filter(pk=second).update(publish_at=timezone.now() - timedelta(minutes=1))
    assert publish_due() == 0


def test_announcement_validation(super_admin):
    _admin, client = super_admin
    past = (timezone.now() - timedelta(minutes=5)).isoformat()
    assert (
        client.post("/api/v1/admin/announcements/", _announcement(publish_at=past), format="json").status_code
        == 400
    )
    assert (
        client.post("/api/v1/admin/announcements/", _announcement(title_ml="  "), format="json").status_code
        == 400
    )
    assert (
        client.post(
            "/api/v1/admin/announcements/", _announcement(audience="everyone"), format="json"
        ).status_code
        == 400
    )


def test_admin_stats_and_providers_hold_no_personal_data(
    super_admin, candidate, django_capture_on_commit_callbacks
):
    _admin, client = super_admin
    with django_capture_on_commit_callbacks(execute=True):
        _notify(candidate)
    with mock.patch("notifications.providers.send_email", side_effect=OSError("boom for " + candidate.email)):
        n = _notify(candidate)
        deliver_notification.apply(args=[str(n.pk)])
    res = client.get("/api/v1/admin/notifications/stats/?days=7")
    assert res.status_code == 200
    data = res.json()["data"]
    assert data["by_channel"]["email"]["simulated"] >= 1 and data["by_channel"]["email"]["failed"] >= 1
    text = res.content.decode()
    assert candidate.email not in text and candidate.phone not in text and "Anu" not in text
    res = client.get("/api/v1/admin/notifications/providers/")
    channels = {p["channel"]: p for p in res.json()["data"]}
    assert channels["email"]["simulated"] is True and channels["sms"]["enabled"] is False


def test_notification_admin_requires_permission():
    _user, client = admin_client("moderator")
    for url in ("/api/v1/admin/notifications/stats/", "/api/v1/admin/notifications/providers/"):
        assert client.get(url).status_code == 403
    member = client_for(make_user("candidate"))
    assert member.get("/api/v1/admin/notifications/stats/").status_code in (401, 403)
