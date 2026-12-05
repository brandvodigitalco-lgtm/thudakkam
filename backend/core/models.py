"""Shared foundation models: base classes, reference data, consent ledger, audit log,
CMS pages, translation strings and platform settings (DATABASE_SCHEMA.md §3.2)."""

import uuid

from django.conf import settings
from django.db import models
from django.utils import timezone
from django.utils.translation import get_language


class BaseModel(models.Model):
    """UUID primary key + UTC timestamps for every table."""

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    created_at = models.DateTimeField(auto_now_add=True, db_index=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        abstract = True


class ImmutableRecordError(Exception):
    """Raised when code tries to modify or delete an insert-only record."""


class ImmutableQuerySet(models.QuerySet):
    def update(self, **kwargs):
        raise ImmutableRecordError(f"{self.model.__name__} records are immutable")

    def delete(self):
        raise ImmutableRecordError(f"{self.model.__name__} records are immutable")


class ImmutableModel(models.Model):
    """Insert-only table. Updates and deletes are refused at the ORM level; in production the
    application database role additionally has no UPDATE/DELETE grant on these tables."""

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    created_at = models.DateTimeField(auto_now_add=True, db_index=True)

    objects = ImmutableQuerySet.as_manager()

    class Meta:
        abstract = True

    def save(self, *args, **kwargs):
        if not self._state.adding:
            raise ImmutableRecordError(f"{type(self).__name__} records are immutable")
        super().save(*args, **kwargs)

    def delete(self, *args, **kwargs):
        raise ImmutableRecordError(f"{type(self).__name__} records are immutable")


class LocalisedNameMixin(models.Model):
    """English + Malayalam names; `name` returns the one for the active language."""

    name_en = models.CharField(max_length=150)
    name_ml = models.CharField(max_length=150, blank=True)

    class Meta:
        abstract = True

    def __str__(self) -> str:
        return self.name_en

    @property
    def name(self) -> str:
        if (get_language() or "en").startswith("ml") and self.name_ml:
            return self.name_ml
        return self.name_en


class ReferenceModel(BaseModel, LocalisedNameMixin):
    is_active = models.BooleanField(default=True)
    sort_order = models.PositiveIntegerField(default=1000)

    class Meta:
        abstract = True
        ordering = ["sort_order", "name_en"]


# ---------------------------------------------------------------- reference data


class Country(ReferenceModel):
    iso2 = models.CharField(max_length=2, unique=True)
    dial_code = models.CharField(max_length=6, blank=True)
    default_currency = models.CharField(max_length=3, blank=True)

    class Meta(ReferenceModel.Meta):
        db_table = "countries"
        verbose_name_plural = "countries"


class Location(ReferenceModel):
    class Type(models.TextChoices):
        STATE = "state", "State / province"
        DISTRICT = "district", "District"
        CITY = "city", "City / town"

    country = models.ForeignKey(Country, on_delete=models.PROTECT, related_name="locations")
    parent = models.ForeignKey(
        "self", null=True, blank=True, on_delete=models.PROTECT, related_name="children"
    )
    type = models.CharField(max_length=20, choices=Type.choices)
    code = models.CharField(max_length=40, blank=True)

    class Meta(ReferenceModel.Meta):
        db_table = "locations"
        indexes = [models.Index(fields=["country", "parent"])]
        constraints = [
            models.UniqueConstraint(
                fields=["country", "parent", "name_en"], name="uniq_location_name_per_parent"
            )
        ]


class Language(ReferenceModel):
    code = models.CharField(max_length=12, unique=True)

    class Meta(ReferenceModel.Meta):
        db_table = "languages"


class Religion(ReferenceModel):
    code = models.CharField(max_length=40, unique=True)

    class Meta(ReferenceModel.Meta):
        db_table = "religions"


class Community(ReferenceModel):
    religion = models.ForeignKey(
        Religion, null=True, blank=True, on_delete=models.PROTECT, related_name="communities"
    )
    code = models.CharField(max_length=60)

    class Meta(ReferenceModel.Meta):
        db_table = "communities"
        verbose_name_plural = "communities"
        constraints = [models.UniqueConstraint(fields=["religion", "code"], name="uniq_community_code")]


class SubCommunity(ReferenceModel):
    """Optional sub-caste / sub-community (D-3). Admin-managed list."""

    community = models.ForeignKey(Community, on_delete=models.PROTECT, related_name="sub_communities")
    code = models.CharField(max_length=60)

    class Meta(ReferenceModel.Meta):
        db_table = "sub_communities"
        verbose_name_plural = "sub-communities"
        constraints = [models.UniqueConstraint(fields=["community", "code"], name="uniq_sub_community_code")]


class Nakshatra(ReferenceModel):
    """Birth star (D-3), 27 entries."""

    code = models.CharField(max_length=40, unique=True)
    number = models.PositiveSmallIntegerField(unique=True)

    class Meta(ReferenceModel.Meta):
        db_table = "nakshatras"
        ordering = ["number"]


class Rashi(ReferenceModel):
    """Moon sign (D-3), 12 entries."""

    code = models.CharField(max_length=40, unique=True)
    number = models.PositiveSmallIntegerField(unique=True)

    class Meta(ReferenceModel.Meta):
        db_table = "rashis"
        ordering = ["number"]


# ---------------------------------------------------------------- consent and audit


class ConsentRecord(ImmutableModel):
    """Append-only consent ledger (PDF §10). Each grant, change or revocation is a new row.

    `candidate_profile_id` becomes a foreign key when the candidates app adds its model
    in Phase 2; it is a plain UUID until then so the ledger exists from Phase 1."""

    class GranteeType(models.TextChoices):
        GUARDIAN = "guardian"
        BROKER = "broker"
        PLATFORM = "platform"
        CONTACT_SHARE = "contact_share"

    class Action(models.TextChoices):
        GRANTED = "granted"
        MODIFIED = "modified"
        REVOKED = "revoked"
        EXPIRED = "expired"
        DECLINED = "declined"

    candidate_profile_id = models.UUIDField(db_index=True)
    actor = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT, related_name="+")
    grantee_type = models.CharField(max_length=20, choices=GranteeType.choices)
    grantee_id = models.UUIDField()
    action = models.CharField(max_length=20, choices=Action.choices)
    scopes = models.JSONField(default=list)
    policy_version = models.CharField(max_length=20)
    ip = models.GenericIPAddressField(null=True, blank=True)
    user_agent = models.CharField(max_length=300, blank=True)
    occurred_at = models.DateTimeField(default=timezone.now)

    class Meta:
        db_table = "consent_records"
        indexes = [
            models.Index(fields=["candidate_profile_id", "occurred_at"]),
            models.Index(fields=["grantee_type", "grantee_id"]),
        ]

    def __str__(self) -> str:
        return f"{self.action} {self.grantee_type} @ {self.occurred_at:%Y-%m-%d}"


