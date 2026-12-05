"""Phase 4 — marriage broker system: onboarding, approval, invitations, consent, profile
assistance, suggestions and broker-submitted interests. Synthetic data only."""

from datetime import timedelta

import pytest
from django.utils import timezone

from authentication.models import User
from brokers import services as bs
from brokers.models import (
    BrokerActivity,
    BrokerClient,
    BrokerInvitation,
    BrokerMatchSuggestion,
    BrokerPermission,
    BrokerProfile,
)
from candidates.models import ProfileChange
from core.models import AuditLog, ConsentRecord
from matchmaking.models import InterestRequest, MatchConnection
from notifications.models import Notification

from .conftest import admin_client, client_for, make_user, next_phone, sign_in
from .phase3_helpers import invite_token, make_candidate
from .phase4_helpers import broker_api, link_client, make_broker, malayalam
from .test_registration import register, verify_phone

B = "/api/v1/brokers/"


def invite(api, contact, channel="phone", label="Client A"):
    return api.post(
        B + "invitations/", {"channel": channel, "contact": contact, "client_label": label}, format="json"
    )


def pair():
    """Two mutually eligible approved candidates (D-10: preference-driven, mutual)."""
    woman, wp = make_candidate(gender="woman", seeking=("man",), name="Asha Test")
    man, mp = make_candidate(gender="man", seeking=("woman",), name="Arun Test")
    return (woman, wp), (man, mp)


# ------------------------------------------------------------------ registration, login, approval


def test_broker_registers_with_existing_auth_and_starts_pending(api):
    phone = next_phone()
    res = register(api, verify_phone(api, phone), account_type="broker_owner")
    assert res.status_code == 201
    user = User.objects.get(phone=phone)
    assert user.has_role("broker_owner") and not user.has_role("candidate")
    assert sign_in(api, user).status_code == 200  # password + mobile OTP (D-16)
    c = client_for(user)
    assert "broker" in c.get("/api/v1/auth/me/").json()["data"]["workspaces"]
    me = c.get(B + "me/").json()["data"]
    assert me["status"] == "pending" and me["phone_verified"] is True and me["email"]
    # An unapproved broker reaches no broker feature.
    for path in ("overview/", "clients/", "invitations/"):
        r = c.get(B + path)
        assert r.status_code == 403 and r.json()["error"]["code"] == "broker_not_approved"
    assert invite(c, next_phone()).json()["error"]["code"] == "broker_not_approved"


def test_broker_login_needs_mobile_otp_after_password(api):
    broker = make_broker()
    first = api.post(
        "/api/v1/auth/login/",
        {"identifier": broker.phone, "password": "Synthetic-test-pass-2026"},
        format="json",
    )
    assert first.status_code == 200 and "access" not in first.json()["data"]
    bad = api.post(
        "/api/v1/auth/login/verify/",
        {"challenge": first.json()["data"]["challenge"], "code": "000000"},
        format="json",
    )
    assert bad.status_code == 400


def test_application_requires_details_then_admin_approval():
    broker = make_user("broker_owner")
    c = client_for(broker)
    r = c.post(B + "me/submit/")
    assert r.status_code == 400 and r.json()["error"]["code"] == "application_incomplete"
    assert set(r.json()["error"]["details"]["missing"]) == {"service_areas", "languages"}
    r = c.patch(
        B + "me/",
        {
            "business_name": "Synthetic Alliances",
            "service_areas": ["Kochi", "kochi", " Kollam "],
            "languages": [str(malayalam().pk)],
            "status": "approved",
        },
        format="json",
    )
    assert r.status_code == 200
    data = r.json()["data"]
    assert data["service_areas"] == ["Kochi", "Kollam"] and data["status"] == "pending"  # status not writable
    assert c.post(B + "me/submit/").json()["data"]["submitted_at"]
    bp = BrokerProfile.objects.get(user=broker)

    _, moderator = admin_client("moderator")
    assert (
        moderator.post(f"/api/v1/admin/brokers/{bp.pk}/decision/", {"action": "approve"}).status_code == 403
    )
    _, officer = admin_client("verification_officer")
    queue = officer.get("/api/v1/admin/brokers/?status=pending&submitted=1").json()["data"]
    assert [row["id"] for row in queue] == [str(bp.pk)]
    r = officer.post(f"/api/v1/admin/brokers/{bp.pk}/decision/", {"action": "approve"}, format="json")
    assert r.status_code == 200 and r.json()["data"]["status"] == "approved"
    assert Notification.objects.filter(user=broker, title_key="broker.application.approved.title").exists()
    assert AuditLog.objects.filter(action="broker.approve", target_id=str(bp.pk)).exists()
    assert c.get(B + "overview/").status_code == 200


