"""Creating notifications and applying members' channel preferences (Phase 5, extended Phase 7).

`notify` is the single entry point for every workflow. It:
* stores the in-app record (hidden from the notification centre if the member switched in-app off
  for an optional category);
* ignores a repeated event that carries the same `dedupe_key` (safe for retried workflows);
* queues delivery to the other channels after the transaction commits (Celery).
"""

from __future__ import annotations

import logging

from django.db import IntegrityError, transaction

from notifications import categories as cat
from notifications.models import Notification, NotificationPreference

logger = logging.getLogger("thudakkam.notifications")


def _safe_data(data: dict | None) -> dict:
    """Deep links must stay inside the app: a relative path only, never a URL."""
    data = dict(data or {})
    path = data.get("path")
    if path is not None and (not isinstance(path, str) or not path.startswith("/") or path.startswith("//")):
        data.pop("path")
    return data


def notify(
    user,
    type: str,
    title_key: str,
    body_key: str,
    *,
    params: dict | None = None,
    data: dict | None = None,
    dedupe_key: str | None = None,
):
    category = cat.category_of(type)
    if dedupe_key:
        existing = Notification.objects.filter(user=user, dedupe_key=dedupe_key).first()
        if existing is not None:
            return existing
    fields = {
        "user": user,
        "type": type,
        "category": category,
        "title_key": title_key,
        "body_key": body_key,
        "params": params or {},
        "data": _safe_data(data),
        "dedupe_key": dedupe_key or None,
        "show_in_app": channel_enabled(user, type, "in_app"),
    }
    try:
        with transaction.atomic():
            notification = Notification.objects.create(**fields)
    except IntegrityError:
        # A concurrent retry created it first.
        return Notification.objects.get(user=user, dedupe_key=dedupe_key)

    def _enqueue():
        from notifications.tasks import deliver_notification

        try:
            deliver_notification.delay(str(notification.id))
        except Exception:  # noqa: BLE001 - the in-app notification is stored; delivery is retried
            logger.warning(
                "notification enqueue or delivery failed", extra={"notification_id": str(notification.id)}
            )

    transaction.on_commit(_enqueue)
    return notification


# ------------------------------------------------------------------ channels and preferences


def channel_available(channel: str) -> bool:
    """Whether the platform can use a channel at all (admin switch + configured provider)."""
    from django.conf import settings

    from core import platform_settings as ps

    if channel == "in_app":
        return True
    if channel == "email":
        return bool(ps.get("notifications.email_enabled")) and bool(settings.EMAIL_BACKEND)
    if channel == "sms":
        return bool(ps.get("notifications.sms_enabled")) and bool(settings.SMS_PROVIDER)
    if channel == "push":
        return bool(ps.get("notifications.push_enabled")) and bool(settings.PUSH_PROVIDER)
    return False


def _pref(user, category: str) -> NotificationPreference | None:
    return NotificationPreference.objects.filter(user=user, category=category).first()


def channel_enabled(user, type: str, channel: str) -> bool:
    """The member's choice for the category of `type`; essential categories always keep in-app and
    email. Platform availability is checked separately by the delivery task."""
    category = cat.category_of(type)
    if cat.locked(category, channel):
        return True
    pref = _pref(user, category)
    if pref is None:
        return cat.DEFAULT_CHANNELS.get(channel, False)
    return bool(getattr(pref, channel, False))


def preferences_for(user) -> list[dict]:
    prefs = {p.category: p for p in NotificationPreference.objects.filter(user=user)}
    rows = []
    for code, spec in cat.CATEGORIES.items():
        pref = prefs.get(code)
        channels = {}
        for ch in cat.CHANNELS:
            value = getattr(pref, ch) if pref else cat.DEFAULT_CHANNELS[ch]
            channels[ch] = {
                "enabled": True if cat.locked(code, ch) else bool(value),
                "locked": cat.locked(code, ch),
                "available": channel_available(ch),
            }
        rows.append(
            {
                "category": code,
                "label": str(spec["label"]),
                "essential": spec["essential"],
                "channels": channels,
            }
        )
    return rows


def update_preferences(user, changes: dict[str, dict[str, bool]]) -> list[dict]:
    """`changes` = {category: {channel: bool}}. Locked channels and unknown names are refused by the
    caller's validation; here they are ignored defensively."""
    with transaction.atomic():
        for category, channels in changes.items():
            if category not in cat.CATEGORIES:
                continue
            pref, _created = NotificationPreference.objects.select_for_update().get_or_create(
                user=user, category=category, defaults=dict(cat.DEFAULT_CHANNELS)
            )
            fields = []
            for ch, value in channels.items():
                if ch in cat.CHANNELS and not cat.locked(category, ch):
                    setattr(pref, ch, bool(value))
                    fields.append(ch)
            if fields:
                pref.save(update_fields=[*fields, "updated_at"])
    return preferences_for(user)
