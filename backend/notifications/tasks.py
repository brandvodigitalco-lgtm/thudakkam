import logging

from celery import shared_task

logger = logging.getLogger("thudakkam.notifications")


class DeliveryFailed(Exception):
    """Raised so Celery retries with backoff; succeeded channels are not sent twice."""


@shared_task(bind=True, autoretry_for=(Exception,), retry_backoff=True, max_retries=5)
def deliver_notification(self, notification_id: str) -> None:
    from authentication.models import DeviceToken
    from core import platform_settings as ps
    from notifications.models import Notification
    from notifications.providers import push_provider, send_email
    from notifications.services import channel_enabled
    from notifications.templates_registry import render

    notification = Notification.objects.select_related("user").filter(id=notification_id).first()
    if notification is None:
        return
    user = notification.user
    language = user.preferred_language
    title = render(notification.title_key, language, notification.params)
    body = render(notification.body_key, language, notification.params)
    sent = list(notification.channels_sent)
    failed: list[str] = []
    error_code = ""
    if notification.type == "announcement":
        return  # announcements are in-app only
    if (
        "push" not in sent
        and ps.get("notifications.push_enabled")
        and channel_enabled(user, notification.type, "push")
    ):
        try:
            provider = push_provider()
            for device in DeviceToken.objects.filter(user=user, revoked_at__isnull=True):
                provider.send(device.token, title, body, notification.data)
            sent.append("push")
        except Exception as exc:  # noqa: BLE001 - recorded, then retried below
            failed.append("push")
            error_code = type(exc).__name__[:60]
    if (
        "email" not in sent
        and ps.get("notifications.email_enabled")
        and channel_enabled(user, notification.type, "email")
    ):
        try:
            send_email(user.email, title, body)
            sent.append("email")
        except Exception as exc:  # noqa: BLE001
            failed.append("email")
            error_code = type(exc).__name__[:60]
    # Only channels that really succeeded are recorded as sent; failures are recorded with an
    # error class name (never the message, which could contain an address or content).
    Notification.objects.filter(id=notification.id).update(
        channels_sent=sent, failed_channels=failed, last_error_code=error_code
    )
    if failed:
        logger.warning(
            "notification delivery failed",
            extra={"notification_id": str(notification.id), "channels": failed, "error": error_code},
        )
        raise DeliveryFailed(",".join(failed))
