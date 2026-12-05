"""Phase 5 — reports and moderation, support cases, account management."""

from datetime import timedelta

import pytest
from django.utils import timezone

from authentication.models import AccountDeletionRequest, User, UserSession
from brokers.models import BrokerClient
from core import platform_settings as ps
from core.models import AuditLog
from guardians.models import CandidateGuardian
from moderation import services as ms
from moderation.models import ModerationAction, Report
from notifications.models import Notification
from support.models import SupportMessage

from .conftest import TEST_PASSWORD, admin_client, client_for, make_user, sign_in, tokens_for
from .phase3_helpers import link, make_candidate, make_guardian
from .phase4_helpers import link_client, make_broker

pytestmark = pytest.mark.django_db
A = "/api/v1/admin/"
DESC = "Asked me for money on the first message."


def report(user, profile, category="scam_or_fraud", **extra):
    body = {"category": category, "description": DESC, "profile_id": str(profile.pk), **extra}
    return client_for(user).post("/api/v1/reports/", body, format="json")


# ------------------------------------------------------------------ reporting


def test_member_reports_visible_profile_and_sees_status_only():
    reporter, _mine = make_candidate()
    target_user, target = make_candidate(gender="man", seeking=["woman"], name="Target Man")
    res = report(reporter, target)
    assert res.status_code == 201 and res.json()["data"]["status"] == "open"
    mine = client_for(reporter).get("/api/v1/reports/").json()["data"]
    assert len(mine) == 1 and "resolution_note" not in mine[0] and "target" not in mine[0]
    assert Notification.objects.filter(user=reporter, title_key="report.received.title").exists()
    # The reported member is not told about the report.
    assert not Notification.objects.filter(user=target_user).exists()


def test_report_safeguards_duplicate_self_daily_and_bad_faith():
    reporter, mine = make_candidate()
    _t, target = make_candidate(gender="man", name="Target Man")
    assert report(reporter, target).status_code == 201
    assert report(reporter, target).json()["error"]["code"] == "report_exists"
    assert report(reporter, mine).json()["error"]["code"] == "self_report"
    short = client_for(reporter).post(
        "/api/v1/reports/",
        {"category": "other", "description": "bad", "profile_id": str(target.pk)},
        format="json",
    )
    assert short.json()["error"]["code"] == "description_required"
    ps.set_value("moderation.reports_per_day", 1)
    _o, other = make_candidate(gender="man", name="Other Man")
    assert report(reporter, other).status_code == 429
    ps.set_value("moderation.reports_per_day", 50)
    Report.objects.filter(reporter=reporter).update(
        status="dismissed", malicious=True, resolved_at=timezone.now()
    )
    Report.objects.create(
        reporter=reporter,
        target_user=other.owner_user,
        target_kind="profile",
        category="other",
        description=DESC,
        status="dismissed",
        malicious=True,
        resolved_at=timezone.now(),
    )
    Report.objects.create(
        reporter=reporter,
        target_user=_o,
        target_kind="account",
        category="other",
        description=DESC,
        status="dismissed",
        malicious=True,
        resolved_at=timezone.now(),
    )
    assert report(reporter, other).json()["error"]["code"] == "reporting_restricted"


def test_cannot_report_hidden_or_unrelated_accounts():
    reporter, _m = make_candidate()
    _p, pending = make_candidate(approved=False, gender="man", name="Pending Man")
    assert report(reporter, pending).json()["error"]["code"] == "target_unavailable"
    stranger = make_guardian()
    res = client_for(reporter).post(
        "/api/v1/reports/",
        {"category": "harassment", "description": DESC, "user_id": str(stranger.pk)},
        format="json",
    )
    assert res.status_code == 404 and res.json()["error"]["code"] == "target_unavailable"


