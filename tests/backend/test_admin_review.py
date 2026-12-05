"""Phase 5 — candidate profile approval and identity verification management."""

import logging
from datetime import timedelta

import pytest
from django.core.files.uploadedfile import SimpleUploadedFile
from django.utils import timezone

from candidates.models import CandidateProfile, ProfileReview
from core import platform_settings as ps
from core.models import AuditLog
from notifications.models import Notification
from verification import services as vs
from verification.models import VerificationCase, VerificationDocument

from .conftest import admin_client, client_for, make_user
from .phase3_helpers import make_candidate, make_guardian, png_bytes
from .phase4_helpers import make_broker

pytestmark = pytest.mark.django_db
A = "/api/v1/admin/"


def submitted(**kw):
    user, profile = make_candidate(approved=False, **kw)
    assert client_for(user).post("/api/v1/candidate/profile/submit/").status_code == 200
    profile.refresh_from_db()
    return user, profile


# ------------------------------------------------------------------ profile approval


def test_queue_detail_and_approval_records_reviewer_and_notifies():
    user, profile = submitted()
    _v, reviewer = admin_client("verification_officer")
    rows = reviewer.get(A + "profiles/").json()["data"]
    assert [r["id"] for r in rows] == [str(profile.pk)]
    detail = reviewer.get(f"{A}profiles/{profile.pk}/").json()["data"]
    assert detail["status"] == "submitted" and detail["identity_verification"]["status"] == "not_started"
    assert "phone" not in detail and "email" not in detail
    res = reviewer.post(
        f"{A}profiles/{profile.pk}/decision/",
        {"decision": "approve", "version": detail["version"]},
        format="json",
    )
    assert res.status_code == 200 and res.json()["data"]["status"] == "approved"
    review = ProfileReview.objects.get(profile=profile)
    assert review.decision == "approve" and review.profile_version == detail["version"]
    assert AuditLog.objects.filter(action="profile.approve", target_id=str(profile.pk)).exists()
    assert Notification.objects.filter(user=user, title_key="profile.approve.title").exists()
    # Approval does not verify identity: the statuses stay distinct.
    assert vs.status_for(user)["verified"] is False


def test_correction_request_needs_reason_and_candidate_sees_it():
    user, profile = submitted()
    _m, mod = admin_client("moderator")
    url = f"{A}profiles/{profile.pk}/decision/"
    res = mod.post(url, {"decision": "request_changes", "reason": "  "}, format="json")
    assert res.status_code == 400 and res.json()["error"]["code"] == "reason_required"
    assert mod.post(url, {"decision": "reject"}, format="json").json()["error"]["code"] == "reason_required"
    res = mod.post(
        url, {"decision": "request_changes", "reason": "Add your education details."}, format="json"
    )
    assert res.status_code == 200
    mine = client_for(user).get("/api/v1/candidate/profile/").json()["data"]
    assert (
        mine["status"] == "changes_required" and mine["status_reason_text"] == "Add your education details."
    )
    # Resubmitting puts it back in the queue.
    assert client_for(user).post("/api/v1/candidate/profile/submit/").status_code == 200


def test_conflicting_and_duplicate_decisions_are_refused():
    _u, profile = submitted()
    _a, first = admin_client("moderator")
    _b, second = admin_client("verification_officer")
    version = first.get(f"{A}profiles/{profile.pk}/").json()["data"]["version"]
    url = f"{A}profiles/{profile.pk}/decision/"
    assert first.post(url, {"decision": "approve", "version": version}, format="json").status_code == 200
    res = second.post(url, {"decision": "reject", "reason": "x", "version": version}, format="json")
    assert res.status_code == 409 and res.json()["error"]["code"] == "invalid_state"
    assert ProfileReview.objects.filter(profile=profile).count() == 1


def test_stale_version_refused():
    user, profile = submitted()
    _m, mod = admin_client("moderator")
    res = mod.post(
        f"{A}profiles/{profile.pk}/decision/",
        {"decision": "approve", "version": profile.version - 1},
        format="json",
    )
    assert res.status_code == 409 and res.json()["error"]["code"] == "version_conflict"


def test_admin_cannot_review_own_profile():
    reviewer, profile = submitted(extra_roles=("moderator",))
    from .conftest import client_for as cf

    client = cf(reviewer, amr=("pwd", "otp", "mfa", "totp"))
    res = client.post(f"{A}profiles/{profile.pk}/decision/", {"decision": "approve"}, format="json")
    assert res.status_code == 403 and res.json()["error"]["code"] == "self_action_forbidden"


