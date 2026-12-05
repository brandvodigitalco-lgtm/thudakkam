"""Candidate profiles — Phase 2 minimum integration needed by the Phase 3 guardian system.

Design notes (documented in PHASE_3_REPORT §3 and DATABASE_SCHEMA §3.3):
* Profile sections (personal, religion, location, education/career, family, horoscope) are
  columns on `candidate_profiles` for this minimum build. Field groups are declared in
  `candidates.fields.SECTIONS` so that delegated editing can be authorised per section.
* Partner preferences, privacy settings and photos are separate tables because they are
  authorised separately (preferences scope; privacy is candidate-only; photos scope).
* Every optional cultural / horoscope column is NULL-able (D-3); eligibility uses
  `partner_preferences.seeking_genders` on both sides, never gender alone (D-10).
"""

import secrets

from django.conf import settings
from django.db import models
from django.db.models import Q

from core.models import BaseModel, ImmutableModel

PROFILE_CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"


def new_profile_code() -> str:
    return "TK" + "".join(secrets.choice(PROFILE_CODE_ALPHABET) for _ in range(8))


class MaritalStatus(models.TextChoices):
    NEVER_MARRIED = "never_married"
    DIVORCED = "divorced"
    WIDOWED = "widowed"
    AWAITING_DIVORCE = "awaiting_divorce"
    ANNULLED = "annulled"


class EducationLevel(models.TextChoices):
    HIGH_SCHOOL = "high_school"
    DIPLOMA = "diploma"
    BACHELORS = "bachelors"
    MASTERS = "masters"
    DOCTORATE = "doctorate"
    OTHER = "other"


class CandidateProfile(BaseModel):
    class Status(models.TextChoices):
        DRAFT = "draft"
        SUBMITTED = "submitted"
        CHANGES_REQUIRED = "changes_required"
        APPROVED = "approved"
        REJECTED = "rejected"
        PAUSED = "paused"

    class CreatedVia(models.TextChoices):
        SELF = "self"
        GUARDIAN = "guardian"
        BROKER = "broker"

    class Diet(models.TextChoices):
        VEG = "veg"
        NON_VEG = "non_veg"
        EGGETARIAN = "eggetarian"
        VEGAN = "vegan"

    class EmployerType(models.TextChoices):
        PRIVATE = "private"
        GOVERNMENT = "government"
        BUSINESS = "business"
        SELF_EMPLOYED = "self_employed"
        NOT_WORKING = "not_working"

    class FamilyType(models.TextChoices):
        NUCLEAR = "nuclear"
        JOINT = "joint"
        OTHER = "other"

    owner_user = models.OneToOneField(
        settings.AUTH_USER_MODEL,
        null=True,
        blank=True,
        on_delete=models.PROTECT,
        related_name="candidate_profile",
    )
    created_by = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT, related_name="+")
    created_via = models.CharField(max_length=10, choices=CreatedVia.choices, default=CreatedVia.SELF)
    profile_code = models.CharField(max_length=12, unique=True, default=new_profile_code, editable=False)

    # Identity — guardians can only *suggest* changes to these (candidates.fields.IDENTITY).
    display_name = models.CharField(max_length=100, blank=True)
    gender = models.CharField(max_length=20, blank=True)
    date_of_birth = models.DateField(null=True, blank=True)
    marital_status = models.CharField(max_length=20, choices=MaritalStatus.choices, blank=True)

    # Personal
    height_cm = models.PositiveSmallIntegerField(null=True, blank=True)
    diet = models.CharField(max_length=12, choices=Diet.choices, blank=True)
    mother_tongue = models.ForeignKey(
        "core.Language", null=True, blank=True, on_delete=models.PROTECT, related_name="+"
    )
    # Religion and community — optional (D-3)
    religion = models.ForeignKey(
        "core.Religion", null=True, blank=True, on_delete=models.PROTECT, related_name="+"
    )
    community = models.ForeignKey(
        "core.Community", null=True, blank=True, on_delete=models.PROTECT, related_name="+"
    )
    sub_community = models.ForeignKey(
        "core.SubCommunity", null=True, blank=True, on_delete=models.PROTECT, related_name="+"
    )
    # Location (free-text city, P2D provisional)
    current_country = models.ForeignKey(
        "core.Country", null=True, blank=True, on_delete=models.PROTECT, related_name="+"
    )
    current_state = models.ForeignKey(
        "core.Location", null=True, blank=True, on_delete=models.PROTECT, related_name="+"
    )
    city = models.CharField(max_length=100, blank=True)
    # Education and career
    education_level = models.CharField(max_length=20, choices=EducationLevel.choices, blank=True)
    field_of_study = models.CharField(max_length=120, blank=True)
    occupation = models.CharField(max_length=120, blank=True)
    employer_type = models.CharField(max_length=20, choices=EmployerType.choices, blank=True)
    # About (moderated text)
    about = models.TextField(max_length=2000, blank=True)
    # Family
    family_type = models.CharField(max_length=10, choices=FamilyType.choices, blank=True)
    father_occupation = models.CharField(max_length=120, blank=True)
    mother_occupation = models.CharField(max_length=120, blank=True)
    siblings = models.CharField(max_length=200, blank=True)
    about_family = models.TextField(max_length=2000, blank=True)
    # Horoscope — optional (D-3)
    nakshatra = models.ForeignKey(
        "core.Nakshatra", null=True, blank=True, on_delete=models.PROTECT, related_name="+"
    )
    rashi = models.ForeignKey("core.Rashi", null=True, blank=True, on_delete=models.PROTECT, related_name="+")

    status = models.CharField(max_length=20, choices=Status.choices, default=Status.DRAFT, db_index=True)
    status_reason_text = models.CharField(max_length=500, blank=True)
    completeness_pct = models.PositiveSmallIntegerField(default=0)
    # Optimistic concurrency: every write increments it; a stale `version` → 409 edit_conflict.
    version = models.PositiveIntegerField(default=1)
    submitted_at = models.DateTimeField(null=True, blank=True)
    approved_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        db_table = "candidate_profiles"
        indexes = [
            models.Index(fields=["status", "gender"], name="cand_status_gender_idx"),
            models.Index(fields=["date_of_birth"], name="cand_dob_idx"),
        ]
        constraints = [
            models.CheckConstraint(
                condition=Q(
                    status__in=["draft", "submitted", "changes_required", "approved", "rejected", "paused"]
                ),
                name="candidate_status_valid",
            ),
            models.CheckConstraint(
                condition=Q(height_cm__isnull=True) | Q(height_cm__gte=90, height_cm__lte=250),
                name="candidate_height_range",
            ),
        ]

    def __str__(self) -> str:
        return self.profile_code

    @property
    def is_owner_active(self) -> bool:
        return self.owner_user_id is not None and self.owner_user.status == "active"