def test_candidate_reports_linked_guardian_and_broker_and_broker_reports_profile():
    cand, _p = make_candidate()
    guardian = make_guardian()
    link(guardian, cand)
    body = {"category": "harassment", "description": DESC, "user_id": str(guardian.pk)}
    assert client_for(cand).post("/api/v1/reports/", body, format="json").status_code == 201
    broker = make_broker()
    link_client(broker, cand)
    body["user_id"] = str(broker.pk)
    assert client_for(cand).post("/api/v1/reports/", body, format="json").status_code == 201
    _t, target = make_candidate(gender="man", name="Seen Man")
    assert report(broker, target).status_code == 201
    assert report(guardian, target).status_code == 201


def test_admins_cannot_use_member_reporting_and_reporting_needs_sign_in(api):
    _a, admin = admin_client("moderator")
    assert admin.get("/api/v1/reports/").status_code == 403
    assert api.get("/api/v1/reports/").status_code == 401


# ------------------------------------------------------------------ moderator workflow


def test_moderator_queue_take_and_close_with_internal_note():
    reporter, _m = make_candidate()
    target_user, target = make_candidate(gender="man", name="Target Man")
    rid = report(reporter, target).json()["data"]["id"]
    mod_user, mod = admin_client("moderator")
    rows = mod.get(A + "reports/").json()["data"]
    assert [r["id"] for r in rows] == [rid]
    detail = mod.get(f"{A}reports/{rid}/").json()["data"]
    assert detail["description"] == DESC and "phone" not in str(detail) and "email" not in str(detail)
    assert mod.post(f"{A}reports/{rid}/take/").json()["data"]["status"] == "under_review"
    _o, other = admin_client("moderator")
    assert other.post(f"{A}reports/{rid}/take/").json()["error"]["code"] == "already_assigned"
    res = mod.post(f"{A}reports/{rid}/close/", {"outcome": "resolved", "note": ""}, format="json")
    assert res.json()["error"]["code"] == "reason_required"
    res = mod.post(
        f"{A}reports/{rid}/close/", {"outcome": "resolved", "note": "Warned the member."}, format="json"
    )
    assert res.status_code == 200 and res.json()["data"]["status"] == "resolved"
    assert (
        mod.post(f"{A}reports/{rid}/close/", {"outcome": "dismissed", "note": "x"}, format="json").status_code
        == 409
    )
    assert Notification.objects.filter(user=reporter, title_key="report.closed.title").exists()
    assert client_for(reporter).get("/api/v1/reports/").json()["data"][0]["status"] == "resolved"
    assert AuditLog.objects.filter(action="report.resolved", actor=mod_user).exists()


def test_warning_restrictions_and_lift():
    target_user, target = make_candidate(gender="man", seeking=["woman"], name="Target Man")
    _v, viewer = make_candidate()
    ids = {r["id"] for r in client_for(viewer.owner_user).get("/api/v1/candidate/search/").json()["data"]}
    assert str(target.pk) in ids
    mod_user, mod = admin_client("moderator")
    url = A + "moderation/actions/"
    res = mod.post(url, {"user_id": str(target_user.pk), "action": "warning", "reason": ""}, format="json")
    assert res.json()["error"]["code"] == "reason_required"
    assert (
        mod.post(
            url,
            {"user_id": str(target_user.pk), "action": "warning", "reason": "Rude messages"},
            format="json",
        ).status_code
        == 201
    )
    assert Notification.objects.filter(user=target_user, title_key="moderation.warning.title").exists()
    # Hidden from discovery.
    res = mod.post(
        url,
        {"user_id": str(target_user.pk), "action": "hide_from_discovery", "reason": "Fake photos"},
        format="json",
    )
    hide_id = res.json()["data"]["id"]
    ids = {r["id"] for r in client_for(viewer.owner_user).get("/api/v1/candidate/search/").json()["data"]}
    assert str(target.pk) not in ids
    # Cannot send interests.
    mod.post(
        url, {"user_id": str(target_user.pk), "action": "restrict_interests", "reason": "Spam"}, format="json"
    )
    res = client_for(target_user).post(
        "/api/v1/candidate/interests/", {"profile_id": str(viewer.pk)}, format="json"
    )
    assert res.json()["error"]["code"] == "interests_restricted"
    # Lift needs a reason, then discovery shows the profile again.
    assert (
        mod.post(f"{url}{hide_id}/lift/", {"reason": ""}, format="json").json()["error"]["code"]
        == "reason_required"
    )
    assert mod.post(f"{url}{hide_id}/lift/", {"reason": "Photos replaced"}, format="json").status_code == 200
    ids = {r["id"] for r in client_for(viewer.owner_user).get("/api/v1/candidate/search/").json()["data"]}
    assert str(target.pk) in ids
    assert AuditLog.objects.filter(action="moderation.action_lifted", actor=mod_user).exists()


