"""Phase 3 — parent & guardian system: registration/auth, invitations, consent-based
permissions, multiple guardians, profile assistance, match suggestions, shortlists,
interest tracking, family coordination and notifications. Synthetic data only."""

import pytest
from django.core.files.uploadedfile import SimpleUploadedFile

from core.models import ConsentRecord
from guardians.models import CandidateGuardian, GuardianInvitation, GuardianPermission
from matchmaking.models import InterestRequest, MatchConnection
from notifications.models import Notification
from notifications.providers import ConsoleSMSProvider

from .conftest import client_for, last_code, next_phone, sign_in
from .phase3_helpers import ALL_SCOPES, invite_token, link, make_candidate, make_guardian, png_bytes
from .test_registration import register, verify_phone

pytestmark = pytest.mark.django_db


@pytest.fixture(autouse=True)
def _media(settings, tmp_path):
    settings.MEDIA_ROOT = tmp_path


def invite(api, contact, channel="phone", relationship_type="mother"):
    return api.post(
        "/api/v1/guardians/invitations/",
        {"channel": channel, "contact": contact, "relationship_type": relationship_type},
        format="json",
    )


# ------------------------------------------------------------------ P3-01 registration & auth


def test_guardian_registers_with_existing_auth_and_gets_guardian_workspace(api):
    phone = next_phone()
    res = register(api, verify_phone(api, phone), account_type="guardian")
    assert res.status_code == 201
    from authentication.models import User

    user = User.objects.get(phone=phone)
    assert user.has_role("guardian") and not user.has_role("candidate")
    login = sign_in(api, user)  # password + mobile OTP (D-16)
    assert login.status_code == 200
    me = client_for(user).get("/api/v1/auth/me/").json()["data"]
    assert "guardian" in me["workspaces"]


def test_guardian_login_requires_otp_after_password(api):
    guardian = make_guardian()
    first = api.post(
        "/api/v1/auth/login/",
        {"identifier": guardian.phone, "password": "Synthetic-test-pass-2026"},
        format="json",
    )
    assert first.status_code == 200 and "access" not in first.json()["data"]
    bad = api.post(
        "/api/v1/auth/login/verify/",
        {"challenge": first.json()["data"]["challenge"], "code": "000000"},
        format="json",
    )
    assert bad.status_code == 400
    assert last_code(guardian.phone)


def test_guardian_profile_management():
    guardian = make_guardian()
    api = client_for(guardian)
    res = api.patch("/api/v1/guardians/me/", {"city": "Kottayam", "about": "Father of two"}, format="json")
    assert res.status_code == 200 and res.json()["data"]["city"] == "Kottayam"
    assert api.get("/api/v1/guardians/me/").json()["data"]["about"] == "Father of two"


def test_candidate_cannot_use_guardian_workspace(candidate):
    assert client_for(candidate).get("/api/v1/guardians/me/").status_code == 403


# ------------------------------------------------------------------ P3-02 invitations


def test_invitation_sent_by_sms_with_masked_contact_and_hashed_token():
    guardian = make_guardian()
    cand_user, _p = make_candidate()
    res = invite(client_for(guardian), cand_user.phone)
    assert res.status_code == 201
    data = res.json()["data"]
    assert data["status"] == "pending" and cand_user.phone not in str(data)
    token = invite_token(cand_user.phone)
    inv = GuardianInvitation.objects.get(pk=data["id"])
    assert token not in inv.token_hash and len(inv.token_hash) == 64
    assert cand_user.phone not in inv.contact_hash
    # the matching candidate also gets an in-app notification
    assert Notification.objects.filter(user=cand_user, type="guardian.invitation").exists()


def test_invitation_does_not_reveal_whether_contact_is_registered():
    guardian = make_guardian()
    api = client_for(guardian)
    registered, _ = make_candidate()
    a = invite(api, registered.phone).json()
    b = invite(api, next_phone()).json()
    assert set(a["data"]) == set(b["data"]) and a["data"]["status"] == b["data"]["status"] == "pending"


def test_duplicate_and_self_invitations_rejected():
    guardian = make_guardian()
    api = client_for(guardian)
    cand_user, _ = make_candidate()
    assert invite(api, cand_user.phone).status_code == 201
    dup = invite(api, cand_user.phone)
    assert dup.status_code == 409 and dup.json()["error"]["code"] == "invitation_pending"
    own = invite(api, guardian.phone)
    assert own.status_code == 400 and own.json()["error"]["code"] == "cannot_invite_self"


