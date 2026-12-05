"""Payment orders and provider events (provider-neutral; the provider itself is decision D-6).

* An order records what the server expects to be paid (amount and currency copied from the
  plan price at checkout). It becomes `paid` only from a verified provider webhook whose
  amount and currency match.
* Every webhook event is stored once (unique provider + event id), so replays are no-ops.
* No card data, payment secrets or raw webhook bodies are stored — only a SHA-256 digest of
  the body for investigation.
* Phase 6: an order expires if it is not paid in time; a payment that cannot be matched safely
  (wrong amount, or paid after the order was closed) goes to `review` for the finance team.
  Each paid order gets one immutable invoice; refunds are separate records, started only by a
  finance admin and completed only by a verified provider event.
"""

from django.conf import settings
from django.db import models
from django.db.models import Q

from core.models import BaseModel, ImmutableModel


class PaymentOrder(BaseModel):
    class Status(models.TextChoices):
        CREATED = "created"
        PENDING = "pending"  # handed to the provider; waiting for the provider's webhook
        PAID = "paid"
        FAILED = "failed"
        CANCELLED = "cancelled"  # by the member, or superseded by a newer checkout
        EXPIRED = "expired"  # not paid before expires_at
        REVIEW = "review"  # money may have moved but could not be applied safely: finance checks
        PARTIALLY_REFUNDED = "partially_refunded"
        REFUNDED = "refunded"

    class Kind(models.TextChoices):
        NEW = "new"
        RENEWAL = "renewal"
        CHANGE = "change"

    OPEN_STATUSES = ("created", "pending")

    user = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.PROTECT, related_name="payment_orders"
    )
    subscription = models.ForeignKey(
        "subscriptions.Subscription", on_delete=models.PROTECT, related_name="payment_orders"
    )
    price = models.ForeignKey("subscriptions.PlanPrice", on_delete=models.PROTECT, related_name="+")
    kind = models.CharField(max_length=10, choices=Kind.choices, default=Kind.NEW)
    # `amount` is the total the member pays. With a tax mode configured it is split into
    # subtotal + tax at checkout; with tax mode "none" subtotal == amount and tax == 0.
    amount = models.DecimalField(max_digits=12, decimal_places=2)
    subtotal = models.DecimalField(max_digits=12, decimal_places=2, default=0)
    tax_amount = models.DecimalField(max_digits=12, decimal_places=2, default=0)
    tax_mode = models.CharField(max_length=10, default="none")
    tax_rate_bp = models.PositiveIntegerField(default=0)  # basis points: 1800 = 18%
    currency = models.CharField(max_length=3)
    status = models.CharField(max_length=20, choices=Status.choices, default=Status.CREATED, db_index=True)
    provider = models.CharField(max_length=30)
    provider_order_id = models.CharField(max_length=100, null=True, blank=True, unique=True)
    provider_payment_id = models.CharField(max_length=100, blank=True)
    idempotency_key = models.CharField(max_length=64, blank=True)
    expires_at = models.DateTimeField(null=True, blank=True)
    failure_code = models.CharField(max_length=60, blank=True)
    review_reason = models.CharField(max_length=40, blank=True)
    paid_at = models.DateTimeField(null=True, blank=True)
    refunded_amount = models.DecimalField(max_digits=12, decimal_places=2, default=0)

    class Meta:
        db_table = "payment_orders"
        indexes = [models.Index(fields=["status", "expires_at"], name="payment_order_expiry_idx")]
        constraints = [
            models.CheckConstraint(condition=models.Q(amount__gt=0), name="payment_amount_positive"),
            models.CheckConstraint(
                condition=Q(refunded_amount__gte=0) & Q(refunded_amount__lte=models.F("amount")),
                name="payment_refund_within_amount",
            ),
            models.UniqueConstraint(
                fields=["user", "idempotency_key"],
                condition=~Q(idempotency_key=""),
                name="uniq_order_idempotency_key",
            ),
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


class InvoiceCounter(BaseModel):
    """Gap-free sequence per invoice series (e.g. "TDK-2026-27"). Incremented under a row lock
    inside the same transaction that marks the order paid, so a rollback never burns a number."""

    series = models.CharField(max_length=40, unique=True)
    last_number = models.PositiveIntegerField(default=0)

    class Meta:
        db_table = "invoice_counters"


class Invoice(ImmutableModel):
    """Receipt for one paid order. Immutable: corrections are made with refunds, never edits.
    Tax fields record what was configured at checkout; THUDAKKAM does not assume a tax
    treatment (tax mode "none" issues a receipt with no tax line)."""

    number = models.CharField(max_length=60, unique=True)
    order = models.OneToOneField(PaymentOrder, on_delete=models.PROTECT, related_name="invoice")
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT, related_name="invoices")
    issued_at = models.DateTimeField()
    plan_code = models.CharField(max_length=40)
    plan_name_en = models.CharField(max_length=80)
    plan_name_ml = models.CharField(max_length=120, blank=True)
    period_months = models.PositiveSmallIntegerField()
    period_start = models.DateTimeField(null=True, blank=True)
    period_end = models.DateTimeField(null=True, blank=True)
    currency = models.CharField(max_length=3)
    subtotal = models.DecimalField(max_digits=12, decimal_places=2)
    tax_mode = models.CharField(max_length=10)
    tax_label = models.CharField(max_length=30, blank=True)
    tax_rate_bp = models.PositiveIntegerField(default=0)
    tax_amount = models.DecimalField(max_digits=12, decimal_places=2)
    total = models.DecimalField(max_digits=12, decimal_places=2)
    # Snapshots taken at issue time: the member's name and the seller details then configured.
    billed_to = models.JSONField(default=dict)
    seller = models.JSONField(default=dict)
    provider = models.CharField(max_length=30)
    provider_reference = models.CharField(max_length=100, blank=True)

    class Meta:
        db_table = "invoices"
        ordering = ["-issued_at"]


class Refund(BaseModel):
    class Status(models.TextChoices):
        PROCESSING = "processing"  # sent to the provider, waiting for its confirmation
        SUCCEEDED = "succeeded"
        FAILED = "failed"

    order = models.ForeignKey(PaymentOrder, on_delete=models.PROTECT, related_name="refunds")
    amount = models.DecimalField(max_digits=12, decimal_places=2)
    currency = models.CharField(max_length=3)
    status = models.CharField(max_length=12, choices=Status.choices, default=Status.PROCESSING, db_index=True)
    reason_code = models.CharField(max_length=40)
    reason_text = models.CharField(max_length=500)
    requested_by = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT, related_name="+")
    idempotency_key = models.CharField(max_length=64, unique=True)
    provider_refund_id = models.CharField(max_length=100, null=True, blank=True, unique=True)
    failure_code = models.CharField(max_length=60, blank=True)
    processed_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        db_table = "refunds"
        ordering = ["-created_at"]
        constraints = [
            models.CheckConstraint(condition=Q(amount__gt=0), name="refund_amount_positive"),
            # One refund in flight per order at a time, so totals cannot race past the amount.
            models.UniqueConstraint(
                fields=["order"], condition=Q(status="processing"), name="one_processing_refund_per_order"
            ),
        ]
