"""Interests, mutual connections, shortlists and blocks — Phase 2 minimum integration used by
the Phase 3 guardian system. Chat does not exist; a mutual connection never opens chat or
reveals contact details (contact sharing is a separate, later consent action — D-11 open)."""

from django.conf import settings
from django.db import models
from django.db.models import F, Q

from core.models import BaseModel


class InterestRequest(BaseModel):
    class Status(models.TextChoices):
        # Prepared by a guardian with the send_interest scope; not delivered until the
        # candidate approves it (P3D-3: candidate confirmation for guardian-initiated interests).
        AWAITING_CANDIDATE = "awaiting_candidate"
        SENT = "sent"
        ACCEPTED = "accepted"
        DECLINED = "declined"
        WITHDRAWN = "withdrawn"
        EXPIRED = "expired"
        DISCARDED = "discarded"

    class Source(models.TextChoices):
        DIRECT = "direct"
        GUARDIAN_SUGGESTION = "guardian_suggestion"
        GUARDIAN_PREPARED = "guardian_prepared"
        BROKER_SUGGESTION = "broker_suggestion"  # the candidate sent it from a broker's suggestion
        BROKER_SUBMITTED = "broker_submitted"  # sent by a broker holding send_interest (Phase 4)

    OPEN_STATUSES = ("awaiting_candidate", "sent")

    from_profile = models.ForeignKey(
        "candidates.CandidateProfile", on_delete=models.CASCADE, related_name="interests_sent"
    )
    to_profile = models.ForeignKey(
        "candidates.CandidateProfile", on_delete=models.CASCADE, related_name="interests_received"
    )
    initiated_by = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT, related_name="+")
    approved_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.PROTECT, related_name="+"
    )
    source = models.CharField(max_length=20, choices=Source.choices, default=Source.DIRECT)
    status = models.CharField(max_length=20, choices=Status.choices, default=Status.SENT, db_index=True)
    sent_at = models.DateTimeField(null=True, blank=True)
    responded_at = models.DateTimeField(null=True, blank=True)
    expires_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        db_table = "interest_requests"
        indexes = [
            models.Index(fields=["to_profile", "status"], name="interest_inbox_idx"),
            models.Index(fields=["from_profile", "status"], name="interest_outbox_idx"),
        ]
        constraints = [
            models.CheckConstraint(condition=~Q(from_profile=F("to_profile")), name="interest_not_self"),
            models.UniqueConstraint(
                fields=["from_profile", "to_profile"],
                condition=Q(status__in=["awaiting_candidate", "sent"]),
                name="one_open_interest_per_pair",
            ),
        ]


class MatchConnection(BaseModel):
    """Created only when the receiving candidate accepts an interest the sending candidate
    approved. Stored ordered (profile_a < profile_b)."""

    class Status(models.TextChoices):
        ACTIVE = "active"
        BLOCKED = "blocked"
        ENDED = "ended"

    profile_a = models.ForeignKey("candidates.CandidateProfile", on_delete=models.CASCADE, related_name="+")
    profile_b = models.ForeignKey("candidates.CandidateProfile", on_delete=models.CASCADE, related_name="+")
    interest = models.OneToOneField(InterestRequest, on_delete=models.PROTECT, related_name="connection")
    status = models.CharField(max_length=10, choices=Status.choices, default=Status.ACTIVE)
    ended_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        db_table = "match_connections"
        constraints = [
            models.CheckConstraint(condition=Q(profile_a__lt=F("profile_b")), name="connection_ordered"),
            models.UniqueConstraint(
                fields=["profile_a", "profile_b"], condition=Q(status="active"), name="one_active_connection"
            ),
        ]


class Shortlist(BaseModel):
    """Shared between the candidate and guardians holding manage_shortlist; `added_by` shows who."""

    owner_profile = models.ForeignKey(
        "candidates.CandidateProfile", on_delete=models.CASCADE, related_name="shortlist_entries"
    )
    profile = models.ForeignKey("candidates.CandidateProfile", on_delete=models.CASCADE, related_name="+")
    added_by = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT, related_name="+")
    note = models.CharField(max_length=300, blank=True)

    class Meta:
        db_table = "shortlists"
        ordering = ["-created_at"]
        constraints = [
            models.UniqueConstraint(fields=["owner_profile", "profile"], name="uniq_shortlist_entry"),
            models.CheckConstraint(condition=~Q(owner_profile=F("profile")), name="shortlist_not_self"),
        ]


class BlockedProfile(BaseModel):
    blocker = models.ForeignKey(
        "candidates.CandidateProfile", on_delete=models.CASCADE, related_name="blocks_made"
    )
    blocked = models.ForeignKey("candidates.CandidateProfile", on_delete=models.CASCADE, related_name="+")

    class Meta:
        db_table = "blocked_users"
        constraints = [
            models.UniqueConstraint(fields=["blocker", "blocked"], name="uniq_block_pair"),
            models.CheckConstraint(condition=~Q(blocker=F("blocked")), name="block_not_self"),
        ]


class RecentlyViewed(BaseModel):
    """The viewer's own "recently viewed" list (PRD §3 Discover). One row per viewer and profile,
    refreshed on each view. It is never shown to the viewed member ("who viewed me" is not built),
    and the list re-checks visibility every time it is read."""

    viewer = models.ForeignKey(
        "candidates.CandidateProfile", on_delete=models.CASCADE, related_name="recently_viewed"
    )
    profile = models.ForeignKey("candidates.CandidateProfile", on_delete=models.CASCADE, related_name="+")
    last_viewed_at = models.DateTimeField()

    class Meta:
        db_table = "recently_viewed_profiles"
        constraints = [
            models.UniqueConstraint(fields=["viewer", "profile"], name="one_recent_view_per_profile"),
            models.CheckConstraint(condition=~Q(viewer=F("profile")), name="recent_view_not_self"),
        ]
        indexes = [models.Index(fields=["viewer", "-last_viewed_at"])]