def test_invitation_daily_limit(settings):
    from core import platform_settings as ps

    ps.set_value("guardian.invitations_per_day", 2)
    api = client_for(make_guardian())
    assert invite(api, next_phone()).status_code == 201
    assert invite(api, next_phone()).status_code == 201
    assert invite(api, next_phone()).status_code == 429


def test_resend_respects_cooldown_and_rotates_token():
    from django.utils import timezone

    guardian = make_guardian()
    api = client_for(guardian)
    cand_user, _ = make_candidate()
    inv_id = invite(api, cand_user.phone).json()["data"]["id"]
    first_token = invite_token(cand_user.phone)
    early = api.post(
        f"/api/v1/guardians/invitations/{inv_id}/resend/", {"contact": cand_user.phone}, format="json"
    )
    assert early.status_code == 429 and early.json()["error"]["code"] == "resend_cooldown"
    GuardianInvitation.objects.filter(pk=inv_id).update(
        last_sent_at=timezone.now() - timezone.timedelta(hours=1)
    )
    wrong = api.post(
        f"/api/v1/guardians/invitations/{inv_id}/resend/", {"contact": next_phone()}, format="json"
    )
    assert wrong.status_code == 400 and wrong.json()["error"]["code"] == "contact_mismatch"
    ok = api.post(
        f"/api/v1/guardians/invitations/{inv_id}/resend/", {"contact": cand_user.phone}, format="json"
    )
    assert ok.status_code == 200 and ok.json()["data"]["resend_count"] == 1
    assert invite_token(cand_user.phone) != first_token
    # the old link no longer resolves
    stale = client_for(cand_user).post(
        "/api/v1/candidate/family/invitations/resolve/", {"token": first_token}, format="json"
    )
    assert stale.status_code == 404


def test_cancel_pending_invitation():
    guardian = make_guardian()
    api = client_for(guardian)
    cand_user, _ = make_candidate()
    inv_id = invite(api, cand_user.phone).json()["data"]["id"]
    assert api.post(f"/api/v1/guardians/invitations/{inv_id}/cancel/").json()["data"]["status"] == "cancelled"
    assert client_for(cand_user).get("/api/v1/candidate/family/invitations/").json()["data"] == []


def test_candidate_sees_and_accepts_invitation_with_zero_permissions():
    guardian = make_guardian()
    cand_user, profile = make_candidate()
    inv_id = invite(client_for(guardian), cand_user.phone).json()["data"]["id"]
    cand = client_for(cand_user)
    listed = cand.get("/api/v1/candidate/family/invitations/").json()["data"]
    assert [i["id"] for i in listed] == [inv_id] and listed[0]["guardian_name"] == guardian.full_name
    res = cand.post(f"/api/v1/candidate/family/invitations/{inv_id}/accept/", {}, format="json")
    assert res.status_code == 201
    rel = CandidateGuardian.objects.get(candidate_profile=profile, guardian=guardian)
    assert rel.status == "active" and not rel.permissions.exists()  # acceptance ≠ consent to scopes
    assert ConsentRecord.objects.filter(grantee_id=rel.pk, scopes=["relationship"]).exists()
    # guardian sees the link and gets notified
    linked = client_for(guardian).get("/api/v1/guardians/candidates/").json()["data"]
    assert linked[0]["scopes"] == [] and "phone" not in str(linked[0]["candidate"])
    assert Notification.objects.filter(user=guardian, title_key="guardian.invitation.accepted.title").exists()


def test_candidate_rejects_invitation():
    guardian = make_guardian()
    cand_user, _ = make_candidate()
    inv_id = invite(client_for(guardian), cand_user.phone).json()["data"]["id"]
    assert (
        client_for(cand_user).post(f"/api/v1/candidate/family/invitations/{inv_id}/reject/").status_code
        == 200
    )
    assert (
        client_for(guardian).get(f"/api/v1/guardians/invitations/{inv_id}/").json()["data"]["status"]
        == "rejected"
    )
    assert not CandidateGuardian.objects.exists()


