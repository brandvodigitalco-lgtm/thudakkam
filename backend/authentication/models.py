"""Identity and access (DATABASE_SCHEMA.md §3.1).

D-1/D-15: phone (E.164, +91 at launch) and email are both mandatory and unique.
D-16: mobile OTP is required on every login; a password, when enabled, is an extra factor."""

import uuid
from functools import cached_property

from django.contrib.auth.base_user import AbstractBaseUser, BaseUserManager
from django.contrib.auth.models import PermissionsMixin
from django.db import models
from django.db.models.functions import Lower
from django.utils import timezone

from core.models import BaseModel


class RoleCode(models.TextChoices):
    CANDIDATE = "candidate", "Candidate"
    GUARDIAN = "guardian", "Parent / guardian"
    BROKER_OWNER = "broker_owner", "Broker owner"
    BROKER_STAFF = "broker_staff", "Broker staff"
    MODERATOR = "moderator", "Moderator"
    VERIFICATION_OFFICER = "verification_officer", "Verification officer"
    FINANCE_ADMIN = "finance_admin", "Finance admin"
    SUPPORT_ADMIN = "support_admin", "Support admin"
    SUPER_ADMIN = "super_admin", "Super admin"


PRIVILEGED_ROLES = frozenset(
    {
        RoleCode.MODERATOR,
        RoleCode.VERIFICATION_OFFICER,
        RoleCode.FINANCE_ADMIN,
        RoleCode.SUPPORT_ADMIN,
        RoleCode.SUPER_ADMIN,
    }
)
SELF_REGISTRATION_ROLES = frozenset({RoleCode.CANDIDATE, RoleCode.GUARDIAN, RoleCode.BROKER_OWNER})


class UserManager(BaseUserManager):
    use_in_migrations = True

    def create_user(self, phone: str, email: str, full_name: str, password: str | None = None, **extra):
        if not phone or not email:
            raise ValueError("Phone and email are both required (D-15)")
        user = self.model(phone=phone, email=email.strip().lower(), full_name=full_name.strip(), **extra)
        if password:
            user.set_password(password)
        else:
            user.set_unusable_password()
        user.save(using=self._db)
        return user

    def create_superuser(self, phone, email, full_name, password=None, **extra):
        extra.setdefault("is_staff", True)
        extra.setdefault("is_superuser", True)
        extra.setdefault("phone_verified_at", timezone.now())
        return self.create_user(phone, email, full_name, password, **extra)


class User(AbstractBaseUser, PermissionsMixin):
    class Status(models.TextChoices):
        ACTIVE = "active", "Active"
        SUSPENDED = "suspended", "Suspended"
        DEACTIVATED = "deactivated", "Deactivated"
        DELETED = "deleted", "Deleted"

    class LanguageChoice(models.TextChoices):
        EN = "en", "English"
        ML = "ml", "Malayalam"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    phone = models.CharField(max_length=20, unique=True, help_text="E.164")
    phone_verified_at = models.DateTimeField()
    email = models.EmailField(max_length=254)
    email_verified_at = models.DateTimeField(null=True, blank=True)
    full_name = models.CharField(max_length=150)
    preferred_language = models.CharField(
        max_length=5, choices=LanguageChoice.choices, default=LanguageChoice.EN
    )
    status = models.CharField(max_length=20, choices=Status.choices, default=Status.ACTIVE, db_index=True)
    country_of_residence = models.ForeignKey(
        "core.Country", null=True, blank=True, on_delete=models.PROTECT, related_name="+"
    )
    is_adult_confirmed_at = models.DateTimeField(null=True, blank=True)
    terms_version_accepted = models.CharField(max_length=20, blank=True)
    failed_login_count = models.PositiveSmallIntegerField(default=0)
    locked_until = models.DateTimeField(null=True, blank=True)
    last_login_ip = models.GenericIPAddressField(null=True, blank=True)
    is_staff = models.BooleanField(default=False, help_text="Break-glass Django admin access only")
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)
    deleted_at = models.DateTimeField(null=True, blank=True)

    objects = UserManager()

    USERNAME_FIELD = "phone"
    EMAIL_FIELD = "email"
    REQUIRED_FIELDS = ["email", "full_name"]

    class Meta:
        db_table = "users"
        constraints = [
            models.UniqueConstraint(Lower("email"), name="uniq_user_email_ci"),
            models.CheckConstraint(
                condition=models.Q(status__in=["active", "suspended", "deactivated", "deleted"]),
                name="user_status_valid",
            ),
        ]

    def __str__(self) -> str:
        return f"{self.full_name} ({self.masked_phone})"

    @property
    def is_active(self) -> bool:  # used by Django's auth backends
        return self.status == self.Status.ACTIVE

    @property
    def masked_phone(self) -> str:
        return f"{self.phone[:3]}******{self.phone[-2:]}" if len(self.phone) > 6 else "****"

    @cached_property
    def role_codes(self) -> frozenset[str]:
        return frozenset(self.user_roles.filter(revoked_at__isnull=True).values_list("role__code", flat=True))

    def has_role(self, *codes: str) -> bool:
        return bool(self.role_codes.intersection(codes))

    @property
    def is_privileged(self) -> bool:
        return bool(self.role_codes.intersection(PRIVILEGED_ROLES))

    def is_locked(self) -> bool:
        return self.locked_until is not None and self.locked_until > timezone.now()

    def invalidate_role_cache(self) -> None:
        self.__dict__.pop("role_codes", None)
        self.__dict__.pop("_admin_permissions", None)


