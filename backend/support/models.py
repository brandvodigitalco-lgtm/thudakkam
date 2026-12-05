"""Support cases (Phase 5). Members open a case; support admins assign, answer and resolve it.
Internal notes are stored as messages with `is_internal=True` and are never returned to members."""

from django.conf import settings
from django.db import models

from core.models import BaseModel, ImmutableModel


class SupportCase(BaseModel):
    class Category(models.TextChoices):
        ACCOUNT = "account"
        PROFILE = "profile"
        VERIFICATION = "verification"
        PAYMENTS = "payments"
        SAFETY = "safety"
        TECHNICAL = "technical"
        OTHER = "other"

    class Status(models.TextChoices):
        OPEN = "open"
        IN_PROGRESS = "in_progress"
        WAITING_ON_USER = "waiting_on_user"
        RESOLVED = "resolved"
        CLOSED = "closed"

    class Priority(models.TextChoices):
        LOW = "low"
        NORMAL = "normal"
        HIGH = "high"
        URGENT = "urgent"

    OPEN_STATUSES = ("open", "in_progress", "waiting_on_user")

    requester = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.PROTECT, related_name="support_cases"
    )
    category = models.CharField(max_length=20, choices=Category.choices)
    subject = models.CharField(max_length=150)
    description = models.CharField(max_length=4000)
    # Optional reference the member gives (e.g. a profile code or order number).
    reference = models.CharField(max_length=100, blank=True)
    status = models.CharField(max_length=16, choices=Status.choices, default=Status.OPEN, db_index=True)
    priority = models.CharField(
        max_length=10, choices=Priority.choices, default=Priority.NORMAL, db_index=True
    )
    assigned_to = models.ForeignKey(
        settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.PROTECT, related_name="+"
    )
    resolved_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        db_table = "support_cases"
        indexes = [models.Index(fields=["status", "priority", "created_at"])]


class SupportMessage(ImmutableModel):
    case = models.ForeignKey(SupportCase, on_delete=models.CASCADE, related_name="messages")
    author = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT, related_name="+")
    from_staff = models.BooleanField(default=False)
    is_internal = models.BooleanField(default=False)
    body = models.CharField(max_length=4000)

    class Meta:
        db_table = "support_messages"
        indexes = [models.Index(fields=["case", "created_at"])]
