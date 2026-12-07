"""Typed access to admin-editable platform settings (PHASE_1_IMPLEMENTATION_PLAN §5).

Only keys declared in DEFAULTS exist. Values are validated against the type of the default,
cached for 60 seconds and invalidated on every write."""

import re
from typing import Any

from django.core.cache import cache
from django.db import transaction

CACHE_PREFIX = "platform_setting:"
CACHE_SECONDS = 60

DEFAULTS: dict[str, Any] = {
    # Authentication (D-1, D-15, D-16)
    "auth.allowed_phone_regions": ["IN"],
    "auth.require_email_verification": False,
    "auth.otp_ttl_seconds": 300,
    "auth.otp_max_attempts": 5,
    "auth.otp_resend_cooldown_seconds": 30,
    "auth.otp_send_limit_per_phone_10min": 3,
    "auth.otp_send_limit_per_phone_day": 10,
    "auth.otp_send_limit_per_ip_hour": 10,
    "auth.registration_token_ttl_seconds": 900,
    # Time to enter the mobile OTP after the password step of sign-in (D-16).
    "auth.login_challenge_ttl_seconds": 600,
    "auth.max_failed_logins": 5,
    "auth.lockout_minutes": 15,
    "auth.admin_idle_timeout_minutes": 30,
    "auth.terms_version": "2026-12-01",
    # Localisation
    "i18n.default_language": "en",
    # Brand runtime values (D-14)
    "brand.support_email": "support@example.com",
    "brand.logo_url": "",
    # Candidate profiles — Phase 2 minimum integration. Provisional defaults from
    # PHASE_2_IMPLEMENTATION_PLAN (P2D-*), pending product-owner approval; all admin-editable.
    "profile.gender_options": ["woman", "man"],
    "photos.max_per_profile": 6,
    "photos.max_size_mb": 8,
    # Interests (P2D-1, provisional)
    "interests.daily_limit": 10,
    "interests.expiry_days": 30,
    "discovery.recently_viewed_max": 50,
    "discovery.compare_max": 3,
    # Recommendations (D-10: admins configure ranking only, never eligibility).
    "recommendations.daily_count": 20,
    "recommendations.min_completeness": 60,
    "recommendations.freshness_days": 30,
    "recommendations.weight_preferences": 40,
    "recommendations.weight_completeness": 20,
    "recommendations.weight_verified": 15,
    "recommendations.weight_activity": 15,
    "recommendations.weight_photo": 10,
    # Parent & guardian system (Phase 3, provisional — PHASE_3_REPORT decisions P3D-*)
    "guardian.invitation_expiry_days": 7,
    "guardian.invitation_resend_cooldown_minutes": 10,
    "guardian.invitation_max_resends": 3,
    "guardian.invitations_per_day": 10,
    "guardian.max_active_per_candidate": 4,
    # Marriage broker system (Phase 4, provisional — PHASE_4_REPORT decisions P4D-*)
    "broker.invitation_expiry_days": 7,
    "broker.invitation_resend_cooldown_minutes": 10,
    "broker.invitation_max_resends": 3,
    "broker.invitations_per_day": 20,
    "broker.max_active_per_candidate": 1,
    "broker.max_service_areas": 10,
    "broker.actions_per_minute": 60,
    # Self-service data export (Phase 8, provisional)
    "account.data_exports_per_day": 3,
    # Identity verification (Phase 5, provisional — PHASE_5_REPORT P5D-*; document list is D-4)
    "verification.enabled": True,
    "verification.document_types": ["passport", "driving_licence", "voter_id", "pan_card"],
    "verification.max_document_mb": 8,
    "verification.submissions_per_day": 3,
    # 0 keeps documents until retention (D-12) is decided.
    "verification.purge_documents_after_days": 0,
    # Retention purge jobs (core/retention.py). 0 keeps the data: every period stays 0 until the
    # retention decision D-12 is made (proposed values: PRIVACY_AND_DATA_PROTECTION §6).
    "retention.messages_after_connection_end_days": 0,
    "retention.otp_records_days": 0,
    "retention.ended_sessions_days": 0,
    "retention.recently_viewed_days": 0,
    # Reports and moderation (Phase 5, provisional)
    "moderation.reports_per_day": 5,
    "moderation.malicious_report_limit": 3,
    "moderation.max_temporary_days": 90,
    "moderation.appeal_window_days": 30,
    "admin.access_review_inactive_days": 90,
    # Support cases (Phase 5, provisional)
    "support.cases_per_day": 5,
    # Platform-wide switches (Phase 5). Maintenance mode answers member API calls with 503;
    # sign-in, admin, reference data, content pages and payment webhooks keep working.
    "platform.maintenance_mode": False,
    "platform.maintenance_message_en": "",
    "platform.maintenance_message_ml": "",
    # Feature flags (Phase 5)
    "features.registration_enabled": True,
    "features.discovery_enabled": True,
    "features.interests_enabled": True,
    "features.guardian_invitations_enabled": True,
    "features.broker_invitations_enabled": True,
    # Notification delivery switches (Phase 5). In-app notifications are always stored. Turning a
    # channel off is how an admin stops a broken provider; nothing is queued for it meanwhile.
    "notifications.email_enabled": True,
    "notifications.push_enabled": True,
    # Phase 7: SMS notifications cost money per message and need DLT-registered templates, so the
    # channel is off until the product owner approves a provider and templates (OTP SMS is a
    # separate security workflow and is not affected by this switch).
    "notifications.sms_enabled": False,
    # Candidate messaging (Phase 7, provisional). Mutual acceptance is always required; these only
    # limit volume.
    "features.messaging_enabled": True,
    "messaging.messages_per_minute": 30,
    "messaging.messages_per_day": 500,
    "messaging.max_length": 2000,
    # Billing (Phase 6). Provisional operating defaults (PHASE_6_REPORT P6D-*); prices, limits
    # and tax treatment are product decisions (D-2) and are NOT assumed here: tax mode "none"
    # and blank seller details until the product owner decides.
    "billing.enabled_currencies": ["INR"],
    "billing.default_market": "IN",
    "billing.order_expiry_minutes": 30,
    "billing.checkout_attempts_per_10min": 5,
    # 0 = no grace period: paid access ends exactly at the end of the paid period.
    "billing.grace_period_days": 0,
    # "end_of_period": a change to another paid plan starts when the current period ends (no
    # proration, no lost time). "immediate": it starts at once and unused time is forfeited
    # (stated to the member before checkout). Renewing the same plan always extends.
    "billing.plan_change_timing": "end_of_period",
    "billing.renewal_reminder_days": 7,
    "billing.refund_revokes_access": True,
    "billing.tax_mode": "none",
    "billing.tax_label": "",
    "billing.tax_rate_bp": 0,
    "billing.invoice_prefix": "TDK",
    "billing.financial_year_start_month": 4,
    "billing.seller_name": "",
    "billing.seller_address": "",
    "billing.seller_tax_id": "",
}

