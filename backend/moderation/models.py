"""Reports, complaints and moderation actions (Phase 5).

* Any signed-in member (candidate, guardian, broker) can report a profile they can see, or the
  behaviour of an account they are linked to. Reporters are never revealed to the reported user.
* Moderators review reports and record moderation actions. Every action needs a reason and is
  audited. Private conversations are not part of moderation: chat does not exist yet, and when it
  does a narrowly scoped review policy must be approved first.
* Reports about brokers made through the Phase 4 broker flow stay in `broker_reports`.
"""

from django.conf import settings
from django.db import models
from django.db.models import Q

from core.models import BaseModel


class Report(BaseModel):
    class Category(models.TextChoices):
        FAKE_PROFILE = "fake_profile"
        HARASSMENT = "harassment"
        INAPPROPRIATE_CONTENT = "inappropriate_content"
        SCAM_OR_FRAUD = "scam_or_fraud"
        UNDERAGE = "underage"
        OFFENSIVE_BEHAVIOUR = "offensive_behaviour"
        PRIVACY_VIOLATION = "privacy_violation"
        OTHER = "other"

    class TargetKind(models.TextChoices):
        PROFILE = "profile"
        ACCOUNT = "account"

    class Status(models.TextChoices):
        OPEN = "open"
        UNDER_REVIEW = "under_review"
        RESOLVED = "resolved"
        DISMISSED = "dismissed"

    OPEN_STATUSES = (Status.OPEN, Status.UNDER_REVIEW)

    reporter = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT, related_name="+")
    target_user = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.PROTECT, related_name="reports_against"
    )
    target_kind = models.CharField(max_length=10, choices=TargetKind.choices)
    target_profile = models.ForeignKey(
        "candidates.CandidateProfile", null=True, blank=True, on_delete=models.SET_NULL, related_name="+"
    )
    category = models.CharField(max_length=24, choices=Category.choices)
    description = models.CharField(max_length=2000)
    # Optional pointer to related content, e.g. an interest id. Never message text.
    content_ref = models.CharField(max_length=100, blank=True)
    status = models.CharField(max_length=14, choices=Status.choices, default=Status.OPEN, db_index=True)
    assigned_to = models.ForeignKey(
        settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.PROTECT, related_name="+"
    )
    resolved_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.PROTECT, related_name="+"
    )
    resolved_at = models.DateTimeField(null=True, blank=True)
    # Internal: visible to moderators only.
    resolution_note = models.CharField(max_length=1000, blank=True)
    # Set when a moderator dismisses a report as made in bad faith (anti-abuse).
    malicious = models.BooleanField(default=False)

    class Meta:
        db_table = "reports"
        indexes = [
            models.Index(fields=["status", "created_at"]),
            models.Index(fields=["target_user", "status"]),
        ]
        constraints = [
            models.UniqueConstraint(
                fields=["reporter", "target_user"],
                condition=models.Q(status__in=["open", "under_review"]),
                name="uniq_open_report_per_reporter_target",
            )
        ]


class ModerationAction(BaseModel):
    class Action(models.TextChoices):
        WARNING = "warning"
        RESTRICT_INTERESTS = "restrict_interests"  # cannot send interests
        HIDE_FROM_DISCOVERY = "hide_from_discovery"  # profile not shown in search
        TEMPORARY_SUSPENSION = "temporary_suspension"
        SUSPENSION = "suspension"

    LIFTABLE = ("restrict_interests", "hide_from_discovery", "temporary_suspension", "suspension")
    SUSPENSIONS = ("temporary_suspension", "suspension")

    target_user = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.PROTECT, related_name="moderation_actions"
    )
    report = models.ForeignKey(
        Report, null=True, blank=True, on_delete=models.SET_NULL, related_name="actions"
    )
    action = models.CharField(max_length=24, choices=Action.choices)
    reason = models.CharField(max_length=1000)  # internal; required
    created_by = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT, related_name="+")
    ends_at = models.DateTimeField(null=True, blank=True)
    lifted_at = models.DateTimeField(null=True, blank=True)
    lifted_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.PROTECT, related_name="+"
    )
    lift_reason = models.CharField(max_length=1000, blank=True)

    class Meta:
        db_table = "moderation_actions"
        indexes = [models.Index(fields=["target_user", "action", "lifted_at"])]


class Appeal(BaseModel):
    """A member's appeal against a moderation action or a profile rejection (PRD §6 "appeal and
    support escalation paths"; verification states "appeal or resubmission path").

    One appeal per moderation action, and one open appeal per profile at a time. The decision is
    made by an admin other than the one who took the original decision. Overturning a liftable
    action lifts it; overturning a profile rejection returns the profile to "changes required" so
    the member can correct and resubmit it. The member never sees who decided."""

    class Kind(models.TextChoices):
        MODERATION_ACTION = "moderation_action"
        PROFILE_REJECTION = "profile_rejection"

    class Status(models.TextChoices):
        OPEN = "open"
        UPHELD = "upheld"
        OVERTURNED = "overturned"

    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT, related_name="appeals")
    kind = models.CharField(max_length=20, choices=Kind.choices)
    moderation_action = models.ForeignKey(
        ModerationAction, null=True, blank=True, on_delete=models.PROTECT, related_name="appeals"
    )
    profile = models.ForeignKey(
        "candidates.CandidateProfile", null=True, blank=True, on_delete=models.SET_NULL, related_name="+"
    )
    statement = models.CharField(max_length=2000)
    status = models.CharField(max_length=12, choices=Status.choices, default=Status.OPEN, db_index=True)
    decided_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.PROTECT, related_name="+"
    )
    decided_at = models.DateTimeField(null=True, blank=True)
    decision_reason = models.CharField(max_length=1000, blank=True)

    class Meta:
        db_table = "moderation_appeals"
        constraints = [
            models.UniqueConstraint(
                fields=["moderation_action"],
                condition=Q(moderation_action__isnull=False),
                name="one_appeal_per_action",
            ),
            models.UniqueConstraint(
                fields=["profile"],
                condition=Q(status="open", kind="profile_rejection"),
                name="one_open_profile_appeal",
            ),
            models.CheckConstraint(
                condition=(Q(kind="moderation_action") & Q(moderation_action__isnull=False))
                | (Q(kind="profile_rejection") & Q(moderation_action__isnull=True)),
                name="appeal_kind_matches_target",
            ),
        ]
