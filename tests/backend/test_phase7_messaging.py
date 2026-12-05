"""Phase 7 messaging: private communication between candidates only after mutual interest
acceptance, re-checked on every read and send. Covers tampering with ids, guardians, brokers,
admins, blocks, suspension, rate limits, validation, idempotent sends, encryption at rest and
notification privacy. Synthetic data only."""

import uuid

import pytest
from django.db import connection as db_connection

from core import platform_settings as ps
from matchmaking import services as mm
from messaging.models import Conversation, Message
from moderation.models import Report
from notifications.models import Notification

from .conftest import admin_client, client_for
from .phase3_helpers import link, make_candidate, make_guardian
from .phase4_helpers import link_client, make_broker

pytestmark = pytest.mark.django_db


def _pair():
    asha_user, asha = make_candidate(name="Asha Synthetic", gender="woman", seeking=("man",))
    ravi_user, ravi = make_candidate(name="Ravi Synthetic", gender="man", seeking=("woman",))
    return asha_user, asha, ravi_user, ravi


def _mutual():
    asha_user, asha, ravi_user, ravi = _pair()
    interest = mm.send_interest(asha, ravi, actor=asha_user)
    mm.respond(interest, actor=ravi_user, accept=True)
    conv = Conversation.objects.get(connection__interest=interest)
    return asha_user, asha, ravi_user, ravi, conv


def _send(client, conv_id, body="Hello, nice to meet you.", **extra):
    return client.post(
        f"/api/v1/candidate/conversations/{conv_id}/messages/", {"body": body, **extra}, format="json"
    )


# ------------------------------------------------------------------ eligibility


def test_no_conversation_before_mutual_acceptance():
    asha_user, asha, ravi_user, ravi = _pair()
    interest = mm.send_interest(asha, ravi, actor=asha_user)
    assert not Conversation.objects.exists()
    assert client_for(asha_user).get("/api/v1/candidate/conversations/").json()["data"] == []
    mm.respond(interest, actor=ravi_user, accept=False)
    assert not Conversation.objects.exists()
    assert client_for(ravi_user).get("/api/v1/candidate/conversations/").json()["data"] == []


def test_mutual_acceptance_opens_conversation_for_both():
    asha_user, asha, ravi_user, ravi, conv = _mutual()
    a, r = client_for(asha_user), client_for(ravi_user)
    assert [c["id"] for c in a.get("/api/v1/candidate/conversations/").json()["data"]] == [str(conv.pk)]
    assert _send(a, conv.pk).status_code == 201
    res = r.get(f"/api/v1/candidate/conversations/{conv.pk}/messages/")
    assert res.status_code == 200
    msg = res.json()["data"][0]
    assert msg["body"] == "Hello, nice to meet you." and msg["mine"] is False
    # The connection list now points at the conversation.
    conns = r.get("/api/v1/candidate/connections/").json()["data"]
    assert conns[0]["chat_available"] is True and conns[0]["conversation_id"] == str(conv.pk)


def test_outsider_cannot_read_or_send_by_id_tampering():
    asha_user, _asha, _ravi_user, _ravi, conv = _mutual()
    _asha.refresh_from_db()
    _send(client_for(asha_user), conv.pk)
    outsider_user, _o = make_candidate(name="Mira Synthetic", gender="woman", seeking=("man",))
    o = client_for(outsider_user)
    for res in (
        o.get(f"/api/v1/candidate/conversations/{conv.pk}/"),
        o.get(f"/api/v1/candidate/conversations/{conv.pk}/messages/"),
        _send(o, conv.pk),
        o.post(f"/api/v1/candidate/conversations/{conv.pk}/read/"),
        o.post(f"/api/v1/candidate/conversations/{conv.pk}/block/"),
        o.post(
            f"/api/v1/candidate/conversations/{conv.pk}/report/",
            {"category": "harassment", "description": "Trying to tamper here"},
            format="json",
        ),
        o.get(f"/api/v1/candidate/conversations/{uuid.uuid4()}/messages/"),
    ):
        assert res.status_code == 404
        assert "Hello" not in res.content.decode()
    assert Message.objects.count() == 1


def test_extra_body_fields_cannot_redirect_a_message():
    asha_user, asha, ravi_user, ravi, conv = _mutual()
    res = _send(client_for(asha_user), conv.pk, sender_profile=str(ravi.pk), conversation=str(uuid.uuid4()))
    assert res.status_code == 201
    m = Message.objects.get()
    assert m.sender_profile_id == asha.pk and m.conversation_id == conv.pk


def test_block_locks_conversation_for_both_and_hides_history():
    asha_user, asha, ravi_user, ravi, conv = _mutual()
    a, r = client_for(asha_user), client_for(ravi_user)
    _send(a, conv.pk)
    assert r.post(f"/api/v1/candidate/conversations/{conv.pk}/block/").status_code == 200
    conv.refresh_from_db()
    assert conv.status == "locked"
    for client in (a, r):
        assert client.get(f"/api/v1/candidate/conversations/{conv.pk}/messages/").status_code == 403
        assert _send(client, conv.pk).status_code == 403
        assert client.get("/api/v1/candidate/conversations/").json()["data"] == []
    assert Message.objects.count() == 1