# Settings in these groups can be changed only by a super admin, even if another role is given
# `settings.manage`: they control sign-in security.
# Billing settings state tax treatment and the seller's legal details, so they are restricted too.
SUPER_ADMIN_ONLY_PREFIXES = ("auth.", "billing.", "retention.")

GROUPS = {
    "auth": "security",
    "i18n": "content",
    "brand": "content",
    "profile": "profiles",
    "photos": "profiles",
    "verification": "profiles",
    "interests": "matching",
    "discovery": "matching",
    "recommendations": "matching",
    "admin": "security",
    "features": "features",
    "platform": "platform",
    "guardian": "family",
    "broker": "brokers",
    "moderation": "moderation",
    "support": "support",
    "notifications": "notifications",
    "billing": "billing",
    "messaging": "messaging",
    "retention": "security",
}


def group_of(key: str) -> str:
    return GROUPS.get(key.split(".", 1)[0], "other")


def super_admin_only(key: str) -> bool:
    return key.startswith(SUPER_ADMIN_ONLY_PREFIXES)


MAX_TEXT = {
    "platform.maintenance_message_en": 300,
    "platform.maintenance_message_ml": 300,
    "billing.tax_label": 30,
    "billing.seller_name": 120,
    "billing.seller_address": 300,
    "billing.seller_tax_id": 30,
}

ALLOWED_VALUES: dict[str, set] = {
    "i18n.default_language": {"en", "ml"},
    "billing.plan_change_timing": {"end_of_period", "immediate"},
    "billing.tax_mode": {"none", "inclusive", "exclusive"},
}

INT_RANGES: dict[str, tuple[int, int]] = {
    "discovery.recently_viewed_max": (10, 200),
    "discovery.compare_max": (2, 4),
    "recommendations.daily_count": (5, 100),
    "recommendations.min_completeness": (0, 100),
    "recommendations.freshness_days": (1, 365),
    "recommendations.weight_preferences": (0, 100),
    "recommendations.weight_completeness": (0, 100),
    "recommendations.weight_verified": (0, 100),
    "recommendations.weight_activity": (0, 100),
    "recommendations.weight_photo": (0, 100),
    "moderation.appeal_window_days": (7, 365),
    "admin.access_review_inactive_days": (14, 365),
    "billing.order_expiry_minutes": (5, 1440),
    "billing.checkout_attempts_per_10min": (1, 100),
    "billing.grace_period_days": (0, 30),
    "billing.renewal_reminder_days": (0, 30),
    "billing.tax_rate_bp": (0, 10000),
    "billing.financial_year_start_month": (1, 12),
    "messaging.messages_per_minute": (1, 120),
    "messaging.messages_per_day": (10, 5000),
    "messaging.max_length": (100, 2000),
    "account.data_exports_per_day": (1, 20),
    # 0 = off. Upper bound ten years; the lower bound is enforced by MIN_RETENTION_DAYS below.
    "retention.messages_after_connection_end_days": (0, 3650),
    "retention.otp_records_days": (0, 3650),
    "retention.ended_sessions_days": (0, 3650),
    "retention.recently_viewed_days": (0, 3650),
}

