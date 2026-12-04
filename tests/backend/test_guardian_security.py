"""P3-10 security & privacy tests for the guardian system: unauthorised access, unauthorised
linking, permission escalation, access after revocation, cross-candidate exposure,
unauthorised editing, interest acceptance, contact and conversation access, and invitation
token safety. Synthetic data only; nothing here touches production."""

import uuid

import pytest
from django.urls import get_resolver

from guardians import services as gs
from guardians.models import CandidateGuardian, GuardianInvitation
from matchmaking.models import InterestRequest, MatchConnection

from .conftest import client_for, make_user, next_phone
from .phase3_helpers import ALL_SCOPES, link, make_candidate, make_guardian

pytestmark = pytest.mark.django_db

DELEGATE_GETS = [
    "",
    "profile/",
    "preferences/",
    "suggestions/",
    "photos/",
    "search/",
    "match-suggestions/",
    "shortlist/",
    "interests/",
    "family-notes/",
]


def _all_routes():
    from django.urls import URLPattern, URLResolver

    def walk(patterns, prefix=""):
        for p in patterns:
            if isinstance(p, URLResolver):
                yield from walk(p.url_patterns, prefix + str(p.pattern))
            elif isinstance(p, URLPattern):
                yield prefix + str(p.pattern)

    return list(walk(get_resolver().url_patterns))


# ------------------------------------------------------------------ unauthorised guardian access


def test_anonymous_cannot_reach_guardian_or_family_routes(api):
    rid = uuid.uuid4()
    for path in [f"/api/v1/guardians/candidates/{rid}/{p}" for p in DELEGATE_GETS] + [
        "/api/v1/guardians/me/",
        "/api/v1/guardians/invitations/",
        "/api/v1/candidate/family/guardians/",
    ]:
        assert api.get(path).status_code == 401, path


def test_unlinked_guardian_gets_404_for_someone_elses_link():
    owner = make_guardian("Owner Test")
    intruder = make_guardian("Intruder Test")
    cand_user, _ = make_candidate()
    rel = link(owner, cand_user, ALL_SCOPES)
    api = client_for(intruder)
    for p in DELEGATE_GETS:
        assert api.get(f"/api/v1/guardians/candidates/{rel.pk}/{p}").status_code == 404, p
    assert (
        api.patch(
            f"/api/v1/guardians/candidates/{rel.pk}/profile/", {"about": "x"}, format="json"
        ).status_code
        == 404
    )


def test_candidate_role_alone_cannot_use_delegate_routes():
    owner = make_guardian()
    cand_user, _ = make_candidate()
    rel = link(owner, cand_user, ALL_SCOPES)
    other_candidate, _ = make_candidate(name="Other Test")
    assert (
        client_for(other_candidate).get(f"/api/v1/guardians/candidates/{rel.pk}/profile/").status_code == 403
    )


def test_linked_guardian_without_scope_is_refused_everywhere():
    guardian = make_guardian()
    cand_user, _ = make_candidate()
    rel = link(guardian, cand_user)  # linked, zero scopes
    api = client_for(guardian)
    for p in DELEGATE_GETS[1:]:
        if p == "suggestions/":
            continue  # listing own suggestions needs only an active link
        res = api.get(f"/api/v1/guardians/candidates/{rel.pk}/{p}")
        assert res.status_code == 403 and res.json()["error"]["code"] == "permission_missing", p


# ------------------------------------------------------------------ unauthorised linking


def test_no_automatic_link_from_phone_match():
    guardian = make_guardian()
    cand_user, _ = make_candidate()
    gs.create_invitation(guardian, channel="phone", contact=cand_user.phone, relationship_type="father")
    assert not CandidateGuardian.objects.exists()


def test_other_user_cannot_accept_invitation_addressed_to_someone_else():
    guardian = make_guardian()
    target, _ = make_candidate()
    attacker, _ = make_candidate(name="Attacker Test")
    inv = gs.create_invitation(guardian, channel="phone", contact=target.phone, relationship_type="father")
    res = client_for(attacker).post(
        f"/api/v1/candidate/family/invitations/{inv.pk}/accept/", {}, format="json"
    )
    assert res.status_code == 404
    assert client_for(attacker).get("/api/v1/candidate/family/invitations/").json()["data"] == []
    assert not CandidateGuardian.objects.exists()


def test_stolen_token_does_not_work_for_a_different_account():
    from .phase3_helpers import invite_token

    guardian = make_guardian()
    target, _ = make_candidate()
    attacker, _ = make_candidate(name="Attacker Test")
    inv = gs.create_invitation(guardian, channel="phone", contact=target.phone, relationship_type="father")
    token = invite_token(target.phone)
    res = client_for(attacker).post(
        f"/api/v1/candidate/family/invitations/{inv.pk}/accept/", {"token": token}, format="json"
    )
    assert res.status_code == 404 and not CandidateGuardian.objects.exists()


