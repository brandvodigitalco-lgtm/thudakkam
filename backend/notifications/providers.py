"""Delivery provider interfaces. Real providers (Indian DLT-registered SMS, email service, FCM)
are added once the product owner approves them; development uses console / no-op providers."""

import logging

from django.conf import settings
from django.core.exceptions import ImproperlyConfigured
from django.core.mail import send_mail

logger = logging.getLogger("thudakkam.notifications")


class SMSProvider:
    name = "base"

    def send(self, to: str, message: str, *, template_id: str = "") -> None:  # pragma: no cover
        raise NotImplementedError


class ConsoleSMSProvider(SMSProvider):
    """Development only: writes the message to the server log. Production settings refuse it."""

    name = "console"
    outbox: list[dict] = []  # inspected by tests

    def send(self, to: str, message: str, *, template_id: str = "") -> None:
        if settings.ENVIRONMENT not in {"development", "test"}:
            raise ImproperlyConfigured("Console SMS provider used outside development")
        ConsoleSMSProvider.outbox.append({"to": to, "message": message, "template_id": template_id})
        logger.info("DEV SMS to %s: %s", to, message)


class PushProvider:
    name = "base"

    def send(self, token: str, title: str, body: str, data: dict | None = None) -> None:  # pragma: no cover
        raise NotImplementedError


class NoopPushProvider(PushProvider):
    name = "noop"

    def send(self, token: str, title: str, body: str, data: dict | None = None) -> None:
        logger.info("Push skipped (noop provider)")


_SMS = {"console": ConsoleSMSProvider}
_PUSH = {"noop": NoopPushProvider}


def sms_provider() -> SMSProvider:
    try:
        return _SMS[settings.SMS_PROVIDER]()
    except KeyError as exc:
        raise ImproperlyConfigured(f"Unknown SMS provider {settings.SMS_PROVIDER}") from exc


def push_provider() -> PushProvider:
    try:
        return _PUSH[settings.PUSH_PROVIDER]()
    except KeyError as exc:
        raise ImproperlyConfigured(f"Unknown push provider {settings.PUSH_PROVIDER}") from exc


def send_email(to: str, subject: str, body: str) -> None:
    send_mail(subject, body, settings.DEFAULT_FROM_EMAIL, [to], fail_silently=False)