class Role(BaseModel):
    code = models.CharField(max_length=40, unique=True, choices=RoleCode.choices)
    name_en = models.CharField(max_length=80)
    name_ml = models.CharField(max_length=80, blank=True)
    is_privileged = models.BooleanField(default=False)

    class Meta:
        db_table = "roles"
        ordering = ["code"]

    def __str__(self) -> str:
        return self.code


class UserRole(BaseModel):
    user = models.ForeignKey(User, on_delete=models.CASCADE, related_name="user_roles")
    role = models.ForeignKey(Role, on_delete=models.PROTECT, related_name="assignments")
    granted_by = models.ForeignKey(User, null=True, blank=True, on_delete=models.SET_NULL, related_name="+")
    granted_at = models.DateTimeField(default=timezone.now)
    revoked_at = models.DateTimeField(null=True, blank=True)
    revoked_by = models.ForeignKey(User, null=True, blank=True, on_delete=models.SET_NULL, related_name="+")

    class Meta:
        db_table = "user_roles"
        constraints = [
            models.UniqueConstraint(
                fields=["user", "role"],
                condition=models.Q(revoked_at__isnull=True),
                name="uniq_active_user_role",
            )
        ]


class RolePermission(BaseModel):
    """Which admin permissions an admin role holds (Phase 5). Codes come from
    authentication.admin_permissions.CATALOGUE; super_admin needs no rows."""

    role = models.ForeignKey(Role, on_delete=models.CASCADE, related_name="permissions")
    permission = models.CharField(max_length=60)
    granted_by = models.ForeignKey(User, null=True, blank=True, on_delete=models.SET_NULL, related_name="+")

    class Meta:
        db_table = "role_permissions"
        ordering = ["role__code", "permission"]
        constraints = [models.UniqueConstraint(fields=["role", "permission"], name="uniq_role_permission")]


class AccountDeletionRequest(BaseModel):
    """A member's request to delete their account (Phase 5). Completing it hides the account at
    once; purging or anonymising the data after the grace period waits for retention decision D-12
    (PRIVACY_AND_DATA_PROTECTION §6), so `purge_after` is recorded but nothing is purged yet."""

    class Status(models.TextChoices):
        PENDING = "pending"
        CANCELLED = "cancelled"
        COMPLETED = "completed"
        DECLINED = "declined"

    user = models.ForeignKey(User, on_delete=models.PROTECT, related_name="deletion_requests")
    reason = models.CharField(max_length=500, blank=True)
    status = models.CharField(max_length=10, choices=Status.choices, default=Status.PENDING, db_index=True)
    decided_by = models.ForeignKey(User, null=True, blank=True, on_delete=models.PROTECT, related_name="+")
    decided_at = models.DateTimeField(null=True, blank=True)
    decision_note = models.CharField(max_length=500, blank=True)
    purge_after = models.DateTimeField(null=True, blank=True)

    class Meta:
        db_table = "account_deletion_requests"
        constraints = [
            models.UniqueConstraint(
                fields=["user"], condition=models.Q(status="pending"), name="uniq_pending_deletion_request"
            )
        ]


