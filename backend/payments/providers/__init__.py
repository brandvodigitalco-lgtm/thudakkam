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
import time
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


# Events the platform understands. Anything else is recorded and ignored.
EVENT_TYPES = (
    "payment.captured",
    "payment.failed",
    "payment.cancelled",
    "refund.processed",
    "refund.failed",
)

# A signed webhook older (or newer) than this is refused, so a captured request cannot be
# replayed later. Duplicate event ids are refused separately (payments.models.PaymentEvent).
WEBHOOK_TOLERANCE_SECONDS = 300


@dataclass
class WebhookEvent:
    event_id: str
    event_type: str
    provider_order_id: str
    amount: str
    currency: str
    provider_payment_id: str = ""
    provider_refund_id: str = ""


class PaymentProvider:
    """Interface for a real provider adapter (D-6). Implementations must:
    * create the provider-side order with the server-computed amount (`create_checkout`);
    * verify the webhook signature over the raw body, with a timestamp check (`parse_webhook`);
    * confirm a captured payment with the provider's API before it is applied
      (`confirm_payment`) — the authoritative status check;
    * start refunds (`refund`), whose outcome arrives later as a signed webhook.
    Credentials come from environment variables only; none are stored in the repository."""

    name = ""

    def create_checkout(self, order) -> dict:  # pragma: no cover - interface
        raise NotImplementedError

    def describe_checkout(self, order) -> dict:
        """What the client needs to (re)open the provider's page for an existing order."""
        return {"provider": self.name, "provider_order_id": order.provider_order_id}

    def parse_webhook(self, body: bytes, headers) -> WebhookEvent:  # pragma: no cover - interface
        raise NotImplementedError

    def confirm_payment(self, order, event: WebhookEvent) -> bool:  # pragma: no cover - interface
        raise NotImplementedError

    def refund(self, order, refund) -> str:  # pragma: no cover - interface
        """Start a refund; returns the provider's refund id."""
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

    def confirm_payment(self, order, event) -> bool:
        self._refuse()

    def refund(self, order, refund) -> str:
        self._refuse()


class SandboxProvider(PaymentProvider):
    """Development/test simulator — never a real payment.

    Signature: hex HMAC-SHA256 with PAYMENT_SANDBOX_SECRET over `"{timestamp}." + raw body`,
    sent as `X-Sandbox-Signature`, with the Unix time in `X-Sandbox-Timestamp`. Events outside
    WEBHOOK_TOLERANCE_SECONDS are refused. The sandbox has no separate status API, so
    `confirm_payment` accepts the verified event; a real adapter must query the provider."""

    name = "sandbox"

    def __init__(self):
        if not settings.PAYMENTS_ALLOW_SANDBOX or not settings.PAYMENT_SANDBOX_SECRET:
            raise ProviderNotConfigured(code="payment_provider_not_configured")
        self.secret = settings.PAYMENT_SANDBOX_SECRET.encode()

    def sign(self, body: bytes, timestamp: int | str) -> str:
        return hmac.new(self.secret, f"{timestamp}.".encode() + body, hashlib.sha256).hexdigest()

    def create_checkout(self, order) -> dict:
        return {"provider": self.name, "provider_order_id": f"sbx_{order.pk.hex}", "sandbox": True}

    def describe_checkout(self, order) -> dict:
        return {"provider": self.name, "provider_order_id": order.provider_order_id, "sandbox": True}

    def parse_webhook(self, body: bytes, headers) -> WebhookEvent:
        given = headers.get("X-Sandbox-Signature", "")
        stamp = headers.get("X-Sandbox-Timestamp", "")
        if not given or not stamp.isdigit() or not hmac.compare_digest(given, self.sign(body, stamp)):
            raise InvalidWebhook(code="invalid_signature")
        if abs(time.time() - int(stamp)) > WEBHOOK_TOLERANCE_SECONDS:
            raise InvalidWebhook(code="stale_webhook")
        try:
            data = json.loads(body)
            return WebhookEvent(
                event_id=str(data["id"])[:100],
                event_type=str(data["type"])[:60],
                provider_order_id=str(data["order_id"])[:100],
                amount=str(data["amount"]),
                currency=str(data["currency"])[:3],
                provider_payment_id=str(data.get("payment_id", ""))[:100],
                provider_refund_id=str(data.get("refund_id", ""))[:100],
            )
        except (ValueError, KeyError, TypeError) as exc:
            raise InvalidWebhook(code="invalid_payload") from exc

    def confirm_payment(self, order, event) -> bool:
        return True

    def refund(self, order, refund) -> str:
        return f"sbx_rfnd_{refund.pk.hex}"


def get_provider(name: str | None = None) -> PaymentProvider:
    name = settings.PAYMENT_PROVIDER if name is None else name
    if name == "sandbox":
        return SandboxProvider()
    return NotConfiguredProvider()
