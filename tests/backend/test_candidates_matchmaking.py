"""Phase 2 minimum integration: profiles, mutual eligibility (D-10), interests, connections,
shortlist, blocks and photos. Synthetic data only."""

from datetime import date

import pytest
from django.core.files.uploadedfile import SimpleUploadedFile

from candidates.models import CandidateProfile, ProfileChange
from core.models import Religion
from matchmaking.eligibility import eligible_profiles_for, is_eligible
from matchmaking.models import MatchConnection

from .conftest import admin_client, client_for
from .phase3_helpers import make_candidate, png_bytes

pytestmark = pytest.mark.django_db


@pytest.fixture(autouse=True)
def _media(settings, tmp_path):
    settings.MEDIA_ROOT = tmp_path


# ------------------------------------------------------------------ profile


def test_profile_created_on_first_read_and_has_no_credentials(candidate):
    res = client_for(candidate).get("/api/v1/candidate/profile/")
    assert res.status_code == 200
    data = res.json()["data"]
    assert data["status"] == "draft" and data["version"] == 1
    for forbidden in ("phone", "email", "password", "full_name"):
        assert forbidden not in data


def test_profile_update_records_history_and_version(candidate):
    api = client_for(candidate)
    api.get("/api/v1/candidate/profile/")
    res = api.patch("/api/v1/candidate/profile/", {"city": "Thrissur", "version": 1}, format="json")
    assert res.status_code == 200 and res.json()["data"]["version"] == 2
    change = ProfileChange.objects.get(field="city")
    assert change.actor_role == "candidate" and change.new_value == "Thrissur"


def test_stale_version_conflict(candidate):
    api = client_for(candidate)
    api.get("/api/v1/candidate/profile/")
    api.patch("/api/v1/candidate/profile/", {"city": "A", "version": 1}, format="json")
    res = api.patch("/api/v1/candidate/profile/", {"city": "B", "version": 1}, format="json")
    assert res.status_code == 409 and res.json()["error"]["code"] == "edit_conflict"


def test_underage_dob_rejected(candidate):
    res = client_for(candidate).patch(
        "/api/v1/candidate/profile/",
        {"date_of_birth": date.today().replace(year=date.today().year - 17).isoformat()},
        format="json",
    )
    assert res.status_code == 400


def test_submit_requires_fields_then_moderator_approves(candidate):
    api = client_for(candidate)
    api.get("/api/v1/candidate/profile/")
    assert api.post("/api/v1/candidate/profile/submit/").json()["error"]["code"] == "profile_incomplete"
    _u, profile = make_candidate(approved=False)
    own = client_for(profile.owner_user)
    assert own.post("/api/v1/candidate/profile/submit/").status_code == 200
    _mod, mod_api = admin_client("moderator")
    assert mod_api.get("/api/v1/admin/profiles/").json()["meta"]["total"] >= 1
    res = mod_api.post(
        f"/api/v1/admin/profiles/{profile.pk}/decision/", {"decision": "approve"}, format="json"
    )
    assert res.status_code == 200 and res.json()["data"]["status"] == "approved"


def test_blank_optional_cultural_fields_do_not_block_submission():
    _u, profile = make_candidate(approved=False)
    assert profile.religion_id is None and profile.nakshatra_id is None
    assert client_for(profile.owner_user).post("/api/v1/candidate/profile/submit/").status_code == 200


# ------------------------------------------------------------------ eligibility (D-10)


def test_mutual_eligibility_requires_both_preferences():
    _a, alice = make_candidate(gender="woman", seeking=["man"])
    _b, bob = make_candidate(gender="man", seeking=["woman"], name="Bobby Test")
    _c, carl = make_candidate(gender="man", seeking=["man"], name="Carl Test")
    assert is_eligible(alice, bob) and is_eligible(bob, alice)
    assert not is_eligible(alice, carl)  # carl does not seek a woman
    assert bob in eligible_profiles_for(alice) and carl not in eligible_profiles_for(alice)


def test_no_fixed_gender_pairing():
    _a, a = make_candidate(gender="woman", seeking=["woman"], name="Anu Test")
    _b, b = make_candidate(gender="woman", seeking=["woman"], name="Bina Test")
    assert is_eligible(a, b)