def test_reject_needs_reason_and_broker_can_resubmit():
    broker = make_broker(status="pending")
    bp = BrokerProfile.objects.get(user=broker)
    bp.submitted_at = timezone.now()
    bp.save()
    _, officer = admin_client("verification_officer")
    url = f"/api/v1/admin/brokers/{bp.pk}/decision/"
    assert officer.post(url, {"action": "reject"}, format="json").json()["error"]["code"] == "reason_required"
    assert (
        officer.post(url, {"action": "reject", "reason": "Service area unclear"}, format="json").status_code
        == 200
    )
    c = client_for(broker)
    me = c.get(B + "me/").json()["data"]
    assert me["status"] == "rejected" and me["decision_reason"] == "Service area unclear"
    assert c.post(B + "me/submit/").json()["data"]["status"] == "pending"


def test_suspension_blocks_on_next_request_and_reinstatement_restores():
    broker = make_broker()
    cand, _ = make_candidate()
    client = link_client(broker, cand, ["view_profile"])
    c = broker_api(broker)
    assert c.get(f"{B}clients/{client.pk}/profile/").status_code == 200
    bp = BrokerProfile.objects.get(user=broker)
    _, support = admin_client("support_admin")
    url = f"/api/v1/admin/brokers/{bp.pk}/decision/"
    assert (
        support.post(
            url, {"action": "suspend", "reason": "Complaint under review"}, format="json"
        ).status_code
        == 200
    )
    r = c.get(f"{B}clients/{client.pk}/profile/")
    assert r.status_code == 403 and r.json()["error"]["code"] == "broker_not_approved"
    assert support.post(url, {"action": "reinstate"}, format="json").status_code == 200
    assert c.get(f"{B}clients/{client.pk}/profile/").status_code == 200


def test_invitation_from_suspended_broker_cannot_be_accepted():
    broker = make_broker()
    cand = make_user("candidate")
    inv = bs.create_invitation(broker, channel="phone", contact=cand.phone, client_label="X")
    BrokerProfile.objects.filter(user=broker).update(status="suspended")
    cc = client_for(cand)
    assert cc.get("/api/v1/candidate/brokers/invitations/").json()["data"] == []
    r = cc.post(f"/api/v1/candidate/brokers/invitations/{inv.pk}/accept/", {}, format="json")
    assert r.status_code == 404


def test_deactivation_closes_client_links_and_pending_invitations():
    broker = make_broker()
    cand, _ = make_candidate()
    client = link_client(broker, cand, ["view_profile"])
    other = make_user("candidate")
    inv = bs.create_invitation(broker, channel="phone", contact=other.phone, client_label="Y")
    bp = BrokerProfile.objects.get(user=broker)
    _, officer = admin_client("verification_officer")
    r = officer.post(
        f"/api/v1/admin/brokers/{bp.pk}/decision/",
        {"action": "deactivate", "reason": "Closed"},
        format="json",
    )
    assert r.status_code == 200
    client.refresh_from_db()
    inv.refresh_from_db()
    assert client.status == "closed" and inv.status == "revoked"
    assert not BrokerPermission.objects.filter(client=client, revoked_at__isnull=True).exists()


# ------------------------------------------------------------------ invitations


