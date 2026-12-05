"""Backend audit (PRD §6, §14): periodic access review of privileged accounts and duplicate
profile hints for reviewers. Synthetic data only."""

from datetime import timedelta

import pytest
from django.utils import timezone

from authentication.models import User, UserRole
from candidates.duplicates import normalise
from candidates.models import CandidateProfile
from core.models import AuditLog

from .conftest import admin_client, client_for, make_user
from .phase3_helpers import make_candidate

pytestmark = pytest.mark.django_db
A = "/api/v1/admin/"


def test_access_review_lists_privileged_accounts_with_flags_and_no_contact_details():
    _sa, super_admin = admin_client("super_admin")
    finance = make_user("finance_admin")  # never signed in, no authenticator
    User.objects.filter(pk=finance.pk).update(last_login=timezone.now() - timedelta(days=200))
    member = make_user("candidate")
    res = super_admin.get(f"{A}access-review/")
    assert res.status_code == 200
    data = res.json()["data"]
    by_id = {row["id"]: row for row in data["accounts"]}
    assert str(member.pk) not in by_id
    row = by_id[str(finance.pk)]
    assert [r["code"] for r in row["roles"]] == ["finance_admin"]
    assert set(row["flags"]) >= {"no_mfa", "inactive"}
    text = str(data)
    assert finance.phone not in text and finance.email not in text
    assert data["flagged"] >= 1

    # Revoked roles are not listed; suspended accounts that still hold a role are flagged.
    UserRole.objects.filter(user=finance).update(revoked_at=timezone.now())
    moderator = make_user("moderator")
    User.objects.filter(pk=moderator.pk).update(status="suspended")
    rows = {r["id"]: r for r in super_admin.get(f"{A}access-review/").json()["data"]["accounts"]}
    assert str(finance.pk) not in rows
    assert "account_not_active" in rows[str(moderator.pk)]["flags"]


def test_recording_a_review_is_audited_and_changes_no_access():
    sa_user, super_admin = admin_client("super_admin")
    moderator = make_user("moderator")
    res = super_admin.post(f"{A}access-review/", {"note": "Quarterly review"}, format="json")
    assert res.status_code == 201
    log = AuditLog.objects.get(action="admin.access_review.completed", actor=sa_user)
    assert log.reason_text == "Quarterly review" and log.after["accounts"] >= 2
    assert UserRole.objects.filter(user=moderator, revoked_at__isnull=True).exists()


def test_access_review_requires_roles_manage():
    for role in ("moderator", "support_admin", "finance_admin", "verification_officer"):
        _u, client = admin_client(role)
        assert client.get(f"{A}access-review/").status_code == 403
    assert client_for(make_user("candidate")).get(f"{A}access-review/").status_code == 403


def test_reviewer_sees_possible_duplicates_without_contact_details():
    _u1, original = make_candidate(name="Asha  Menon", approved=True)
    _u2, copy = make_candidate(name="asha menon.", approved=False)
    _u3, other_dob = make_candidate(
        name="Asha Menon", approved=True, dob=original.date_of_birth.replace(year=1990)
    )
    _u4, other_name = make_candidate(name="Devi Synthetic", approved=True)
    CandidateProfile.objects.filter(pk=copy.pk).update(status="submitted")
    _m, mod = admin_client("moderator")
    data = mod.get(f"{A}profiles/{copy.pk}/").json()["data"]
    dupes = data["possible_duplicates"]
    assert [d["profile_code"] for d in dupes] == [original.profile_code]
    assert set(dupes[0]["matched_on"]) >= {"date_of_birth", "gender", "full_name", "display_name", "city"}
    assert other_dob.profile_code not in str(dupes) and other_name.profile_code not in str(dupes)
    assert set(dupes[0]) == {"profile_id", "profile_code", "status", "account_status", "matched_on"}


def test_name_normalisation():
    assert normalise("  ASHA   Menon. ") == normalise("asha-menon") == "asha menon"
    assert normalise(None) == ""