class AuditLog(ImmutableModel):
    """Append-only record of every privileged or security-relevant action."""

    actor = models.ForeignKey(
        settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.PROTECT, related_name="+"
    )
    actor_role = models.CharField(max_length=40, blank=True)
    action = models.CharField(max_length=80)
    target_type = models.CharField(max_length=60, blank=True)
    target_id = models.CharField(max_length=64, blank=True)
    reason_code = models.CharField(max_length=60, blank=True)
    reason_text = models.TextField(blank=True)
    before = models.JSONField(null=True, blank=True)
    after = models.JSONField(null=True, blank=True)
    ip = models.GenericIPAddressField(null=True, blank=True)
    user_agent = models.CharField(max_length=300, blank=True)
    request_id = models.CharField(max_length=64, blank=True)
    occurred_at = models.DateTimeField(default=timezone.now)

    class Meta:
        db_table = "audit_logs"
        ordering = ["-occurred_at"]
        indexes = [
            models.Index(fields=["target_type", "target_id"]),
            models.Index(fields=["actor", "occurred_at"]),
            models.Index(fields=["action", "occurred_at"]),
        ]

    def __str__(self) -> str:
        return f"{self.action} {self.target_type}:{self.target_id}"


# ---------------------------------------------------------------- CMS, translations, settings


class CMSPage(BaseModel):
    class Status(models.TextChoices):
        DRAFT = "draft"
        PUBLISHED = "published"

    slug = models.SlugField(max_length=80)
    locale = models.CharField(max_length=5, choices=settings.LANGUAGES)
    title = models.CharField(max_length=200)
    body = models.TextField(help_text="Plain text or sanitised Markdown")
    status = models.CharField(max_length=10, choices=Status.choices, default=Status.DRAFT)
    version = models.PositiveIntegerField(default=1)
    published_at = models.DateTimeField(null=True, blank=True)
    updated_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL, related_name="+"
    )

    class Meta:
        db_table = "cms_pages"
        constraints = [
            models.UniqueConstraint(fields=["slug", "locale", "version"], name="uniq_cms_slug_locale_version")
        ]
        indexes = [models.Index(fields=["slug", "locale", "status"])]

    def __str__(self) -> str:
        return f"{self.slug} ({self.locale}) v{self.version}"


class TranslationString(BaseModel):
    """Admin-editable strings (notification/SMS templates, CMS snippets) in both languages."""

    namespace = models.CharField(max_length=60)
    key = models.CharField(max_length=120)
    value_en = models.TextField()
    value_ml = models.TextField(blank=True)
    updated_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL, related_name="+"
    )

    class Meta:
        db_table = "translation_strings"
        constraints = [models.UniqueConstraint(fields=["namespace", "key"], name="uniq_translation_key")]

    def __str__(self) -> str:
        return f"{self.namespace}.{self.key}"

    def value_for(self, language: str) -> str:
        return self.value_ml if language.startswith("ml") and self.value_ml else self.value_en


class SettingChange(ImmutableModel):
    """History of platform-setting changes (Phase 5), used for review and rollback."""

    key = models.CharField(max_length=100, db_index=True)
    before = models.JSONField(null=True)
    after = models.JSONField(null=True)
    changed_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL, related_name="+"
    )
    reason_code = models.CharField(max_length=60, blank=True)
    reason_text = models.CharField(max_length=2000, blank=True)
    rollback_of = models.UUIDField(null=True, blank=True)

    class Meta:
        db_table = "platform_setting_changes"
        ordering = ["-created_at"]

    def __str__(self) -> str:
        return f"{self.key} @ {self.created_at:%Y-%m-%d %H:%M}"


class PlatformSetting(BaseModel):
    """Key/value configuration editable by super admins. Only keys declared in
    core.platform_settings.DEFAULTS are accepted."""

    key = models.CharField(max_length=100, unique=True)
    value = models.JSONField()
    description = models.CharField(max_length=300, blank=True)
    updated_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL, related_name="+"
    )

    class Meta:
        db_table = "platform_settings"

    def __str__(self) -> str:
        return self.key
