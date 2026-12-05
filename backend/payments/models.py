"""Payment orders and provider events (provider-neutral; the provider itself is decision D-6).

* An order records what the server expects to be paid (amount and currency copied from the
  plan price at checkout). It becomes `paid` only from a verified provider webhook whose
  amount and currency match.
* Every webhook event is stored once (unique provider + event id), so replays are no-ops.
* No card data, payment secrets or raw webhook bodies are stored — only a SHA-256 digest of
  the body for investigation.
"""

from django.conf import settings
from django.db import models

from core.models import BaseModel


class PaymentOrder(BaseModel):
    class Status(models.TextChoices):
        CREATED = "created"
        PENDING = "pending"  # handed to the provider; waiting for the provider's webhook
        PAID = "paid"
        FAILED = "failed"
        CANCELLED = "cancelled"

    user = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.PROTECT, related_name="payment_orders"
    )
    subscription = models.ForeignKey(
        "subscriptions.Subscription", on_delete=models.PROTECT, related_name="payment_orders"
    )
    price = models.ForeignKey("subscriptions.PlanPrice", on_delete=models.PROTECT, related_name="+")
    amount = models.DecimalField(max_digits=12, decimal_places=2)
    currency = models.CharField(max_length=3)
    status = models.CharField(max_length=10, choices=Status.choices, default=Status.CREATED, db_index=True)
    provider = models.CharField(max_length=30)
    provider_order_id = models.CharField(max_length=100, null=True, blank=True, unique=True)
    failure_code = models.CharField(max_length=60, blank=True)
    paid_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        db_table = "payment_orders"
        constraints = [
            models.CheckConstraint(condition=models.Q(amount__gt=0), name="payment_amount_positive")
        ]


class PaymentEvent(BaseModel):
    provider = models.CharField(max_length=30)
    event_id = models.CharField(max_length=100)
    event_type = models.CharField(max_length=60)
    order = models.ForeignKey(
        PaymentOrder, null=True, blank=True, on_delete=models.SET_NULL, related_name="events"
    )
    body_sha256 = models.CharField(max_length=64)
    outcome = models.CharField(max_length=40)

    class Meta:
        db_table = "payment_events"
        constraints = [
            models.UniqueConstraint(fields=["provider", "event_id"], name="uniq_provider_event"),
        ]
