"""Backend audit (PRD §6): appeals against moderation actions and profile rejections, decided
independently with a reason, audited and notified. Synthetic data only."""

from datetime import timedelta

import pytest
from django.utils import timezone

from candidates import services as profiles
from candidates.models import CandidateProfile
from core.models import AuditLog
from moderation import services as ms
from moderation.models import Appeal, ModerationAction
from notifications.models import Notification

from .conftest import admin_client, client_for
from .phase3_helpers import make_candidate

pytestmark = pytest.mark.django_db
A = "/api/v1/admin/"
STATEMENT = "I believe this decision was a mistake; please review my account again."


def _restricted(action="restrict_interests"):
    member_user, profile = make_candidate(name="Asha Synthetic")
    mod_user, mod = admin_client("moderator")
    record = ms.take_action(
        target_id=member_user.pk,
        action=action,
        reason="Internal note: spam",
        actor=mod_user,
        actor_role="moderator",
    )
    return member_user, profile, mod_user, mod, record


def _appeal(client, record, statement=STATEMENT):
    return client.post(
        "/api/v1/account/appeals/",
        {"kind": "moderation_action", "moderation_action_id": str(record.pk), "statement": statement},
        format="json",
    )


def test_member_sees_restriction_without_internal_reason_and_appeals_once():
    member_user, _p, _mu, _m, record = _restricted()
    member = client_for(member_user)
    rows = member.get("/api/v1/account/restrictions/").json()["data"]
    assert [r["id"] for r in rows] == [str(record.pk)]
    assert rows[0]["can_appeal"] is True and "reason" not in rows[0]

    assert _appeal(member, record, "too short").json()["error"]["code"] == "statement_too_short"
    res = _appeal(member, record)
    assert res.status_code == 201 and res.json()["data"]["status"] == "open"
    assert _appeal(member, record).json()["error"]["code"] == "already_appealed"
    rows = member.get("/api/v1/account/restrictions/").json()["data"]
    assert rows[0]["appealed"] is True and rows[0]["can_appeal"] is False
    assert AuditLog.objects.filter(action="appeal.submitted", actor=member_user).exists()


def test_member_cannot_appeal_someone_elses_or_a_lifted_action():
    _mu, _p, mod_user, _m, record = _restricted()
    other_user, _o = make_candidate(name="Ravi Synthetic", gender="man", seeking=("woman",))
    assert _appeal(client_for(other_user), record).status_code == 404
    _member2, _p2, _mu2, _m2, record2 = _restricted("hide_from_discovery")
    _second_mod, _sm = admin_client("moderator")
    ms.lift_action(record2.pk, reason="Resolved", actor=_second_mod, actor_role="moderator")
    assert _appeal(client_for(_member2), record2).status_code == 404


def test_appeal_window_closes():
    member_user, _p, _mu, _m, record = _restricted()
    ModerationAction.objects.filter(pk=record.pk).update(created_at=timezone.now() - timedelta(days=31))
    assert _appeal(client_for(member_user), record).json()["error"]["code"] == "appeal_window_closed"


def test_original_moderator_cannot_decide_and_another_overturns_which_lifts_the_action():
    member_user, _p, mod_user, mod, record = _restricted()
    appeal_id = _appeal(client_for(member_user), record).json()["data"]["id"]
    body = {"decision": "overturn", "reason": "Evidence did not support spam."}
    res = mod.post(f"{A}appeals/{appeal_id}/decision/", body, format="json")
    assert res.status_code == 403 and res.json()["error"]["code"] == "independent_review_required"

    _second, second = admin_client("moderator")
    listed = second.get(f"{A}appeals/").json()["data"]
    assert [a["id"] for a in listed] == [appeal_id]
    res = second.post(f"{A}appeals/{appeal_id}/decision/", body, format="json")
    assert res.status_code == 200 and res.json()["data"]["status"] == "overturned"
    record.refresh_from_db()
    assert record.lifted_at is not None and not ms.is_restricted(member_user.pk, "restrict_interests")
    assert Notification.objects.filter(user=member_user, type="moderation.appeal_overturned").exists()
    assert AuditLog.objects.filter(action="appeal.overturned", target_id=appeal_id).exists()
    assert second.post(f"{A}appeals/{appeal_id}/decision/", body, format="json").status_code == 409

    own = client_for(member_user).get("/api/v1/account/appeals/").json()["data"][0]
    assert own["status"] == "overturned" and own["decision_reason"] == body["reason"]
    assert "decided_by" not in own


def test_upheld_appeal_keeps_the_action_and_needs_a_reason():
    member_user, _p, _mu, _m, record = _restricted("warning")
    appeal_id = _appeal(client_for(member_user), record).json()["data"]["id"]
    _second, second = admin_client("moderator")
    url = f"{A}appeals/{appeal_id}/decision/"
    assert second.post(url, {"decision": "uphold", "reason": " "}, format="json").status_code == 400
    assert (
        second.post(url, {"decision": "uphold", "reason": "Warning stands."}, format="json").status_code
        == 200
    )
    record.refresh_from_db()
    assert record.lifted_at is None
    assert Notification.objects.filter(user=member_user, type="moderation.appeal_upheld").exists()


def test_profile_rejection_appeal_returns_profile_to_changes_required():
    member_user, profile = make_candidate(name="Asha Synthetic", approved=False)
    CandidateProfile.objects.filter(pk=profile.pk).update(status="submitted")
    reviewer_a, _ra = admin_client("verification_officer")
    profiles.moderate_profile(profile, decision="reject", reason="Photo mismatch", actor=reviewer_a)
    member = client_for(member_user)
    res = member.post(
        "/api/v1/account/appeals/", {"kind": "profile_rejection", "statement": STATEMENT}, format="json"
    )
    assert res.status_code == 201
    appeal_id = res.json()["data"]["id"]
    again = member.post(
        "/api/v1/account/appeals/", {"kind": "profile_rejection", "statement": STATEMENT}, format="json"
    )
    assert again.json()["error"]["code"] == "already_appealed"

    # Finance admins hold neither appeal permission.
    _f, finance = admin_client("finance_admin")
    assert finance.get(f"{A}appeals/").status_code == 403
    _ra2, reviewer_b = admin_client("verification_officer")
    body = {"decision": "overturn", "reason": "Photo matches after a second look; please resubmit."}
    assert _ra.post(f"{A}appeals/{appeal_id}/decision/", body, format="json").status_code == 403
    assert reviewer_b.post(f"{A}appeals/{appeal_id}/decision/", body, format="json").status_code == 200
    profile.refresh_from_db()
    assert profile.status == "changes_required"
    assert member.post("/api/v1/candidate/profile/submit/").status_code == 200


def test_nothing_to_appeal_and_kind_visibility():
    member_user, _p = make_candidate(name="Mira Synthetic")
    res = client_for(member_user).post(
        "/api/v1/account/appeals/", {"kind": "profile_rejection", "statement": STATEMENT}, format="json"
    )
    assert res.json()["error"]["code"] == "nothing_to_appeal"
    restricted_user, _p2, _mu, _m, record = _restricted()
    _appeal(client_for(restricted_user), record)
    # Verification officers hold profiles.review but not moderation.act: action appeals are hidden.
    _vo, officer = admin_client("verification_officer")
    assert officer.get(f"{A}appeals/").json()["data"] == []
    appeal = Appeal.objects.get(moderation_action=record)
    assert officer.get(f"{A}appeals/{appeal.pk}/").status_code == 404
