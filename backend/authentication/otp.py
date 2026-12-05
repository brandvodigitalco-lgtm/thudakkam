"""One-time passwords (SECURITY.md §2, PRODUCT_DECISIONS D-16).

* 6 digits, HMAC-SHA256 hashed with OTP_HMAC_KEY (never stored or logged in clear outside the
  development console SMS provider)
* 5-minute expiry, single use, max 5 attempts, 30-second resend cool-down
* send limits per destination (10 minutes / day) and per IP (hour), backed by the cache (Redis)
"""

import hashlib
import hmac
import logging
import secrets
from datetime import timedelta

from django.conf import settings
from django.core.cache import cache
from django.db import transaction
from django.utils import timezone
from django.utils.translation import gettext_lazy as _

from authentication.models import OTPVerification
from core import platform_settings as ps
from core.exceptions import AppError, RateLimited

logger = logging.getLogger(__name__)


def _hash(destination: str, purpose: str, code: str) -> str:
    message = f"{destination}|{purpose}|{code}".encode()
    return hmac.new(settings.OTP_HMAC_KEY.encode(), message, hashlib.sha256).hexdigest()


def _hit(key: str, limit: int, window_seconds: int) -> None:
    """Fixed-window counter. Raises RateLimited when `limit` is exceeded."""
    cache.add(key, 0, window_seconds)
    try:
        count = cache.incr(key)
    except ValueError:  # expired between add and incr
        cache.set(key, 1, window_seconds)
        count = 1
    if count > limit:
        raise RateLimited(
            _("Too many verification codes requested. Please try again later."),
            code="otp_rate_limited",
            retry_after=window_seconds,
        )


def _check_send_limits(destination: str, ip: str | None) -> None:
    _hit(f"otp:dest10m:{destination}", ps.get("auth.otp_send_limit_per_phone_10min"), 600)
    _hit(f"otp:destday:{destination}", ps.get("auth.otp_send_limit_per_phone_day"), 86400)
    if ip:
        _hit(f"otp:ip:{ip}", ps.get("auth.otp_send_limit_per_ip_hour"), 3600)


def issue_otp(
    destination: str,
    purpose: str,
    *,
    channel: str = OTPVerification.Channel.SMS,
    user=None,
    ip: str | None = None,
    device: str = "",
    deliver: bool = True,
) -> tuple[OTPVerification, str]:
    """Create and send an OTP. Returns the record and the code (the code is only used by the
    delivery provider and by development tooling; callers must not return it to clients)."""
    now = timezone.now()
    latest = (
        OTPVerification.objects.filter(destination=destination, purpose=purpose, consumed_at__isnull=True)
        .order_by("-created_at")
        .first()
    )
    if latest and latest.resend_available_at > now:
        wait = int((latest.resend_available_at - now).total_seconds()) + 1
        raise RateLimited(
            _("Please wait before requesting another code."), code="otp_resend_too_soon", retry_after=wait
        )
    _check_send_limits(destination, ip)

    code = f"{secrets.randbelow(10**6):06d}"
    ttl = ps.get("auth.otp_ttl_seconds")
    with transaction.atomic():
        # Any earlier unused code for the same purpose stops working.
        OTPVerification.objects.filter(
            destination=destination, purpose=purpose, consumed_at__isnull=True
        ).update(consumed_at=now)
        otp = OTPVerification.objects.create(
            channel=channel,
            destination=destination,
            user=user,
            purpose=purpose,
            code_hash=_hash(destination, purpose, code),
            expires_at=now + timedelta(seconds=ttl),
            resend_available_at=now + timedelta(seconds=ps.get("auth.otp_resend_cooldown_seconds")),
            ip=ip,
            device_fingerprint=device[:128],
        )
    if deliver:
        _deliver(otp, code, language=getattr(user, "preferred_language", None))
    return otp, code


def _deliver(otp: OTPVerification, code: str, language: str | None) -> None:
    """Send the code. If the email or SMS provider fails, the code is withdrawn (it was never
    received) and the caller gets a 503 with a stable code instead of a server error (Phase 8).
    The log line names the channel and the error type only, never the destination or the code."""
    from notifications.providers import send_email, sms_provider
    from notifications.templates_registry import render

    minutes = max(1, int((otp.expires_at - otp.created_at).total_seconds() // 60))
    text = render("otp.sms", language or "en", {"code": code, "minutes": minutes})
    try:
        if otp.channel == OTPVerification.Channel.EMAIL:
            send_email(otp.destination, "THUDAKKAM verification code", text)
        else:
            sms_provider().send(otp.destination, text, template_id="otp")
    except Exception as exc:  # noqa: BLE001 - any provider failure is reported the same way
        logger.error("otp delivery failed channel=%s error=%s", otp.channel, type(exc).__name__)
        OTPVerification.objects.filter(pk=otp.pk).update(consumed_at=timezone.now())
        raise AppError(
            _("We could not send the verification code right now. Please try again in a few minutes."),
            code="otp_delivery_failed",
            status_code=503,
        ) from None


def verify_otp(destination: str, purpose: str, code: str) -> OTPVerification:
    """Validate and consume the latest OTP. Raises AppError with a stable code on failure.

    State changes (attempt counter, consumption) are committed before the error is raised so a
    failed attempt is never rolled back."""
    now = timezone.now()
    code = (code or "").strip()
    error: AppError | None = None
    with transaction.atomic():
        otp = (
            OTPVerification.objects.select_for_update()
            .filter(destination=destination, purpose=purpose, consumed_at__isnull=True)
            .order_by("-created_at")
            .first()
        )
        if otp is None:
            error = AppError(_("The verification code is incorrect or has expired."), code="otp_invalid")
        elif otp.expires_at <= now:
            otp.consumed_at = now
            otp.save(update_fields=["consumed_at", "updated_at"])
            error = AppError(_("The verification code has expired. Request a new one."), code="otp_expired")
        elif otp.attempts >= ps.get("auth.otp_max_attempts"):
            otp.consumed_at = now
            otp.save(update_fields=["consumed_at", "updated_at"])
            error = AppError(_("Too many incorrect attempts. Request a new code."), code="otp_locked")
        elif not (
            code.isdigit()
            and len(code) == 6
            and hmac.compare_digest(otp.code_hash, _hash(destination, purpose, code))
        ):
            otp.attempts += 1
            if otp.attempts >= ps.get("auth.otp_max_attempts"):
                otp.consumed_at = now
            otp.save(update_fields=["attempts", "consumed_at", "updated_at"])
            error = AppError(_("The verification code is incorrect or has expired."), code="otp_invalid")
        else:
            otp.consumed_at = now
            otp.save(update_fields=["consumed_at", "updated_at"])
    if error is not None:
        raise error
    return otp