def test_accept_with_token_link():
    guardian = make_guardian()
    cand_user, _ = make_candidate()
    inv_id = invite(client_for(guardian), cand_user.phone).json()["data"]["id"]
    token = invite_token(cand_user.phone)
    cand = client_for(cand_user)
    assert (
        cand.post("/api/v1/candidate/family/invitations/resolve/", {"token": token}, format="json").json()[
            "data"
        ]["id"]
        == inv_id
    )
    res = cand.post(f"/api/v1/candidate/family/invitations/{inv_id}/accept/", {"token": token}, format="json")
    assert res.status_code == 201


def test_email_invitation_requires_token_when_email_unverified():
    guardian = make_guardian()
    cand_user, _ = make_candidate()
    from notifications import providers

    sent = []
    original = providers.send_email
    providers.send_email = lambda to, subject, body: sent.append((to, body))
    try:
        res = invite(client_for(guardian), cand_user.email, channel="email")
    finally:
        providers.send_email = original
    assert res.status_code == 201
    inv_id = res.json()["data"]["id"]
    cand = client_for(cand_user)
    # email not verified → not listed in-app, and accepting by ID alone fails
    assert cand.get("/api/v1/candidate/family/invitations/").json()["data"] == []
    assert (
        cand.post(f"/api/v1/candidate/family/invitations/{inv_id}/accept/", {}, format="json").status_code
        == 404
    )
    import re

    token = re.search(r"token=([A-Za-z0-9_\-]+)", sent[0][1]).group(1)
    assert (
        cand.post(
            f"/api/v1/candidate/family/invitations/{inv_id}/accept/", {"token": token}, format="json"
        ).status_code
        == 201
    )


def test_expired_invitation_cannot_be_accepted():
    from django.utils import timezone

    guardian = make_guardian()
    cand_user, _ = make_candidate()
    inv_id = invite(client_for(guardian), cand_user.phone).json()["data"]["id"]
    GuardianInvitation.objects.filter(pk=inv_id).update(
        expires_at=timezone.now() - timezone.timedelta(minutes=1)
    )
    res = client_for(cand_user).post(
        f"/api/v1/candidate/family/invitations/{inv_id}/accept/", {}, format="json"
    )
    assert res.status_code == 404
    assert GuardianInvitation.objects.get(pk=inv_id).status == "expired"


# ------------------------------------------------------------------ P3-03 consent & permissions


def test_candidate_grants_individual_scopes_with_consent_records():
    guardian = make_guardian()
    cand_user, _ = make_candidate()
    rel = link(guardian, cand_user)
    api = client_for(cand_user)
    res = api.put(
        f"/api/v1/candidate/family/guardians/{rel.pk}/permissions/",
        {"grants": [{"scope": "view_profile"}, {"scope": "edit_profile", "fields": ["about", "family"]}]},
        format="json",
    )
    assert res.status_code == 200
    data = res.json()["data"]
    assert {s["scope"] for s in data["scopes"]} == {"view_profile", "edit_profile"}
    assert ConsentRecord.objects.filter(grantee_id=rel.pk, action="granted").count() == 2  # link + grant
    perm = GuardianPermission.objects.get(relationship=rel, scope="edit_profile")
    assert perm.fields == ["about", "family"] and perm.granted_by == cand_user and perm.granted_at


def test_scope_dependency_enforced():
    guardian = make_guardian()
    cand_user, _ = make_candidate()
    rel = link(guardian, cand_user)
    res = client_for(cand_user).put(
        f"/api/v1/candidate/family/guardians/{rel.pk}/permissions/",
        {"grants": [{"scope": "edit_profile"}]},
        format="json",
    )
    assert res.status_code == 400 and res.json()["error"]["code"] == "scope_dependency"


def test_identity_section_cannot_be_granted_for_direct_edit():
    guardian = make_guardian()
    cand_user, _ = make_candidate()
    rel = link(guardian, cand_user, ["view_profile"])
    res = client_for(cand_user).put(
        f"/api/v1/candidate/family/guardians/{rel.pk}/permissions/",
        {"grants": [{"scope": "view_profile"}, {"scope": "edit_profile", "fields": ["identity"]}]},
        format="json",
    )
    assert res.status_code == 400 and res.json()["error"]["code"] == "invalid_fields"


