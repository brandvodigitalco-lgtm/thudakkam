"""Parent & guardian system (Phase 3).

Rules enforced by these tables together with guardians.services / guardians.access:
* A guardian is linked to a candidate only after the candidate signs in and explicitly
  accepts an invitation. Nothing links automatically from a phone, email or claimed relation.
* Accepting an invitation grants **no** permission scopes. Each scope is a separate grant by
  the candidate, revocable at any time; revocation takes effect on the next request because
  every delegated request re-reads these rows (no caching).
* Each guardian has their own relationship row, scopes and history; a guardian can never
  change another guardian's permissions.
"""

from django.conf import settings
from django.db import models
from django.db.models import Q

from core.models import BaseModel, ImmutableModel


class RelationshipType(models.TextChoices):
    FATHER = "father"
    MOTHER = "mother"
    LEGAL_GUARDIAN = "legal_guardian"
    OTHER = "other"


class Scope(models.TextChoices):
    VIEW_PROFILE = "view_profile"
    EDIT_PROFILE = "edit_profile"
    MANAGE_PHOTOS = "manage_photos"
    MANAGE_PREFERENCES = "manage_preferences"
    SEARCH_MATCHES = "search_matches"
    MANAGE_SHORTLIST = "manage_shortlist"
    SUGGEST_MATCHES = "suggest_matches"
    SEND_INTEREST = "send_interest"
    VIEW_INTEREST_STATUS = "view_interest_status"
    COORDINATE_FAMILY = "coordinate_family"


# A scope that needs another scope to be meaningful. Granting checks it; revoking the base
# scope revokes the dependants in the same transaction.
SCOPE_REQUIRES: dict[str, str] = {
    Scope.EDIT_PROFILE: Scope.VIEW_PROFILE,
    Scope.MANAGE_PHOTOS: Scope.VIEW_PROFILE,
    Scope.MANAGE_SHORTLIST: Scope.SEARCH_MATCHES,
    Scope.SUGGEST_MATCHES: Scope.SEARCH_MATCHES,
    Scope.SEND_INTEREST: Scope.SEARCH_MATCHES,
}


class GuardianProfile(BaseModel):
    user = models.OneToOneField(
        settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="guardian_profile"
    )
    city = models.CharField(max_length=100, blank=True)
    country = models.ForeignKey(
        "core.Country", null=True, blank=True, on_delete=models.PROTECT, related_name="+"
    )
    about = models.CharField(max_length=500, blank=True)

    class Meta:
        db_table = "guardian_profiles"


class GuardianInvitation(BaseModel):
    class Status(models.TextChoices):
        PENDING = "pending"
        ACCEPTED = "accepted"
        REJECTED = "rejected"
        CANCELLED = "cancelled"
        EXPIRED = "expired"

    class Channel(models.TextChoices):
        PHONE = "phone"
        EMAIL = "email"

    guardian = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="guardian_invitations"
    )
    relationship_type = models.CharField(max_length=20, choices=RelationshipType.choices)
    channel = models.CharField(max_length=5, choices=Channel.choices)
    # The contact is never stored in clear: a keyed HMAC for matching plus a masked hint.
    contact_hash = models.CharField(max_length=64, db_index=True)
    contact_masked = models.CharField(max_length=60)
    # Secret link token: only its SHA-256 is stored; the token itself goes to the contact.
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
        db_table = "guardian_invitations"
        constraints = [
            models.UniqueConstraint(
                fields=["guardian", "contact_hash"],
                condition=Q(status="pending"),
                name="one_pending_invitation_per_contact",
            ),
        ]


class CandidateGuardian(BaseModel):
    class Status(models.TextChoices):
        ACTIVE = "active"
        REVOKED = "revoked"  # ended by the candidate
        LEFT = "left"  # ended by the guardian

    candidate_profile = models.ForeignKey(
        "candidates.CandidateProfile", on_delete=models.CASCADE, related_name="guardian_links"
    )
    guardian = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="guardian_links"
    )
    relationship_type = models.CharField(max_length=20, choices=RelationshipType.choices)
    invitation = models.OneToOneField(
        GuardianInvitation, null=True, blank=True, on_delete=models.SET_NULL, related_name="+"
    )
    status = models.CharField(max_length=10, choices=Status.choices, default=Status.ACTIVE, db_index=True)
    linked_at = models.DateTimeField()
    ended_at = models.DateTimeField(null=True, blank=True)
    ended_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.PROTECT, related_name="+"
    )

    class Meta:
        db_table = "candidate_guardians"
        constraints = [
            models.UniqueConstraint(
                fields=["candidate_profile", "guardian"],
                condition=Q(status="active"),
                name="one_active_link_per_guardian",
            ),
        ]


