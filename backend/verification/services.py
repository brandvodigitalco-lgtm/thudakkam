"""Identity verification workflow (Phase 5). Manual review only — no provider is integrated (D-4).

Candidate: submit one case at a time (document type + front, optional back image).
Verification admin: claim a pending case, open its documents (assigned reviewer only), decide.
Every step is audited; document contents never reach logs, audit entries or notifications.
"""

import hashlib
import io
import logging
import uuid
from datetime import timedelta

from cryptography.fernet import Fernet
from django.conf import settings
from django.core.files.base import ContentFile
from django.db import IntegrityError, transaction
from django.utils import timezone
from django.utils.translation import gettext_lazy as _
from PIL import Image, UnidentifiedImageError

from core import platform_settings as ps
from core.audit import audit
from core.exceptions import AppError, Conflict, Forbidden
from verification.models import DOCUMENT_TYPES, VerificationCase, VerificationDocument

logger = logging.getLogger(__name__)

FORMATS = {"JPEG": ("image/jpeg",), "PNG": ("image/png",), "WEBP": ("image/webp",)}
MAX_PIXELS = 40_000_000
DECISIONS = {
    "approve": VerificationCase.Status.APPROVED,
    "reject": VerificationCase.Status.REJECTED,
    "request_resubmission": VerificationCase.Status.RESUBMISSION_REQUIRED,
}


def _fernet() -> Fernet:
    return Fernet(settings.FIELD_ENCRYPTION_KEY.encode())


# ------------------------------------------------------------------ status


def status_for(user) -> dict:
    """The candidate's verification summary. `verified` is true once any case was approved."""
    cases = VerificationCase.objects.filter(user=user).order_by("-submitted_at")
    latest = cases.first()
    verified = cases.filter(status=VerificationCase.Status.APPROVED).exists()
    if latest is None:
        state = "not_started"
    elif verified:
        state = "verified"
    else:
        state = latest.status
    return {
        "status": state,
        "verified": verified,
        "can_submit": ps.get("verification.enabled")
        and not verified
        and not cases.filter(status=VerificationCase.Status.PENDING).exists(),
        "document_types": ps.get("verification.document_types"),
        "latest": None
        if latest is None
        else {
            "id": str(latest.pk),
            "document_type": latest.document_type,
            "status": latest.status,
            "submitted_at": latest.submitted_at,
            "decided_at": latest.decided_at,
            # The reason is meant for the candidate; the reviewer's identity is not shown.
            "reason": latest.decision_reason,
        },
    }


def is_verified(user) -> bool:
    return VerificationCase.objects.filter(user=user, status=VerificationCase.Status.APPROVED).exists()


# ------------------------------------------------------------------ candidate submission


def _clean_image(upload) -> tuple[bytes, str]:
    max_bytes = ps.get("verification.max_document_mb") * 1024 * 1024
    if upload.size > max_bytes:
        raise AppError(_("The file is too large."), code="document_too_large")
    raw = upload.read()
    try:
        Image.MAX_IMAGE_PIXELS = MAX_PIXELS
        with Image.open(io.BytesIO(raw)) as probe:
            probe.verify()
        image = Image.open(io.BytesIO(raw))
        fmt = image.format
        if fmt not in FORMATS:
            raise AppError(_("Upload a JPEG, PNG or WebP image."), code="document_type_invalid")
        image.load()
    except (UnidentifiedImageError, OSError, Image.DecompressionBombError) as exc:
        raise AppError(_("Upload a JPEG, PNG or WebP image."), code="document_type_invalid") from exc
    if fmt == "JPEG" and image.mode not in ("RGB", "L"):
        image = image.convert("RGB")
    clean = io.BytesIO()
    image.save(clean, format=fmt)  # re-encoded: drops EXIF (location, device) metadata
    return clean.getvalue(), FORMATS[fmt][0]