def test_revocation_is_immediate_and_cascades():
    guardian = make_guardian()
    cand_user, _ = make_candidate()
    rel = link(guardian, cand_user, ["view_profile", "edit_profile", "manage_photos"])
    g = client_for(guardian)
    assert g.get(f"/api/v1/guardians/candidates/{rel.pk}/profile/").status_code == 200
    res = client_for(cand_user).delete(
        f"/api/v1/candidate/family/guardians/{rel.pk}/permissions/view_profile/"
    )
    assert res.status_code == 200
    assert res.json()["data"]["scopes"] == []  # edit_profile and manage_photos revoked with it
    blocked = g.get(f"/api/v1/guardians/candidates/{rel.pk}/profile/")
    assert blocked.status_code == 403 and blocked.json()["error"]["code"] == "permission_missing"
    history = GuardianPermission.objects.filter(relationship=rel)
    assert history.count() == 3 and all(p.revoked_at for p in history)
    assert ConsentRecord.objects.filter(grantee_id=rel.pk, action="revoked").exists()


def test_candidate_ends_relationship_and_guardian_loses_access():
    guardian = make_guardian()
    cand_user, _ = make_candidate()
    rel = link(guardian, cand_user, ["view_profile"])
    assert (
        client_for(cand_user).post(f"/api/v1/candidate/family/guardians/{rel.pk}/revoke/").status_code == 200
    )
    res = client_for(guardian).get(f"/api/v1/guardians/candidates/{rel.pk}/profile/")
    assert res.status_code == 403 and res.json()["error"]["code"] == "delegation_inactive"
    assert Notification.objects.filter(user=guardian, title_key="guardian.link.ended.title").exists()


def test_guardian_can_leave():
    guardian = make_guardian()
    cand_user, _ = make_candidate()
    rel = link(guardian, cand_user, ["view_profile"])
    assert (
        client_for(guardian).post(f"/api/v1/guardians/candidates/{rel.pk}/leave/").json()["data"]["status"]
        == "left"
    )


def test_multiple_guardians_have_independent_scopes():
    father, mother = make_guardian("Father Test"), make_guardian("Mother Test")
    cand_user, _ = make_candidate()
    rel_f = link(father, cand_user, ["view_profile"], relationship_type="father")
    rel_m = link(mother, cand_user, ["view_profile", "manage_preferences"], relationship_type="mother")
    assert client_for(father).get(f"/api/v1/guardians/candidates/{rel_f.pk}/preferences/").status_code == 403
    assert client_for(mother).get(f"/api/v1/guardians/candidates/{rel_m.pk}/preferences/").status_code == 200
    client_for(cand_user).delete(f"/api/v1/candidate/family/guardians/{rel_m.pk}/permissions/view_profile/")
    assert client_for(father).get(f"/api/v1/guardians/candidates/{rel_f.pk}/profile/").status_code == 200
    listed = client_for(cand_user).get("/api/v1/candidate/family/guardians/").json()["data"]["guardians"]
    assert {g["relationship_type"] for g in listed} == {"father", "mother"}


def test_guardian_limit_per_candidate():
    from core import platform_settings as ps

    ps.set_value("guardian.max_active_per_candidate", 1)
    cand_user, _ = make_candidate()
    link(make_guardian(), cand_user)
    second = make_guardian("Other Test")
    inv_id = invite(client_for(second), cand_user.phone).json()["data"]["id"]
    res = client_for(cand_user).post(
        f"/api/v1/candidate/family/invitations/{inv_id}/accept/", {}, format="json"
    )
    assert res.status_code == 409 and res.json()["error"]["code"] == "guardian_limit"


# ------------------------------------------------------------------ P3-04 dashboard data


def test_overview_shows_only_authorised_summaries():
    guardian = make_guardian()
    cand_user, _ = make_candidate()
    rel = link(guardian, cand_user, ["view_profile"])
    g = client_for(guardian)
    overview = g.get("/api/v1/guardians/overview/").json()["data"]
    assert len(overview["linked_candidates"]) == 1
    detail = g.get(f"/api/v1/guardians/candidates/{rel.pk}/").json()["data"]
    assert (
        "profile_summary" in detail and "interest_summary" not in detail and "shortlist_count" not in detail
    )


# ------------------------------------------------------------------ P3-05 profile assistance