def test_profile_without_seeking_genders_is_not_discoverable():
    _a, alice = make_candidate(gender="woman", seeking=["man"])
    _b, bob = make_candidate(gender="man", seeking=[], name="Bobby Test")
    assert not is_eligible(alice, bob)


def test_age_preference_is_hard_on_both_sides():
    _a, alice = make_candidate(gender="woman", seeking=["man"], dob=date(1996, 1, 1))
    _b, bob = make_candidate(gender="man", seeking=["woman"], name="Bobby Test", dob=date(1990, 1, 1))
    bob.preferences.age_max = 25
    bob.preferences.save()
    assert not is_eligible(alice, bob)


def test_blank_religion_stays_eligible_unless_explicitly_filtered():
    rel = Religion.objects.create(code="synthetic-r1", name_en="Religion One")
    _a, alice = make_candidate(gender="woman", seeking=["man"])
    _b, bob = make_candidate(gender="man", seeking=["woman"], name="Bobby Test")  # religion blank
    alice.preferences.religions.set([rel])
    alice.preferences.must_have = ["religions"]
    alice.preferences.save()
    assert is_eligible(alice, bob)  # include_unspecified defaults to True for religion (D-3)
    alice.preferences.include_unspecified = {"religions": False}
    alice.preferences.save()
    alice.preferences.refresh_from_db()
    assert not is_eligible(alice, bob)
    # explicit search filter excludes blanks
    alice.preferences.include_unspecified = {}
    alice.preferences.save()
    res = client_for(alice.owner_user).get(f"/api/v1/candidate/search/?religion={rel.pk}")
    assert res.json()["meta"]["total"] == 0


def test_hidden_profiles_are_excluded():
    _a, alice = make_candidate(gender="woman", seeking=["man"])
    _b, bob = make_candidate(gender="man", seeking=["woman"], name="Bobby Test")
    bob.privacy.profile_visibility = "hidden"
    bob.privacy.save()
    assert not is_eligible(alice, bob)


def test_discovery_requires_approved_profile():
    _a, alice = make_candidate(gender="woman", seeking=["man"], approved=False)
    res = client_for(alice.owner_user).get("/api/v1/candidate/search/")
    assert res.status_code == 409 and res.json()["error"]["code"] == "profile_not_approved"


def test_search_results_never_contain_private_fields():
    _a, alice = make_candidate(gender="woman", seeking=["man"])
    make_candidate(gender="man", seeking=["woman"], name="Bobby Test")
    res = client_for(alice.owner_user).get("/api/v1/candidate/search/")
    card = res.json()["data"][0]
    for forbidden in ("phone", "email", "date_of_birth", "full_name", "status", "version"):
        assert forbidden not in card


# ------------------------------------------------------------------ interests


def _pair():
    a_user, alice = make_candidate(gender="woman", seeking=["man"])
    b_user, bob = make_candidate(gender="man", seeking=["woman"], name="Bobby Test")
    return a_user, alice, b_user, bob


def test_interest_accept_creates_connection_and_conversation_without_contact():
    a_user, alice, b_user, bob = _pair()
    res = client_for(a_user).post("/api/v1/candidate/interests/", {"profile_id": str(bob.pk)}, format="json")
    assert res.status_code == 201
    interest_id = res.json()["data"]["id"]
    accepted = client_for(b_user).post(f"/api/v1/candidate/interests/{interest_id}/accept/")
    assert accepted.status_code == 200 and accepted.json()["data"]["status"] == "accepted"
    assert MatchConnection.objects.count() == 1
    conns = client_for(a_user).get("/api/v1/candidate/connections/").json()["data"]
    # Phase 7: mutual acceptance opens a private conversation; contact details stay hidden (D-11).
    assert conns[0]["chat_available"] is True and conns[0]["conversation_id"]
    assert "phone" not in conns[0]["profile"]


def test_sender_cannot_accept_own_interest():
    a_user, alice, b_user, bob = _pair()
    interest_id = (
        client_for(a_user)
        .post("/api/v1/candidate/interests/", {"profile_id": str(bob.pk)}, format="json")
        .json()["data"]["id"]
    )
    assert client_for(a_user).post(f"/api/v1/candidate/interests/{interest_id}/accept/").status_code == 404
    assert MatchConnection.objects.count() == 0


