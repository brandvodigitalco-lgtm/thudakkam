"""Registration, login and account recovery rules (PRODUCT_DECISIONS D-1, D-15, D-16).

D-16 (final): every account has a password AND a verified mobile number. Every sign-in needs both:
the password (with the mobile number or email as identifier) and then a mobile OTP sent to the
registered number. Neither factor alone signs anyone in. Privileged roles add authenticator MFA.
Password recovery needs a code sent by SMS AND a code sent by email."""

import logging
from datetime import timedelta

from django.conf import settings
from django.contrib.auth.hashers import make_password
from django.contrib.auth.password_validation import validate_password
from django.core import signing
from django.core.exceptions import ObjectDoesNotExist
from django.core.exceptions import ValidationError as DjangoValidationError
from django.db import IntegrityError, transaction
from django.utils import timezone
from django.utils.crypto import constant_time_compare, salted_hmac
from django.utils.translation import gettext_lazy as _
from rest_framework.exceptions import ValidationError

from authentication import mfa, otp, tokens
from authentication.models import (
    PRIVILEGED_ROLES,
    SELF_REGISTRATION_ROLES,
    OTPVerification,
    Role,
    User,
    UserRole,
)
from authentication.phone import try_normalize_phone
from core import platform_settings as ps
from core.audit import audit
from core.exceptions import AppError, Conflict, Forbidden
from core.request_meta import client_ip

logger = logging.getLogger(__name__)

VERIFICATION_SALT = "thudakkam.auth.verification"
LOGIN_CHALLENGE_SALT = "thudakkam.auth.login"
# Hashing a throwaway password for unknown identifiers keeps response times similar.
_DUMMY_PASSWORD_HASH = make_password("thudakkam-timing-equaliser")


# ------------------------------------------------------------------ verification tokens


def create_verification_token(otp_record: OTPVerification) -> str:
    return signing.dumps(
        {"otp": str(otp_record.id), "dest": otp_record.destination, "purpose": otp_record.purpose},
        salt=VERIFICATION_SALT,
    )


def redeem_verification_token(token: str, purpose: str) -> OTPVerification:
    invalid = AppError(
        _("Your verification has expired. Please verify your mobile number again."),
        code="verification_token_invalid",
    )
    try:
        data = signing.loads(
            token or "", salt=VERIFICATION_SALT, max_age=ps.get("auth.registration_token_ttl_seconds")
        )
    except signing.BadSignature:
        raise invalid from None
    if data.get("purpose") != purpose:
        raise invalid
    updated = OTPVerification.objects.filter(
        id=data["otp"],
        destination=data["dest"],
        purpose=purpose,
        consumed_at__isnull=False,
        token_used_at__isnull=True,
    ).update(token_used_at=timezone.now())
    if updated != 1:
        raise invalid
    return OTPVerification.objects.get(id=data["otp"])


# ------------------------------------------------------------------ password policy (D-16)


def password_min_length() -> int:
    """The minimum length enforced by AUTH_PASSWORD_VALIDATORS, for clients to show."""
    for validator in settings.AUTH_PASSWORD_VALIDATORS:
        if validator["NAME"].endswith("MinimumLengthValidator"):
            return int(validator.get("OPTIONS", {}).get("min_length", 8))
    return 0


def check_password_policy(password: str, user: User | None = None) -> None:
    try:
        validate_password(password, user)
    except DjangoValidationError as exc:
        raise ValidationError({"password": list(exc.messages)}) from exc


# ------------------------------------------------------------------ registration


def grant_role(user: User, code: str, *, granted_by: User | None = None) -> UserRole:
    role = Role.objects.get(code=code)
    assignment, _created = UserRole.objects.get_or_create(
        user=user, role=role, revoked_at__isnull=True, defaults={"granted_by": granted_by}
    )
    user.invalidate_role_cache()
    return assignment


