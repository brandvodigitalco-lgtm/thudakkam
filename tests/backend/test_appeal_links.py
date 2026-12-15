"""Appeal links for suspended members (moderation/appeal_links.py). A suspended member cannot
sign in, so the suspension notice carries a signed link that can appeal that one suspension,
once, within the window. Synthetic data only."""

import time
from unittest import mock
from urllib.parse import parse_qs, urlparse

import pytest
from django.core import mail, signing
from rest_framework.test import APIClient

from authentication.models import User
from core import platform_settings as ps
from core.models import AuditLog
from moderation import appeal_links
from moderation import services as ms
from moderation.models import Appeal, ModerationAction
from notifications.models import Notification

from .conftest import admin_client
from .phase3_helpers import make_candidate

pytestmark = pytest.mark.django_db
CHECK = "/api/v1/appeal-link/check/"
SUBMIT = "/api/v1/appeal-link/"
STATEMENT = "I believe this suspension was a mistake; please review my account again."


def _suspend(action="suspension", days=None, name="Asha Suspended"):
    member, _profile = make_candidate(name=name)
    mod_user, _mod = admin_client("moderator")
    record = ms.take_action(
        target_id=member.pk,
        action=action,
        reason="Internal note: synthetic abuse signal",
        actor=mod_user,
        actor_role="moderator",
        days=days,
    )
    return member, mod_user, record


def _token_from_notice(member) -> str:
    n = Notification.objects.get(user=member, type="moderation.appeal_link")
    return parse_qs(urlparse(n.params["url"]).query)["token"][0]


def test_suspension_notice_carries_a_link_and_the_member_appeals_through_it():
    member, mod_user, record = _suspend()
    member.refresh_from_db()
    assert member.status == User.Status.SUSPENDED
    token = _token_from_notice(member)
    api = APIClient()
    res = api.post(CHECK, {"token": token}, format="json")
    assert res.status_code == 200, res.content
    data = res.json()["data"]
    assert data["action"] == "suspension" and data["appealed"] is False
    assert "Internal note" not in res.content.decode()
    res = api.post(SUBMIT, {"token": token, "statement": STATEMENT}, format="json")
    assert res.status_code == 201, res.content
    appeal = Appeal.objects.get(moderation_action=record)
    assert appeal.user_id == member.pk and appeal.status == Appeal.Status.OPEN
    assert AuditLog.objects.filter(action="appeal.submitted", target_id=str(appeal.pk)).exists()
    # Single use: a second appeal through the same link is refused.
    again = api.post(SUBMIT, {"token": token, "statement": STATEMENT}, format="json")
    assert again.status_code == 409 and again.json()["error"]["code"] == "already_appealed"
    assert api.post(CHECK, {"token": token}, format="json").json()["data"]["appealed"] is True


def test_temporary_suspension_also_gets_a_link_and_other_actions_do_not():
    member, _mod, _record = _suspend("temporary_suspension", days=7)
    assert Notification.objects.filter(user=member, type="moderation.appeal_link").exists()
    other, _p = make_candidate(name="Ravi Restricted", gender="man", seeking=["woman"])
    mod_user, _c = admin_client("moderator")
    ms.take_action(target_id=other.pk, action="warning", reason="x", actor=mod_user, actor_role="moderator")
    assert not Notification.objects.filter(user=other, type="moderation.appeal_link").exists()


def test_link_is_emailed(django_capture_on_commit_callbacks):
    mail.outbox.clear()
    with django_capture_on_commit_callbacks(execute=True):
        member, _mod, _record = _suspend()
    assert member.email
    assert any("/appeal?token=" in m.body for m in mail.outbox if member.email in m.to)


def test_tampered_or_foreign_tokens_are_refused():
    api = APIClient()
    for token in ("", "not-a-token", signing.dumps({"a": "x", "u": "y"}, salt="other-salt")):
        res = api.post(CHECK, {"token": token or "x"}, format="json")
        assert res.status_code == 400 and res.json()["error"]["code"] == "appeal_link_invalid"
    # A token naming one member's action with another member's id never resolves.
    member, _mod, record = _suspend()
    other, _p = make_candidate(name="Other Member", gender="man", seeking=["woman"])
    forged = signing.dumps({"a": str(record.pk), "u": str(other.pk)}, salt=appeal_links.SALT, compress=True)
    assert api.post(CHECK, {"token": forged}, format="json").status_code == 400


def test_link_for_a_non_suspension_action_is_refused():
    member, _p = make_candidate(name="Warned Member")
    mod_user, _c = admin_client("moderator")
    record = ms.take_action(
        target_id=member.pk, action="restrict_interests", reason="x", actor=mod_user, actor_role="moderator"
    )
    token = appeal_links.make_token(record)
    assert APIClient().post(CHECK, {"token": token}, format="json").status_code == 400


def test_link_dies_when_the_suspension_is_lifted():
    member, mod_user, record = _suspend()
    token = _token_from_notice(member)
    other_mod, _c = admin_client("moderator")
    ms.lift_action(record.pk, reason="Lifted after review", actor=other_mod, actor_role="moderator")
    res = APIClient().post(SUBMIT, {"token": token, "statement": STATEMENT}, format="json")
    assert res.status_code == 400 and res.json()["error"]["code"] == "appeal_link_invalid"


def test_link_expires_with_the_appeal_window():
    _member, _mod, record = _suspend()
    days = ps.get("moderation.appeal_window_days")
    issued = time.time() - (days * 24 + 1) * 60 * 60
    with mock.patch.object(signing.time, "time", return_value=issued):
        token = appeal_links.make_token(record)
    res = APIClient().post(CHECK, {"token": token}, format="json")
    assert res.status_code == 400 and res.json()["error"]["code"] == "appeal_link_invalid"


def test_the_link_does_not_sign_the_member_in():
    member, _mod, _record = _suspend()
    token = _token_from_notice(member)
    api = APIClient()
    api.credentials(HTTP_AUTHORIZATION=f"Bearer {token}")
    assert api.get("/api/v1/account/appeals/").status_code == 401
    assert ModerationAction.objects.filter(target_user=member, lifted_at__isnull=True).exists()
