"""Queued notification delivery (Celery).

Each channel is claimed before sending by creating a `DeliveryAttempt` in status `sending`; a
unique constraint allows one non-failed attempt per notification and channel, so a retried task
or a second worker can never send the same notification twice. Failed channels are retried with
backoff; channels that already succeeded are not repeated. Only the exception class name is
recorded, never message content, addresses or provider responses.
"""

import logging

from celery import shared_task
from django.db import IntegrityError, transaction
from django.utils import timezone

logger = logging.getLogger("thudakkam.notifications")

OUTBOUND_CHANNELS = ("push", "email", "sms")


class DeliveryFailed(Exception):
    """Raised so Celery retries with backoff; succeeded channels are not sent twice."""


def _record_skip(notification, channel: str, reason: str) -> None:
    from notifications.models import DeliveryAttempt

    if not DeliveryAttempt.objects.filter(notification=notification, channel=channel).exists():
        DeliveryAttempt.objects.create(
            notification=notification,
            channel=channel,
            status=DeliveryAttempt.Status.SKIPPED,
            error_code=reason,
            finished_at=timezone.now(),
        )


def _claim(notification, channel: str, provider: str, attempt_no: int):
    from notifications.models import DeliveryAttempt

    try:
        with transaction.atomic():
            return DeliveryAttempt.objects.create(
                notification=notification,
                channel=channel,
                provider=provider[:30],
                status=DeliveryAttempt.Status.SENDING,
                attempt=attempt_no,
            )
    except IntegrityError:
        return None  # already sent (or being sent) by an earlier run


def _finish(attempt, status: str, *, error_code: str = "", ref: str = "") -> None:
    attempt.status = status
    attempt.error_code = error_code[:60]
    attempt.provider_ref = (ref or "")[:100]
    attempt.finished_at = timezone.now()
    attempt.save(update_fields=["status", "error_code", "provider_ref", "finished_at", "updated_at"])


def _deliver_channel(notification, channel: str, title: str, body: str, attempt_no: int) -> str:
    """Returns "done", "skipped" or "failed"."""
    from authentication.models import DeviceToken
    from notifications.models import DeliveryAttempt
    from notifications.providers import (
        email_provider_name,
        email_simulated,
        push_provider,
        send_email,
        sms_provider,
    )
    from notifications.services import channel_available, channel_enabled

    S = DeliveryAttempt.Status
    if DeliveryAttempt.objects.filter(
        notification=notification, channel=channel, status__in=DeliveryAttempt.DONE
    ).exists():
        return "done"
    user = notification.user
    if not channel_available(channel):
        return "skipped"  # switched off platform-wide or no provider configured: not recorded
    if not channel_enabled(user, notification.type, channel):
        _record_skip(notification, channel, "preference_off")
        return "skipped"
    if channel == "push":
        devices = list(
            DeviceToken.objects.filter(user=user, revoked_at__isnull=True).values_list("token", flat=True)
        )
        if not devices:
            _record_skip(notification, channel, "no_device")
            return "skipped"
        provider = push_provider()
        attempt = _claim(notification, channel, provider.name, attempt_no)
        if attempt is None:
            return "done"
        try:
            ref = ""
            for token in devices:
                ref = provider.send(token, title, body, notification.data) or ref
        except Exception as exc:  # noqa: BLE001 - recorded, then retried
            _finish(attempt, S.FAILED, error_code=type(exc).__name__)
            return "failed"
        _finish(attempt, S.SIMULATED if provider.simulated else S.SENT, ref=str(ref))
        return "done"
    if channel == "email":
        if not user.email:
            _record_skip(notification, channel, "no_address")
            return "skipped"
        attempt = _claim(notification, channel, email_provider_name(), attempt_no)
        if attempt is None:
            return "done"
        try:
            send_email(user.email, title, body)
        except Exception as exc:  # noqa: BLE001
            _finish(attempt, S.FAILED, error_code=type(exc).__name__)
            return "failed"
        _finish(attempt, S.SIMULATED if email_simulated() else S.SENT)
        return "done"
    if channel == "sms":
        if not user.phone:
            _record_skip(notification, channel, "no_address")
            return "skipped"
        provider = sms_provider()
        attempt = _claim(notification, channel, provider.name, attempt_no)
        if attempt is None:
            return "done"
        try:
            ref = provider.send(user.phone, f"{title}. {body}", template_id=notification.title_key)
        except Exception as exc:  # noqa: BLE001
            _finish(attempt, S.FAILED, error_code=type(exc).__name__)
            return "failed"
        _finish(attempt, S.SIMULATED if provider.simulated else S.SENT, ref=str(ref or ""))
        return "done"
    return "skipped"


@shared_task(bind=True, autoretry_for=(DeliveryFailed,), retry_backoff=True, max_retries=5)
def deliver_notification(self, notification_id: str) -> None:
    from notifications.models import DeliveryAttempt, Notification
    from notifications.templates_registry import render

    notification = Notification.objects.select_related("user").filter(id=notification_id).first()
    if notification is None or notification.type == "announcement":
        return  # announcements are in-app only
    language = notification.user.preferred_language
    title = render(notification.title_key, language, notification.params)
    body = render(notification.body_key, language, notification.params)
    attempt_no = (self.request.retries or 0) + 1
    failed = [
        ch
        for ch in OUTBOUND_CHANNELS
        if _deliver_channel(notification, ch, title, body, attempt_no) == "failed"
    ]
    attempts = DeliveryAttempt.objects.filter(notification=notification)
    sent = sorted(set(attempts.filter(status__in=DeliveryAttempt.DONE).values_list("channel", flat=True)))
    last_failure = attempts.filter(status=DeliveryAttempt.Status.FAILED).order_by("-created_at").first()
    Notification.objects.filter(id=notification.id).update(
        channels_sent=sent,
        failed_channels=failed,
        last_error_code=last_failure.error_code if (failed and last_failure) else "",
    )
    if failed:
        logger.warning(
            "notification delivery failed",
            extra={"notification_id": str(notification.id), "channels": failed},
        )
        raise DeliveryFailed(",".join(failed))


@shared_task
def publish_due_announcements() -> int:
    from notifications.announcements import publish_due

    return publish_due()
