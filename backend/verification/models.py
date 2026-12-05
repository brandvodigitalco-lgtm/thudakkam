"""Identity verification (Phase 5): manual review of identity documents by verification admins.

* No automated or third-party verification provider is integrated (D-4 is open). Decisions are
  made by people; nothing is described as "automatically verified".
* Identity verification is separate from profile approval: a profile can be approved without
  being identity-verified and the other way round.
* Document files are encrypted by the application (Fernet, FIELD_ENCRYPTION_KEY) before they are
  written to the private `identity_documents` storage. Storage keys are opaque. No document
  number or text from the document is stored.
"""

from django.conf import settings
from django.db import models

from core.models import BaseModel
from verification.storage import identity_storage

# Known document types. Which of them candidates may use is the admin setting
# `verification.document_types` (provisional, D-4).
DOCUMENT_TYPES = ("passport", "driving_licence", "voter_id", "pan_card", "aadhaar_masked")


class VerificationCase(BaseModel):
    class Status(models.TextChoices):
        PENDING = "pending"
        APPROVED = "approved"
        REJECTED = "rejected"
        RESUBMISSION_REQUIRED = "resubmission_required"
        WITHDRAWN = "withdrawn"

    user = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.PROTECT, related_name="verification_cases"
    )
    document_type = models.CharField(max_length=30)
    status = models.CharField(max_length=24, choices=Status.choices, default=Status.PENDING, db_index=True)
    submitted_at = models.DateTimeField()
    # A pending case is opened only by the reviewer it is assigned to.
    assigned_to = models.ForeignKey(
        settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.PROTECT, related_name="+"
    )
    assigned_at = models.DateTimeField(null=True, blank=True)
    decided_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.PROTECT, related_name="+"
    )
    decided_at = models.DateTimeField(null=True, blank=True)
    # Shown to the candidate. Reviewers are told never to copy document details into it.
    decision_reason = models.CharField(max_length=500, blank=True)
    documents_purged_at = models.DateTimeField(null=True, blank=True)
    version = models.PositiveIntegerField(default=1)

    class Meta:
        db_table = "verification_cases"
        indexes = [models.Index(fields=["status", "submitted_at"])]
        constraints = [
            models.UniqueConstraint(
                fields=["user"],
                condition=models.Q(status="pending"),
                name="uniq_pending_verification_per_user",
            )
        ]


def document_upload_path(instance, filename):  # noqa: ARG001 - opaque key, original name unused
    return f"identity/{instance.case_id.hex}/{instance.id.hex}.bin"


class VerificationDocument(BaseModel):
    class Side(models.TextChoices):
        FRONT = "front"
        BACK = "back"

    case = models.ForeignKey(VerificationCase, on_delete=models.CASCADE, related_name="documents")
    side = models.CharField(max_length=10, choices=Side.choices)
    # Encrypted bytes; see verification.services.
    file = models.FileField(upload_to=document_upload_path, max_length=200, storage=identity_storage)
    content_type = models.CharField(max_length=40)
    size_bytes = models.PositiveIntegerField()
    sha256 = models.CharField(max_length=64)

    class Meta:
        db_table = "verification_documents"
        constraints = [models.UniqueConstraint(fields=["case", "side"], name="uniq_document_side")]
