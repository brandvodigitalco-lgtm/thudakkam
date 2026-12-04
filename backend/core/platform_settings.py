"""Typed access to admin-editable platform settings (PHASE_1_IMPLEMENTATION_PLAN §5).

Only keys declared in DEFAULTS exist. Values are validated against the type of the default,
cached for 60 seconds and invalidated on every write."""

from typing import Any

from django.core.cache import cache
from django.db import transaction

CACHE_PREFIX = "platform_setting:"
CACHE_SECONDS = 60

DEFAULTS: dict[str, Any] = {
    # Authentication (D-1, D-15, D-16)
    "auth.allowed_phone_regions": ["IN"],
    "auth.password_mode": "disabled",  # disabled | optional | required_for_roles
    "auth.password_required_roles": [],
    "auth.require_email_verification": False,
    "auth.otp_ttl_seconds": 300,
    "auth.otp_max_attempts": 5,
    "auth.otp_resend_cooldown_seconds": 30,
    "auth.otp_send_limit_per_phone_10min": 3,
    "auth.otp_send_limit_per_phone_day": 10,
    "auth.otp_send_limit_per_ip_hour": 10,
    "auth.registration_token_ttl_seconds": 900,
    "auth.max_failed_logins": 5,
    "auth.lockout_minutes": 15,
    "auth.admin_idle_timeout_minutes": 30,
    "auth.terms_version": "2026-12-01",
    # Localisation
    "i18n.default_language": "en",
    # Brand runtime values (D-14)
    "brand.support_email": "support@example.com",
    "brand.logo_url": "",
}

ALLOWED_VALUES: dict[str, set] = {
    "auth.password_mode": {"disabled", "optional", "required_for_roles"},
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