def test_full_invitation_flow_zero_permissions_on_accept():
    broker = make_broker()
    c = broker_api(broker)
    phone = next_phone()
    r = invite(c, phone, label="Asha (synthetic)")
    assert r.status_code == 201 and r.json()["data"]["contact_masked"] != phone
    inv = BrokerInvitation.objects.get(pk=r.json()["data"]["id"])
    assert phone not in str(BrokerInvitation.objects.filter(pk=inv.pk).values().first())

    # The candidate registers independently with their own phone, OTP and password.
    from rest_framework.test import APIClient

    api = APIClient()
    reg = register(api, verify_phone(api, phone), account_type="candidate")
    assert reg.status_code == 201
    cand = User.objects.get(phone=phone)
    cc = client_for(cand)
    listed = cc.get("/api/v1/candidate/brokers/invitations/").json()["data"]
    assert [i["id"] for i in listed] == [str(inv.pk)]
    assert listed[0]["broker"]["business_name"]
    token = invite_token(phone)
    assert (
        cc.post("/api/v1/candidate/brokers/invitations/resolve/", {"token": token}, format="json").status_code
        == 200
    )
    r = cc.post(f"/api/v1/candidate/brokers/invitations/{inv.pk}/accept/", {"token": token}, format="json")
    assert r.status_code == 200 and r.json()["data"]["scopes"] == []
    client = BrokerClient.objects.get(broker=broker)
    assert client.status == "active"
    assert ConsentRecord.objects.filter(
        grantee_type="broker", grantee_id=client.pk, action="granted", scopes=["relationship"]
    ).exists()
    assert Notification.objects.filter(user=broker, title_key="broker.invitation.accepted.title").exists()
    # Linked, but no permission yet.
    assert c.get(f"{B}clients/{client.pk}/profile/").json()["error"]["code"] == "permission_missing"
    assert c.get(f"{B}clients/{client.pk}/").status_code == 200


def test_decline_expiry_and_revocation_states():
    from subscriptions.models import Plan

    Plan.objects.filter(code="broker_free").update(max_clients=5)
    broker = make_broker()
    c = broker_api(broker)
    a, b, d = make_user("candidate"), make_user("candidate"), make_user("candidate")
    ids = {u: invite(c, u.phone).json()["data"]["id"] for u in (a, b, d)}
    # declined
    r = client_for(a).post(f"/api/v1/candidate/brokers/invitations/{ids[a]}/decline/", {}, format="json")
    assert r.status_code == 200 and BrokerInvitation.objects.get(pk=ids[a]).status == "declined"
    # expired
    BrokerInvitation.objects.filter(pk=ids[b]).update(expires_at=timezone.now() - timedelta(minutes=1))
    assert (
        client_for(b)
        .post(f"/api/v1/candidate/brokers/invitations/{ids[b]}/accept/", {}, format="json")
        .status_code
        == 404
    )
    assert BrokerInvitation.objects.get(pk=ids[b]).status == "expired"
    # revoked by the broker
    assert c.post(f"{B}invitations/{ids[d]}/revoke/").json()["data"]["status"] == "revoked"
    assert (
        client_for(d)
        .post(f"/api/v1/candidate/brokers/invitations/{ids[d]}/accept/", {}, format="json")
        .status_code
        == 404
    )
    statuses = {row["status"] for row in c.get(B + "invitations/").json()["data"]}
    assert statuses == {"declined", "expired", "revoked"}


def test_invitation_guards_self_duplicate_and_daily_limit(settings):
    broker = make_broker(roles=("candidate",))
    c = broker_api(broker)
    assert invite(c, broker.phone).json()["error"]["code"] == "cannot_invite_self"
    phone = next_phone()
    assert invite(c, phone).status_code == 201
    assert invite(c, phone).json()["error"]["code"] == "invitation_pending"
    from core import platform_settings as ps

    ps.set_value("broker.invitations_per_day", 1)
    r = invite(c, next_phone())
    assert r.status_code == 429 and r.json()["error"]["code"] == "invitation_limit"


def test_one_active_broker_per_candidate_by_default():
    cand, _ = make_candidate()
    link_client(make_broker("Broker One"), cand)
    second = make_broker("Broker Two")
    inv = bs.create_invitation(second, channel="phone", contact=cand.phone, client_label="Z")
    r = client_for(cand).post(f"/api/v1/candidate/brokers/invitations/{inv.pk}/accept/", {}, format="json")
    assert r.status_code == 409 and r.json()["error"]["code"] == "broker_limit"


def test_broker_cannot_create_or_verify_candidate_accounts():
    c = broker_api(make_broker())
    assert c.post(B + "clients/", {"full_name": "X", "phone": next_phone()}, format="json").status_code == 405
    assert c.post("/api/v1/candidate/profile/submit/").status_code == 403
    assert c.post("/api/v1/auth/register/", {"account_type": "candidate"}, format="json").status_code in (
        400,
        403,
    )


# ------------------------------------------------------------------ consent and permissions