def test_unapproved_profiles_never_appear_in_discovery():
    _a, viewer = make_candidate(gender="woman", seeking=["man"])
    _b, pending = submitted(gender="man", seeking=["woman"], name="Pending Man")
    _c, approved = make_candidate(gender="man", seeking=["woman"], name="Approved Man")
    ids = {r["id"] for r in client_for(viewer.owner_user).get("/api/v1/candidate/search/").json()["data"]}
    assert str(approved.pk) in ids and str(pending.pk) not in ids


def test_profile_review_permissions():
    _u, profile = submitted()
    for role in ("support_admin", "finance_admin"):
        _x, client = admin_client(role)
        assert client.get(A + "profiles/").status_code == 403
        assert (
            client.post(
                f"{A}profiles/{profile.pk}/decision/", {"decision": "approve"}, format="json"
            ).status_code
            == 403
        )
    for user in (make_user("candidate"), make_guardian(), make_broker()):
        assert client_for(user).get(A + "profiles/").status_code == 403


# ------------------------------------------------------------------ identity verification


def upload(user, doc_type="passport", back=True):
    data = {"document_type": doc_type, "front": SimpleUploadedFile("f.png", png_bytes(), "image/png")}
    if back:
        data["back"] = SimpleUploadedFile("b.png", png_bytes(color=(9, 9, 9)), "image/png")
    return client_for(user).post("/api/v1/candidate/verification/", data, format="multipart")


def test_candidate_submits_documents_encrypted_in_private_storage():
    user, _p = make_candidate()
    assert client_for(user).get("/api/v1/candidate/verification/").json()["data"]["status"] == "not_started"
    res = upload(user)
    assert res.status_code == 201 and res.json()["data"]["status"] == "pending"
    doc = VerificationDocument.objects.get(side="front")
    with doc.file.open("rb") as fh:
        stored = fh.read()
    assert not stored.startswith(b"\x89PNG")  # ciphertext, not the image
    assert doc.file.name.startswith("identity/") and "passport" not in doc.file.name
    # One pending case at a time.
    assert upload(user).status_code == 409


def test_responses_never_expose_storage_paths_or_hashes():
    """SEC-09.04: no API response carries the storage key, the file hash or the file itself."""
    user, _p = make_candidate()
    upload(user)
    case = VerificationCase.objects.get(user=user)
    secrets = [d.file.name for d in case.documents.all()] + [d.sha256 for d in case.documents.all()]
    _o, officer = admin_client("verification_officer")
    officer.post(f"{A}verification/{case.pk}/assign/", {}, format="json")
    bodies = [
        client_for(user).get("/api/v1/candidate/verification/").content.decode(),
        officer.get(f"{A}verification/").content.decode(),
        officer.get(f"{A}verification/{case.pk}/").content.decode(),
    ]
    for body in bodies:
        assert "identity/" not in body
        for secret in secrets:
            assert secret not in body


def test_document_type_and_file_validation():
    user, _p = make_candidate()
    res = upload(user, doc_type="aadhaar_masked")  # not enabled by default (D-4)
    assert res.json()["error"]["code"] == "document_type_not_accepted"
    bad = {"document_type": "passport", "front": SimpleUploadedFile("x.png", b"not an image", "image/png")}
    res = client_for(user).post("/api/v1/candidate/verification/", bad, format="multipart")
    assert res.json()["error"]["code"] == "document_type_invalid"


def test_guardians_and_brokers_cannot_submit_or_read_verification():
    for user in (make_guardian(), make_broker()):
        assert client_for(user).get("/api/v1/candidate/verification/").status_code == 403


def test_only_assigned_reviewer_with_permission_opens_documents():
    user, _p = make_candidate()
    upload(user)
    case = VerificationCase.objects.get(user=user)
    doc = case.documents.get(side="front")
    a_user, a = admin_client("verification_officer")
    _b, b = admin_client("verification_officer")
    _m, mod = admin_client("moderator")
    doc_url = f"{A}verification/{case.pk}/documents/{doc.pk}/"
    # Unassigned: nobody opens documents; details list none.
    assert a.get(doc_url).json()["error"]["code"] == "not_assigned"
    assert a.get(f"{A}verification/{case.pk}/").json()["data"]["documents"] == []
    assert a.post(f"{A}verification/{case.pk}/assign/", {}, format="json").status_code == 200
    assert (
        b.post(f"{A}verification/{case.pk}/assign/", {}, format="json").json()["error"]["code"]
        == "already_assigned"
    )
    assert b.get(doc_url).status_code == 403
    assert mod.get(doc_url).status_code == 403  # no verification permissions at all
    res = a.get(doc_url)
    assert res.status_code == 200 and res["Cache-Control"] == "private, no-store"
    assert res.content.startswith(b"\x89PNG")
    assert AuditLog.objects.filter(action="verification.document_viewed", actor=a_user).count() == 1
    detail = a.get(f"{A}verification/{case.pk}/").json()["data"]
    assert len(detail["documents"]) == 2 and "url" not in str(detail["documents"]).lower().replace(
        "content_type", ""
    )


