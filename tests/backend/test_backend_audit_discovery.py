"""Backend audit (PRD §3 candidate journey): profile pause/resume, ending a connection without
blocking, compatibility explanation, recently viewed and profile comparison. Synthetic data only."""

import uuid

import pytest

from candidates.models import CandidateProfile
from core.models import AuditLog, Religion
from matchmaking import services as mm
from matchmaking.models import MatchConnection, RecentlyViewed
from messaging.models import Conversation
from notifications.models import Notification

from .conftest import client_for
from .phase3_helpers import link, make_candidate, make_guardian

pytestmark = pytest.mark.django_db
C = "/api/v1/candidate/"


def _pair():
    asha_user, asha = make_candidate(name="Asha Synthetic", gender="woman", seeking=("man",))
    ravi_user, ravi = make_candidate(name="Ravi Synthetic", gender="man", seeking=("woman",))
    return asha_user, asha, ravi_user, ravi


def _search_ids(client) -> set:
    res = client.get(C + "search/")
    assert res.status_code == 200, res.json()
    return {row["id"] for row in res.json()["data"]}


def _connect(asha_user, asha, ravi_user, ravi):
    interest = mm.send_interest(asha, ravi, actor=asha_user)
    mm.respond(interest, actor=ravi_user, accept=True)
    return MatchConnection.objects.get(interest=interest)


# ------------------------------------------------------------------ pause / resume


def test_pause_removes_profile_from_discovery_and_interests_and_resume_restores():
    asha_user, asha, ravi_user, ravi = _pair()
    asha_c, ravi_c = client_for(asha_user), client_for(ravi_user)
    assert str(asha.pk) in _search_ids(ravi_c)

    res = asha_c.post(C + "profile/pause/")
    assert res.status_code == 200 and res.json()["data"]["status"] == "paused"
    assert str(asha.pk) not in _search_ids(ravi_c)
    assert ravi_c.get(f"{C}profiles/{asha.pk}/").status_code == 404
    sent = ravi_c.post(C + "interests/", {"profile_id": str(asha.pk)}, format="json")
    assert sent.status_code == 404
    own_search = asha_c.get(C + "search/")
    assert own_search.status_code == 409 and own_search.json()["error"]["code"] == "profile_paused"

    assert asha_c.post(C + "profile/pause/").json()["error"]["code"] == "invalid_state"
    res = asha_c.post(C + "profile/resume/")
    assert res.status_code == 200 and res.json()["data"]["status"] == "approved"
    assert str(asha.pk) in _search_ids(ravi_c)
    assert asha_c.post(C + "profile/resume/").json()["error"]["code"] == "invalid_state"
    actions = set(AuditLog.objects.filter(target_id=str(asha.pk)).values_list("action", flat=True))
    assert {"profile.paused", "profile.resumed"} <= actions


def test_pause_keeps_existing_conversations_and_received_interests():
    asha_user, asha, ravi_user, ravi = _pair()
    connection = _connect(asha_user, asha, ravi_user, ravi)
    _u3, third = make_candidate(name="Kiran Synthetic", gender="man", seeking=("woman",))
    pending = mm.send_interest(third, asha, actor=third.owner_user)
    asha_c = client_for(asha_user)
    assert asha_c.post(C + "profile/pause/").status_code == 200
    conv = Conversation.objects.get(connection=connection)
    msg = asha_c.post(f"{C}conversations/{conv.pk}/messages/", {"body": "Still here."}, format="json")
    assert msg.status_code == 201
    assert asha_c.post(f"{C}interests/{pending.pk}/decline/").status_code == 200


def test_only_an_approved_profile_can_be_paused_and_delegates_cannot_pause():
    user, _draft = make_candidate(approved=False)
    assert client_for(user).post(C + "profile/pause/").json()["error"]["code"] == "invalid_state"
    cand_user, cand = make_candidate(name="Mira Synthetic")
    guardian = make_guardian()
    link(guardian, cand_user)
    assert client_for(guardian).post(C + "profile/pause/").status_code == 403
    cand.refresh_from_db()
    assert cand.status == CandidateProfile.Status.APPROVED
    assert client_for(cand_user).post(C + "profile/unknown/").status_code == 404


# ------------------------------------------------------------------ end connection


def test_either_member_ends_a_connection_and_the_conversation_locks():
    asha_user, asha, ravi_user, ravi = _pair()
    connection = _connect(asha_user, asha, ravi_user, ravi)
    conv = Conversation.objects.get(connection=connection)
    asha_c, ravi_c = client_for(asha_user), client_for(ravi_user)

    res = ravi_c.post(f"{C}connections/{connection.pk}/end/")
    assert res.status_code == 200 and res.json()["data"]["status"] == "ended"
    connection.refresh_from_db()
    conv.refresh_from_db()
    assert connection.status == "ended" and connection.ended_at is not None
    assert conv.status == "locked"
    sent = asha_c.post(f"{C}conversations/{conv.pk}/messages/", {"body": "Hello?"}, format="json")
    assert sent.status_code == 403
    assert asha_c.get(C + "connections/").json()["data"] == []
    note = Notification.objects.get(user=asha_user, type="interest.connection_ended")
    assert note.params == {"name": ravi.display_name}
    assert AuditLog.objects.filter(action="connection.ended", target_id=str(connection.pk)).exists()
    assert ravi_c.post(f"{C}connections/{connection.pk}/end/").json()["error"]["code"] == "invalid_state"
    # Not a block: both remain discoverable to each other and may start again.
    assert str(asha.pk) in _search_ids(ravi_c)
    again = mm.send_interest(ravi, asha, actor=ravi_user)
    mm.respond(again, actor=asha_user, accept=True)
    assert MatchConnection.objects.filter(interest=again, status="active").exists()