class PartnerPreferences(BaseModel):
    """D-10: every column empty means "no preference". Hard filters: seeking_genders, age,
    marital status and countries whenever set; height and cultural filters only when listed
    in `must_have`. `include_unspecified` decides whether a blank field satisfies a filter."""

    profile = models.OneToOneField(CandidateProfile, on_delete=models.CASCADE, related_name="preferences")
    seeking_genders = models.JSONField(default=list, blank=True)
    age_min = models.PositiveSmallIntegerField(null=True, blank=True)
    age_max = models.PositiveSmallIntegerField(null=True, blank=True)
    height_min_cm = models.PositiveSmallIntegerField(null=True, blank=True)
    height_max_cm = models.PositiveSmallIntegerField(null=True, blank=True)
    marital_statuses = models.JSONField(default=list, blank=True)
    countries = models.ManyToManyField("core.Country", blank=True, related_name="+")
    religions = models.ManyToManyField("core.Religion", blank=True, related_name="+")
    communities = models.ManyToManyField("core.Community", blank=True, related_name="+")
    # Optional cultural filters (D-3): hard only when listed in must_have.
    sub_communities = models.ManyToManyField("core.SubCommunity", blank=True, related_name="+")
    mother_tongues = models.ManyToManyField("core.Language", blank=True, related_name="+")
    nakshatras = models.ManyToManyField("core.Nakshatra", blank=True, related_name="+")
    rashis = models.ManyToManyField("core.Rashi", blank=True, related_name="+")
    must_have = models.JSONField(default=list, blank=True)
    include_unspecified = models.JSONField(default=dict, blank=True)
    about_partner = models.TextField(max_length=1000, blank=True)
    version = models.PositiveIntegerField(default=1)

    class Meta:
        db_table = "partner_preferences"
        constraints = [
            models.CheckConstraint(
                condition=Q(age_min__isnull=True) | Q(age_min__gte=18), name="pref_age_min_adult"
            ),
            models.CheckConstraint(
                condition=Q(age_max__isnull=True) | Q(age_max__gte=18), name="pref_age_max_adult"
            ),
            models.CheckConstraint(
                condition=Q(age_min__isnull=True)
                | Q(age_max__isnull=True)
                | Q(age_min__lte=models.F("age_max")),
                name="pref_age_order",
            ),
        ]