def test_guardian_cannot_accept_own_invitation_even_with_both_roles():
    both = make_user("guardian", "candidate")
    from core.exceptions import AppError

    with pytest.raises(AppError):
        gs.create_invitation(both, channel="phone", contact=both.phone, relationship_type="other")


def test_guardian_only_account_cannot_accept_invitations():
    guardian = make_guardian()
    other_guardian = make_guardian("Another Test")
    inv = gs.create_invitation(
        guardian, channel="phone", contact=other_guardian.phone, relationship_type="other"
    )
    res = client_for(other_guardian).post(
        f"/api/v1/candidate/family/invitations/{inv.pk}/accept/", {}, format="json"
    )
    assert res.status_code == 403  # no candidate role


@pytest.mark.parametrize("token", ["", "x", "A" * 43, "../../etc/passwd", "' OR 1=1 --"])
def test_invalid_tokens_rejected_uniformly(token):
    cand_user, _ = make_candidate()
    res = client_for(cand_user).post(
        "/api/v1/candidate/family/invitations/resolve/", {"token": token}, format="json"
    )
    assert res.status_code == 404 and res.json()["error"]["code"] in {"invitation_invalid", "not_found"}


def test_tokens_are_random_and_only_hashes_are_stored():
    guardian = make_guardian()
    hashes = set()
    for _ in range(5):
        gs.create_invitation(guardian, channel="phone", contact=next_phone(), relationship_type="other")
    for inv in GuardianInvitation.objects.all():
        assert len(inv.token_hash) == 64 and inv.token_hash not in hashes
        hashes.add(inv.token_hash)
    from notifications.providers import ConsoleSMSProvider

    tokens = [m["message"].split("token=")[1] for m in ConsoleSMSProvider.outbox]
    assert all(len(t) >= 43 for t in tokens)
    assert not any(GuardianInvitation.objects.filter(token_hash=t).exists() for t in tokens)


def test_guardian_cannot_see_another_guardians_invitations():
    g1, g2 = make_guardian(), make_guardian("Second Test")
    inv = gs.create_invitation(g1, channel="phone", contact=next_phone(), relationship_type="other")
    api = client_for(g2)
    assert api.get(f"/api/v1/guardians/invitations/{inv.pk}/").status_code == 404
    assert api.post(f"/api/v1/guardians/invitations/{inv.pk}/cancel/").status_code == 404


# ------------------------------------------------------------------ permission escalation


def test_guardian_cannot_change_any_permissions():
    guardian = make_guardian()
    cand_user, _ = make_candidate()
    rel = link(guardian, cand_user, ["view_profile"])
    api = client_for(guardian)
    url = f"/api/v1/candidate/family/guardians/{rel.pk}/permissions/"
    assert api.put(url, {"grants": [{"scope": "edit_profile"}]}, format="json").status_code == 403
    assert not [r for r in _all_routes() if r.startswith("api/v1/guardians/") and "permission" in r]


def test_one_guardian_cannot_touch_another_guardians_permissions():
    father, mother = make_guardian("Father Test"), make_guardian("Mother Test")
    cand_user, _ = make_candidate()
    link(father, cand_user, ["view_profile"])
    rel_m = link(mother, cand_user, ["view_profile"])
    # father is not the candidate: candidate-family routes are closed to him
    assert (
        client_for(father)
        .delete(f"/api/v1/candidate/family/guardians/{rel_m.pk}/permissions/view_profile/")
        .status_code
        == 403
    )
    assert rel_m.permissions.filter(revoked_at__isnull=True).count() == 1


def test_a_candidate_cannot_manage_another_candidates_guardians():
    guardian = make_guardian()
    cand_user, _ = make_candidate()
    rel = link(guardian, cand_user, ["view_profile"])
    other, _ = make_candidate(name="Other Test")
    api = client_for(other)
    assert api.get(f"/api/v1/candidate/family/guardians/{rel.pk}/").status_code == 404
    assert api.post(f"/api/v1/candidate/family/guardians/{rel.pk}/revoke/").status_code == 404
    assert (
        api.put(
            f"/api/v1/candidate/family/guardians/{rel.pk}/permissions/", {"grants": []}, format="json"
        ).status_code
        == 404
    )