class GuardianPermission(BaseModel):
    """One row per grant. Revocation sets `revoked_at`; a later re-grant is a new row, so the
    table itself is the grant history for each (relationship, scope)."""

    relationship = models.ForeignKey(CandidateGuardian, on_delete=models.CASCADE, related_name="permissions")
    scope = models.CharField(max_length=30, choices=Scope.choices)
    # For edit_profile: the profile sections the guardian may edit (candidates.fields).
    fields = models.JSONField(default=list, blank=True)
    granted_at = models.DateTimeField()
    granted_by = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT, related_name="+")
    revoked_at = models.DateTimeField(null=True, blank=True)
    revoked_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.PROTECT, related_name="+"
    )

    class Meta:
        db_table = "guardian_permissions"
        indexes = [models.Index(fields=["relationship", "scope"], name="guardian_perm_lookup_idx")]
        constraints = [
            models.UniqueConstraint(
                fields=["relationship", "scope"],
                condition=Q(revoked_at__isnull=True),
                name="one_active_grant_per_scope",
            ),
        ]


class ProfileChangeSuggestion(BaseModel):
    class Status(models.TextChoices):
        PENDING = "pending"
        ACCEPTED = "accepted"
        REJECTED = "rejected"
        WITHDRAWN = "withdrawn"
        CONFLICT = "conflict"  # the profile changed after the suggestion; cannot apply as-is

    relationship = models.ForeignKey(
        CandidateGuardian, on_delete=models.CASCADE, related_name="profile_suggestions"
    )
    candidate_profile = models.ForeignKey(
        "candidates.CandidateProfile", on_delete=models.CASCADE, related_name="change_suggestions"
    )
    suggested_by = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT, related_name="+")
    area = models.CharField(max_length=20)  # profile | preferences
    changes = models.JSONField()
    base_version = models.PositiveIntegerField()
    note = models.CharField(max_length=300, blank=True)
    status = models.CharField(max_length=10, choices=Status.choices, default=Status.PENDING, db_index=True)
    decided_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        db_table = "profile_change_suggestions"


class GuardianMatchSuggestion(BaseModel):
    class Status(models.TextChoices):
        PENDING = "pending"
        APPROVED = "approved"  # candidate approved; an interest was sent by the candidate
        DISMISSED = "dismissed"
        WITHDRAWN = "withdrawn"
        UNAVAILABLE = "unavailable"  # the suggested profile is no longer eligible

    relationship = models.ForeignKey(
        CandidateGuardian, on_delete=models.CASCADE, related_name="match_suggestions"
    )
    candidate_profile = models.ForeignKey(
        "candidates.CandidateProfile", on_delete=models.CASCADE, related_name="match_suggestions"
    )
    suggested_profile = models.ForeignKey(
        "candidates.CandidateProfile", on_delete=models.CASCADE, related_name="+"
    )
    suggested_by = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT, related_name="+")
    note = models.CharField(max_length=300, blank=True)
    status = models.CharField(max_length=12, choices=Status.choices, default=Status.PENDING, db_index=True)
    interest = models.ForeignKey(
        "matchmaking.InterestRequest", null=True, blank=True, on_delete=models.SET_NULL, related_name="+"
    )
    decided_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        db_table = "guardian_match_suggestions"
        constraints = [
            models.UniqueConstraint(
                fields=["candidate_profile", "suggested_profile"],
                condition=Q(status="pending"),
                name="one_pending_match_suggestion",
            ),
        ]


class FamilyNote(BaseModel):
    """Family coordination thread for one candidate: visible to the candidate and to guardians
    holding coordinate_family. Never visible to the other candidate or their family."""

    candidate_profile = models.ForeignKey(
        "candidates.CandidateProfile", on_delete=models.CASCADE, related_name="family_notes"
    )
    author = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT, related_name="+")
    about_profile = models.ForeignKey(
        "candidates.CandidateProfile", null=True, blank=True, on_delete=models.SET_NULL, related_name="+"
    )
    body = models.TextField(max_length=1000)

    class Meta:
        db_table = "family_notes"
        ordering = ["-created_at"]


class GuardianActivity(ImmutableModel):
    """What each guardian did for a candidate, shown to the candidate (transparency).
    Security-relevant events are also written to audit_logs."""

    candidate_profile = models.ForeignKey(
        "candidates.CandidateProfile", on_delete=models.CASCADE, related_name="guardian_activity"
    )
    relationship = models.ForeignKey(CandidateGuardian, on_delete=models.CASCADE, related_name="activity")
    actor = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT, related_name="+")
    action = models.CharField(max_length=60)
    target_type = models.CharField(max_length=40, blank=True)
    target_id = models.CharField(max_length=64, blank=True)
    details = models.JSONField(default=dict, blank=True)

    class Meta:
        db_table = "guardian_activity"
        indexes = [
            models.Index(fields=["candidate_profile", "-created_at"], name="guardian_activity_recent_idx")
        ]
