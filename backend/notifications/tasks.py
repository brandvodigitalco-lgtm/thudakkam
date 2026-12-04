import logging

from celery import shared_task

logger = logging.getLogger("thudakkam.notifications")


@shared_task(bind=True, autoretry_for=(Exception,), retry_backoff=True, max_retries=5)
def deliver_notification(self, notification_id: str) -> None:
    from authentication.models import DeviceToken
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
    if "push" not in sent and channel_enabled(user, notification.type, "push"):
        provider = push_provider()
        for device in DeviceToken.objects.filter(user=user, revoked_at__isnull=True):
            provider.send(device.token, title, body, notification.data)
        sent.append("push")
    if "email" not in sent and channel_enabled(user, notification.type, "email"):
        send_email(user.email, title, body)
        sent.append("email")
    Notification.objects.filter(id=notification.id).update(channels_sent=sent)