def test_block_through_profile_route_also_locks():
    asha_user, asha, ravi_user, ravi, conv = _mutual()
    client_for(asha_user).post("/api/v1/candidate/blocks/", {"profile_id": str(ravi.pk)}, format="json")
    assert _send(client_for(ravi_user), conv.pk).status_code == 403


def test_suspended_member_cannot_message_and_other_side_is_locked():
    asha_user, asha, ravi_user, ravi, conv = _mutual()
    a = client_for(asha_user)
    ravi_user.status = "suspended"
    ravi_user.save(update_fields=["status"])
    res = _send(a, conv.pk)
    assert res.status_code == 403 and res.json()["error"]["code"] == "conversation_unavailable"
    assert a.get("/api/v1/candidate/conversations/").json()["data"] == []
    # Reactivation restores access (the mutual connection still exists).
    ravi_user.status = "active"
    ravi_user.save(update_fields=["status"])
    assert _send(a, conv.pk).status_code == 201


def test_ended_connection_locks_conversation():
    asha_user, asha, ravi_user, ravi, conv = _mutual()
    conv.connection.status = "ended"
    conv.connection.save(update_fields=["status"])
    assert _send(client_for(asha_user), conv.pk).status_code == 403
    conv.refresh_from_db()
    assert conv.status == "locked"


def test_messaging_feature_switch():
    asha_user, asha, ravi_user, ravi, conv = _mutual()
    ps.set_value("features.messaging_enabled", False, user=None)
    res = _send(client_for(asha_user), conv.pk)
    assert res.status_code == 503 and res.json()["error"]["code"] == "feature_disabled"


# ------------------------------------------------------------------ guardians, brokers, admins


def test_guardian_with_every_scope_cannot_reach_conversations():
    asha_user, asha, ravi_user, ravi, conv = _mutual()
    _send(client_for(asha_user), conv.pk)
    guardian = make_guardian()
    link(
        guardian,
        asha_user,
        scopes=[
            "view_profile",
            "search_matches",
            "view_interest_status",
            "send_interest",
            "manage_shortlist",
        ],
    )
    g = client_for(guardian)
    assert g.get("/api/v1/candidate/conversations/").status_code == 403
    assert g.get(f"/api/v1/candidate/conversations/{conv.pk}/messages/").status_code == 403
    assert _send(g, conv.pk).status_code == 403


def test_broker_with_paid_plan_and_scopes_cannot_reach_conversations():
    asha_user, asha, ravi_user, ravi, conv = _mutual()
    _send(client_for(asha_user), conv.pk)
    broker = make_broker()
    link_client(
        broker, asha_user, scopes=["view_profile", "view_interest_status", "suggest_matches", "send_interest"]
    )
    b = client_for(broker)
    assert b.get(f"/api/v1/candidate/conversations/{conv.pk}/messages/").status_code == 403
    assert _send(b, conv.pk).status_code == 403


def test_guardian_and_broker_cannot_accept_interest_for_candidate():
    asha_user, asha, ravi_user, ravi = _pair()
    interest = mm.send_interest(asha, ravi, actor=asha_user)
    guardian = make_guardian()
    link(guardian, ravi_user, scopes=["view_interest_status", "search_matches", "send_interest"])
    from core.exceptions import Forbidden

    with pytest.raises(Forbidden):
        mm.respond(interest, actor=guardian, accept=True)
    assert not Conversation.objects.exists()


def test_admin_has_no_message_route():
    asha_user, asha, ravi_user, ravi, conv = _mutual()
    _send(client_for(asha_user), conv.pk)
    _admin, client = admin_client("super_admin")
    assert client.get(f"/api/v1/candidate/conversations/{conv.pk}/messages/").status_code in (403, 404)
    for url in ("/api/v1/admin/conversations/", f"/api/v1/admin/conversations/{conv.pk}/"):
        assert client.get(url).status_code == 404


def test_delegates_with_interest_status_get_mutual_match_notice_without_details():
    asha_user, asha, ravi_user, ravi = _pair()
    watching, unscoped = make_guardian("Gita Guardian"), make_guardian("Hari Guardian")
    link(watching, asha_user, scopes=["view_interest_status"])
    link(unscoped, asha_user, scopes=["view_profile"])
    interest = mm.send_interest(asha, ravi, actor=asha_user)
    mm.respond(interest, actor=ravi_user, accept=True)
    note = Notification.objects.get(user=watching, type="guardian.match.mutual")
    assert note.params == {"candidate": asha.display_name}
    assert not Notification.objects.filter(user=unscoped, type="guardian.match.mutual").exists()


# ------------------------------------------------------------------ messages