def test_profile_view_and_contact_need_separate_grants():
    broker = make_broker()
    cand, _ = make_candidate()
    client = link_client(broker, cand, ["view_profile"])
    c = broker_api(broker)
    profile = c.get(f"{B}clients/{client.pk}/profile/").json()["data"]
    assert "phone" not in profile and "email" not in profile
    detail = c.get(f"{B}clients/{client.pk}/").json()["data"]
    assert "contact" not in detail
    bs.set_permissions(cand, client, {"view_profile": [], "view_contact_details": []})
    detail = c.get(f"{B}clients/{client.pk}/").json()["data"]
    assert detail["contact"]["phone"] == cand.phone


def test_section_limited_editing_and_identity_is_candidate_only():
    broker = make_broker()
    cand, profile = make_candidate()
    client = link_client(broker, cand, {"view_profile": [], "edit_profile": ["about", "personal"]})
    c = broker_api(broker)
    url = f"{B}clients/{client.pk}/profile/"
    version = c.get(url).json()["data"]["version"]
    r = c.patch(url, {"display_name": "Changed", "version": version}, format="json")
    assert r.status_code == 403 and r.json()["error"]["code"] == "candidate_only"
    r = c.patch(url, {"city": "Kollam", "version": version}, format="json")
    assert r.status_code == 403 and r.json()["error"]["code"] == "action_out_of_scope"
    r = c.patch(url, {"about": "Synthetic about text from the broker.", "version": version}, format="json")
    assert r.status_code == 200 and r.json()["data"]["about"].startswith("Synthetic")
    change = ProfileChange.objects.filter(profile=profile).latest("created_at")
    assert change.actor_role == "broker" and change.changed_by_id == broker.pk
    assert BrokerActivity.objects.filter(client=client, action="profile.edited").exists()
    assert Notification.objects.filter(user=cand, title_key="broker.profile.edited.title").exists()


def test_scope_dependencies_and_unknown_scopes_refused():
    broker = make_broker()
    cand, _ = make_candidate()
    client = link_client(broker, cand)
    cc = client_for(cand)
    url = f"/api/v1/candidate/brokers/{client.pk}/permissions/"
    r = cc.put(url, {"grants": [{"scope": "send_interest"}]}, format="json")
    assert r.json()["error"]["code"] == "scope_dependency"
    r = cc.put(url, {"grants": [{"scope": "respond_to_interest"}]}, format="json")
    assert r.status_code == 400
    r = cc.put(
        url,
        {"grants": [{"scope": "edit_profile", "fields": ["identity"]}, {"scope": "view_profile"}]},
        format="json",
    )
    assert r.json()["error"]["code"] == "invalid_fields"


def test_revocation_takes_effect_on_next_request_and_cascades():
    broker = make_broker()
    (cand, cp), (_other, op) = pair()
    client = link_client(broker, cand, ["view_profile", "suggest_matches", "send_interest"])
    c = broker_api(broker)
    assert c.get(f"{B}clients/{client.pk}/profile/").status_code == 200
    saved = bs.save_suggestion(client, broker, op)
    cc = client_for(cand)
    r = cc.delete(f"/api/v1/candidate/brokers/{client.pk}/permissions/view_profile/")
    assert r.status_code == 200
    assert c.get(f"{B}clients/{client.pk}/profile/").json()["error"]["code"] == "permission_missing"
    r = cc.delete(f"/api/v1/candidate/brokers/{client.pk}/permissions/suggest_matches/")
    assert set(r.json()["data"]["changes"]["revoked"]) == {"suggest_matches", "send_interest"}
    saved.refresh_from_db()
    assert saved.status == "removed"
    assert (
        c.post(f"{B}clients/{client.pk}/interests/", {"profile_id": str(op.pk)}, format="json").status_code
        == 403
    )
    actions = list(ConsentRecord.objects.filter(grantee_id=client.pk).values_list("action", flat=True))
    assert actions.count("revoked") == 2 and "granted" in actions


def test_candidate_ends_link_and_broker_loses_access():
    broker = make_broker()
    cand, _ = make_candidate()
    client = link_client(broker, cand, ["view_profile"])
    r = client_for(cand).post(f"/api/v1/candidate/brokers/{client.pk}/revoke/")
    assert r.status_code == 200 and r.json()["data"]["status"] == "revoked"
    r = broker_api(broker).get(f"{B}clients/{client.pk}/")
    assert r.status_code == 403 and r.json()["error"]["code"] == "delegation_inactive"
    assert Notification.objects.filter(user=broker, title_key="broker.link.ended.title").exists()