class ProfilePrivacySettings(BaseModel):
    """Candidate-only. Guardians and brokers can never modify these (Phase 3 rule)."""

    class Visibility(models.TextChoices):
        MEMBERS = "members"
        AFTER_INTEREST = "after_interest"
        AFTER_MUTUAL = "after_mutual"
        ONLY_ME = "only_me"

    profile = models.OneToOneField(CandidateProfile, on_delete=models.CASCADE, related_name="privacy")
    profile_visibility = models.CharField(max_length=10, default="members")  # members | hidden
    photo_visibility = models.CharField(max_length=20, default=Visibility.MEMBERS)
    cultural_visibility = models.CharField(max_length=20, default=Visibility.MEMBERS)
    family_visibility = models.CharField(max_length=20, default=Visibility.AFTER_INTEREST)
    contact_visibility = models.CharField(max_length=20, default="nobody")  # nobody | mutual_connections
    interest_permission = models.CharField(max_length=20, default="all_eligible")  # all_eligible | nobody

    class Meta:
        db_table = "profile_privacy_settings"
        constraints = [
            models.CheckConstraint(
                condition=Q(profile_visibility__in=["members", "hidden"]), name="privacy_profile_vis"
            ),
            models.CheckConstraint(
                condition=Q(photo_visibility__in=["members", "after_interest", "after_mutual"]),
                name="privacy_photo_vis",
            ),
            models.CheckConstraint(
                condition=Q(cultural_visibility__in=["members", "after_interest", "after_mutual", "only_me"]),
                name="privacy_cultural_vis",
            ),
            models.CheckConstraint(
                condition=Q(family_visibility__in=["members", "after_interest", "after_mutual", "only_me"]),
                name="privacy_family_vis",
            ),
            models.CheckConstraint(
                condition=Q(contact_visibility__in=["nobody", "mutual_connections"]),
                name="privacy_contact_vis",
            ),
            models.CheckConstraint(
                condition=Q(interest_permission__in=["all_eligible", "nobody"]), name="privacy_interest_perm"
            ),
        ]


def photo_upload_path(instance, filename: str) -> str:
    # Opaque key: no names, phone numbers or original file names in storage keys.
    return f"profile_photos/{instance.profile_id}/{instance.id}.{instance.extension}"


class ProfilePhoto(BaseModel):
    class Moderation(models.TextChoices):
        PENDING = "pending"
        APPROVED = "approved"
        REJECTED = "rejected"

    profile = models.ForeignKey(CandidateProfile, on_delete=models.CASCADE, related_name="photos")
    image = models.FileField(upload_to=photo_upload_path, max_length=200)
    extension = models.CharField(max_length=5)
    content_type = models.CharField(max_length=30)
    size_bytes = models.PositiveIntegerField()
    width = models.PositiveIntegerField()
    height = models.PositiveIntegerField()
    sha256 = models.CharField(max_length=64)
    is_primary = models.BooleanField(default=False)
    moderation_status = models.CharField(
        max_length=10, choices=Moderation.choices, default=Moderation.PENDING
    )
    uploaded_by = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT, related_name="+")

    class Meta:
        db_table = "profile_photos"
        ordering = ["-is_primary", "created_at"]
        constraints = [
            models.UniqueConstraint(
                fields=["profile"], condition=Q(is_primary=True), name="one_primary_photo_per_profile"
            ),
        ]


class ProfileChange(ImmutableModel):
    """Append-only change history for a candidate profile (who changed what, and how)."""

    class ActorRole(models.TextChoices):
        CANDIDATE = "candidate"
        GUARDIAN = "guardian"
        BROKER = "broker"
        MODERATOR = "moderator"

    profile = models.ForeignKey(CandidateProfile, on_delete=models.CASCADE, related_name="changes")
    changed_by = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT, related_name="+")
    actor_role = models.CharField(max_length=20, choices=ActorRole.choices)
    area = models.CharField(max_length=20)  # profile | preferences | photos
    section = models.CharField(max_length=30, blank=True)
    field = models.CharField(max_length=40)
    old_value = models.JSONField(null=True, blank=True)
    new_value = models.JSONField(null=True, blank=True)
    suggestion_id = models.UUIDField(null=True, blank=True)

    class Meta:
        db_table = "profile_changes"
        indexes = [models.Index(fields=["profile", "-created_at"], name="profile_change_recent_idx")]


class ProfileReview(ImmutableModel):
    """Append-only record of each moderation decision on a profile (Phase 5). The candidate sees
    the decision and reason; the reviewer is visible to admins only."""

    class Decision(models.TextChoices):
        APPROVE = "approve"
        REQUEST_CHANGES = "request_changes"
        REJECT = "reject"

    profile = models.ForeignKey(CandidateProfile, on_delete=models.CASCADE, related_name="reviews")
    reviewer = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT, related_name="+")
    decision = models.CharField(max_length=20, choices=Decision.choices)
    reason = models.CharField(max_length=500, blank=True)
    profile_version = models.PositiveIntegerField()

    class Meta:
        db_table = "profile_reviews"
        indexes = [models.Index(fields=["profile", "-created_at"], name="profile_review_recent_idx")]