def test_validation_and_safe_storage():
    asha_user, asha, ravi_user, ravi, conv = _mutual()
    a = client_for(asha_user)
    assert _send(a, conv.pk, body="   ").status_code == 400
    assert _send(a, conv.pk, body="x" * 2001).status_code == 400
    assert _send(a, conv.pk, body="bad \x00 char").status_code == 400
    assert _send(a, conv.pk, body="hidden ‮ text").status_code == 400
    script = "<script>alert('x')</script> hello"
    assert _send(a, conv.pk, body=script).status_code == 201
    # Stored encrypted, returned as plain text for the client to render as text.
    with db_connection.cursor() as cur:
        cur.execute("SELECT body_encrypted FROM messages")
        raw = cur.fetchone()[0]
    assert "script" not in raw and "hello" not in raw
    body = (
        client_for(ravi_user)
        .get(f"/api/v1/candidate/conversations/{conv.pk}/messages/")
        .json()["data"][0]["body"]
    )
    assert body == script


def test_client_id_makes_send_idempotent():
    asha_user, asha, ravi_user, ravi, conv = _mutual()
    a = client_for(asha_user)
    cid = str(uuid.uuid4())
    first = _send(a, conv.pk, client_id=cid)
    second = _send(a, conv.pk, client_id=cid)
    assert first.status_code == 201 and second.status_code == 200
    assert first.json()["data"]["id"] == second.json()["data"]["id"]
    assert Message.objects.count() == 1


def test_rate_limit_per_minute():
    asha_user, asha, ravi_user, ravi, conv = _mutual()
    ps.set_value("messaging.messages_per_minute", 3, user=None)
    a = client_for(asha_user)
    codes = [_send(a, conv.pk, body=f"message {i}").status_code for i in range(4)]
    assert codes == [201, 201, 201, 429]


def test_history_pagination_and_read_status():
    asha_user, asha, ravi_user, ravi, conv = _mutual()
    a, r = client_for(asha_user), client_for(ravi_user)
    ps.set_value("messaging.messages_per_minute", 120, user=None)
    for i in range(35):
        _send(a, conv.pk, body=f"message {i}")
    page1 = r.get(f"/api/v1/candidate/conversations/{conv.pk}/messages/").json()
    assert len(page1["data"]) == 30 and page1["meta"]["has_more"] is True
    assert page1["data"][0]["body"] == "message 34"
    page2 = r.get(
        f"/api/v1/candidate/conversations/{conv.pk}/messages/?before={page1['meta']['next_before']}"
    ).json()
    assert len(page2["data"]) == 5 and page2["meta"]["has_more"] is False
    assert page2["data"][-1]["body"] == "message 0"
    convs = r.get("/api/v1/candidate/conversations/").json()["data"]
    assert convs[0]["unread"] == 35
    assert a.get(f"/api/v1/candidate/conversations/{conv.pk}/messages/").json()["data"][0]["read"] is False
    r.post(f"/api/v1/candidate/conversations/{conv.pk}/read/")
    assert r.get("/api/v1/candidate/conversations/").json()["data"][0]["unread"] == 0
    assert a.get(f"/api/v1/candidate/conversations/{conv.pk}/messages/").json()["data"][0]["read"] is True


def test_message_notification_has_no_content_and_is_coalesced():
    asha_user, asha, ravi_user, ravi, conv = _mutual()
    a, r = client_for(asha_user), client_for(ravi_user)
    _send(a, conv.pk, body="Secret first line")
    _send(a, conv.pk, body="Secret second line")
    notes = Notification.objects.filter(user=ravi_user, type="message.received")
    assert notes.count() == 1
    rendered = r.get("/api/v1/notifications/?category=messages").json()["data"][0]
    assert "Secret" not in rendered["title"] + rendered["body"]
    assert rendered["data"]["path"] == f"/candidate/messages/{conv.pk}"
    r.post(f"/api/v1/candidate/conversations/{conv.pk}/read/")
    assert notes.first().read_at is not None
    _send(a, conv.pk, body="Secret third line")
    assert Notification.objects.filter(user=ravi_user, type="message.received").count() == 2


def test_report_from_conversation_uses_moderation_without_message_text():
    asha_user, asha, ravi_user, ravi, conv = _mutual()
    _send(client_for(ravi_user), conv.pk, body="Rude synthetic message")
    a = client_for(asha_user)
    res = a.post(
        f"/api/v1/candidate/conversations/{conv.pk}/report/",
        {"category": "harassment", "description": "Unwanted messages in chat", "block": True},
        format="json",
    )
    assert res.status_code == 201
    report = Report.objects.get()
    assert report.target_user_id == ravi_user.pk and report.content_ref == f"conversation:{conv.pk}"
    assert "Rude" not in report.description
    conv.refresh_from_db()
    assert conv.status == "locked"


def test_interest_events_notify_once():
    asha_user, asha, ravi_user, ravi = _pair()
    interest = mm.send_interest(asha, ravi, actor=asha_user)
    mm.respond(interest, actor=ravi_user, accept=False)
    assert Notification.objects.filter(user=ravi_user, type="interest.received").count() == 1
    declined = Notification.objects.get(user=asha_user, type="interest.declined")
    assert declined.dedupe_key == f"interest.declined:{interest.pk}"