def test_broker_cannot_change_permissions_or_candidate_only_settings():
    broker = make_broker()
    cand, _ = make_candidate()
    client = link_client(broker, cand, ["view_profile"])
    c = broker_api(broker)
    assert (
        c.put(
            f"/api/v1/candidate/brokers/{client.pk}/permissions/", {"grants": []}, format="json"
        ).status_code
        == 403
    )
    for path in ("/api/v1/candidate/privacy/", "/api/v1/candidate/profile/", "/api/v1/candidate/interests/"):
        assert c.get(path).status_code == 403
    assert c.post("/api/v1/auth/password/", {}, format="json").status_code in (400, 403)  # only own account


def test_client_list_search_filter_and_pagination():
    broker = make_broker()
    from subscriptions.models import Plan

    Plan.objects.filter(code="broker_free").update(max_clients=None)
    from core import platform_settings as ps

    ps.set_value("broker.invitations_per_day", 50)
    for i in range(3):
        cand, _ = make_candidate(name=f"Client{i} Test")
        link_client(broker, cand, label=f"Label {i}")
    c = broker_api(broker)
    res = c.get(B + "clients/?page_size=2").json()
    assert res["meta"]["total"] == 3 and len(res["data"]) == 2
    assert [row["client_label"] for row in c.get(B + "clients/?q=Label 1").json()["data"]] == ["Label 1"]
    assert c.get(B + "clients/?status=revoked").json()["data"] == []


# ------------------------------------------------------------------ matching and suggestions


def test_search_respects_both_candidates_preferences_privacy_and_blocks():
    broker = make_broker()
    (cand, cp), (_m1, eligible) = pair()
    _x, wrong_pref = make_candidate(gender="man", seeking=("man",), name="Bala Test")
    _y, hidden = make_candidate(gender="man", seeking=("woman",), name="Cyril Test")
    hidden.privacy.profile_visibility = "hidden"
    hidden.privacy.save()
    _z, unapproved = make_candidate(gender="man", seeking=("woman",), name="Dev Test", approved=False)
    client = link_client(broker, cand, ["suggest_matches"])
    res = broker_api(broker).get(f"{B}clients/{client.pk}/search/").json()["data"]
    ids = {row["id"] for row in res}
    assert ids == {str(eligible.pk)}
    card = res[0]
    assert "phone" not in card and "email" not in card and "date_of_birth" not in card
    assert card["primary_photo_id"] is None
    assert "about_family" not in card  # family_visibility defaults to after_interest
    assert broker_api(broker).get(f"{B}clients/{client.pk}/profiles/{wrong_pref.pk}/").status_code == 404
    assert broker_api(broker).get(f"{B}clients/{client.pk}/profiles/{unapproved.pk}/").status_code == 404


def test_save_share_and_candidate_decides_suggestion():
    broker = make_broker()
    (cand, cp), (_m, mp) = pair()
    client = link_client(broker, cand, ["suggest_matches"])
    c = broker_api(broker)
    r = c.post(
        f"{B}clients/{client.pk}/suggestions/", {"profile_id": str(mp.pk), "note": "Same city"}, format="json"
    )
    assert r.status_code == 201 and r.json()["data"]["status"] == "saved"
    sid = r.json()["data"]["id"]
    cc = client_for(cand)
    assert cc.get("/api/v1/candidate/brokers/suggestions/").json()["data"] == []  # private until shared
    assert cc.post(f"/api/v1/candidate/brokers/suggestions/{sid}/approve/").status_code == 404
    assert c.post(f"{B}clients/{client.pk}/suggestions/{sid}/share/").json()["data"]["status"] == "shared"
    assert not InterestRequest.objects.exists()  # sharing never sends an interest
    shown = cc.get("/api/v1/candidate/brokers/suggestions/").json()["data"]
    assert shown[0]["id"] == sid
    r = cc.post(f"/api/v1/candidate/brokers/suggestions/{sid}/approve/")
    assert r.status_code == 200 and r.json()["data"]["status"] == "approved"
    interest = InterestRequest.objects.get()
    assert interest.source == "broker_suggestion" and interest.initiated_by_id == cand.pk
    assert Notification.objects.filter(user=broker, body_key="broker.match.approved.body").exists()


