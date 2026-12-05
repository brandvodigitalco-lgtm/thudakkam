"""Phase 1/2 audit — coverage the earlier Phase 2 tests did not have: approval without a
"looking for" preference, IDOR on member profiles and own-profile routes, field-level privacy
(horoscope, family, photos), sub-community and rashi filters, decline and withdraw rules,
the shortlist owner check, and Malayalam error messages. Synthetic data only."""

import pytest

from candidates.models import CandidateProfile
from core.models import Community, Rashi, Religion, SubCommunity
from matchmaking.eligibility import is_eligible
from matchmaking.models import InterestRequest, MatchConnection

from .conftest import admin_client, client_for, make_user
from .phase3_helpers import make_candidate, make_guardian

pytestmark = pytest.mark.django_db
C = "/api/v1/candidate/"


@pytest.fixture
def culture():
    rel = Religion.objects.create(code="synthetic-rel", name_en="Synthetic Religion")
    com = Community.objects.create(religion=rel, code="synthetic-com", name_en="Synthetic Community")
    sub_a = SubCommunity.objects.create(community=com, code="sub-a", name_en="Sub A")
    sub_b = SubCommunity.objects.create(community=com, code="sub-b", name_en="Sub B")
    rashi_a = Rashi.objects.create(code="synthetic-rashi-a", number=91, name_en="Rashi A")
    rashi_b = Rashi.objects.create(code="synthetic-rashi-b", number=92, name_en="Rashi B")
    return {"rel": rel, "com": com, "sub_a": sub_a, "sub_b": sub_b, "rashi_a": rashi_a, "rashi_b": rashi_b}


def pair():
    _a, alice = make_candidate(gender="woman", seeking=["man"], name="Alice Test")
    _b, bob = make_candidate(gender="man", seeking=["woman"], name="Bobby Test")
    return alice, bob


# ------------------------------------------------------------------ approval and discovery


def test_missing_looking_for_does_not_block_submission_or_approval_but_blocks_discovery():
    _u, profile = make_candidate(approved=False, seeking=())
    own = client_for(profile.owner_user)
    assert own.post(C + "profile/submit/").status_code == 200
    _m, mod = admin_client("moderator")
    res = mod.post(
        f"/api/v1/admin/profiles/{profile.pk}/decision/",
        {"decision": "approve", "version": CandidateProfile.objects.get(pk=profile.pk).version},
        format="json",
    )
    assert res.status_code == 200 and res.json()["data"]["status"] == "approved"
    # Approved, but without "looking for" the member can neither search nor be found.
    assert own.get(C + "search/").json()["error"]["code"] == "seeking_not_set"
    _o, other = make_candidate(gender="man", seeking=["woman"], name="Other Test")
    assert not is_eligible(other, CandidateProfile.objects.get(pk=profile.pk))


def test_unapproved_and_hidden_profiles_cannot_be_opened_by_id():
    alice, bob = pair()
    api = client_for(alice.owner_user)
    assert api.get(f"{C}profiles/{bob.pk}/").status_code == 200
    for status in ("submitted", "changes_required", "rejected", "paused", "draft"):
        CandidateProfile.objects.filter(pk=bob.pk).update(status=status)
        assert api.get(f"{C}profiles/{bob.pk}/").status_code == 404, status
    CandidateProfile.objects.filter(pk=bob.pk).update(status="approved")
    bob.privacy.profile_visibility = "hidden"
    bob.privacy.save()
    assert api.get(f"{C}profiles/{bob.pk}/").status_code == 404
    # A made-up id behaves exactly like a hidden one (no existence oracle).
    assert api.get(f"{C}profiles/00000000-0000-0000-0000-000000000000/").status_code == 404


def test_own_profile_routes_never_take_an_id_and_other_roles_are_refused():
    alice, bob = pair()
    data = client_for(alice.owner_user).get(C + "profile/").json()["data"]
    assert data["id"] == str(alice.pk)
    # Mass assignment: status, owner and approval fields are ignored or refused.
    res = client_for(alice.owner_user).patch(
        C + "profile/",
        {"status": "approved", "owner_user": str(bob.owner_user_id), "version": data["version"]},
        format="json",
    )
    alice.refresh_from_db()
    assert alice.owner_user_id != bob.owner_user_id
    assert res.status_code in (200, 400)
    for user in (make_guardian(), make_user("broker_owner")):
        assert client_for(user).get(C + "profile/").status_code == 403
        assert client_for(user).get(C + "search/").status_code == 403