def test_outsider_cannot_end_someone_elses_connection():
    asha_user, asha, ravi_user, ravi = _pair()
    connection = _connect(asha_user, asha, ravi_user, ravi)
    outsider_user, _o = make_candidate(name="Nila Synthetic")
    assert client_for(outsider_user).post(f"{C}connections/{connection.pk}/end/").status_code == 404
    assert client_for(asha_user).post(f"{C}connections/{uuid.uuid4()}/end/").status_code == 404
    connection.refresh_from_db()
    assert connection.status == "active"


# ------------------------------------------------------------------ compatibility explanation


def test_compatibility_uses_only_the_viewers_preferences_and_respects_hidden_fields():
    rel = Religion.objects.create(code="syn-rel-x", name_en="Synthetic Religion X")
    asha_user, asha, ravi_user, ravi = _pair()
    prefs = asha.preferences
    prefs.age_min, prefs.age_max = 25, 35
    prefs.save()
    prefs.religions.set([rel])
    ravi.religion = rel
    ravi.save(update_fields=["religion"])
    asha_c = client_for(asha_user)

    data = asha_c.get(f"{C}profiles/{ravi.pk}/").json()["data"]
    rows = {c["key"]: c for c in data["compatibility"]["criteria"]}
    assert rows["age"] == {"key": "age", "status": "match", "hard": True}
    assert rows["religions"]["status"] == "match" and rows["religions"]["hard"] is False
    assert data["compatibility"]["matched"] == data["compatibility"]["considered"] == 2
    assert "preferences" not in data and "seeking_genders" not in str(data)

    privacy = ravi.privacy
    privacy.cultural_visibility = "after_mutual"
    privacy.save()
    data = asha_c.get(f"{C}profiles/{ravi.pk}/").json()["data"]
    rows = {c["key"]: c for c in data["compatibility"]["criteria"]}
    assert rows["religions"]["status"] == "not_shared"
    assert "religion" not in data


# ------------------------------------------------------------------ recently viewed


def test_recently_viewed_is_private_ordered_rechecked_and_clearable():
    asha_user, asha, ravi_user, ravi = _pair()
    _k, kiran = make_candidate(name="Kiran Synthetic", gender="man", seeking=("woman",))
    asha_c = client_for(asha_user)
    assert asha_c.get(f"{C}profiles/{ravi.pk}/").status_code == 200
    assert asha_c.get(f"{C}profiles/{kiran.pk}/").status_code == 200
    rows = asha_c.get(C + "recently-viewed/").json()["data"]
    assert [r["id"] for r in rows] == [str(kiran.pk), str(ravi.pk)]
    assert all(r["viewed_at"] for r in rows)

    # The viewed member never learns who viewed them.
    assert client_for(ravi_user).get(C + "recently-viewed/").json()["data"] == []
    # A profile that is no longer visible drops out.
    mm.block(kiran, asha, actor=kiran.owner_user)
    assert [r["id"] for r in asha_c.get(C + "recently-viewed/").json()["data"]] == [str(ravi.pk)]

    res = asha_c.delete(C + "recently-viewed/")
    assert res.status_code == 200
    assert not RecentlyViewed.objects.filter(viewer=asha).exists()


def test_failed_view_is_not_recorded():
    asha_user, asha, _ru, _ravi = _pair()
    _w, other_woman = make_candidate(name="Devi Synthetic", gender="woman", seeking=("man",))
    assert client_for(asha_user).get(f"{C}profiles/{other_woman.pk}/").status_code == 404
    assert not RecentlyViewed.objects.filter(viewer=asha).exists()


# ------------------------------------------------------------------ compare


def test_compare_two_or_three_visible_profiles_only():
    asha_user, asha, _ru, ravi = _pair()
    _k, kiran = make_candidate(name="Kiran Synthetic", gender="man", seeking=("woman",))
    _w, other_woman = make_candidate(name="Devi Synthetic", gender="woman", seeking=("man",))
    asha_c = client_for(asha_user)

    res = asha_c.get(C + "compare/", {"ids": f"{ravi.pk},{kiran.pk}"})
    assert res.status_code == 200
    cards = res.json()["data"]
    assert [c["id"] for c in cards] == [str(ravi.pk), str(kiran.pk)]
    assert all("compatibility" in c for c in cards)

    assert asha_c.get(C + "compare/", {"ids": str(ravi.pk)}).status_code == 400
    four = ",".join(str(uuid.uuid4()) for _ in range(4))
    assert asha_c.get(C + "compare/", {"ids": four}).status_code == 400
    assert asha_c.get(C + "compare/", {"ids": "not-a-uuid,also-not"}).status_code == 400
    hidden = asha_c.get(C + "compare/", {"ids": f"{ravi.pk},{other_woman.pk}"})
    assert hidden.status_code == 404