def test_remove_suggestion_and_ineligible_target_refused():
    broker = make_broker()
    (cand, _cp), (_m, mp) = pair()
    _x, wrong = make_candidate(gender="man", seeking=("man",), name="Eby Test")
    client = link_client(broker, cand, ["suggest_matches"])
    c = broker_api(broker)
    assert (
        c.post(
            f"{B}clients/{client.pk}/suggestions/", {"profile_id": str(wrong.pk)}, format="json"
        ).status_code
        == 404
    )
    sid = c.post(f"{B}clients/{client.pk}/suggestions/", {"profile_id": str(mp.pk)}, format="json").json()[
        "data"
    ]["id"]
    assert c.post(f"{B}clients/{client.pk}/suggestions/{sid}/remove/").json()["data"]["status"] == "removed"
    assert BrokerMatchSuggestion.objects.get(pk=sid).status == "removed"


# ------------------------------------------------------------------ interests and communication


def test_broker_submitted_interest_requires_explicit_permission():
    broker = make_broker()
    (cand, cp), (other, op) = pair()
    client = link_client(broker, cand, ["suggest_matches"])
    c = broker_api(broker)
    r = c.post(f"{B}clients/{client.pk}/interests/", {"profile_id": str(op.pk)}, format="json")
    assert r.status_code == 403 and r.json()["error"]["code"] == "permission_missing"
    bs.set_permissions(cand, client, {"suggest_matches": [], "send_interest": []})
    r = c.post(f"{B}clients/{client.pk}/interests/", {"profile_id": str(op.pk)}, format="json")
    assert r.status_code == 201
    interest = InterestRequest.objects.get()
    assert interest.source == "broker_submitted" and interest.initiated_by_id == broker.pk
    assert interest.status == "sent" and interest.from_profile_id == cp.pk
    assert AuditLog.objects.filter(action="interest.sent", actor=broker, actor_role="broker").exists()
    assert BrokerActivity.objects.filter(client=client, action="interest.submitted").exists()
    assert Notification.objects.filter(user=cand, title_key="broker.interest.submitted.title").exists()
    # No connection (and so no communication) before the recipient accepts.
    assert not MatchConnection.objects.exists()


def test_only_the_recipient_candidate_can_accept_and_connection_follows():
    broker = make_broker()
    (cand, cp), (other, op) = pair()
    client = link_client(broker, cand, ["suggest_matches", "send_interest", "view_interest_status"])
    c = broker_api(broker)
    iid = c.post(f"{B}clients/{client.pk}/interests/", {"profile_id": str(op.pk)}, format="json").json()[
        "data"
    ]["id"]
    # The broker has no route to answer, and the candidate routes refuse a broker account.
    assert c.post(f"/api/v1/candidate/interests/{iid}/accept/").status_code == 403
    # Even the broker's own client (the sender) cannot accept their own outgoing interest.
    assert client_for(cand).post(f"/api/v1/candidate/interests/{iid}/accept/").status_code in (403, 404)
    assert not MatchConnection.objects.exists()
    r = client_for(other).post(f"/api/v1/candidate/interests/{iid}/accept/")
    assert r.status_code == 200
    assert MatchConnection.objects.count() == 1
    status = c.get(f"{B}clients/{client.pk}/interests/").json()["data"][0]
    assert status["status"] == "accepted" and status["submitted_by_broker"] is True
    assert not {"phone", "email", "contact", "conversation_id", "messages"} & set(status) and not {
        "phone",
        "email",
    } & set(status["profile"])


def test_interest_status_needs_its_own_permission_and_candidate_can_withdraw():
    broker = make_broker()
    (cand, cp), (other, op) = pair()
    client = link_client(broker, cand, ["suggest_matches", "send_interest"])
    c = broker_api(broker)
    iid = c.post(f"{B}clients/{client.pk}/interests/", {"profile_id": str(op.pk)}, format="json").json()[
        "data"
    ]["id"]
    assert c.get(f"{B}clients/{client.pk}/interests/").json()["error"]["code"] == "permission_missing"
    r = client_for(cand).post(f"/api/v1/candidate/interests/{iid}/withdraw/")
    assert r.status_code == 200 and InterestRequest.objects.get(pk=iid).status == "withdrawn"