# ------------------------------------------------------------------ field-level privacy


def test_horoscope_family_and_photo_visibility_follow_privacy_settings(culture):
    alice, bob = pair()
    CandidateProfile.objects.filter(pk=bob.pk).update(
        religion=culture["rel"],
        community=culture["com"],
        sub_community=culture["sub_a"],
        rashi=culture["rashi_a"],
        father_occupation="Teacher",
    )
    api = client_for(alice.owner_user)
    card = api.get(f"{C}profiles/{bob.pk}/").json()["data"]
    assert card["rashi"]["id"] == str(culture["rashi_a"].pk)
    assert card["sub_community"]["id"] == str(culture["sub_a"].pk)
    assert "father_occupation" not in card  # family defaults to after_interest
    privacy = bob.privacy
    privacy.cultural_visibility = "only_me"
    privacy.save()
    card = api.get(f"{C}profiles/{bob.pk}/").json()["data"]
    for key in ("religion", "community", "sub_community", "nakshatra", "rashi"):
        assert key not in card
    # After alice sends an interest, after_interest fields open to her; only_me stays closed.
    assert api.post(C + "interests/", {"profile_id": str(bob.pk)}, format="json").status_code == 201
    card = api.get(f"{C}profiles/{bob.pk}/").json()["data"]
    assert card["father_occupation"] == "Teacher" and "rashi" not in card
    for secret in ("phone", "email", "full_name", "date_of_birth"):
        assert secret not in card


# ------------------------------------------------------------------ preferences and filters


def test_sub_community_and_rashi_preferences_are_hard_only_when_required(culture):
    alice, bob = pair()
    CandidateProfile.objects.filter(pk=bob.pk).update(
        sub_community=culture["sub_b"], rashi=culture["rashi_b"]
    )
    bob.refresh_from_db()
    api = client_for(alice.owner_user)
    version = api.get(C + "preferences/").json()["data"]["version"]
    res = api.patch(
        C + "preferences/",
        {
            "sub_communities": [str(culture["sub_a"].pk)],
            "rashis": [str(culture["rashi_a"].pk)],
            "version": version,
        },
        format="json",
    )
    assert res.status_code == 200
    data = res.json()["data"]
    assert [r["id"] for r in data["sub_communities"]] == [str(culture["sub_a"].pk)]
    alice.refresh_from_db()
    assert is_eligible(alice, bob)  # listed but not required: a preference, not a filter
    res = api.patch(
        C + "preferences/", {"must_have": ["sub_communities"], "version": data["version"]}, format="json"
    )
    assert res.status_code == 200
    alice = CandidateProfile.objects.get(pk=alice.pk)
    assert not is_eligible(alice, bob)
    # A blank sub-community stays eligible by default (D-3).
    CandidateProfile.objects.filter(pk=bob.pk).update(sub_community=None)
    assert is_eligible(alice, CandidateProfile.objects.get(pk=bob.pk))


def test_search_filters_by_sub_community_and_rashi(culture):
    alice, bob = pair()
    _c, carl = make_candidate(gender="man", seeking=["woman"], name="Carl Test")
    CandidateProfile.objects.filter(pk=bob.pk).update(
        sub_community=culture["sub_a"], rashi=culture["rashi_a"]
    )
    api = client_for(alice.owner_user)
    ids = lambda q: {c["id"] for c in api.get(f"{C}search/?{q}").json()["data"]}  # noqa: E731
    assert ids("") >= {str(bob.pk), str(carl.pk)}
    assert ids(f"sub_community={culture['sub_a'].pk}") == {str(bob.pk)}
    assert ids(f"rashi={culture['rashi_a'].pk}") == {str(bob.pk)}
    assert ids(f"rashi={culture['rashi_b'].pk}") == set()


