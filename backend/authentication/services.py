"""Registration and login business rules (PRODUCT_DECISIONS D-1, D-15, D-16)."""

from datetime import timedelta

from django.contrib.auth.password_validation import validate_password
from django.core import signing
from django.core.exceptions import ValidationError as DjangoValidationError
from django.db import IntegrityError, transaction
from django.utils import timezone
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
from core import platform_settings as ps
from core.audit import audit
from core.exceptions import AppError, Conflict, Forbidden
from core.request_meta import client_ip

VERIFICATION_SALT = "thudakkam.auth.verification"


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


def password_mode() -> str:
    return ps.get("auth.password_mode")


def password_allowed() -> bool:
    return password_mode() != "disabled"


def password_required_for(user: User) -> bool:
    mode = password_mode()
    if mode == "optional":
        return user.has_usable_password()
    if mode == "required_for_roles":
        required = set(ps.get("auth.password_required_roles"))
        return bool(required.intersection(user.role_codes)) or user.has_usable_password()
    return False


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
    password: str = "",
    request=None,
    device_name: str = "",
    platform: str = "",
) -> tuple[User, dict]:
    if account_type not in SELF_REGISTRATION_ROLES:
        raise ValidationError({"account_type": [_("Choose a valid account type.")]})
    if not is_adult_confirmed:
        raise ValidationError({"is_adult_confirmed": [_("You must be 18 or older to use THUDAKKAM.")]})
    if terms_version != ps.get("auth.terms_version"):
        raise ValidationError({"terms_version": [_("Please accept the current terms and privacy policy.")]})
    if password and not password_allowed():
        raise ValidationError({"password": [_("Password sign-in is not enabled.")]})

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
    if password:
        check_password_policy(password, user)
        user.set_password(password)
    else:
        user.set_unusable_password()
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
    amr = ["otp", "pwd"] if password else ["otp"]
    session = tokens.start_session(user, amr, request, device_name=device_name, platform=platform)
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


def login(
    *, phone: str, code: str, password: str = "", request=None, device_name: str = "", platform: str = ""
) -> dict:
    """Mobile OTP is always required (D-16). Returns either tokens or an MFA challenge."""
    generic = AppError(_("The verification code is incorrect or has expired."), code="otp_invalid")
    user = User.objects.filter(phone=phone).first()
    if user is None:
        # Consume nothing and reveal nothing about whether the number is registered.
        raise generic
    if user.is_locked():
        raise AppError(
            _("Too many failed attempts. Please try again later."), code="account_locked", status_code=429
        )
    if not user.is_active:
        raise Forbidden(_("This account is not active. Contact support for help."), code="account_suspended")

    needs_password = password_required_for(user)
    if needs_password and not password:
        raise Forbidden(_("Enter your password to continue."), code="password_required")
    if needs_password and not user.check_password(password):
        _register_failure(user)
        audit("auth.login_failed", actor=None, target=user, reason_code="bad_password", request=request)
        raise AppError(_("The mobile number, code or password is incorrect."), code="credentials_invalid")

    try:
        otp.verify_otp(phone, OTPVerification.Purpose.LOGIN, code)
    except AppError:
        _register_failure(user)
        raise

    amr = ["otp", "pwd"] if needs_password else ["otp"]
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