def test_overview_counts_respect_interest_permission():
    broker = make_broker()
    (cand, cp), (other, op) = pair()
    client = link_client(broker, cand, ["suggest_matches"])
    from matchmaking import services as matching

    matching.send_interest(op, cp, actor=other)  # incoming interest for the client
    data = broker_api(broker).get(B + "overview/").json()["data"]
    assert data["active_clients"] == 1 and data["interests_needing_attention"] == 0
    bs.set_permissions(cand, client, {"suggest_matches": [], "view_interest_status": []})
    assert broker_api(broker).get(B + "overview/").json()["data"]["interests_needing_attention"] == 1


# ------------------------------------------------------------------ reports


def test_candidate_reports_broker_and_support_reviews():
    broker = make_broker()
    cand, _ = make_candidate()
    link_client(broker, cand)
    cc = client_for(cand)
    r = cc.post(
        f"/api/v1/candidate/brokers/report/{broker.pk}/",
        {"reason": "payment_demand", "details": "Asked for cash"},
        format="json",
    )
    assert r.status_code == 201
    stranger = make_user("candidate")
    r = client_for(stranger).post(
        f"/api/v1/candidate/brokers/report/{broker.pk}/", {"reason": "other"}, format="json"
    )
    assert r.status_code == 404
    _, support = admin_client("support_admin")
    reports = support.get("/api/v1/admin/brokers/reports/").json()["data"]
    assert reports[0]["reason"] == "payment_demand"
    r = support.post(
        f"/api/v1/admin/brokers/reports/{reports[0]['id']}/",
        {"status": "actioned", "note": "Warned"},
        format="json",
    )
    assert r.json()["data"]["status"] == "actioned"
    _, finance = admin_client("finance_admin")
    assert finance.get("/api/v1/admin/brokers/reports/").status_code == 403


def test_admin_activity_view_for_investigation_shows_codes_not_contacts():
    broker = make_broker()
    cand, cp = make_candidate()
    client = link_client(broker, cand, {"view_profile": [], "edit_profile": ["about"]})
    c = broker_api(broker)
    v = c.get(f"{B}clients/{client.pk}/profile/").json()["data"]["version"]
    c.patch(f"{B}clients/{client.pk}/profile/", {"about": "Edited", "version": v}, format="json")
    bp = BrokerProfile.objects.get(user=broker)
    _, officer = admin_client("verification_officer")
    rows = officer.get(f"/api/v1/admin/brokers/{bp.pk}/activity/").json()["data"]
    assert rows[0]["action"] == "profile.edited" and rows[0]["profile_code"] == cp.profile_code
    assert cand.phone not in str(rows)
    audit_rows = officer.get(f"/api/v1/admin/brokers/{bp.pk}/activity/?kind=audit").json()["data"]
    assert any(r["action"] == "broker.invitation.created" for r in audit_rows)
    assert AuditLog.objects.filter(action="admin.broker.activity_viewed").exists()


# ------------------------------------------------------------------ localisation


@pytest.mark.parametrize("lang", ["en", "ml"])
def test_broker_errors_and_notifications_are_localised(lang):
    broker = make_user("broker_owner")
    r = client_for(broker).get(B + "clients/", HTTP_ACCEPT_LANGUAGE=lang)
    message = r.json()["message"]
    is_malayalam = any("ഀ" <= ch <= "ൿ" for ch in message)
    assert is_malayalam == (lang == "ml")
    from notifications.templates_registry import TEMPLATES, render

    for key in [k for k in TEMPLATES if k.startswith("broker.")]:
        text = render(key, lang, {"name": "N", "link": "L"})
        assert any("ഀ" <= ch <= "ൿ" for ch in text) == (lang == "ml"), key


def test_invitation_saved_when_delivery_fails(monkeypatch, caplog):
    """A provider outage does not turn into a 500 for an invitation that exists: the broker is told
    the message was not sent, the candidate still sees it in-app, and the contact is not logged."""
    broker = make_broker()
    cand = make_user("candidate")

    def boom(*args, **kwargs):
        raise ConnectionRefusedError("smtp down")

    monkeypatch.setattr(bs, "_send_invitation", boom)
    r = invite(broker_api(broker), cand.phone)
    assert r.status_code == 201
    assert "could not be sent" in r.json()["message"]
    inv = BrokerInvitation.objects.get(broker=broker)
    assert inv.status == "pending"
    assert cand.phone not in caplog.text and cand.phone[3:] not in caplog.text
    listed = client_for(cand).get("/api/v1/candidate/brokers/invitations/").json()["data"]
    assert [i["id"] for i in listed] == [str(inv.pk)]
