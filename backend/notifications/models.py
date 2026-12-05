"""In-app notifications, channel preferences and delivery attempts (DATABASE_SCHEMA.md §3.10).
Device push tokens live in authentication.DeviceToken."""

from django.conf import settings
from django.db import models
from django.db.models import Q

from core.models import BaseModel


class Notification(BaseModel):
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="notifications")
    type = models.CharField(max_length=60)
    # Derived from `type` (notifications.categories); stored for filtering and preferences.
    category = models.CharField(max_length=20, default="account", db_index=True)
    title_key = models.CharField(max_length=120)
    body_key = models.CharField(max_length=120)
    params = models.JSONField(default=dict, blank=True)
    data = models.JSONField(default=dict, blank=True, help_text="Deep-link payload")
    channels_sent = models.JSONField(default=list, blank=True)
    # Channels that failed after the last attempt (Phase 5). Error codes only, never content.
    failed_channels = models.JSONField(default=list, blank=True)
    last_error_code = models.CharField(max_length=60, blank=True)
    read_at = models.DateTimeField(null=True, blank=True)
    # Phase 7. A retried event with the same key never creates a second notification.
    dedupe_key = models.CharField(max_length=120, null=True, blank=True)  # noqa: DJ001 - NULL = no key
    # False when the member switched off in-app for an optional category: the record still
    # exists to track email/SMS/push delivery, but it is not listed in the notification centre.
    show_in_app = models.BooleanField(default=True)

    class Meta:
        db_table = "notifications"
        indexes = [
            models.Index(fields=["user", "read_at", "-created_at"]),
            models.Index(fields=["user", "show_in_app", "-created_at"], name="notif_inbox_idx"),
        ]
        constraints = [
            models.UniqueConstraint(
                fields=["user", "dedupe_key"],
                condition=Q(dedupe_key__isnull=False),
                name="uniq_notification_dedupe",
            )
        ]


class NotificationPreference(BaseModel):
    user = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="notification_preferences"
    )
    # A category from notifications.categories (Phase 7; was a single type before).
    category = models.CharField(max_length=20)
    push = models.BooleanField(default=True)
    email = models.BooleanField(default=True)
    sms = models.BooleanField(default=False)
    in_app = models.BooleanField(default=True)

    class Meta:
        db_table = "notification_preferences"
        constraints = [models.UniqueConstraint(fields=["user", "category"], name="uniq_notification_pref")]


class DeliveryAttempt(BaseModel):
    """One delivery of a notification through one channel (Phase 7).

    Statuses are honest about what is known:
    * ``sending``  – handed to the provider; outcome not yet recorded (a crash leaves it here and it
      is never re-sent automatically, so a member never gets the same message twice);
    * ``sent``     – the provider accepted it. This is NOT proof of delivery;
    * ``delivered``– the provider confirmed delivery (only providers with delivery callbacks);
    * ``simulated``– a development provider (console, no-op, local email backend) handled it:
      nothing left the system;
    * ``skipped``  – not attempted (channel off, no address or device); ``error_code`` says why;
    * ``failed``   – the provider refused or errored; ``error_code`` holds the exception class only.
    """

    class Status(models.TextChoices):
        SENDING = "sending"
        SENT = "sent"
        DELIVERED = "delivered"
        SIMULATED = "simulated"
        SKIPPED = "skipped"
        FAILED = "failed"

    DONE = ("sending", "sent", "delivered", "simulated")

    notification = models.ForeignKey(Notification, on_delete=models.CASCADE, related_name="attempts")
    channel = models.CharField(max_length=10)
    provider = models.CharField(max_length=30, blank=True)
    status = models.CharField(max_length=10, choices=Status.choices, db_index=True)
    error_code = models.CharField(max_length=60, blank=True)
    provider_ref = models.CharField(max_length=100, blank=True)
    attempt = models.PositiveSmallIntegerField(default=1)
    finished_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        db_table = "notification_delivery_attempts"
        indexes = [models.Index(fields=["created_at", "channel", "status"], name="delivery_stats_idx")]
        constraints = [
            # At most one send per notification and channel that did not fail: retries never
            # send a second copy.
            models.UniqueConstraint(
                fields=["notification", "channel"],
                condition=Q(status__in=["sending", "sent", "delivered", "simulated"]),
                name="one_send_per_channel",
            )
        ]


class Announcement(BaseModel):
    """A platform announcement sent by an admin as an in-app notification (Phase 5). Phase 7 adds
    scheduling: a scheduled announcement is published by the `publish_due_announcements` task."""

    class Status(models.TextChoices):
        SCHEDULED = "scheduled"
        PUBLISHED = "published"
        CANCELLED = "cancelled"

    class Audience(models.TextChoices):
        ALL = "all"
        CANDIDATES = "candidates"
        GUARDIANS = "guardians"
        BROKERS = "brokers"

    audience = models.CharField(max_length=12, choices=Audience.choices)
    title_en = models.CharField(max_length=120)
    title_ml = models.CharField(max_length=120)
    body_en = models.CharField(max_length=1000)
    body_ml = models.CharField(max_length=1000)
    created_by = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT, related_name="+")
    recipients = models.PositiveIntegerField(default=0)
    status = models.CharField(max_length=10, choices=Status.choices, default=Status.PUBLISHED)
    publish_at = models.DateTimeField(null=True, blank=True)
    published_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        db_table = "announcements"
        indexes = [models.Index(fields=["status", "publish_at"], name="announcement_due_idx")]
