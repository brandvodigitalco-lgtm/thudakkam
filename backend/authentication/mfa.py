"""TOTP multi-factor authentication for privileged roles."""

import hashlib
import hmac
import secrets

import pyotp
from django.conf import settings
from django.core import signing
from django.core.cache import cache
from django.utils import timezone
from django.utils.translation import gettext_lazy as _

from authentication.crypto import decrypt, encrypt
from authentication.models import MFADevice, User
from core.exceptions import AppError

ISSUER = "THUDAKKAM"
CHALLENGE_SALT = "thudakkam.auth.mfa-challenge"
CHALLENGE_MAX_AGE = 300
RECOVERY_CODE_COUNT = 8


def _hash_recovery(code: str) -> str:
    return hmac.new(settings.OTP_HMAC_KEY.encode(), code.encode(), hashlib.sha256).hexdigest()


# ------------------------------------------------------------------ challenge tokens


def create_challenge(user: User, amr: list[str], purpose: str) -> str:
    """Short-lived, single-use token proving the first factors succeeded."""
    nonce = secrets.token_urlsafe(16)
    cache.set(f"mfa:challenge:{nonce}", str(user.id), CHALLENGE_MAX_AGE)
    return signing.dumps(
        {"uid": str(user.id), "amr": amr, "purpose": purpose, "n": nonce}, salt=CHALLENGE_SALT
    )


def read_challenge(token: str, purpose: str, *, consume: bool) -> tuple[User, list[str]]:
    invalid = AppError(
        _("Your sign-in attempt expired. Please start again."), code="mfa_challenge_invalid", status_code=401
    )
    try:
        data = signing.loads(token or "", salt=CHALLENGE_SALT, max_age=CHALLENGE_MAX_AGE)
    except signing.BadSignature:
        raise invalid from None
    if data.get("purpose") != purpose:
        raise invalid
    key = f"mfa:challenge:{data['n']}"
    if cache.get(key) != data["uid"]:
        raise invalid
    user = User.objects.filter(id=data["uid"]).first()
    if user is None or not user.is_active:
        raise invalid
    if consume:
        cache.delete(key)
    return user, list(data.get("amr", []))


# ------------------------------------------------------------------ enrolment and verification


def begin_setup(user: User) -> dict:
    device = MFADevice.objects.filter(user=user).first()
    if device and device.confirmed_at:
        raise AppError(
            _("An authenticator is already set up for this account."),
            code="mfa_already_enabled",
            status_code=409,
        )
    secret = pyotp.random_base32()
    if device:
        device.secret_encrypted = encrypt(secret)
        device.save(update_fields=["secret_encrypted", "updated_at"])
    else:
        MFADevice.objects.create(user=user, secret_encrypted=encrypt(secret))
    uri = pyotp.TOTP(secret).provisioning_uri(name=user.email, issuer_name=ISSUER)
    return {"secret": secret, "otpauth_uri": uri}


def _check_code(device: MFADevice, code: str) -> bool:
    totp = pyotp.TOTP(decrypt(device.secret_encrypted))
    code = (code or "").strip()
    if not (code.isdigit() and len(code) == 6):
        return False
    now = timezone.now()
    current = totp.timecode(now)
    for offset in (-1, 0, 1):
        timecode = current + offset
        if hmac.compare_digest(totp.generate_otp(timecode), code):
            if device.last_used_timecode is not None and timecode <= device.last_used_timecode:
                return False  # replay of an already-used code
            device.last_used_timecode = timecode
            device.last_used_at = now
            device.save(update_fields=["last_used_timecode", "last_used_at", "updated_at"])
            return True
    return False


def confirm_setup(user: User, code: str) -> list[str]:
    device = MFADevice.objects.filter(user=user, confirmed_at__isnull=True).first()
    if device is None or not _check_code(device, code):
        raise AppError(_("The authenticator code is incorrect."), code="mfa_code_invalid")
    codes = [secrets.token_hex(5) for _ in range(RECOVERY_CODE_COUNT)]
    device.recovery_code_hashes = [_hash_recovery(c) for c in codes]
    device.confirmed_at = timezone.now()
    device.save(update_fields=["recovery_code_hashes", "confirmed_at", "updated_at"])
    return codes


def verify(user: User, code: str = "", recovery_code: str = "") -> str:
    """Returns the method used ('totp' or 'recovery')."""
    device = MFADevice.objects.filter(user=user, confirmed_at__isnull=False).first()
    if device is None:
        raise AppError(_("No authenticator is set up for this account."), code="mfa_not_enabled")
    if code and _check_code(device, code):
        return "totp"
    if recovery_code:
        hashed = _hash_recovery(recovery_code.strip().lower())
        if hashed in device.recovery_code_hashes:
            device.recovery_code_hashes = [h for h in device.recovery_code_hashes if h != hashed]
            device.save(update_fields=["recovery_code_hashes", "updated_at"])
            return "recovery"
    raise AppError(_("The authenticator code is incorrect."), code="mfa_code_invalid")


def has_confirmed_device(user: User) -> bool:
    return MFADevice.objects.filter(user=user, confirmed_at__isnull=False).exists()