def test_guardian_edits_only_granted_sections_with_history_and_notification():
    guardian = make_guardian()
    cand_user, profile = make_candidate()
    rel = link(guardian, cand_user, {"view_profile": [], "edit_profile": ["about"]})
    g = client_for(guardian)
    data = g.get(f"/api/v1/guardians/candidates/{rel.pk}/profile/").json()["data"]
    assert data["editable_sections"] == ["about"] and "phone" not in data
    ok = g.patch(
        f"/api/v1/guardians/candidates/{rel.pk}/profile/",
        {"about": "Kind and caring.", "version": data["version"]},
        format="json",
    )
    assert ok.status_code == 200
    out = g.patch(f"/api/v1/guardians/candidates/{rel.pk}/profile/", {"city": "Delhi"}, format="json")
    assert out.status_code == 403 and out.json()["error"]["code"] == "action_out_of_scope"
    hist = client_for(cand_user).get("/api/v1/candidate/profile/history/").json()["data"]
    assert hist[0]["field"] == "about" and hist[0]["actor_role"] == "guardian"
    assert Notification.objects.filter(user=cand_user, title_key="guardian.profile.edited.title").exists()
    activity = client_for(cand_user).get("/api/v1/candidate/family/activity/").json()["data"]
    assert activity[0]["action"] == "profile.edited"


def test_identity_fields_are_suggestion_only():
    guardian = make_guardian()
    cand_user, _ = make_candidate()
    rel = link(guardian, cand_user, {"view_profile": [], "edit_profile": []})
    res = client_for(guardian).patch(
        f"/api/v1/guardians/candidates/{rel.pk}/profile/", {"date_of_birth": "1990-01-01"}, format="json"
    )
    assert res.status_code == 403 and res.json()["error"]["code"] == "suggestion_only"


def test_suggestion_flow_accept_and_conflict():
    guardian = make_guardian()
    cand_user, profile = make_candidate()
    rel = link(guardian, cand_user, ["view_profile"])
    g, c = client_for(guardian), client_for(cand_user)
    s1 = g.post(
        f"/api/v1/guardians/candidates/{rel.pk}/suggestions/",
        {"area": "profile", "changes": {"occupation": "Engineer"}, "note": "Update job"},
        format="json",
    )
    assert s1.status_code == 201
    pending = c.get("/api/v1/candidate/family/suggestions/?status=pending").json()["data"]
    assert pending[0]["changes"] == {"occupation": "Engineer"}
    assert (
        c.post(f"/api/v1/candidate/family/suggestions/{s1.json()['data']['id']}/accept/").status_code == 200
    )
    profile.refresh_from_db()
    assert profile.occupation == "Engineer"
    # a second suggestion made against an older version conflicts if the profile changed since
    s2 = g.post(
        f"/api/v1/guardians/candidates/{rel.pk}/suggestions/",
        {"area": "profile", "changes": {"city": "Kannur"}},
        format="json",
    ).json()["data"]["id"]
    c.patch("/api/v1/candidate/profile/", {"city": "Kollam"}, format="json")
    res = c.post(f"/api/v1/candidate/family/suggestions/{s2}/accept/")
    assert res.status_code == 409 and res.json()["error"]["code"] == "edit_conflict"


def test_suggestion_rejected_leaves_profile_unchanged():
    guardian = make_guardian()
    cand_user, profile = make_candidate()
    rel = link(guardian, cand_user, ["view_profile"])
    sid = (
        client_for(guardian)
        .post(
            f"/api/v1/guardians/candidates/{rel.pk}/suggestions/",
            {"area": "profile", "changes": {"marital_status": "divorced"}},
            format="json",
        )
        .json()["data"]["id"]
    )
    client_for(cand_user).post(f"/api/v1/candidate/family/suggestions/{sid}/reject/")
    profile.refresh_from_db()
    assert profile.marital_status == "never_married"


def test_guardian_manages_preferences_with_scope():
    guardian = make_guardian()
    cand_user, profile = make_candidate()
    rel = link(guardian, cand_user, ["manage_preferences"])
    res = client_for(guardian).patch(
        f"/api/v1/guardians/candidates/{rel.pk}/preferences/", {"age_min": 25, "age_max": 32}, format="json"
    )
    assert res.status_code == 200 and res.json()["data"]["age_min"] == 25