def test_edit_scope_cannot_reach_protected_fields():
    guardian = make_guardian()
    cand_user, profile = make_candidate()
    rel = link(guardian, cand_user, {"view_profile": [], "edit_profile": []})
    api = client_for(guardian)
    for field, value in [
        ("status", "approved"),
        ("owner_user", str(uuid.uuid4())),
        ("phone", "+919999999999"),
        ("email", "x@example.test"),
        ("password", "x"),
        ("profile_visibility", "hidden"),
        ("verification_level", "id_verified"),
        ("completeness_pct", 100),
    ]:
        res = api.patch(f"/api/v1/guardians/candidates/{rel.pk}/profile/", {field: value}, format="json")
        assert res.status_code == 403 and res.json()["error"]["code"] == "field_not_editable", field
    profile.refresh_from_db()
    assert profile.status == "approved" and profile.owner_user == cand_user


def test_no_guardian_routes_for_candidate_only_actions():
    routes = [r for r in _all_routes() if r.startswith("api/v1/guardians/")]
    joined = " ".join(routes)
    for forbidden in (
        "privacy",
        "consent",
        "password",
        "verification",
        "delete",
        "contact",
        "chat",
        "conversation",
        "message",
        "accept",
        "decline",
    ):
        assert forbidden not in joined, forbidden


# ------------------------------------------------------------------ access after revocation


@pytest.mark.parametrize(
    "scope,path",
    [
        ("view_profile", "profile/"),
        ("manage_preferences", "preferences/"),
        ("search_matches", "search/"),
        ("view_interest_status", "interests/"),
        ("coordinate_family", "family-notes/"),
    ],
)
def test_access_blocked_on_the_next_request_after_revocation(scope, path):
    guardian = make_guardian()
    cand_user, _ = make_candidate()
    rel = link(guardian, cand_user, [scope])
    api = client_for(guardian)
    assert api.get(f"/api/v1/guardians/candidates/{rel.pk}/{path}").status_code == 200
    gs.revoke_scope(cand_user, rel, scope)
    assert api.get(f"/api/v1/guardians/candidates/{rel.pk}/{path}").status_code == 403


def test_suspended_candidate_blocks_delegate_access():
    guardian = make_guardian()
    cand_user, _ = make_candidate()
    rel = link(guardian, cand_user, ["view_profile"])
    cand_user.status = "suspended"
    cand_user.save(update_fields=["status"])
    res = client_for(guardian).get(f"/api/v1/guardians/candidates/{rel.pk}/profile/")
    assert res.status_code == 403 and res.json()["error"]["code"] == "delegation_inactive"


def test_revoking_suggest_scope_withdraws_pending_suggestions():
    guardian = make_guardian()
    cand_user, cand = make_candidate(gender="woman", seeking=["man"])
    _o, other = make_candidate(gender="man", seeking=["woman"], name="Bobby Test")
    rel = link(guardian, cand_user, ["search_matches", "suggest_matches"])
    s = gs.suggest_match(rel, guardian, other)
    gs.revoke_scope(cand_user, rel, "suggest_matches")
    s.refresh_from_db()
    assert s.status == "withdrawn"


# ------------------------------------------------------------------ cross-candidate exposure


def test_guardian_linked_to_two_candidates_cannot_mix_them():
    guardian = make_guardian()
    a_user, a = make_candidate(name="Anna Test")
    b_user, b = make_candidate(name="Beena Test")
    rel_a = link(guardian, a_user, ["view_profile"])
    link(guardian, b_user, [])
    data = client_for(guardian).get(f"/api/v1/guardians/candidates/{rel_a.pk}/profile/").json()["data"]
    assert data["id"] == str(a.pk)
    rel_b = CandidateGuardian.objects.get(candidate_profile=b)
    assert client_for(guardian).get(f"/api/v1/guardians/candidates/{rel_b.pk}/profile/").status_code == 403


def test_guardian_cannot_view_ineligible_or_hidden_profiles_via_delegate_route():
    guardian = make_guardian()
    cand_user, cand = make_candidate(gender="woman", seeking=["man"])
    _c, carl = make_candidate(gender="man", seeking=["man"], name="Carl Test")
    rel = link(guardian, cand_user, ["search_matches"])
    assert (
        client_for(guardian).get(f"/api/v1/guardians/candidates/{rel.pk}/profiles/{carl.pk}/").status_code
        == 404
    )


def test_delegate_profile_view_never_returns_credentials_or_private_settings():
    guardian = make_guardian()
    cand_user, _ = make_candidate()
    rel = link(guardian, cand_user, ALL_SCOPES)
    api = client_for(guardian)
    text = str(api.get(f"/api/v1/guardians/candidates/{rel.pk}/profile/").json()) + str(
        api.get(f"/api/v1/guardians/candidates/{rel.pk}/").json()
    )
    for secret in (cand_user.phone, cand_user.email, "password", "privacy", "consent"):
        assert secret not in text, secret


