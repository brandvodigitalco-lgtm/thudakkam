"""Phone number normalisation. Launch accepts only regions in auth.allowed_phone_regions (D-1)."""

import phonenumbers
from django.utils.translation import gettext_lazy as _

from core import platform_settings
from core.exceptions import AppError


def normalize_phone(raw: str, *, enforce_allowed_regions: bool = True) -> str:
    regions = platform_settings.get("auth.allowed_phone_regions")
    default_region = regions[0] if regions else "IN"
    try:
        number = phonenumbers.parse((raw or "").strip(), default_region)
    except phonenumbers.NumberParseException as exc:
        raise AppError(_("Enter a valid mobile number."), code="phone_invalid") from exc
    if not phonenumbers.is_valid_number(number):
        raise AppError(_("Enter a valid mobile number."), code="phone_invalid")
    region = phonenumbers.region_code_for_number(number)
    if enforce_allowed_regions and region not in regions:
        raise AppError(
            _("Mobile numbers from this country are not supported yet."), code="phone_region_not_supported"
        )
    number_type = phonenumbers.number_type(number)
    if number_type not in (
        phonenumbers.PhoneNumberType.MOBILE,
        phonenumbers.PhoneNumberType.FIXED_LINE_OR_MOBILE,
    ):
        raise AppError(_("Enter a valid mobile number."), code="phone_invalid")
    return phonenumbers.format_number(number, phonenumbers.PhoneNumberFormat.E164)


def try_normalize_phone(raw: str) -> str | None:
    """Like normalize_phone but returns None instead of raising (used for sign-in identifiers)."""
    try:
        return normalize_phone(raw)
    except AppError:
        return None
