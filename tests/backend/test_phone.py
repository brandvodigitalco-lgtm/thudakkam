import pytest

from authentication.phone import normalize_phone
from core import platform_settings as ps
from core.exceptions import AppError


@pytest.mark.parametrize("raw", ["9876543210", "+91 98765 43210", "+919876543210", "098765 43210"])
def test_indian_mobiles_normalise_to_e164(raw):
    assert normalize_phone(raw) == "+919876543210"


@pytest.mark.parametrize("raw", ["", "12345", "abcdefghij", "+91 12345 67890"])
def test_invalid_numbers_rejected(raw):
    with pytest.raises(AppError) as exc:
        normalize_phone(raw)
    assert exc.value.error_code == "phone_invalid"


def test_landline_rejected():
    with pytest.raises(AppError) as exc:
        normalize_phone("+91 484 2345678")  # Kochi landline
    assert exc.value.error_code == "phone_invalid"


def test_uae_number_rejected_at_launch_then_allowed_by_setting():
    with pytest.raises(AppError) as exc:
        normalize_phone("+971 50 123 4567")
    assert exc.value.error_code == "phone_region_not_supported"

    ps.set_value("auth.allowed_phone_regions", ["IN", "AE"])
    assert normalize_phone("+971 50 123 4567") == "+971501234567"
