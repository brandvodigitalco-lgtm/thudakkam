"""Phase 8 — performance regressions and the discovery pre-filter.

* The member lists (search, interests, connections, conversations, shortlist, recently viewed,
  notifications)
  must run a fixed number of queries whatever the page holds (they used to run several queries
  per row).
* The SQL pre-filter added to discovery must never change who is eligible: on a seeded random
  population, search returns exactly the profiles `is_eligible` accepts.
Synthetic data only."""

import random
from datetime import date

import pytest
from django.db import connection
from django.test.utils import CaptureQueriesContext

from candidates.models import CandidateProfile
from core.models import Country, Religion
from matchmaking.eligibility import eligible_profiles_for, is_eligible
from notifications.services import notify

from .conftest import client_for
from .phase3_helpers import india, make_candidate

pytestmark = pytest.mark.django_db
C = "/api/v1/candidate/"
LISTS = [
    C + "search/",
    C + "interests/",
    C + "interests/?box=received",
    C + "connections/",
    C + "conversations/",
    C + "shortlist/",
    C + "recently-viewed/",
    "/api/v1/notifications/",
]


def _queries(client, url) -> int:
    client.get(url)  # warm-up: platform settings are cached after their first read
    with CaptureQueriesContext(connection) as ctx:
        res = client.get(url)
    assert res.status_code == 200, (url, res.status_code)
    return len(ctx.captured_queries)


def _add_men(me, me_client, count, start):
    for i in range(start, start + count):
        user, other = make_candidate(gender="man", seeking=["woman"], name=f"Perf Man{i}")
        interest = client_for(user).post(C + "interests/", {"profile_id": str(me.pk)}, format="json")
        assert interest.status_code == 201
        if i % 2 == 0:
            iid = interest.json()["data"]["id"]
            assert me_client.post(f"{C}interests/{iid}/accept/").status_code == 200
        me_client.post(C + "shortlist/", {"profile_id": str(other.pk)}, format="json")
        assert me_client.get(f"{C}profiles/{other.pk}/").status_code == 200
        notify(
            me.owner_user,
            "interest.received",
            "interest.received.title",
            "interest.received.body",
            params={"name": "Synthetic"},
        )
    for conv in me_client.get(C + "conversations/").json()["data"]:
        me_client.post(f"{C}conversations/{conv['id']}/messages/", {"body": "hello"}, format="json")


def test_member_lists_run_a_fixed_number_of_queries():
    user, me = make_candidate(gender="woman", seeking=["man"], name="Perf Woman")
    api = client_for(user)
    _add_men(me, api, 2, 0)
    small = {url: _queries(api, url) for url in LISTS}
    _add_men(me, api, 6, 2)
    large = {url: _queries(api, url) for url in LISTS}
    rows = api.get(C + "search/").json()["meta"]["total"]
    assert rows >= 8
    assert large == small, {u: (small[u], large[u]) for u in LISTS if small[u] != large[u]}


def test_list_cards_match_the_single_profile_card():
    """Batch-loaded cards carry exactly what the one-profile endpoint shows (plus, on the profile
    page only, the compatibility explanation)."""
    user, me = make_candidate(gender="woman", seeking=["man"], name="Card Woman")
    api = client_for(user)
    _add_men(me, api, 3, 0)
    for card in api.get(C + "search/").json()["data"]:
        single = api.get(f"{C}profiles/{card['id']}/").json()["data"]
        # The profile page adds the compatibility explanation; everything else is identical.
        assert set(single.pop("compatibility")) == {"criteria", "matched", "considered"}
        assert card == single


# ------------------------------------------------------------------ discovery pre-filter


@pytest.fixture
def references():
    return {
        "countries": [india()]
        + [
            Country.objects.get_or_create(iso2=c, defaults={"name_en": f"Synthetic {c}"})[0]
            for c in ("AE", "GB")
        ],
        "religions": [Religion.objects.create(code=f"p8-rel-{i}", name_en=f"Rel {i}") for i in range(2)],
    }


def _random_population(rng, refs, n=28):
    profiles = []
    for i in range(n):
        gender = rng.choice(["woman", "man"])
        _u, p = make_candidate(
            gender=gender,
            seeking=rng.choice([["man"], ["woman"], ["man", "woman"]]),
            name=f"Rand{i} Test",
            dob=date(rng.randint(1982, 2004), rng.randint(1, 12), rng.randint(1, 28)),
            marital_status=rng.choice(["never_married", "divorced", "widowed"]),
            current_country=rng.choice(refs["countries"]),
            height_cm=rng.choice([None, 150, 160, 170, 180]),
            religion=rng.choice([None, *refs["religions"]]),
        )
        prefs = p.preferences
        if rng.random() < 0.6:
            prefs.age_min = rng.randint(18, 30)
            prefs.age_max = prefs.age_min + rng.randint(0, 15)
        if rng.random() < 0.4:
            prefs.marital_statuses = rng.sample(["never_married", "divorced", "widowed"], rng.randint(1, 2))
        if rng.random() < 0.4:
            prefs.height_min_cm, prefs.height_max_cm = 155, 175
        must = []
        if rng.random() < 0.5:
            must.append("height")
        if rng.random() < 0.5:
            must.append("religions")
        prefs.must_have = must
        prefs.include_unspecified = {"height": rng.random() < 0.5, "religions": rng.random() < 0.5}
        prefs.save()
        if rng.random() < 0.4:
            prefs.countries.set(rng.sample(refs["countries"], rng.randint(1, 2)))
        if rng.random() < 0.5:
            prefs.religions.set(rng.sample(refs["religions"], 1))
        profiles.append(p)
    return profiles


@pytest.mark.parametrize("seed", [8, 81, 812])
def test_search_prefilter_never_changes_who_is_eligible(references, seed):
    rng = random.Random(seed)  # noqa: S311 - reproducible synthetic data, not security
    population = _random_population(rng, references)
    checked = matches = 0
    for viewer in population:
        viewer = CandidateProfile.objects.get(pk=viewer.pk)
        found = {p.pk for p in eligible_profiles_for(viewer)}
        expected = {
            t.pk
            for t in population
            if t.pk != viewer.pk and is_eligible(viewer, CandidateProfile.objects.get(pk=t.pk))
        }
        assert found == expected, (seed, viewer.display_name)
        checked += 1
        matches += len(found)
    assert checked == len(population) and matches > 0  # the population is not trivially empty