class OTPVerification(BaseModel):
    class Channel(models.TextChoices):
        SMS = "sms"
        EMAIL = "email"  # ready for email OTP (D-15), off by default

    class Purpose(models.TextChoices):
        REGISTER = "register"
        LOGIN = "login"
        PHONE_CHANGE = "phone_change"
        EMAIL_VERIFY = "email_verify"
        GUARDIAN_INVITE = "guardian_invite"
        BROKER_INVITE = "broker_invite"
        STEP_UP = "step_up"
        PASSWORD_RESET = "password_reset"  # noqa: S105 - an OTP purpose name, not a secret

    channel = models.CharField(max_length=10, choices=Channel.choices, default=Channel.SMS)
    destination = models.CharField(max_length=254, help_text="E.164 phone or lower-cased email")
    user = models.ForeignKey(User, null=True, blank=True, on_delete=models.CASCADE, related_name="otps")
    purpose = models.CharField(max_length=20, choices=Purpose.choices)
    code_hash = models.CharField(max_length=64)
    expires_at = models.DateTimeField()
    attempts = models.PositiveSmallIntegerField(default=0)
    consumed_at = models.DateTimeField(null=True, blank=True)
    token_used_at = models.DateTimeField(null=True, blank=True, help_text="Verification token redeemed")
    resend_available_at = models.DateTimeField()
    ip = models.GenericIPAddressField(null=True, blank=True)
    device_fingerprint = models.CharField(max_length=128, blank=True)

    class Meta:
        db_table = "otp_verifications"
        indexes = [models.Index(fields=["destination", "purpose", "-created_at"])]


class UserSession(BaseModel):
    """One row per login (device). Access and refresh tokens carry its id as `sid`."""

    user = models.ForeignKey(User, on_delete=models.CASCADE, related_name="sessions")
    device_name = models.CharField(max_length=120, blank=True)
    platform = models.CharField(max_length=20, blank=True)
    ip = models.GenericIPAddressField(null=True, blank=True)
    user_agent = models.CharField(max_length=300, blank=True)
    amr = models.JSONField(default=list, help_text="Authentication methods used, e.g. ['otp','totp']")
    last_used_at = models.DateTimeField(default=timezone.now)
    revoked_at = models.DateTimeField(null=True, blank=True)
    revoked_reason = models.CharField(max_length=40, blank=True)

    class Meta:
        db_table = "user_sessions"
        indexes = [models.Index(fields=["user", "revoked_at"])]

    @property
    def is_active(self) -> bool:
        return self.revoked_at is None


class DeviceToken(BaseModel):
    class Platform(models.TextChoices):
        ANDROID = "android"
        IOS = "ios"
        WEB = "web"

    user = models.ForeignKey(User, on_delete=models.CASCADE, related_name="device_tokens")
    platform = models.CharField(max_length=10, choices=Platform.choices)
    token = models.CharField(max_length=512, unique=True)
    app_version = models.CharField(max_length=40, blank=True)
    last_seen_at = models.DateTimeField(default=timezone.now)
    revoked_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        db_table = "device_tokens"


class MFADevice(BaseModel):
    """TOTP authenticator for privileged roles. The secret is encrypted with FIELD_ENCRYPTION_KEY."""

    user = models.OneToOneField(User, on_delete=models.CASCADE, related_name="mfa_device")
    type = models.CharField(max_length=10, default="totp")
    secret_encrypted = models.TextField()
    confirmed_at = models.DateTimeField(null=True, blank=True)
    last_used_at = models.DateTimeField(null=True, blank=True)
    last_used_timecode = models.BigIntegerField(null=True, blank=True, help_text="Prevents code replay")
    recovery_code_hashes = models.JSONField(default=list)

    class Meta:
        db_table = "mfa_devices"
