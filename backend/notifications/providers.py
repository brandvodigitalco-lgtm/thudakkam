"""Delivery provider interfaces. Real providers (Indian DLT-registered SMS, email service, FCM)
are added once the product owner approves them; development uses console / no-op providers.

A provider whose `simulated` flag is set never sends anything out of the system; the delivery
task records its result as "simulated", never as sent or delivered (Phase 7). `send` may return a
provider message reference (no personal data) for delivery tracking."""

import logging

from django.conf import settings
from django.core.exceptions import ImproperlyConfigured
from django.core.mail import send_mail

logger = logging.getLogger("thudakkam.notifications")


class SMSProvider:
    name = "base"
    simulated = False

    def send(self, to: str, message: str, *, template_id: str = "") -> None:  # pragma: no cover
        raise NotImplementedError


class ConsoleSMSProvider(SMSProvider):
    """Development only: writes the message to the server log. Production settings refuse it."""

    name = "console"
    simulated = True
    outbox: list[dict] = []  # inspected by tests

    def send(self, to: str, message: str, *, template_id: str = "") -> None:
        if settings.ENVIRONMENT not in {"development", "test"}:
            raise ImproperlyConfigured("Console SMS provider used outside development")
        ConsoleSMSProvider.outbox.append({"to": to, "message": message, "template_id": template_id})
        # Never the message itself: it may hold a one-time code or an invitation link.
        logger.info("DEV SMS recorded", extra={"to_suffix": to[-2:], "template_id": template_id})


class PushProvider:
    name = "base"
    simulated = False

    def send(self, token: str, title: str, body: str, data: dict | None = None) -> None:  # pragma: no cover
        raise NotImplementedError


class NoopPushProvider(PushProvider):
    name = "noop"
    simulated = True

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


# Django email backends that keep the message inside the process or on local disk.
LOCAL_EMAIL_BACKENDS = {
    "django.core.mail.backends.locmem.EmailBackend",
    "django.core.mail.backends.console.EmailBackend",
    "django.core.mail.backends.filebased.EmailBackend",
    "django.core.mail.backends.dummy.EmailBackend",
}


def email_provider_name() -> str:
    return settings.EMAIL_BACKEND.rsplit(".", 2)[-2] if settings.EMAIL_BACKEND else ""


def email_simulated() -> bool:
    return settings.EMAIL_BACKEND in LOCAL_EMAIL_BACKENDS


def send_email(to: str, subject: str, body: str) -> None:
    send_mail(subject, body, settings.DEFAULT_FROM_EMAIL, [to], fail_silently=False)