def test_guardian_photo_upload_with_scope_and_cannot_delete_candidate_photo():
    guardian = make_guardian()
    cand_user, _ = make_candidate()
    rel = link(guardian, cand_user, ["view_profile", "manage_photos"])
    g = client_for(guardian)
    up = g.post(
        f"/api/v1/guardians/candidates/{rel.pk}/photos/",
        {"image": SimpleUploadedFile("g.png", png_bytes(), content_type="image/png")},
        format="multipart",
    )
    assert up.status_code == 201 and up.json()["data"]["moderation_status"] == "pending"
    own = (
        client_for(cand_user)
        .post(
            "/api/v1/candidate/photos/",
            {"image": SimpleUploadedFile("c.png", png_bytes(color=(1, 2, 3)), content_type="image/png")},
            format="multipart",
        )
        .json()["data"]["id"]
    )
    listed = {p["id"]: p for p in g.get(f"/api/v1/guardians/candidates/{rel.pk}/photos/").json()["data"]}
    assert listed[up.json()["data"]["id"]]["uploaded_by_me"] is True
    assert listed[own]["uploaded_by_me"] is False and listed[own]["uploaded_by_self"] is True
    assert g.delete(f"/api/v1/guardians/candidates/{rel.pk}/photos/{own}/").status_code == 403
    assert (
        g.delete(f"/api/v1/guardians/candidates/{rel.pk}/photos/{up.json()['data']['id']}/").status_code
        == 200
    )


# ------------------------------------------------------------------ P3-06/07/08 matchmaking assistance


def _matchable(scopes):
    guardian = make_guardian()
    cand_user, cand = make_candidate(gender="woman", seeking=["man"])
    other_user, other = make_candidate(gender="man", seeking=["woman"], name="Bobby Test")
    rel = link(guardian, cand_user, scopes)
    return guardian, cand_user, cand, other_user, other, rel


def test_guardian_search_respects_candidate_mutual_eligibility():
    guardian, cand_user, cand, other_user, other, rel = _matchable(["search_matches"])
    make_candidate(gender="man", seeking=["man"], name="Carl Test")  # not mutually eligible
    res = client_for(guardian).get(f"/api/v1/guardians/candidates/{rel.pk}/search/")
    assert res.status_code == 200
    assert [p["id"] for p in res.json()["data"]] == [str(other.pk)]
    assert "phone" not in str(res.json()["data"])


def test_match_suggestion_candidate_approves_then_other_accepts():
    guardian, cand_user, cand, other_user, other, rel = _matchable(["search_matches", "suggest_matches"])
    g = client_for(guardian)
    s = g.post(
        f"/api/v1/guardians/candidates/{rel.pk}/match-suggestions/",
        {"profile_id": str(other.pk), "note": "Good family"},
        format="json",
    )
    assert s.status_code == 201
    assert not InterestRequest.objects.exists()  # nothing sent by the guardian
    sid = s.json()["data"]["id"]
    approved = client_for(cand_user).post(f"/api/v1/candidate/family/match-suggestions/{sid}/approve/")
    assert approved.status_code == 200 and approved.json()["data"]["interest_status"] == "sent"
    interest = InterestRequest.objects.get()
    assert interest.initiated_by == cand_user and interest.source == "guardian_suggestion"
    assert not MatchConnection.objects.exists()
    client_for(other_user).post(f"/api/v1/candidate/interests/{interest.pk}/accept/")
    assert MatchConnection.objects.count() == 1


def test_candidate_dismisses_suggestion():
    guardian, cand_user, cand, other_user, other, rel = _matchable(["search_matches", "suggest_matches"])
    sid = (
        client_for(guardian)
        .post(
            f"/api/v1/guardians/candidates/{rel.pk}/match-suggestions/",
            {"profile_id": str(other.pk)},
            format="json",
        )
        .json()["data"]["id"]
    )
    res = client_for(cand_user).post(f"/api/v1/candidate/family/match-suggestions/{sid}/dismiss/")
    assert res.json()["data"]["status"] == "dismissed" and not InterestRequest.objects.exists()