def submit_case(user, *, document_type: str, front, back=None, request=None) -> VerificationCase:
    if not ps.get("verification.enabled"):
        raise AppError(_("Identity verification is not available right now."), code="verification_disabled")
    if document_type not in ps.get("verification.document_types") or document_type not in DOCUMENT_TYPES:
        raise AppError(_("Choose an accepted document type."), code="document_type_not_accepted")
    if front is None:
        raise AppError(_("Upload the front of the document."), code="document_required")
    if is_verified(user):
        raise Conflict(_("Your identity is already verified."), code="already_verified")
    since = timezone.now() - timedelta(days=1)
    if VerificationCase.objects.filter(user=user, created_at__gte=since).count() >= ps.get(
        "verification.submissions_per_day"
    ):
        raise AppError(
            _("You have reached today's limit. Try again tomorrow."), code="rate_limited", status_code=429
        )
    files = [("front", front)] + ([("back", back)] if back is not None else [])
    cleaned = [(side, *_clean_image(f)) for side, f in files]
    fernet = _fernet()
    try:
        with transaction.atomic():
            case = VerificationCase.objects.create(
                user=user, document_type=document_type, submitted_at=timezone.now()
            )
            for side, data, content_type in cleaned:
                doc = VerificationDocument(
                    id=uuid.uuid4(),
                    case=case,
                    side=side,
                    content_type=content_type,
                    size_bytes=len(data),
                    sha256=hashlib.sha256(data).hexdigest(),
                )
                doc.file.save("document.bin", ContentFile(fernet.encrypt(data)), save=False)
                doc.save()
            audit(
                "verification.submitted",
                actor=user,
                actor_role="candidate",
                target=case,
                after={"document_type": document_type, "files": len(cleaned)},
                request=request,
            )
    except IntegrityError:
        raise Conflict(
            _("You already have a verification request waiting for review."), code="verification_pending"
        ) from None
    return case


def withdraw_case(user, case_id, *, request=None) -> VerificationCase:
    with transaction.atomic():
        case = VerificationCase.objects.select_for_update().filter(pk=case_id, user=user).first()
        if case is None:
            raise AppError(_("Not found."), code="not_found", status_code=404)
        if case.status != VerificationCase.Status.PENDING:
            raise Conflict(_("Only a request waiting for review can be withdrawn."), code="invalid_state")
        case.status = VerificationCase.Status.WITHDRAWN
        case.version += 1
        case.save(update_fields=["status", "version", "updated_at"])
        audit("verification.withdrawn", actor=user, actor_role="candidate", target=case, request=request)
        _delete_files(case)
    return case


# ------------------------------------------------------------------ admin


def _locked(case_id) -> VerificationCase:
    case = VerificationCase.objects.select_for_update().filter(pk=case_id).first()
    if case is None:
        raise AppError(_("Not found."), code="not_found", status_code=404)
    return case


def assign(case_id, *, actor, actor_role: str, release: bool = False, request=None) -> VerificationCase:
    with transaction.atomic():
        case = _locked(case_id)
        if case.status != VerificationCase.Status.PENDING:
            raise Conflict(_("This case has already been decided."), code="invalid_state")
        if case.user_id == actor.pk:
            raise Forbidden(_("You cannot review your own verification."), code="self_action_forbidden")
        is_super = "super_admin" in actor.role_codes
        if release:
            if case.assigned_to_id != actor.pk and not is_super:
                raise Forbidden(_("This case is assigned to another reviewer."), code="not_assigned")
            before, case.assigned_to, case.assigned_at = case.assigned_to_id, None, None
        else:
            if case.assigned_to_id and case.assigned_to_id != actor.pk and not is_super:
                raise Conflict(_("Another reviewer has already taken this case."), code="already_assigned")
            before, case.assigned_to, case.assigned_at = case.assigned_to_id, actor, timezone.now()
        case.save(update_fields=["assigned_to", "assigned_at", "updated_at"])
        audit(
            "verification.released" if release else "verification.assigned",
            actor=actor,
            actor_role=actor_role,
            target=case,
            before={"assigned_to": str(before) if before else None},
            after={"assigned_to": str(case.assigned_to_id) if case.assigned_to_id else None},
            request=request,
        )
    return case