# ------------------------------------------------------------------ interests, contact, conversations


def test_guardian_cannot_accept_or_decline_interests():
    guardian = make_guardian()
    cand_user, cand = make_candidate(gender="woman", seeking=["man"])
    other_user, other = make_candidate(gender="man", seeking=["woman"], name="Bobby Test")
    rel = link(guardian, cand_user, ALL_SCOPES)
    iid = (
        client_for(other_user)
        .post("/api/v1/candidate/interests/", {"profile_id": str(cand.pk)}, format="json")
        .json()["data"]["id"]
    )
    api = client_for(guardian)
    for action in ("accept", "decline"):
        assert (
            api.post(f"/api/v1/candidate/interests/{iid}/{action}/").status_code == 403
        )  # no candidate role
        assert api.post(f"/api/v1/guardians/candidates/{rel.pk}/interests/{iid}/{action}/").status_code == 404
    assert InterestRequest.objects.get(pk=iid).status == "sent"
    assert not MatchConnection.objects.exists()


def test_guardian_who_is_also_a_candidate_cannot_accept_for_their_ward():
    hybrid = make_user("guardian", "candidate")
    cand_user, cand = make_candidate(gender="woman", seeking=["man"])
    other_user, other = make_candidate(gender="man", seeking=["woman"], name="Bobby Test")
    link(hybrid, cand_user, ALL_SCOPES)
    iid = (
        client_for(other_user)
        .post("/api/v1/candidate/interests/", {"profile_id": str(cand.pk)}, format="json")
        .json()["data"]["id"]
    )
    assert client_for(hybrid).post(f"/api/v1/candidate/interests/{iid}/accept/").status_code == 404
    assert InterestRequest.objects.get(pk=iid).status == "sent"


def test_guardian_prepared_interest_never_creates_a_match_without_candidate():
    guardian = make_guardian()
    cand_user, cand = make_candidate(gender="woman", seeking=["man"])
    other_user, other = make_candidate(gender="man", seeking=["woman"], name="Bobby Test")
    rel = link(guardian, cand_user, ["search_matches", "send_interest"])
    iid = (
        client_for(guardian)
        .post(
            f"/api/v1/guardians/candidates/{rel.pk}/interests/", {"profile_id": str(other.pk)}, format="json"
        )
        .json()["data"]["id"]
    )
    # the other side cannot see or accept it
    assert client_for(other_user).post(f"/api/v1/candidate/interests/{iid}/accept/").status_code == 404
    assert not MatchConnection.objects.exists()


def test_interest_status_view_has_no_contact_or_chat_fields():
    guardian = make_guardian()
    cand_user, cand = make_candidate(gender="woman", seeking=["man"])
    other_user, other = make_candidate(gender="man", seeking=["woman"], name="Bobby Test")
    rel = link(guardian, cand_user, ["view_interest_status"])
    iid = (
        client_for(other_user)
        .post("/api/v1/candidate/interests/", {"profile_id": str(cand.pk)}, format="json")
        .json()["data"]["id"]
    )
    client_for(cand_user).post(f"/api/v1/candidate/interests/{iid}/accept/")
    rows = client_for(guardian).get(f"/api/v1/guardians/candidates/{rel.pk}/interests/").json()["data"]
    assert rows and rows[0]["status"] == "accepted"
    text = str(rows)
    for secret in (other_user.phone, other_user.email, cand_user.phone, "message", "conversation", "chat"):
        assert secret not in text


def test_guardian_cannot_read_candidate_notifications():
    guardian = make_guardian()
    cand_user, _ = make_candidate()
    link(guardian, cand_user, ALL_SCOPES)
    from notifications.models import Notification

    cand_ids = {str(n.pk) for n in Notification.objects.filter(user=cand_user)}
    seen = {n["id"] for n in client_for(guardian).get("/api/v1/notifications/").json()["data"]}
    assert cand_ids and not (cand_ids & seen)


def test_guardian_cannot_change_candidate_privacy():
    guardian = make_guardian()
    cand_user, _ = make_candidate()
    link(guardian, cand_user, ALL_SCOPES)
    assert (
        client_for(guardian)
        .patch("/api/v1/candidate/privacy/", {"profile_visibility": "hidden"}, format="json")
        .status_code
        == 403
    )


def test_candidate_only_actions_are_never_grantable():
    from guardians.access import CANDIDATE_ONLY_ACTIONS
    from guardians.models import Scope

    assert not (CANDIDATE_ONLY_ACTIONS & set(Scope.values))
