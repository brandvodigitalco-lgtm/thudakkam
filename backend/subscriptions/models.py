"""Plans, prices and subscriptions (Phase 4 for brokers; individual plans and the full
lifecycle in Phase 6 — see documentation/PHASE_6_REPORT.md).

Rules:
* Prices and limits are data, never code. Final prices are product decision D-2: no paid price
  is seeded. A paid plan cannot be activated until an admin has added an active price.
* A subscription becomes `active` only on the server: a free plan by the server itself, a paid
  plan only when payments.services processes a verified provider webhook. Nothing the browser
  or app says about a payment can activate one.
* Limits are read from the plan on every check (no cached entitlement).
"""

from django.conf import settings
from django.db import models
from django.db.models import Q

from core.models import BaseModel


class Plan(BaseModel):
    class Audience(models.TextChoices):
        BROKER = "broker"
        INDIVIDUAL = "individual"

    code = models.SlugField(max_length=40, unique=True)
    audience = models.CharField(max_length=12, choices=Audience.choices, db_index=True)
    name_en = models.CharField(max_length=80)
    name_ml = models.CharField(max_length=120, blank=True)
    description_en = models.CharField(max_length=300, blank=True)
    description_ml = models.CharField(max_length=500, blank=True)
    is_free = models.BooleanField(default=False)
    is_active = models.BooleanField(default=False)
    sort_order = models.PositiveSmallIntegerField(default=0)
    # An archived plan is retired: hidden from members and admins' default lists, never sold
    # again, but kept because past subscriptions, orders and invoices refer to it.
    is_archived = models.BooleanField(default=False)
    # Limits. NULL means "no limit" and must be set deliberately by an admin. Which limit
    # applies to which audience is declared in subscriptions.entitlements.FEATURES.
    # Broker plans
    max_clients = models.PositiveIntegerField(null=True, blank=True)
    daily_profile_views = models.PositiveIntegerField(null=True, blank=True)
    monthly_suggestions = models.PositiveIntegerField(null=True, blank=True)
    # Individual (candidate) plans — Phase 6
    daily_interests = models.PositiveIntegerField(null=True, blank=True)
    max_shortlist = models.PositiveIntegerField(null=True, blank=True)
    # Feature switch: filters by community, sub-community, nakshatra and rashi in search.
    advanced_search = models.BooleanField(default=True)

    class Meta:
        db_table = "plans"
        ordering = ["audience", "sort_order", "code"]
        constraints = [
            # Only one free plan per audience may be active: it is the fallback entitlement.
            models.UniqueConstraint(
                fields=["audience"], condition=Q(is_free=True, is_active=True), name="one_active_free_plan"
            ),
        ]

    def __str__(self) -> str:
        return self.code


class PlanPrice(BaseModel):
    plan = models.ForeignKey(Plan, on_delete=models.CASCADE, related_name="prices")
    period_months = models.PositiveSmallIntegerField()
    amount = models.DecimalField(max_digits=12, decimal_places=2)
    currency = models.CharField(max_length=3)
    market = models.CharField(max_length=2)
    is_active = models.BooleanField(default=False)
    # Development seed prices are placeholders, never final prices (D-2). Checkout refuses a
    # placeholder price unless the sandbox provider is in use, and the UI labels it.
    is_placeholder = models.BooleanField(default=False)

    class Meta:
        db_table = "plan_prices"
        constraints = [
            models.CheckConstraint(condition=Q(amount__gt=0), name="plan_price_positive"),
            models.CheckConstraint(
                condition=Q(period_months__gte=1, period_months__lte=36), name="plan_period_range"
            ),
            models.UniqueConstraint(
                fields=["plan", "period_months", "currency", "market"],
                condition=Q(is_active=True),
                name="one_active_price_per_period",
            ),
        ]


class Subscription(BaseModel):
    class Status(models.TextChoices):
        PENDING = "pending"  # checkout started, payment not confirmed by the provider
        SCHEDULED = "scheduled"  # paid plan change that starts when the current period ends
        ACTIVE = "active"
        PAST_DUE = "past_due"  # period ended; access continues until grace_until (if configured)
        CANCELLED = "cancelled"  # ended (by the user at period end, replaced, or by an admin)
        EXPIRED = "expired"  # the paid period (and any grace period) ran out
        FAILED = "failed"  # the payment for this pending subscription failed
        REFUNDED = "refunded"  # ended because its payment was fully refunded

    class Source(models.TextChoices):
        PAYMENT = "payment"
        ADMIN_GRANT = "admin_grant"

    # Statuses that give the plan's entitlements.
    CURRENT_STATUSES = ("active", "past_due")

    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="subscriptions")
    plan = models.ForeignKey(Plan, on_delete=models.PROTECT, related_name="subscriptions")
    price = models.ForeignKey(PlanPrice, null=True, blank=True, on_delete=models.PROTECT, related_name="+")
    status = models.CharField(max_length=10, choices=Status.choices, default=Status.PENDING, db_index=True)
    source = models.CharField(max_length=12, choices=Source.choices, default=Source.PAYMENT)
    started_at = models.DateTimeField(null=True, blank=True)
    current_period_end = models.DateTimeField(null=True, blank=True)  # NULL for free plans
    scheduled_for = models.DateTimeField(null=True, blank=True)  # start of a scheduled change
    grace_until = models.DateTimeField(null=True, blank=True)  # set when past_due
    cancel_at_period_end = models.BooleanField(default=False)
    renewal_reminder_sent_at = models.DateTimeField(null=True, blank=True)
    ended_at = models.DateTimeField(null=True, blank=True)
    end_reason = models.CharField(max_length=30, blank=True)

    class Meta:
        db_table = "subscriptions"
        indexes = [models.Index(fields=["user", "status"], name="subscription_user_status_idx")]
        constraints = [
            # At most one subscription gives entitlements at a time…
            models.UniqueConstraint(
                fields=["user"],
                condition=Q(status__in=["active", "past_due"]),
                name="one_current_subscription",
            ),
            # …and at most one plan change can be waiting to start.
            models.UniqueConstraint(
                fields=["user"], condition=Q(status="scheduled"), name="one_scheduled_subscription"
            ),
        ]