def test_temporary_suspension_signs_out_and_ends_automatically_at_sign_in(api):
    target = make_user("candidate")
    session = tokens_for(target)["session_id"]
    _m, mod = admin_client("moderator")
    body = {"user_id": str(target.pk), "action": "temporary_suspension", "reason": "Harassment", "days": 0}
    assert mod.post(A + "moderation/actions/", body, format="json").status_code == 400
    body["days"] = 3
    assert mod.post(A + "moderation/actions/", body, format="json").status_code == 201
    target.refresh_from_db()
    assert target.status == "suspended" and UserSession.objects.get(id=session).revoked_at is not None
    res = api.post(
        "/api/v1/auth/login/", {"identifier": target.phone, "password": TEST_PASSWORD}, format="json"
    )
    assert res.json()["error"]["code"] == "account_suspended"
    ModerationAction.objects.filter(target_user=target).update(ends_at=timezone.now() - timedelta(minutes=1))
    sign_in(api, target)
    target.refresh_from_db()
    assert target.status == "active"
    assert ModerationAction.objects.get(target_user=target).lift_reason == "expired"


def test_scheduled_job_ends_expired_suspensions_without_a_sign_in():
    from django.conf import settings

    from moderation.tasks import lift_expired_actions

    schedule = {e["task"] for e in settings.CELERY_BEAT_SCHEDULE.values()}
    assert "moderation.tasks.lift_expired_actions" in schedule
    target, still = make_user("candidate"), make_user("candidate")
    _m, mod = admin_client("moderator")
    for user in (target, still):
        body = {"user_id": str(user.pk), "action": "temporary_suspension", "reason": "Harassment", "days": 3}
        assert mod.post(A + "moderation/actions/", body, format="json").status_code == 201
    ModerationAction.objects.filter(target_user=target).update(ends_at=timezone.now() - timedelta(minutes=1))
    assert lift_expired_actions() == 1
    assert lift_expired_actions() == 0
    target.refresh_from_db()
    still.refresh_from_db()
    assert target.status == "active" and still.status == "suspended"
    assert AuditLog.objects.filter(action="moderation.action_expired").count() == 1


def test_moderation_guards_self_admin_and_permissions():
    mod_user, mod = admin_client("moderator")
    body = {"action": "suspension", "reason": "x"}
    assert (
        mod.post(A + "moderation/actions/", {**body, "user_id": str(mod_user.pk)}, format="json").json()[
            "error"
        ]["code"]
        == "self_action_forbidden"
    )
    other_admin = make_user("support_admin")
    assert (
        mod.post(
            A + "moderation/actions/", {**body, "user_id": str(other_admin.pk)}, format="json"
        ).status_code
        == 403
    )
    for role in ("support_admin", "verification_officer", "finance_admin"):
        _x, client = admin_client(role)
        assert client.get(A + "reports/").status_code == 403
        assert (
            client.post(
                A + "moderation/actions/", {**body, "user_id": str(make_user().pk)}, format="json"
            ).status_code
            == 403
        )


def test_admin_reactivation_closes_suspension_actions():
    target = make_user("candidate")
    _m, mod = admin_client("moderator")
    mod.post(
        A + "moderation/actions/",
        {"user_id": str(target.pk), "action": "suspension", "reason": "Fraud"},
        format="json",
    )
    res = mod.post(
        f"{A}users/{target.pk}/reactivate/",
        {"reason_code": "appeal", "reason_text": "Appeal upheld"},
        format="json",
    )
    assert res.status_code == 200
    assert not ms.is_restricted(target.pk, "suspension")