# A retention period, once switched on, may not be shorter than this. Guards against a typo such
# as 1 instead of 180 deleting every ended conversation's messages the next night.
MIN_RETENTION_DAYS: dict[str, int] = {
    "retention.messages_after_connection_end_days": 30,
    "retention.otp_records_days": 1,
    "retention.ended_sessions_days": 7,
    "retention.recently_viewed_days": 7,
}


class SettingError(ValueError):
    pass


def get(key: str) -> Any:
    if key not in DEFAULTS:
        raise KeyError(f"Unknown platform setting: {key}")
    cached = cache.get(CACHE_PREFIX + key)
    if cached is not None:
        return cached["v"]
    from core.models import PlatformSetting

    row = PlatformSetting.objects.filter(key=key).only("value").first()
    value = row.value if row is not None else DEFAULTS[key]
    cache.set(CACHE_PREFIX + key, {"v": value}, CACHE_SECONDS)
    return value


def validate(key: str, value: Any) -> Any:
    if key not in DEFAULTS:
        raise SettingError(f"Unknown platform setting: {key}")
    default = DEFAULTS[key]
    expected = type(default)
    if expected is int and isinstance(value, bool):
        raise SettingError(f"{key} must be an integer")
    if not isinstance(value, expected):
        raise SettingError(f"{key} must be of type {expected.__name__}")
    if expected is int and value < 0:
        raise SettingError(f"{key} must not be negative")
    if key in ALLOWED_VALUES and value not in ALLOWED_VALUES[key]:
        raise SettingError(f"{key} must be one of {sorted(ALLOWED_VALUES[key])}")
    if key == "auth.allowed_phone_regions":
        import phonenumbers

        supported = phonenumbers.SUPPORTED_REGIONS
        if not value or any(not isinstance(r, str) or r not in supported for r in value):
            raise SettingError("auth.allowed_phone_regions must list valid ISO region codes")
    if key in INT_RANGES and not (INT_RANGES[key][0] <= value <= INT_RANGES[key][1]):
        raise SettingError(f"{key} must be between {INT_RANGES[key][0]} and {INT_RANGES[key][1]}")
    if key in MIN_RETENTION_DAYS and 0 < value < MIN_RETENTION_DAYS[key]:
        raise SettingError(f"{key} must be 0 (keep) or at least {MIN_RETENTION_DAYS[key]} days")
    if key == "billing.enabled_currencies":
        if not value or any(not isinstance(c, str) or not re.fullmatch(r"[A-Z]{3}", c) for c in value):
            raise SettingError("billing.enabled_currencies must list ISO 4217 codes such as INR")
    if key == "billing.default_market" and not re.fullmatch(r"[A-Z]{2}", value):
        raise SettingError("billing.default_market must be an ISO country code such as IN")
    if key == "billing.invoice_prefix" and not re.fullmatch(r"[A-Z0-9]{1,10}", value):
        raise SettingError("billing.invoice_prefix must be 1-10 capital letters or digits")
    if key in MAX_TEXT and len(value) > MAX_TEXT[key]:
        raise SettingError(f"{key} must be at most {MAX_TEXT[key]} characters")
    if key == "verification.document_types":
        from verification.models import DOCUMENT_TYPES

        if not value or any(v not in DOCUMENT_TYPES for v in value) or len(set(value)) != len(value):
            raise SettingError(f"verification.document_types must list values from {list(DOCUMENT_TYPES)}")
    if key == "profile.gender_options":
        if not value or any(not isinstance(g, str) or not g.isidentifier() or len(g) > 20 for g in value):
            raise SettingError("profile.gender_options must list short lower-case codes")
    return value


def set_value(key: str, value: Any, *, user=None):
    from core.models import PlatformSetting

    validate(key, value)
    with transaction.atomic():
        row, created = PlatformSetting.objects.select_for_update().get_or_create(
            key=key, defaults={"value": value}
        )
        before = DEFAULTS[key] if created else row.value
        row.value = value
        row.updated_by = user
        row.save(update_fields=["value", "updated_by", "updated_at"])
    cache.delete(CACHE_PREFIX + key)
    return before


def all_settings() -> dict[str, Any]:
    return {key: get(key) for key in DEFAULTS}
