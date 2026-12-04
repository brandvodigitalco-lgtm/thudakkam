"""In-app notifications and channel preferences (DATABASE_SCHEMA.md §3.10).
Device push tokens live in authentication.DeviceToken."""

from django.conf import settings
from django.db import models

from core.models import BaseModel


class Notification(BaseModel):
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="notifications")
    type = models.CharField(max_length=60)
    title_key = models.CharField(max_length=120)
    body_key = models.CharField(max_length=120)
    params = models.JSONField(default=dict, blank=True)
    data = models.JSONField(default=dict, blank=True, help_text="Deep-link payload")
    channels_sent = models.JSONField(default=list, blank=True)
    read_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        db_table = "notifications"
        indexes = [models.Index(fields=["user", "read_at", "-created_at"])]


class NotificationPreference(BaseModel):
    user = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="notification_preferences"
    )
    type = models.CharField(max_length=60)
    push = models.BooleanField(default=True)
    email = models.BooleanField(default=True)
    sms = models.BooleanField(default=False)
    in_app = models.BooleanField(default=True)

    class Meta:
        db_table = "notification_preferences"
        constraints = [models.UniqueConstraint(fields=["user", "type"], name="uniq_notification_pref")]
