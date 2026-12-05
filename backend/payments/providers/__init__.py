"""Provider-neutral payment boundary.

A provider implements `PaymentProvider`. The platform never trusts the browser or app about a
payment: `create_checkout` only returns what the client needs to open the provider's page, and
a payment counts only when `parse_webhook` has verified a provider-signed event.

The real provider is decision D-6 (open). Until it is chosen and configured:
* PAYMENT_PROVIDER="" → `NotConfiguredProvider`: checkout returns 503
  `payment_provider_not_configured`. No credentials are invented.
* PAYMENT_PROVIDER="sandbox" → `SandboxProvider`: an HMAC-signed local simulator for
  development and automated tests only (requires PAYMENTS_ALLOW_SANDBOX; production settings
  refuse it).
"""

import hashlib
import hmac
import json
from dataclasses import dataclass

from django.conf import settings
from django.utils.translation import gettext_lazy as _

from core.exceptions import AppError


class ProviderNotConfigured(AppError):
    status_code = 503
    default_code = "payment_provider_not_configured"


class InvalidWebhook(AppError):
    status_code = 400
    default_code = "invalid_webhook"


@dataclass
class WebhookEvent:
    event_id: str
    event_type: str  # payment.captured | payment.failed
    provider_order_id: str
    amount: str
    currency: str


class PaymentProvider:
    name = ""

    def create_checkout(self, order) -> dict:  # pragma: no cover - interface
        raise NotImplementedError

    def parse_webhook(self, body: bytes, headers) -> WebhookEvent:  # pragma: no cover - interface
        raise NotImplementedError


class NotConfiguredProvider(PaymentProvider):
    name = "not_configured"

    def _refuse(self):
        raise ProviderNotConfigured(
            _("Online payment is not available yet. Please contact support to upgrade."),
            code="payment_provider_not_configured",
        )

    def create_checkout(self, order) -> dict:
        self._refuse()

    def parse_webhook(self, body: bytes, headers) -> WebhookEvent:
        self._refuse()


class SandboxProvider(PaymentProvider):
    """Development/test simulator. Signature: hex HMAC-SHA256 of the raw body with
    PAYMENT_SANDBOX_SECRET in the `X-Sandbox-Signature` header."""

    name = "sandbox"

    def __init__(self):
        if not settings.PAYMENTS_ALLOW_SANDBOX or not settings.PAYMENT_SANDBOX_SECRET:
            raise ProviderNotConfigured(code="payment_provider_not_configured")
        self.secret = settings.PAYMENT_SANDBOX_SECRET.encode()

    def sign(self, body: bytes) -> str:
        return hmac.new(self.secret, body, hashlib.sha256).hexdigest()

    def create_checkout(self, order) -> dict:
        return {"provider": self.name, "provider_order_id": f"sbx_{order.pk.hex}", "sandbox": True}

    def parse_webhook(self, body: bytes, headers) -> WebhookEvent:
        given = headers.get("X-Sandbox-Signature", "")
        if not given or not hmac.compare_digest(given, self.sign(body)):
            raise InvalidWebhook(code="invalid_signature")
        try:
            data = json.loads(body)
            return WebhookEvent(
                event_id=str(data["id"])[:100],
                event_type=str(data["type"])[:60],
                provider_order_id=str(data["order_id"])[:100],
                amount=str(data["amount"]),
                currency=str(data["currency"])[:3],
            )
        except (ValueError, KeyError, TypeError) as exc:
            raise InvalidWebhook(code="invalid_payload") from exc


def get_provider(name: str | None = None) -> PaymentProvider:
    name = settings.PAYMENT_PROVIDER if name is None else name
    if name == "sandbox":
        return SandboxProvider()
    return NotConfiguredProvider()
