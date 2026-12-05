import logging

from django.db import transaction

from notifications.models import Notification, NotificationPreference

SECURITY_TYPES = {"security", "account"}  # always delivered in-app, cannot be switched off


logger = logging.getLogger("thudakkam.notifications")


def notify(
    user, type: str, title_key: str, body_key: str, *, params: dict | None = None, data: dict | None = None
):
    notification = Notification.objects.create(
        user=user, type=type, title_key=title_key, body_key=body_key, params=params or {}, data=data or {}
    )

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


def channel_enabled(user, type: str, channel: str) -> bool:
    if channel == "in_app":
        return True
    pref = NotificationPreference.objects.filter(user=user, type=type).first()
    if pref is None:
        return channel in {"push", "email"}
    return bool(getattr(pref, channel))
