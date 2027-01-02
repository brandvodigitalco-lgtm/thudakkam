"""Shared fixtures. All data here is synthetic (rule 10: no production personal data)."""

import re
from itertools import count
from pathlib import Path

import pyotp
import pytest
from django.core.cache import cache
from django.core.management import call_command
from django.utils import timezone
from rest_framework.test import APIClient

from authentication import tokens
from authentication.crypto import decrypt
from authentication.models import MFADevice, User
from authentication.services import grant_role
from notifications.providers import ConsoleSMSProvider

_phone_seq = count(1)
# Synthetic password for test accounts (D-16: every account has one). Not used anywhere else.
TEST_PASSWORD = "Synthetic-test-pass-2026"  # noqa: S105
LOCALE_DIR = Path(__file__).resolve().parents[2] / "backend" / "locale"
TEST_SETTINGS = "config.settings.test"


def pytest_configure(config):
    """Refuse to run under any other settings. A sourced `.env` sets DJANGO_SETTINGS_MODULE to the
    development settings, which overrides pytest.ini and makes dozens of tests fail for no real
    reason. Fail once, clearly, instead."""
    from django.conf import settings

    if settings.SETTINGS_MODULE != TEST_SETTINGS:
        raise pytest.UsageError(
            f"Backend tests must run with {TEST_SETTINGS}, not {settings.SETTINGS_MODULE}. "
            f"Pass --ds {TEST_SETTINGS} or unset DJANGO_SETTINGS_MODULE."
        )


@pytest.fixture(scope="session", autouse=True)
def _compiled_translations():
    """Compile .po → .mo when missing or stale so Malayalam tests work on a fresh clone."""
    for po in LOCALE_DIR.glob("*/LC_MESSAGES/*.po"):
        mo = po.with_suffix(".mo")
        if not mo.exists() or mo.stat().st_mtime < po.stat().st_mtime:
            call_command("compilemessages", locale=[po.parent.parent.name], verbosity=0)


@pytest.fixture(autouse=True)
def _clean_state(db):
    cache.clear()
    ConsoleSMSProvider.outbox.clear()
    yield
    cache.clear()


@pytest.fixture
def api():
    return APIClient()


def next_phone() -> str:
    return f"+9198{next(_phone_seq):08d}"


def last_code(phone: str) -> str:
    """The most recent OTP sent to `phone` through the console SMS provider."""
    for msg in reversed(ConsoleSMSProvider.outbox):
        if msg["to"] == phone:
            return re.search(r"\b(\d{6})\b", msg["message"]).group(1)
    raise AssertionError(f"No SMS sent to {phone}")


def make_user(
    *roles: str, phone: str | None = None, email: str | None = None, password: str | None = TEST_PASSWORD
):
    """A synthetic, active user. password=None creates a legacy account without a password."""
    phone = phone or next_phone()
    now = timezone.now()
    user = User.objects.create_user(
        phone=phone,
        email=email or f"user{phone[-8:]}@example.test",
        full_name="Test User",
        phone_verified_at=now,
        is_adult_confirmed_at=now,
        terms_version_accepted="2026-12-01",
    )
    if password:
        user.set_password(password)
    else:
        user.set_unusable_password()
    user.save()
    for role in roles or ("candidate",):
        grant_role(user, role)
    return user


def start_sign_in(api, identifier: str, password: str = TEST_PASSWORD):
    """Sign-in step 1 (identifier + password)."""
    return api.post("/api/v1/auth/login/", {"identifier": identifier, "password": password}, format="json")


def sign_in(api, user, *, password: str = TEST_PASSWORD, identifier: str | None = None, **extra):
    """Both sign-in steps: password, then the mobile OTP that step 1 sent. Returns the step 2 response."""
    first = start_sign_in(api, identifier or user.phone, password)
    assert first.status_code == 200, first.json()
    challenge = first.json()["data"]["challenge"]
    return api.post(
        "/api/v1/auth/login/verify/",
        {"challenge": challenge, "code": last_code(user.phone), **extra},
        format="json",
    )


def tokens_for(user, amr=("pwd", "otp")) -> dict:
    session = tokens.start_session(user, list(amr))
    return tokens.issue_tokens(user, session)


def client_for(user, amr=("pwd", "otp")) -> APIClient:
    client = APIClient()
    client.credentials(HTTP_AUTHORIZATION=f"Bearer {tokens_for(user, amr)['access']}")
    return client


def totp_now(user, offset: int = 0) -> str:
    device = MFADevice.objects.get(user=user)
    totp = pyotp.TOTP(decrypt(device.secret_encrypted))
    return totp.generate_otp(totp.timecode(timezone.now()) + offset)


@pytest.fixture
def candidate():
    return make_user("candidate")


@pytest.fixture
def candidate_client(candidate):
    return client_for(candidate)


def admin_client(*roles: str) -> tuple[User, APIClient]:
    user = make_user(*roles)
    return user, client_for(user, amr=("pwd", "otp", "mfa", "totp"))


@pytest.fixture
def super_admin():
    return admin_client("super_admin")