@transaction.atomic
def register(
    *,
    verification_token: str,
    full_name: str,
    email: str,
    account_type: str,
    preferred_language: str,
    is_adult_confirmed: bool,
    terms_version: str,
    password: str,
    request=None,
    device_name: str = "",
    platform: str = "",
) -> tuple[User, dict]:
    from core import features

    features.require("registration")
    if account_type not in SELF_REGISTRATION_ROLES:
        raise ValidationError({"account_type": [_("Choose a valid account type.")]})
    if not is_adult_confirmed:
        raise ValidationError({"is_adult_confirmed": [_("You must be 18 or older to use THUDAKKAM.")]})
    if terms_version != ps.get("auth.terms_version"):
        raise ValidationError({"terms_version": [_("Please accept the current terms and privacy policy.")]})
    if not password:
        raise ValidationError({"password": [_("Create a password for your account.")]})

    otp_record = redeem_verification_token(verification_token, OTPVerification.Purpose.REGISTER)
    phone = otp_record.destination
    email = email.strip().lower()
    if User.objects.filter(phone=phone).exists():
        raise Conflict(_("This mobile number is already registered. Please sign in."), code="phone_taken")
    if User.objects.filter(email__iexact=email).exists():
        raise Conflict(_("This email address is already registered."), code="email_taken")

    now = timezone.now()
    user = User(
        phone=phone,
        email=email,
        full_name=full_name.strip(),
        preferred_language=preferred_language,
        phone_verified_at=now,
        is_adult_confirmed_at=now,
        terms_version_accepted=terms_version,
    )
    check_password_policy(password, user)
    user.set_password(password)
    try:
        with transaction.atomic():
            user.save()
    except IntegrityError:
        raise Conflict(_("This mobile number or email is already registered."), code="conflict") from None
    OTPVerification.objects.filter(id=otp_record.id).update(user=user)
    grant_role(user, account_type)
    audit("auth.register", actor=user, target=user, after={"account_type": account_type}, request=request)

    from notifications.services import notify

    notify(user, "account", "welcome.title", "welcome.body")
    session = tokens.start_session(user, ["pwd", "otp"], request, device_name=device_name, platform=platform)
    return user, tokens.issue_tokens(user, session)


# ------------------------------------------------------------------ login


def _register_failure(user: User) -> None:
    user.failed_login_count += 1
    fields = ["failed_login_count", "updated_at"]
    if user.failed_login_count >= ps.get("auth.max_failed_logins"):
        user.locked_until = timezone.now() + timedelta(minutes=ps.get("auth.lockout_minutes"))
        user.failed_login_count = 0
        fields.append("locked_until")
    user.save(update_fields=fields)


def find_user_by_identifier(identifier: str) -> User | None:
    """Mobile number (any accepted format) or email address, case-insensitive."""
    identifier = (identifier or "").strip()
    if "@" in identifier:
        return User.objects.filter(email__iexact=identifier).first()
    phone = try_normalize_phone(identifier)
    return User.objects.filter(phone=phone).first() if phone else None


def _credentials_invalid() -> AppError:
    return AppError(
        _("The mobile number or email, or the password, is incorrect."), code="credentials_invalid"
    )


def _locked() -> AppError:
    return AppError(
        _("Too many failed attempts. Please try again later."), code="account_locked", status_code=429
    )


def _password_fingerprint(user: User) -> str:
    # Changes whenever the password changes, so a pending login stops working after a reset.
    return salted_hmac(LOGIN_CHALLENGE_SALT, user.password).hexdigest()[:24]


def create_login_challenge(user: User) -> str:
    return signing.dumps({"u": str(user.id), "p": _password_fingerprint(user)}, salt=LOGIN_CHALLENGE_SALT)


def read_login_challenge(challenge: str) -> User:
    invalid = AppError(
        _("Your sign-in has expired. Please enter your password again."), code="login_challenge_invalid"
    )
    try:
        data = signing.loads(
            challenge or "", salt=LOGIN_CHALLENGE_SALT, max_age=ps.get("auth.login_challenge_ttl_seconds")
        )
        user = User.objects.get(id=data["u"])
    except (signing.BadSignature, KeyError, ObjectDoesNotExist, ValueError):
        raise invalid from None
    if not constant_time_compare(data.get("p", ""), _password_fingerprint(user)):
        raise invalid
    return user


def start_login(*, identifier: str, password: str, request=None) -> tuple[User, str]:
    """Step 1 of sign-in (D-16): identifier + password. On success the caller sends a mobile OTP.

    Unknown identifiers, accounts without a password (created before D-16 was final) and wrong
    passwords all get the same error, so the response does not reveal whether an account exists."""
    user = find_user_by_identifier(identifier)
    if user is None or not user.has_usable_password():
        make_password(password)  # similar timing to a real check
        if user is not None:
            _register_failure(user)
        raise _credentials_invalid()
    if user.is_locked():
        raise _locked()
    if not user.check_password(password):
        _register_failure(user)
        audit("auth.login_failed", actor=None, target=user, reason_code="bad_password", request=request)
        raise _credentials_invalid()
    if user.status == User.Status.SUSPENDED:
        from moderation.services import lift_expired

        if lift_expired(user):  # a temporary suspension may have ended
            user.refresh_from_db()
    if not user.is_active:
        raise Forbidden(_("This account is not active. Contact support for help."), code="account_suspended")
    return user, create_login_challenge(user)


