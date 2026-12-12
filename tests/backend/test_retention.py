"""Retention purge jobs (core/retention.py; PRIVACY_AND_DATA_PROTECTION §6, decision D-12).
Every period defaults to 0 (keep). Synthetic data only."""

from datetime import timedelta

import pytest
from django.core.management import call_command
from django.utils import timezone

from authentication.models import OTPVerification, UserSession
from core import platform_settings as ps
from core import retention
from core.models import AuditLog
from matchmaking.models import MatchConnection, RecentlyViewed
from messaging.models import Conversation, Message
from moderation.models import Report

from .conftest import client_for, make_user
from .phase3_helpers import make_candidate

pytestmark = pytest.mark.django_db
C = "/api/v1/candidate/"
MSG_KEY = "retention.messages_after_connection_end_days"


def _ended_conversation(days_ago=200):
    au, alice = make_candidate(gender="woman", seeking=["man"], name="Alice Retention")
    bu, bob = make_candidate(gender="man", seeking=["woman"], name="Bobby Retention")
    a, b = client_for(au), client_for(bu)
    iid = a.post(C + "interests/", {"profile_id": str(bob.pk)}, format="json").json()["data"]["id"]
    assert b.post(f"{C}interests/{iid}/accept/").status_code == 200
    conv_id = a.get(C + "conversations/").json()["data"][0]["id"]
    a.post(f"{C}conversations/{conv_id}/messages/", {"body": "Synthetic hello"}, format="json")
    connection = MatchConnection.objects.get(status=MatchConnection.Status.ACTIVE)
    assert a.post(f"{C}connections/{connection.pk}/end/").status_code == 200
    conv = Conversation.objects.get(pk=conv_id)
    assert conv.status == Conversation.Status.LOCKED
    Conversation.objects.filter(pk=conv.pk).update(locked_at=timezone.now() - timedelta(days=days_ago))
    return au, bu, conv


def test_everything_is_kept_by_default():
    _au, _bu, conv = _ended_conversation()
    assert all(v == 0 for v in retention.run_all().values())
    assert Message.objects.filter(conversation=conv).count() == 1
    assert not AuditLog.objects.filter(action="retention.purged").exists()


def test_messages_purged_after_period_and_conversation_row_kept():
    _au, _bu, old = _ended_conversation(days_ago=200)
    _cu, _du, recent = _ended_conversation(days_ago=10)
    ps.set_value(MSG_KEY, 180)
    counts = retention.run_all()
    assert counts["messages"] == 1
    assert not Message.objects.filter(conversation=old).exists()
    assert Conversation.objects.filter(pk=old.pk).exists()
    assert Message.objects.filter(conversation=recent).count() == 1
    log = AuditLog.objects.get(action="retention.purged")
    assert log.after["messages"] == 1
    assert retention.run_all()["messages"] == 0  # idempotent


def test_open_report_between_the_members_holds_the_conversation():
    au, bu, conv = _ended_conversation()
    Report.objects.create(
        reporter=bu,
        target_user=au,
        target_kind=Report.TargetKind.ACCOUNT,
        category=Report.Category.HARASSMENT,
        description="Synthetic report text for a retention test.",
    )
    ps.set_value(MSG_KEY, 180)
    assert retention.run_all()["messages"] == 0
    assert Message.objects.filter(conversation=conv).exists()
    Report.objects.update(status=Report.Status.RESOLVED)
    assert retention.run_all()["messages"] == 1


def test_active_conversations_are_never_purged():
    au, alice = make_candidate(gender="woman", seeking=["man"], name="Alice Active")
    bu, bob = make_candidate(gender="man", seeking=["woman"], name="Bobby Active")
    a, b = client_for(au), client_for(bu)
    iid = a.post(C + "interests/", {"profile_id": str(bob.pk)}, format="json").json()["data"]["id"]
    b.post(f"{C}interests/{iid}/accept/")
    conv_id = a.get(C + "conversations/").json()["data"][0]["id"]
    a.post(f"{C}conversations/{conv_id}/messages/", {"body": "Synthetic hello"}, format="json")
    Message.objects.update(created_at=timezone.now() - timedelta(days=1000))
    ps.set_value(MSG_KEY, 30)
    assert retention.run_all()["messages"] == 0


def test_otp_sessions_and_recently_viewed_purges():
    user = make_user()
    now = timezone.now()
    old = now - timedelta(days=120)
    otp = OTPVerification.objects.create(
        destination=user.phone,
        user=user,
        purpose=OTPVerification.Purpose.LOGIN,
        code_hash="0" * 64,
        expires_at=old,
        resend_available_at=old,
    )
    OTPVerification.objects.filter(pk=otp.pk).update(created_at=old)
    UserSession.objects.create(user=user, revoked_at=old, revoked_reason="logout")
    UserSession.objects.create(user=user, last_used_at=old)
    live = UserSession.objects.create(user=user)
    _vu, viewer = make_candidate(name="Viewer Retention")
    _pu, seen = make_candidate(gender="man", seeking=["woman"], name="Seen Retention")
    RecentlyViewed.objects.create(viewer=viewer, profile=seen, last_viewed_at=old)
    for key in (
        "retention.otp_records_days",
        "retention.ended_sessions_days",
        "retention.recently_viewed_days",
    ):
        ps.set_value(key, 90)
    counts = retention.run_all()
    assert counts["otp_records"] == 1 and not OTPVerification.objects.filter(pk=otp.pk).exists()
    assert counts["sessions"] == 2
    assert set(UserSession.objects.filter(user=user).values_list("pk", flat=True)) == {live.pk}
    assert counts["recently_viewed"] == 1


def test_short_periods_are_refused_and_settings_are_super_admin_only():
    with pytest.raises(ps.SettingError):
        ps.validate(MSG_KEY, 1)
    assert ps.validate(MSG_KEY, 0) == 0
    assert ps.validate(MSG_KEY, 180) == 180
    assert ps.super_admin_only(MSG_KEY)


def test_management_command_runs(capsys):
    call_command("purge_expired_data")
    assert "messages: 0" in capsys.readouterr().out