# ------------------------------------------------------------------ support cases


def open_case(user, **extra):
    body = {
        "category": "account",
        "subject": "Cannot change photo",
        "description": "The upload keeps failing.",
        **extra,
    }
    return client_for(user).post("/api/v1/support/cases/", body, format="json")


def test_support_flow_internal_notes_hidden_and_notifications():
    member = make_user("candidate")
    case_id = open_case(member).json()["data"]["id"]
    sup_user, sup = admin_client("support_admin")
    assert [c["id"] for c in sup.get(A + "support/").json()["data"]] == [case_id]
    res = sup.patch(
        f"{A}support/{case_id}/update/", {"assign_to_me": True, "priority": "high"}, format="json"
    )
    assert res.json()["data"]["status"] == "in_progress" and res.json()["data"]["assigned_to"]["id"] == str(
        sup_user.pk
    )
    sup.post(
        f"{A}support/{case_id}/messages/",
        {"body": "Member seems to use an old app.", "internal": True},
        format="json",
    )
    sup.post(
        f"{A}support/{case_id}/messages/", {"body": "Please update the app and try again."}, format="json"
    )
    sup.patch(f"{A}support/{case_id}/update/", {"status": "waiting_on_user"}, format="json")
    mine = client_for(member).get(f"/api/v1/support/cases/{case_id}/").json()["data"]
    assert [m["body"] for m in mine["messages"]] == ["Please update the app and try again."]
    assert "assigned_to" not in mine and "priority" not in mine
    assert Notification.objects.filter(user=member, title_key="support.reply.title").count() == 1
    assert Notification.objects.filter(user=member, body_key="support.status.waiting_on_user.body").exists()
    # A member reply reopens the conversation for the assignee.
    client_for(member).post(
        f"/api/v1/support/cases/{case_id}/messages/", {"body": "Updated, works now."}, format="json"
    )
    detail = sup.get(f"{A}support/{case_id}/").json()["data"]
    assert detail["status"] == "in_progress" and any(m["is_internal"] for m in detail["messages"])
    res = sup.patch(f"{A}support/{case_id}/update/", {"status": "resolved"}, format="json")
    assert res.json()["data"]["status"] == "resolved"
    assert SupportMessage.objects.filter(is_internal=True).count() == 1


def test_support_case_isolation_and_permissions():
    owner, intruder = make_user("candidate"), make_user("guardian")
    case_id = open_case(owner).json()["data"]["id"]
    assert client_for(intruder).get(f"/api/v1/support/cases/{case_id}/").status_code == 404
    assert (
        client_for(intruder)
        .post(f"/api/v1/support/cases/{case_id}/messages/", {"body": "hi"}, format="json")
        .status_code
        == 404
    )
    assert client_for(intruder).get("/api/v1/support/cases/").json()["data"] == []
    for role in ("moderator", "verification_officer", "finance_admin"):
        _x, client = admin_client(role)
        assert client.get(A + "support/").status_code == 403
    _s, sup = admin_client("support_admin")
    res = sup.patch(
        f"{A}support/{case_id}/update/", {"assignee_id": str(make_user("moderator").pk)}, format="json"
    )
    assert res.json()["error"]["code"] == "invalid_assignee"
    res = sup.patch(f"{A}support/{case_id}/update/", {"status": "closed"}, format="json")
    assert res.status_code == 200
    assert sup.patch(f"{A}support/{case_id}/update/", {"status": "open"}, format="json").status_code == 409


def test_brokers_can_open_support_cases_and_daily_limit():
    broker = make_broker()
    assert open_case(broker).status_code == 201
    ps.set_value("support.cases_per_day", 1)
    assert open_case(broker).status_code == 429


# ------------------------------------------------------------------ account management