def test_decisions_require_assignment_and_reason_and_notify(caplog):
    user, _p = make_candidate()
    upload(user)
    case = VerificationCase.objects.get(user=user)
    _a, a = admin_client("verification_officer")
    url = f"{A}verification/{case.pk}/decision/"
    assert a.post(url, {"decision": "approve"}, format="json").json()["error"]["code"] == "not_assigned"
    a.post(f"{A}verification/{case.pk}/assign/", {}, format="json")
    res = a.post(url, {"decision": "request_resubmission", "reason": ""}, format="json")
    assert res.json()["error"]["code"] == "reason_required"
    with caplog.at_level(logging.DEBUG):
        res = a.post(
            url, {"decision": "request_resubmission", "reason": "The photo is blurred."}, format="json"
        )
    assert res.status_code == 200
    status = client_for(user).get("/api/v1/candidate/verification/").json()["data"]
    assert (
        status["status"] == "resubmission_required" and status["latest"]["reason"] == "The photo is blurred."
    )
    assert status["can_submit"] is True and "decided_by" not in status["latest"]
    assert Notification.objects.filter(
        user=user, title_key="verification.request_resubmission.title"
    ).exists()
    assert a.post(url, {"decision": "approve"}, format="json").status_code == 409  # already decided
    # Documents of a decided case can no longer be opened.
    doc = case.documents.first()
    assert (
        a.get(f"{A}verification/{case.pk}/documents/{doc.pk}/").json()["error"]["code"]
        == "documents_unavailable"
    )
    assert "PNG" not in caplog.text


def test_approval_makes_user_verified_and_blocks_new_submissions():
    user, profile = make_candidate()
    upload(user, back=False)
    case = VerificationCase.objects.get(user=user)
    _a, a = admin_client("verification_officer")
    a.post(f"{A}verification/{case.pk}/assign/", {}, format="json")
    assert (
        a.post(f"{A}verification/{case.pk}/decision/", {"decision": "approve"}, format="json").status_code
        == 200
    )
    data = client_for(user).get("/api/v1/candidate/verification/").json()["data"]
    assert data["status"] == "verified" and data["can_submit"] is False
    assert upload(user).json()["error"]["code"] == "already_verified"
    # Profile approval status is untouched by identity verification.
    profile.refresh_from_db()
    assert profile.status == CandidateProfile.Status.APPROVED


def test_reviewer_cannot_review_own_case_and_queue_filters():
    officer, _p = make_candidate(extra_roles=("verification_officer",))
    upload(officer)
    case = VerificationCase.objects.get(user=officer)
    client = client_for(officer, amr=("pwd", "otp", "mfa", "totp"))
    res = client.post(f"{A}verification/{case.pk}/assign/", {}, format="json")
    assert res.json()["error"]["code"] == "self_action_forbidden"
    _a, a = admin_client("verification_officer")
    assert len(a.get(A + "verification/?assigned=unassigned").json()["data"]) == 1
    assert a.get(A + "verification/?assigned=me").json()["data"] == []


def test_withdraw_deletes_files_and_daily_limit():
    user, _p = make_candidate()
    upload(user)
    case = VerificationCase.objects.get(user=user)
    res = client_for(user).post(f"/api/v1/candidate/verification/{case.pk}/withdraw/")
    assert res.status_code == 200
    case.refresh_from_db()
    assert case.status == "withdrawn" and case.documents_purged_at is not None
    ps.set_value("verification.submissions_per_day", 1)
    assert upload(user).status_code == 429


def test_retention_purge_disabled_by_default_then_purges_when_set():
    user, _p = make_candidate()
    upload(user)
    case = VerificationCase.objects.get(user=user)
    case.status, case.decided_at = "rejected", timezone.now() - timedelta(days=40)
    case.save()
    assert vs.purge_decided_documents() == 0
    ps.set_value("verification.purge_documents_after_days", 30)
    assert vs.purge_decided_documents() == 1
    case.refresh_from_db()
    assert case.documents_purged_at is not None


def test_verification_admin_permissions():
    for role in ("moderator", "support_admin", "finance_admin"):
        _x, client = admin_client(role)
        assert client.get(A + "verification/").status_code == 403
    assert client_for(make_user("candidate")).get(A + "verification/").status_code == 403
