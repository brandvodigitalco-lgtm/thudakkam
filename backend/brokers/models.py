"""Marriage broker system (Phase 4).

Rules enforced by these tables together with brokers.services / brokers.access:
* A broker account does nothing until an admin approves the broker profile. Suspension,
  rejection or deactivation stops every broker feature on the next request.
* A broker is linked to a candidate only after the candidate — with their own account,
  password and mobile OTP — explicitly accepts the broker's invitation. A broker can never
  create, verify or approve a candidate account.
* Accepting grants **no** permission. Each permission is a separate, revocable grant by the
  candidate; every broker request re-reads these rows (no cache), so revocation applies to
  the very next request.
* Brokers see only their own clients (every query filters on broker = request.user).
"""

from django.conf import settings
from django.db import models
from django.db.models import Q

from core.models import BaseModel, ImmutableModel


class BrokerScope(models.TextChoices):
    VIEW_PROFILE = "view_profile"
    EDIT_PROFILE = "edit_profile"
    SUGGEST_MATCHES = "suggest_matches"
    VIEW_INTEREST_STATUS = "view_interest_status"
    SEND_INTEREST = "send_interest"
    VIEW_CONTACT_DETAILS = "view_contact_details"


# Granting checks the base scope; revoking the base scope revokes its dependants.
BROKER_SCOPE_REQUIRES: dict[str, str] = {
    BrokerScope.EDIT_PROFILE: BrokerScope.VIEW_PROFILE,
    BrokerScope.VIEW_CONTACT_DETAILS: BrokerScope.VIEW_PROFILE,
    BrokerScope.SEND_INTEREST: BrokerScope.SUGGEST_MATCHES,
}


class BrokerProfile(BaseModel):
    class Status(models.TextChoices):
        PENDING = "pending"  # registered; application not yet approved
        APPROVED = "approved"
        REJECTED = "rejected"
        SUSPENDED = "suspended"
        DEACTIVATED = "deactivated"

    user = models.OneToOneField(
        settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="broker_profile"
    )
    business_name = models.CharField(max_length=120, blank=True)
    service_areas = models.JSONField(default=list, blank=True)  # list of place names, max 10
    languages = models.ManyToManyField("core.Language", blank=True, related_name="+")
    office_address = models.CharField(max_length=300, blank=True)
    about = models.CharField(max_length=1000, blank=True)
    status = models.CharField(max_length=12, choices=Status.choices, default=Status.PENDING, db_index=True)
    submitted_at = models.DateTimeField(null=True, blank=True)
    decided_at = models.DateTimeField(null=True, blank=True)
    decided_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.PROTECT, related_name="+"
    )
    # Shown to the broker for a rejection or suspension. Never includes candidate data.
    decision_reason = models.CharField(max_length=500, blank=True)

    class Meta:
        db_table = "broker_profiles"
        indexes = [models.Index(fields=["status", "submitted_at"], name="broker_review_queue_idx")]


class BrokerInvitation(BaseModel):
    class Status(models.TextChoices):
        PENDING = "pending"
        ACCEPTED = "accepted"
        DECLINED = "declined"
        EXPIRED = "expired"
        REVOKED = "revoked"  # withdrawn by the broker

    class Channel(models.TextChoices):
        PHONE = "phone"
        EMAIL = "email"

    broker = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="broker_invitations"
    )
    client_label = models.CharField(max_length=80)  # the broker's own name for the client
    channel = models.CharField(max_length=5, choices=Channel.choices)
    # The contact is never stored in clear: a keyed HMAC for matching plus a masked hint.
    contact_hash = models.CharField(max_length=64, db_index=True)
    contact_masked = models.CharField(max_length=60)
    token_hash = models.CharField(max_length=64, unique=True)
    message = models.CharField(max_length=300, blank=True)
    status = models.CharField(max_length=10, choices=Status.choices, default=Status.PENDING, db_index=True)
    expires_at = models.DateTimeField()
    last_sent_at = models.DateTimeField()
    resend_count = models.PositiveSmallIntegerField(default=0)
    responded_at = models.DateTimeField(null=True, blank=True)
    responded_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.PROTECT, related_name="+"
    )

    class Meta:
        db_table = "broker_invitations"
        indexes = [models.Index(fields=["broker", "status"], name="broker_invitation_list_idx")]
        constraints = [
            models.UniqueConstraint(
                fields=["broker", "contact_hash"],
                condition=Q(status="pending"),
                name="one_pending_broker_invitation_per_contact",
            ),
        ]


class BrokerClient(BaseModel):
    class Status(models.TextChoices):
        ACTIVE = "active"
        REVOKED = "revoked"  # ended by the candidate
        ENDED = "ended"  # ended by the broker
        CLOSED = "closed"  # ended by an admin (e.g. broker deactivated)

    candidate_profile = models.ForeignKey(
        "candidates.CandidateProfile", on_delete=models.CASCADE, related_name="broker_links"
    )
    broker = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="broker_clients"
    )
    invitation = models.OneToOneField(
        BrokerInvitation, null=True, blank=True, on_delete=models.SET_NULL, related_name="+"
    )
    client_label = models.CharField(max_length=80)
    status = models.CharField(max_length=10, choices=Status.choices, default=Status.ACTIVE, db_index=True)
    linked_at = models.DateTimeField()
    ended_at = models.DateTimeField(null=True, blank=True)
    ended_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.PROTECT, related_name="+"
    )

    class Meta:
        db_table = "broker_clients"
        indexes = [models.Index(fields=["broker", "status"], name="broker_client_list_idx")]
        constraints = [
            models.UniqueConstraint(
                fields=["candidate_profile", "broker"],
                condition=Q(status="active"),
                name="one_active_link_per_broker",
            ),
        ]