def test_sub_community_must_belong_to_the_community(culture):
    alice, _bob = pair()
    other = Community.objects.create(religion=culture["rel"], code="other", name_en="Other")
    api = client_for(alice.owner_user)
    version = api.get(C + "profile/").json()["data"]["version"]
    res = api.patch(
        C + "profile/",
        {
            "religion": str(culture["rel"].pk),
            "community": str(other.pk),
            "sub_community": str(culture["sub_a"].pk),
            "version": version,
        },
        format="json",
    )
    assert res.status_code == 400 and "sub_community" in str(res.json())


# ------------------------------------------------------------------ interests


def test_decline_and_withdraw_rules():
    alice, bob = pair()
    a, b = client_for(alice.owner_user), client_for(bob.owner_user)
    interest_id = a.post(C + "interests/", {"profile_id": str(bob.pk)}, format="json").json()["data"]["id"]
    # Only the recipient decides; only the sender withdraws.
    assert a.post(f"{C}interests/{interest_id}/decline/").status_code in (403, 404)
    assert b.post(f"{C}interests/{interest_id}/withdraw/").status_code in (403, 404)
    assert b.post(f"{C}interests/{interest_id}/decline/").status_code == 200
    assert InterestRequest.objects.get(pk=interest_id).status == "declined"
    assert not MatchConnection.objects.exists()
    # A decided interest cannot be decided again.
    again = b.post(f"{C}interests/{interest_id}/accept/")
    assert again.status_code == 400 and again.json()["error"]["code"] == "invalid_state"
    # The reverse direction is refused while an interest is open (respond instead).
    second = a.post(C + "interests/", {"profile_id": str(bob.pk)}, format="json")
    assert second.status_code == 201
    res = b.post(C + "interests/", {"profile_id": str(alice.pk)}, format="json")
    assert res.status_code == 409 and res.json()["error"]["code"] == "interest_received"
    second_id = second.json()["data"]["id"]
    assert a.post(f"{C}interests/{second_id}/withdraw/").status_code == 200


def test_connection_never_exposes_contact_details():
    alice, bob = pair()
    a, b = client_for(alice.owner_user), client_for(bob.owner_user)
    interest_id = a.post(C + "interests/", {"profile_id": str(bob.pk)}, format="json").json()["data"]["id"]
    assert b.post(f"{C}interests/{interest_id}/accept/").status_code == 200
    rows = a.get(C + "connections/").json()["data"]
    assert len(rows) == 1 and rows[0]["chat_available"] is True  # Phase 7 messaging
    text = str(rows).lower()
    for secret in (bob.owner_user.phone, bob.owner_user.email.lower(), '"phone"', '"email"'):
        assert secret.lower() not in text


def test_shortlist_entries_belong_to_their_owner():
    alice, bob = pair()
    _c, carol = make_candidate(gender="woman", seeking=["man"], name="Carol Test")
    a = client_for(alice.owner_user)
    entry = a.post(C + "shortlist/", {"profile_id": str(bob.pk)}, format="json").json()["data"]["id"]
    assert client_for(carol.owner_user).delete(f"{C}shortlist/{entry}/").status_code == 404
    assert a.post(C + "shortlist/", {"profile_id": str(bob.pk)}, format="json").status_code == 409
    assert a.delete(f"{C}shortlist/{entry}/").status_code in (200, 204)


# ------------------------------------------------------------------ localisation


def test_phase2_errors_in_malayalam():
    _u, profile = make_candidate(seeking=())
    res = client_for(profile.owner_user).get(C + "search/", HTTP_ACCEPT_LANGUAGE="ml")
    assert res.json()["error"]["code"] == "seeking_not_set"
    message = res.json()["message"]
    assert message and any("ഀ" <= ch <= "ൿ" for ch in message)


def test_own_profile_tells_the_editor_what_is_missing():
    _u, profile = make_candidate(approved=False, seeking=())
    CandidateProfile.objects.filter(pk=profile.pk).update(city="")
    data = client_for(profile.owner_user).get(C + "profile/").json()["data"]
    assert data["missing_for_submission"] == ["city"]
    assert data["looking_for_set"] is False
    assert "identity" in data["editable_sections"] and "horoscope" in data["editable_sections"]
    res = client_for(profile.owner_user).post(C + "profile/submit/")
    assert res.status_code == 400 and res.json()["error"]["details"]["missing"] == ["city"]