def require_assigned(case: VerificationCase, actor) -> None:
    if case.assigned_to_id != actor.pk:
        raise Forbidden(
            _("Only the reviewer this case is assigned to can open its documents."), code="not_assigned"
        )


def read_document(case: VerificationCase, document_id, *, actor, actor_role: str, request=None):
    """Decrypted bytes for the assigned reviewer. Every opening is audited (no content logged)."""
    require_assigned(case, actor)
    if case.status != VerificationCase.Status.PENDING or case.documents_purged_at:
        raise AppError(
            _("The documents for this case are no longer available."), code="documents_unavailable"
        )
    doc = case.documents.filter(pk=document_id).first()
    if doc is None:
        raise AppError(_("Not found."), code="not_found", status_code=404)
    with doc.file.open("rb") as fh:
        data = _fernet().decrypt(fh.read())
    audit(
        "verification.document_viewed",
        actor=actor,
        actor_role=actor_role,
        target=case,
        after={"document_id": str(doc.pk), "side": doc.side},
        request=request,
    )
    return data, doc.content_type


def decide(
    case_id, *, decision: str, reason: str, actor, actor_role: str, version: int | None = None, request=None
) -> VerificationCase:
    from notifications.services import notify

    if decision not in DECISIONS:
        raise AppError(_("Choose a valid decision."), code="invalid_decision")
    reason = (reason or "").strip()
    if decision != "approve" and not reason:
        raise AppError(_("Give a reason for this decision."), code="reason_required")
    with transaction.atomic():
        case = _locked(case_id)
        if case.status != VerificationCase.Status.PENDING:
            raise Conflict(_("This case has already been decided."), code="invalid_state")
        if version is not None and int(version) != case.version:
            raise Conflict(
                _("This case changed while you were reviewing it. Reload it."), code="version_conflict"
            )
        if case.user_id == actor.pk:
            raise Forbidden(_("You cannot review your own verification."), code="self_action_forbidden")
        require_assigned(case, actor)
        case.status = DECISIONS[decision]
        case.decided_by = actor
        case.decided_at = timezone.now()
        case.decision_reason = reason
        case.version += 1
        case.save()
        audit(
            f"verification.{decision}",
            actor=actor,
            actor_role=actor_role,
            target=case,
            before={"status": "pending"},
            after={"status": case.status},
            reason_text=reason,
            request=request,
        )
        notify(
            case.user,
            "verification",
            f"verification.{decision}.title",
            f"verification.{decision}.body",
            data={"path": "/candidate/verification"},
        )
    return case


# ------------------------------------------------------------------ retention


def _delete_files(case: VerificationCase) -> None:
    docs = list(case.documents.all())
    names = [(d.file.storage, d.file.name) for d in docs]

    def _remove():
        for storage, name in names:
            try:
                storage.delete(name)
            except Exception:  # noqa: BLE001 - never block the workflow on storage cleanup
                logger.warning("identity document delete failed", extra={"case_id": str(case.pk)})

    transaction.on_commit(_remove)
    case.documents_purged_at = timezone.now()
    case.save(update_fields=["documents_purged_at", "updated_at"])


def purge_decided_documents(now=None) -> int:
    """Delete document files of cases decided more than `verification.purge_documents_after_days`
    ago. 0 (the default while retention D-12 is open) keeps them. Returns the number of cases."""
    days = ps.get("verification.purge_documents_after_days")
    if not days:
        return 0
    cutoff = (now or timezone.now()) - timedelta(days=days)
    count = 0
    for case in VerificationCase.objects.filter(
        decided_at__lt=cutoff, documents_purged_at__isnull=True
    ).exclude(status=VerificationCase.Status.PENDING):
        with transaction.atomic():
            _delete_files(case)
            audit("verification.documents_purged", target=case, after={"retention_days": days})
        count += 1
    return count