def complete_login(
    *, challenge: str, code: str, request=None, device_name: str = "", platform: str = ""
) -> dict:
    """Step 2 of sign-in: the mobile OTP. Returns tokens or an MFA challenge for privileged roles."""
    user = read_login_challenge(challenge)
    if user.is_locked():
        raise _locked()
    if not user.is_active:
        raise Forbidden(_("This account is not active. Contact support for help."), code="account_suspended")
    try:
        otp.verify_otp(user.phone, OTPVerification.Purpose.LOGIN, code)
    except AppError:
        _register_failure(user)
        raise

    amr = ["pwd", "otp"]
    User.objects.filter(id=user.id).update(
        failed_login_count=0,
        locked_until=None,
        last_login=timezone.now(),
        last_login_ip=client_ip(request),
    )
    if user.role_codes.intersection(PRIVILEGED_ROLES):
        if mfa.has_confirmed_device(user):
            return {"mfa_required": True, "challenge": mfa.create_challenge(user, amr, "verify")}
        return {"mfa_setup_required": True, "challenge": mfa.create_challenge(user, amr, "setup")}

    session = tokens.start_session(user, amr, request, device_name=device_name, platform=platform)
    audit("auth.login", actor=user, target=session, request=request)
    return tokens.issue_tokens(user, session)


def complete_mfa(user: User, amr: list[str], method: str, request=None) -> dict:
    session = tokens.start_session(user, [*amr, "mfa", method], request)
    audit("auth.login", actor=user, target=session, after={"mfa": method}, request=request)
    return tokens.issue_tokens(user, session)


# ------------------------------------------------------------------ password change and recovery


def change_password(user: User, *, current_password: str, new_password: str, request=None) -> int:
    """Caller has already verified a step-up OTP. Signs out every other session."""
    if not user.check_password(current_password):
        _register_failure(user)
        raise ValidationError({"current_password": [_("Your current password is incorrect.")]})
    check_password_policy(new_password, user)
    user.set_password(new_password)
    user.save(update_fields=["password", "updated_at"])
    current = getattr(user, "current_session_id", None)
    revoked = tokens.revoke_all_sessions(user, "password_changed", keep_session_id=current)
    audit(
        "auth.password_changed", actor=user, target=user, after={"sessions_revoked": revoked}, request=request
    )
    return revoked


def request_password_reset(*, identifier: str, request=None) -> dict:
    """Send a reset code by SMS to the registered mobile AND by email (two channels, D-16).

    Always looks the same to the caller. Returns the codes only for development tooling."""
    user = find_user_by_identifier(identifier)
    if user is None or not user.is_active:
        return {}
    purpose = OTPVerification.Purpose.PASSWORD_RESET
    ip = client_ip(request)
    try:
        _sms, sms_code = otp.issue_otp(user.phone, purpose, user=user, ip=ip)
        _email, email_code = otp.issue_otp(
            user.email.lower(), purpose, channel=OTPVerification.Channel.EMAIL, user=user, ip=ip
        )
    except AppError as exc:
        # Phase 8: a resend cooldown, a send limit or a provider outage used to answer 429/503
        # for real accounts only, which told a caller that the account exists. The answer is now
        # the same as for an unknown identifier; per-IP throttling still applies to everyone.
        logger.warning("password reset code not sent reason=%s", exc.error_code)
        audit("auth.password_reset_not_sent", target=user, reason_code=exc.error_code, request=request)
        return {}
    audit("auth.password_reset_requested", actor=None, target=user, request=request)
    return {"sms": sms_code, "email": email_code}


@transaction.atomic
def reset_password(
    *, identifier: str, sms_code: str, email_code: str, new_password: str, request=None
) -> None:
    invalid = AppError(_("The verification code is incorrect or has expired."), code="otp_invalid")
    user = find_user_by_identifier(identifier)
    if user is None or not user.is_active:
        raise invalid
    check_password_policy(new_password, user)
    purpose = OTPVerification.Purpose.PASSWORD_RESET
    # Check both codes; each failure counts against that code's attempt limit.
    errors = []
    for destination, code in ((user.phone, sms_code), (user.email.lower(), email_code)):
        try:
            otp.verify_otp(destination, purpose, code)
        except AppError as exc:
            errors.append(exc)
    if errors:
        raise errors[0]
    user.set_password(new_password)
    user.failed_login_count = 0
    user.locked_until = None
    user.save(update_fields=["password", "failed_login_count", "locked_until", "updated_at"])
    revoked = tokens.revoke_all_sessions(user, "password_reset")
    audit(
        "auth.password_reset", actor=user, target=user, after={"sessions_revoked": revoked}, request=request
    )

    from notifications.services import notify

    notify(user, "security", "security.password_changed.title", "security.password_changed.body")