def test_deactivate_needs_reason_closes_links_and_signs_out():
    cand, _p = make_candidate()
    guardian = make_guardian()
    link(guardian, cand)
    broker = make_broker()
    link_client(broker, cand)
    session = tokens_for(cand)["session_id"]
    _s, sup = admin_client("super_admin")
    url = f"{A}users/{cand.pk}/deactivate/"
    assert sup.post(url, {"reason_code": "fraud"}, format="json").status_code == 400
    res = sup.post(url, {"reason_code": "fraud", "reason_text": "Confirmed duplicate account"}, format="json")
    assert res.status_code == 200
    cand.refresh_from_db()
    assert cand.status == "deactivated" and UserSession.objects.get(id=session).revoked_at
    assert not CandidateGuardian.objects.filter(status="active").exists()
    assert not BrokerClient.objects.filter(status="active").exists()
    # Moderators may suspend but not deactivate.
    _m, mod = admin_client("moderator")
    assert (
        mod.post(
            f"{A}users/{make_user().pk}/deactivate/", {"reason_code": "x", "reason_text": "y"}, format="json"
        ).status_code
        == 403
    )


def test_recovery_sends_codes_to_member_never_to_admin():
    from notifications.providers import ConsoleSMSProvider

    member = make_user("candidate")
    session = tokens_for(member)["session_id"]
    _s, sup = admin_client("support_admin")
    res = sup.post(
        f"{A}users/{member.pk}/recovery/",
        {"reason_code": "locked_out", "reason_text": "Lost phone"},
        format="json",
    )
    assert res.status_code == 200
    body = res.json()
    assert "code" not in str(body["data"]) and "password" not in str(body["data"])
    assert UserSession.objects.get(id=session).revoked_at is not None
    assert any(m["to"] == member.phone for m in ConsoleSMSProvider.outbox)
    assert member.check_password(TEST_PASSWORD)  # unchanged: the member sets a new one
    for _ in range(2):
        sup.post(f"{A}users/{member.pk}/recovery/", {"reason_code": "x", "reason_text": "y"}, format="json")
    assert (
        sup.post(
            f"{A}users/{member.pk}/recovery/", {"reason_code": "x", "reason_text": "y"}, format="json"
        ).status_code
        == 429
    )


def test_deletion_request_flow():
    member, _p = make_candidate()
    url = "/api/v1/account/deletion-request/"
    assert client_for(member).post(url, {"current_password": "wrong-pass"}, format="json").status_code == 400
    assert client_for(member).post(url, {"current_password": TEST_PASSWORD}, format="json").status_code == 201
    assert client_for(member).post(url, {"current_password": TEST_PASSWORD}, format="json").status_code == 409
    _s, sup = admin_client("support_admin")
    req_id = sup.get(A + "deletion-requests/").json()["data"][0]["id"]
    dec = f"{A}deletion-requests/{req_id}/decision/"
    assert sup.post(dec, {"decision": "decline"}, format="json").json()["error"]["code"] == "reason_required"
    res = sup.post(dec, {"decision": "complete"}, format="json")
    assert res.status_code == 200 and res.json()["data"]["status"] == "completed"
    member.refresh_from_db()
    assert member.status == User.Status.DELETED and member.deleted_at is not None
    assert AccountDeletionRequest.objects.get(pk=req_id).purge_after is not None
    assert sup.post(dec, {"decision": "complete"}, format="json").status_code == 409


def test_member_cancels_deletion_request():
    member = make_user("guardian")
    url = "/api/v1/account/deletion-request/"
    client_for(member).post(url, {"current_password": TEST_PASSWORD}, format="json")
    assert client_for(member).delete(url).json()["data"]["status"] == "cancelled"


def test_history_sections_follow_permissions():
    member, _p = make_candidate()
    open_case(member)
    _m, mod = admin_client("moderator")
    data = mod.get(f"{A}users/{member.pk}/history/").json()["data"]
    assert data["profile"]["status"] == "approved" and "support_cases" not in data and "audit" not in data
    _s, sup = admin_client("support_admin")
    assert len(sup.get(f"{A}users/{member.pk}/history/").json()["data"]["support_cases"]) == 1
    _b, boss = admin_client("super_admin")
    assert "audit" in boss.get(f"{A}users/{member.pk}/history/").json()["data"]
    _f, fin = admin_client("finance_admin")
    assert fin.get(f"{A}users/{member.pk}/history/").status_code == 403