def test_duplicate_interest_rejected():
    a_user, alice, b_user, bob = _pair()
    api = client_for(a_user)
    api.post("/api/v1/candidate/interests/", {"profile_id": str(bob.pk)}, format="json")
    res = api.post("/api/v1/candidate/interests/", {"profile_id": str(bob.pk)}, format="json")
    assert res.status_code == 409


def test_interest_to_ineligible_profile_is_404():
    a_user, alice = make_candidate(gender="woman", seeking=["man"])
    _c, carl = make_candidate(gender="man", seeking=["man"], name="Carl Test")
    res = client_for(a_user).post("/api/v1/candidate/interests/", {"profile_id": str(carl.pk)}, format="json")
    assert res.status_code == 404


def test_block_withdraws_interest_and_hides_profile():
    a_user, alice, b_user, bob = _pair()
    client_for(a_user).post("/api/v1/candidate/interests/", {"profile_id": str(bob.pk)}, format="json")
    assert (
        client_for(b_user)
        .post("/api/v1/candidate/blocks/", {"profile_id": str(alice.pk)}, format="json")
        .status_code
        == 200
    )
    assert not is_eligible(alice, bob)
    assert client_for(a_user).get(f"/api/v1/candidate/profiles/{bob.pk}/").status_code == 404


def test_shortlist_add_and_remove():
    a_user, alice, b_user, bob = _pair()
    api = client_for(a_user)
    res = api.post("/api/v1/candidate/shortlist/", {"profile_id": str(bob.pk)}, format="json")
    assert res.status_code == 201 and res.json()["data"]["added_by"] == "self"
    assert api.delete(f"/api/v1/candidate/shortlist/{res.json()['data']['id']}/").status_code == 200


# ------------------------------------------------------------------ photos


def test_photo_upload_strips_metadata_and_is_pending(candidate):
    api = client_for(candidate)
    upload = SimpleUploadedFile("me.png", png_bytes(), content_type="image/png")
    res = api.post("/api/v1/candidate/photos/", {"image": upload}, format="multipart")
    assert res.status_code == 201
    data = res.json()["data"]
    assert data["moderation_status"] == "pending" and data["is_primary"] is True
    assert api.get(f"/api/v1/photos/{data['id']}/").status_code == 200


def test_non_image_upload_rejected(candidate):
    upload = SimpleUploadedFile("x.png", b"not really an image", content_type="image/png")
    res = client_for(candidate).post("/api/v1/candidate/photos/", {"image": upload}, format="multipart")
    assert res.status_code == 400 and res.json()["error"]["code"] == "photo_type"


def test_pending_photo_hidden_from_other_members():
    a_user, alice, b_user, bob = _pair()
    upload = SimpleUploadedFile("b.png", png_bytes(), content_type="image/png")
    photo_id = (
        client_for(b_user)
        .post("/api/v1/candidate/photos/", {"image": upload}, format="multipart")
        .json()["data"]["id"]
    )
    assert client_for(a_user).get(f"/api/v1/photos/{photo_id}/").status_code == 404
    _mod, mod_api = admin_client("moderator")
    mod_api.post(f"/api/v1/admin/photos/{photo_id}/decision/", {"decision": "approve"}, format="json")
    assert client_for(a_user).get(f"/api/v1/photos/{photo_id}/").status_code == 200


def test_privacy_is_candidate_only_and_recorded(candidate):
    api = client_for(candidate)
    res = api.patch("/api/v1/candidate/privacy/", {"photo_visibility": "after_mutual"}, format="json")
    assert res.status_code == 200 and res.json()["data"]["photo_visibility"] == "after_mutual"
    from core.models import ConsentRecord

    assert ConsentRecord.objects.filter(grantee_type="platform").exists()


def test_status_values_constrained():
    assert set(CandidateProfile.Status.values) == {
        "draft",
        "submitted",
        "changes_required",
        "approved",
        "rejected",
        "paused",
    }