class BrokerPermission(BaseModel):
    """One row per grant; revocation sets `revoked_at`, a re-grant is a new row, so the table is
    the grant history for each (client, scope)."""

    client = models.ForeignKey(BrokerClient, on_delete=models.CASCADE, related_name="permissions")
    scope = models.CharField(max_length=30, choices=BrokerScope.choices)
    fields = models.JSONField(default=list, blank=True)  # edit_profile: allowed sections
    granted_at = models.DateTimeField()
    granted_by = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT, related_name="+")
    revoked_at = models.DateTimeField(null=True, blank=True)
    revoked_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.PROTECT, related_name="+"
    )

    class Meta:
        db_table = "broker_permissions"
        indexes = [models.Index(fields=["client", "scope"], name="broker_perm_lookup_idx")]
        constraints = [
            models.UniqueConstraint(
                fields=["client", "scope"],
                condition=Q(revoked_at__isnull=True),
                name="one_active_broker_grant_per_scope",
            ),
        ]


class BrokerMatchSuggestion(BaseModel):
    class Status(models.TextChoices):
        SAVED = "saved"  # private to the broker
        SHARED = "shared"  # visible to the candidate, waiting for their decision
        APPROVED = "approved"  # the candidate sent an interest themselves
        DISMISSED = "dismissed"  # the candidate declined the suggestion
        REMOVED = "removed"  # removed by the broker
        UNAVAILABLE = "unavailable"  # the suggested profile is no longer eligible

    OPEN_STATUSES = ("saved", "shared")

    client = models.ForeignKey(BrokerClient, on_delete=models.CASCADE, related_name="match_suggestions")
    candidate_profile = models.ForeignKey(
        "candidates.CandidateProfile", on_delete=models.CASCADE, related_name="broker_match_suggestions"
    )
    suggested_profile = models.ForeignKey(
        "candidates.CandidateProfile", on_delete=models.CASCADE, related_name="+"
    )
    broker = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT, related_name="+")
    note = models.CharField(max_length=300, blank=True)
    status = models.CharField(max_length=12, choices=Status.choices, default=Status.SAVED, db_index=True)
    shared_at = models.DateTimeField(null=True, blank=True)
    decided_at = models.DateTimeField(null=True, blank=True)
    interest = models.ForeignKey(
        "matchmaking.InterestRequest", null=True, blank=True, on_delete=models.SET_NULL, related_name="+"
    )

    class Meta:
        db_table = "broker_match_suggestions"
        constraints = [
            models.UniqueConstraint(
                fields=["client", "suggested_profile"],
                condition=Q(status__in=["saved", "shared"]),
                name="one_open_broker_suggestion",
            ),
        ]


class BrokerProfileView(BaseModel):
    """Distinct member profiles a broker saw per day (anti-scraping cap, SEC-08.04)."""

    broker = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="+")
    profile = models.ForeignKey("candidates.CandidateProfile", on_delete=models.CASCADE, related_name="+")
    viewed_on = models.DateField()

    class Meta:
        db_table = "broker_profile_views"
        constraints = [
            models.UniqueConstraint(
                fields=["broker", "profile", "viewed_on"], name="uniq_broker_view_per_day"
            ),
        ]
        indexes = [models.Index(fields=["broker", "viewed_on"], name="broker_view_day_idx")]


class BrokerActivity(ImmutableModel):
    """What a broker did for a candidate. Shown to the candidate and to investigating admins.
    `details` never holds contact details, messages or document data."""

    candidate_profile = models.ForeignKey(
        "candidates.CandidateProfile", on_delete=models.CASCADE, related_name="broker_activity"
    )
    client = models.ForeignKey(BrokerClient, on_delete=models.CASCADE, related_name="activity")
    actor = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT, related_name="+")
    action = models.CharField(max_length=60)
    target_type = models.CharField(max_length=40, blank=True)
    target_id = models.CharField(max_length=64, blank=True)
    details = models.JSONField(default=dict, blank=True)

    class Meta:
        db_table = "broker_activity"
        indexes = [
            models.Index(fields=["candidate_profile", "-created_at"], name="broker_activity_recent_idx"),
            models.Index(fields=["actor", "-created_at"], name="broker_activity_actor_idx"),
        ]


class BrokerReport(BaseModel):
    class Reason(models.TextChoices):
        MISREPRESENTATION = "misrepresentation"
        HARASSMENT = "harassment"
        PRIVACY = "privacy"
        PAYMENT_DEMAND = "payment_demand"
        UNAUTHORISED_ACTION = "unauthorised_action"
        OTHER = "other"

    class Status(models.TextChoices):
        OPEN = "open"
        REVIEWING = "reviewing"
        ACTIONED = "actioned"
        DISMISSED = "dismissed"

    reporter = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT, related_name="+")
    broker = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="broker_reports"
    )
    client = models.ForeignKey(
        BrokerClient, null=True, blank=True, on_delete=models.SET_NULL, related_name="+"
    )
    reason = models.CharField(max_length=24, choices=Reason.choices)
    details = models.CharField(max_length=1000, blank=True)
    status = models.CharField(max_length=10, choices=Status.choices, default=Status.OPEN, db_index=True)
    admin_note = models.CharField(max_length=1000, blank=True)
    resolved_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.PROTECT, related_name="+"
    )
    resolved_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        db_table = "broker_reports"
