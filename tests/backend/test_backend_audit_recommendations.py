"""Backend audit (PRD §12, D-10): recommendations rank only mutually eligible profiles, exclude
existing relationships, explain themselves without a score, and follow admin ranking settings.
Synthetic data only."""

from datetime import timedelta

import pytest
from django.utils import timezone

from authentication.models import User
from candidates.models import CandidateProfile
from core import platform_settings as ps
from matchmaking import services as mm
from matchmaking.models import Shortlist
from verification.models import VerificationCase

from .conftest import client_for, make_user
from .phase3_helpers import make_candidate

pytestmark = pytest.mark.django_db
URL = "/api/v1/candidate/recommendations/"


def _man(name, completeness=80):
    user, profile = make_candidate(name=name, gender="man", seeking=("woman",))
    CandidateProfile.objects.filter(pk=profile.pk).update(completeness_pct=completeness)
    profile.refresh_from_db()
    return user, profile


def _viewer():
    user, profile = make_candidate(name="Asha Synthetic", gender="woman", seeking=("man",))
    return user, profile


def _ids(client):
    res = client.get(URL)
    assert res.status_code == 200, res.json()
    return [row["id"] for row in res.json()["data"]]


def _set(key, value):
    ps.set_value(key, value)


def test_only_eligible_complete_profiles_without_existing_relationships():
    asha_user, asha = _viewer()
    _a, ravi = _man("Ravi Synthetic")
    _b, kiran = _man("Kiran Synthetic")
    _c, low = _man("Low Synthetic", completeness=30)
    _d, shortlisted = _man("Shan Synthetic")
    _e, interested = _man("Ishan Synthetic")
    _f, blocker = _man("Bala Synthetic")
    _w, other_woman = make_candidate(name="Devi Synthetic", gender="woman", seeking=("man",))
    CandidateProfile.objects.filter(pk=other_woman.pk).update(completeness_pct=90)
    Shortlist.objects.create(owner_profile=asha, profile=shortlisted, added_by=asha_user)
    mm.send_interest(interested, asha, actor=interested.owner_user)
    mm.block(blocker, asha, actor=blocker.owner_user)

    ids = _ids(client_for(asha_user))
    assert set(ids) == {str(ravi.pk), str(kiran.pk)}
    for hidden in (low, shortlisted, interested, blocker, other_woman):
        assert str(hidden.pk) not in ids


def test_results_carry_reasons_and_no_score_and_follow_privacy():
    asha_user, asha = _viewer()
    ravi_user, ravi = _man("Ravi Synthetic", completeness=95)
    VerificationCase.objects.create(
        user=ravi_user, document_type="aadhaar", status="approved", submitted_at=timezone.now()
    )
    User.objects.filter(pk=ravi_user.pk).update(last_login=timezone.now())
    data = client_for(asha_user).get(URL).json()["data"]
    row = next(r for r in data if r["id"] == str(ravi.pk))
    assert {"identity_verified", "recently_active", "complete_profile"} <= set(row["reasons"])
    assert "score" not in row and "compatibility" in row
    # The card is the same privacy-filtered card search shows.
    search_row = next(
        r
        for r in client_for(asha_user).get("/api/v1/candidate/search/").json()["data"]
        if r["id"] == str(ravi.pk)
    )
    assert set(row) - {"reasons", "compatibility"} == set(search_row)


def test_ranking_follows_admin_weights_and_daily_count():
    asha_user, _asha = _viewer()
    verified_user, verified = _man("Vinod Synthetic", completeness=60)
    VerificationCase.objects.create(
        user=verified_user, document_type="aadhaar", status="approved", submitted_at=timezone.now()
    )
    _c, complete = _man("Cyril Synthetic", completeness=100)
    client = client_for(asha_user)

    for key in ("weight_preferences", "weight_activity", "weight_photo", "weight_completeness"):
        _set(f"recommendations.{key}", 0)
    _set("recommendations.weight_verified", 100)
    assert _ids(client)[0] == str(verified.pk)

    _set("recommendations.weight_verified", 0)
    _set("recommendations.weight_completeness", 100)
    assert _ids(client)[0] == str(complete.pk)

    _set("recommendations.daily_count", 5)
    for i in range(6):
        _man(f"Extra{i} Synthetic")
    assert len(_ids(client)) == 5


def test_stale_login_is_not_recently_active():
    asha_user, _asha = _viewer()
    ravi_user, ravi = _man("Ravi Synthetic")
    User.objects.filter(pk=ravi_user.pk).update(last_login=timezone.now() - timedelta(days=90))
    row = client_for(asha_user).get(URL).json()["data"][0]
    assert row["id"] == str(ravi.pk) and "recently_active" not in row["reasons"]


def test_unavailable_for_paused_or_unapproved_viewers_and_non_candidates():
    asha_user, asha = _viewer()
    CandidateProfile.objects.filter(pk=asha.pk).update(status="paused")
    res = client_for(asha_user).get(URL)
    assert res.status_code == 409 and res.json()["error"]["code"] == "profile_paused"
    draft_user, _d = make_candidate(name="Draft Synthetic", approved=False)
    assert client_for(draft_user).get(URL).status_code in (403, 409)
    assert client_for(make_user("broker_owner")).get(URL).status_code == 403


def test_recommendations_run_a_fixed_number_of_queries():
    from django.db import connection
    from django.test.utils import CaptureQueriesContext

    asha_user, _asha = _viewer()
    client = client_for(asha_user)

    def count():
        client.get(URL)  # warm-up: settings cache
        with CaptureQueriesContext(connection) as ctx:
            rows = client.get(URL).json()["data"]
        return len(ctx.captured_queries), len(rows)

    for i in range(2):
        _man(f"Small{i} Synthetic")
    small, n_small = count()
    for i in range(6):
        user, _p = _man(f"Large{i} Synthetic")
        VerificationCase.objects.create(
            user=user, document_type="aadhaar", status="approved", submitted_at=timezone.now()
        )
    large, n_large = count()
    assert (n_small, n_large) == (2, 8)
    assert large == small