def test_shared_shortlist_shows_who_added():
    guardian, cand_user, cand, other_user, other, rel = _matchable(["search_matches", "manage_shortlist"])
    res = client_for(guardian).post(
        f"/api/v1/guardians/candidates/{rel.pk}/shortlist/", {"profile_id": str(other.pk)}, format="json"
    )
    assert res.status_code == 201 and res.json()["data"]["added_by_me"] is True
    entries = client_for(cand_user).get("/api/v1/candidate/shortlist/").json()["data"]
    assert entries[0]["added_by"] == guardian.full_name


def test_prepared_interest_waits_for_candidate_approval():
    guardian, cand_user, cand, other_user, other, rel = _matchable(["search_matches", "send_interest"])
    res = client_for(guardian).post(
        f"/api/v1/guardians/candidates/{rel.pk}/interests/", {"profile_id": str(other.pk)}, format="json"
    )
    assert res.status_code == 201 and res.json()["data"]["status"] == "awaiting_candidate"
    iid = res.json()["data"]["id"]
    # invisible to the other candidate until approved
    assert client_for(other_user).get("/api/v1/candidate/interests/").json()["data"] == []
    awaiting = client_for(cand_user).get("/api/v1/candidate/interests/?box=awaiting").json()["data"]
    assert awaiting[0]["prepared_by_family"] is True
    sent = client_for(cand_user).post(f"/api/v1/candidate/interests/{iid}/approve/")
    assert sent.json()["data"]["status"] == "sent"
    assert len(client_for(other_user).get("/api/v1/candidate/interests/").json()["data"]) == 1


def test_interest_status_tracking_needs_scope_and_shows_no_contact():
    guardian, cand_user, cand, other_user, other, rel = _matchable(["view_interest_status"])
    client_for(other_user).post("/api/v1/candidate/interests/", {"profile_id": str(cand.pk)}, format="json")
    res = client_for(guardian).get(f"/api/v1/guardians/candidates/{rel.pk}/interests/")
    assert res.status_code == 200
    row = res.json()["data"][0]
    assert row["direction"] == "received" and row["status"] == "sent"
    assert "phone" not in str(row) and "email" not in str(row)


# ------------------------------------------------------------------ family coordination & notifications


def test_family_notes_visible_to_candidate_and_scoped_guardians():
    guardian = make_guardian()
    other_guardian = make_guardian("Uncle Test")
    cand_user, _ = make_candidate()
    rel = link(guardian, cand_user, ["coordinate_family"])
    rel2 = link(other_guardian, cand_user, ["view_profile"], relationship_type="other")
    assert (
        client_for(guardian)
        .post(
            f"/api/v1/guardians/candidates/{rel.pk}/family-notes/",
            {"body": "Meeting on Sunday?"},
            format="json",
        )
        .status_code
        == 201
    )
    assert (
        client_for(cand_user).get("/api/v1/candidate/family/notes/").json()["data"][0]["body"]
        == "Meeting on Sunday?"
    )
    assert (
        client_for(other_guardian).get(f"/api/v1/guardians/candidates/{rel2.pk}/family-notes/").status_code
        == 403
    )


def test_notifications_inbox_and_mark_read():
    guardian = make_guardian()
    cand_user, _ = make_candidate()
    link(guardian, cand_user, ["view_profile"])
    api = client_for(guardian)
    res = api.get("/api/v1/guardians/notifications/")
    assert res.status_code == 200 and res.json()["meta"]["unread"] >= 1
    nid = res.json()["data"][0]["id"]
    assert api.post(f"/api/v1/notifications/{nid}/read/").status_code == 200
    assert client_for(cand_user).post(f"/api/v1/notifications/{nid}/read/").status_code == 404


def test_malayalam_notification_rendering():
    guardian = make_guardian()
    guardian.preferred_language = "ml"
    guardian.save(update_fields=["preferred_language"])
    cand_user, _ = make_candidate()
    link(guardian, cand_user)
    title = client_for(guardian).get("/api/v1/notifications/").json()["data"][0]["title"]
    assert title and title != "Invitation accepted"


def test_all_scopes_can_be_granted_together():
    guardian = make_guardian()
    cand_user, _ = make_candidate()
    rel = link(guardian, cand_user, ALL_SCOPES)
    assert set(rel.permissions.filter(revoked_at__isnull=True).values_list("scope", flat=True)) == set(
        ALL_SCOPES
    )
    assert len(ConsoleSMSProvider.outbox) >= 1
