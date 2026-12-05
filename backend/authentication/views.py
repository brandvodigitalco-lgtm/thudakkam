"""Authentication endpoints (API_SPECIFICATION.md §2.1)."""

from django.conf import settings
from django.db import IntegrityError, transaction
from django.utils import timezone
from django.utils.translation import gettext_lazy as _
from drf_spectacular.utils import extend_schema
from rest_framework import serializers, status
from rest_framework.exceptions import ValidationError
from rest_framework.permissions import AllowAny, IsAuthenticated
from rest_framework.throttling import ScopedRateThrottle
from rest_framework.views import APIView

from authentication import mfa, otp, services, tokens
from authentication import serializers as s
from authentication.models import AccountDeletionRequest, DeviceToken, OTPVerification, User, UserSession
from authentication.permissions import IsMember
from core import platform_settings as ps
from core.audit import audit
from core.exceptions import AppError, Conflict, Forbidden
from core.request_meta import client_ip
from core.responses import ok
from notifications.services import notify


def _ip(request):
    return client_ip(request)


def _dev_code(code: str) -> dict:
    """In local development with the console SMS provider only, echo the code to ease testing."""
    if settings.ENVIRONMENT == "development" and settings.SMS_PROVIDER == "console":
        return {"dev_code": code}
    return {}


class AuthThrottleMixin:
    throttle_classes = [ScopedRateThrottle]
    throttle_scope = "auth"


class AuthConfigView(APIView):
    permission_classes = [AllowAny]
    authentication_classes: list = []

    def get(self, request):
        return ok(
            {
                "allowed_phone_regions": ps.get("auth.allowed_phone_regions"),
                "password_required": True,
                "password_min_length": services.password_min_length(),
                "login_identifiers": ["phone", "email"],
                "email_verification_enabled": ps.get("auth.require_email_verification"),
                "otp_length": 6,
                "terms_version": ps.get("auth.terms_version"),
                "languages": [code for code, _label in settings.LANGUAGES],
                "registration_enabled": ps.get("features.registration_enabled"),
                "maintenance": {
                    "active": ps.get("platform.maintenance_mode"),
                    "message_en": ps.get("platform.maintenance_message_en"),
                    "message_ml": ps.get("platform.maintenance_message_ml"),
                },
            }
        )


class SendOTPView(AuthThrottleMixin, APIView):
    permission_classes = [AllowAny]

    @extend_schema(request=s.SendOTPSerializer)
    def post(self, request):
        ser = s.SendOTPSerializer(data=request.data)
        ser.is_valid(raise_exception=True)
        purpose = ser.validated_data["purpose"]
        if purpose == OTPVerification.Purpose.REGISTER:
            from core import features

            features.require("registration")
        meta = {
            "expires_in": ps.get("auth.otp_ttl_seconds"),
            "resend_available_in": ps.get("auth.otp_resend_cooldown_seconds"),
        }
        device = request.META.get("HTTP_X_DEVICE_ID", "")

        if purpose == OTPVerification.Purpose.STEP_UP:
            if not request.user.is_authenticated:
                raise AppError(_("Please sign in first."), code="not_authenticated", status_code=401)
            _record, code = otp.issue_otp(
                request.user.phone, purpose, user=request.user, ip=_ip(request), device=device
            )
            return ok(
                {**meta, **_dev_code(code)}, _("A verification code has been sent to your mobile number.")
            )

        phone = ser.validated_data.get("phone")
        if not phone:
            raise AppError(_("Enter your mobile number."), code="validation_error")
        _record, code = otp.issue_otp(phone, purpose, ip=_ip(request), device=device)
        return ok({**meta, **_dev_code(code)}, _("A verification code has been sent to your mobile number."))


class VerifyOTPView(AuthThrottleMixin, APIView):
    permission_classes = [AllowAny]
    authentication_classes: list = []

    @extend_schema(request=s.VerifyOTPSerializer)
    def post(self, request):
        ser = s.VerifyOTPSerializer(data=request.data)
        ser.is_valid(raise_exception=True)
        record = otp.verify_otp(
            ser.validated_data["phone"], ser.validated_data["purpose"], ser.validated_data["code"]
        )
        return ok(
            {
                "verification_token": services.create_verification_token(record),
                "expires_in": ps.get("auth.registration_token_ttl_seconds"),
            },
            _("Mobile number verified."),
        )


class RegisterView(AuthThrottleMixin, APIView):
    permission_classes = [AllowAny]
    authentication_classes: list = []

    @extend_schema(request=s.RegisterSerializer)
    def post(self, request):
        ser = s.RegisterSerializer(data=request.data)
        ser.is_valid(raise_exception=True)
        user, issued = services.register(request=request, **ser.validated_data)
        return ok(
            {"user": s.MeSerializer(user).data, "tokens": issued},
            _("Your account has been created."),
            status=status.HTTP_201_CREATED,
        )


def _otp_meta() -> dict:
    return {
        "expires_in": ps.get("auth.otp_ttl_seconds"),
        "resend_available_in": ps.get("auth.otp_resend_cooldown_seconds"),
    }


def _mask_phone(phone: str) -> str:
    return f"{phone[:3]} ••••• {phone[-3:]}" if len(phone) > 6 else "•••"


def _send_login_otp(request, user: User, challenge: str) -> dict:
    device = request.META.get("HTTP_X_DEVICE_ID", "")
    _record, code = otp.issue_otp(
        user.phone, OTPVerification.Purpose.LOGIN, user=user, ip=_ip(request), device=device
    )
    return {
        "otp_required": True,
        "challenge": challenge,
        "phone_hint": _mask_phone(user.phone),
        **_otp_meta(),
        **_dev_code(code),
    }


class LoginView(AuthThrottleMixin, APIView):
    """Sign-in step 1 (D-16): mobile number or email + password. Then a mobile OTP is sent."""

    permission_classes = [AllowAny]
    authentication_classes: list = []

    @extend_schema(request=s.LoginSerializer)
    def post(self, request):
        ser = s.LoginSerializer(data=request.data)
        ser.is_valid(raise_exception=True)
        user, challenge = services.start_login(
            identifier=ser.validated_data["identifier"],
            password=ser.validated_data["password"],
            request=request,
        )
        return ok(
            _send_login_otp(request, user, challenge),
            _("Enter the verification code sent to your mobile number."),
        )


class LoginResendView(AuthThrottleMixin, APIView):
    permission_classes = [AllowAny]
    authentication_classes: list = []

    @extend_schema(request=s.LoginChallengeSerializer)
    def post(self, request):
        ser = s.LoginChallengeSerializer(data=request.data)
        ser.is_valid(raise_exception=True)
        challenge = ser.validated_data["challenge"]
        user = services.read_login_challenge(challenge)
        if not user.is_active:
            raise Forbidden(
                _("This account is not active. Contact support for help."), code="account_suspended"
            )
        return ok(_send_login_otp(request, user, challenge), _("A new verification code has been sent."))


class LoginVerifyView(AuthThrottleMixin, APIView):
    """Sign-in step 2: the mobile OTP. Tokens, or an authenticator challenge for administrators."""

    permission_classes = [AllowAny]
    authentication_classes: list = []

    @extend_schema(request=s.LoginVerifySerializer)
    def post(self, request):
        ser = s.LoginVerifySerializer(data=request.data)
        ser.is_valid(raise_exception=True)
        data = ser.validated_data
        result = services.complete_login(
            challenge=data["challenge"],
            code=data["code"],
            request=request,
            device_name=data.get("device_name", ""),
            platform=data.get("platform", ""),
        )
        if "challenge" in result:
            return ok(result, _("Verify with your authenticator app to continue."))
        return ok({"tokens": result}, _("Signed in successfully."))


class MFASetupView(AuthThrottleMixin, APIView):
    permission_classes = [AllowAny]
    authentication_classes: list = []

    @extend_schema(request=s.MFAChallengeSerializer)
    def post(self, request):
        ser = s.MFAChallengeSerializer(data=request.data)
        ser.is_valid(raise_exception=True)
        user, _amr = mfa.read_challenge(ser.validated_data["challenge"], "setup", consume=False)
        return ok(mfa.begin_setup(user), _("Scan the QR code with your authenticator app."))


class MFAConfirmView(AuthThrottleMixin, APIView):
    permission_classes = [AllowAny]
    authentication_classes: list = []

    @extend_schema(request=s.MFACodeSerializer)
    def post(self, request):
        ser = s.MFACodeSerializer(data=request.data)
        ser.is_valid(raise_exception=True)
        user, amr = mfa.read_challenge(ser.validated_data["challenge"], "setup", consume=False)
        with transaction.atomic():
            recovery_codes = mfa.confirm_setup(user, ser.validated_data.get("code", ""))
            audit("auth.mfa_enabled", actor=user, target=user, request=request)
            issued = services.complete_mfa(user, amr, "totp", request)
        mfa.read_challenge(ser.validated_data["challenge"], "setup", consume=True)
        return ok(
            {"tokens": issued, "recovery_codes": recovery_codes},
            _("Authenticator set up. Store your recovery codes safely."),
        )


class MFAVerifyView(AuthThrottleMixin, APIView):
    permission_classes = [AllowAny]
    authentication_classes: list = []

    @extend_schema(request=s.MFACodeSerializer)
    def post(self, request):
        ser = s.MFACodeSerializer(data=request.data)
        ser.is_valid(raise_exception=True)
        user, amr = mfa.read_challenge(ser.validated_data["challenge"], "verify", consume=False)
        method = mfa.verify(
            user, ser.validated_data.get("code", ""), ser.validated_data.get("recovery_code", "")
        )
        mfa.read_challenge(ser.validated_data["challenge"], "verify", consume=True)
        return ok({"tokens": services.complete_mfa(user, amr, method, request)}, _("Signed in successfully."))


class RefreshView(AuthThrottleMixin, APIView):
    permission_classes = [AllowAny]
    authentication_classes: list = []

    @extend_schema(request=s.RefreshSerializer)
    def post(self, request):
        ser = s.RefreshSerializer(data=request.data)
        ser.is_valid(raise_exception=True)
        return ok({"tokens": tokens.rotate_refresh(ser.validated_data["refresh"], request)})


class LogoutView(APIView):
    permission_classes = [IsAuthenticated]

    @extend_schema(request=s.LogoutSerializer)
    def post(self, request):
        ser = s.LogoutSerializer(data=request.data)
        ser.is_valid(raise_exception=True)
        tokens.blacklist_refresh_quietly(ser.validated_data.get("refresh"))
        session = UserSession.objects.get(id=request.user.current_session_id)
        tokens.revoke_session(session, "logout")
        return ok(None, _("Signed out."))


class LogoutAllView(APIView):
    permission_classes = [IsAuthenticated]

    def post(self, request):
        count = tokens.revoke_all_sessions(request.user, "logout_all")
        audit(
            "auth.logout_all",
            actor=request.user,
            target=request.user,
            after={"sessions": count},
            request=request,
        )
        return ok({"sessions_revoked": count}, _("Signed out of all devices."))


class MeView(APIView):
    permission_classes = [IsAuthenticated]

    @extend_schema(responses=s.MeSerializer)
    def get(self, request):
        return ok(s.MeSerializer(request.user).data)

    @extend_schema(request=s.MeUpdateSerializer, responses=s.MeSerializer)
    def patch(self, request):
        ser = s.MeUpdateSerializer(request.user, data=request.data, partial=True)
        ser.is_valid(raise_exception=True)
        ser.save()
        return ok(s.MeSerializer(request.user).data, _("Your details have been updated."))


class SessionListView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request):
        sessions = UserSession.objects.filter(user=request.user, revoked_at__isnull=True).order_by(
            "-last_used_at"
        )
        ctx = {"current_session_id": request.user.current_session_id}
        return ok(s.SessionSerializer(sessions, many=True, context=ctx).data)


class SessionRevokeView(APIView):
    permission_classes = [IsAuthenticated]

    def delete(self, request, session_id):
        session = UserSession.objects.filter(
            id=session_id, user=request.user, revoked_at__isnull=True
        ).first()
        if session is None:
            raise AppError(_("Not found."), code="not_found", status_code=404)
        tokens.revoke_session(session, "user_revoked")
        return ok(None, _("The session has been signed out."))


def _step_up(request, code: str) -> None:
    otp.verify_otp(request.user.phone, OTPVerification.Purpose.STEP_UP, code)


class PasswordView(APIView):
    """Change the password (D-16: every account has one). Needs the current password and a
    step-up OTP; every other signed-in device is signed out."""

    permission_classes = [IsAuthenticated]

    @extend_schema(request=s.PasswordChangeSerializer)
    def post(self, request):
        ser = s.PasswordChangeSerializer(data=request.data)
        ser.is_valid(raise_exception=True)
        services.check_password_policy(ser.validated_data["new_password"], request.user)
        _step_up(request, ser.validated_data["code"])
        revoked = services.change_password(
            request.user,
            current_password=ser.validated_data["current_password"],
            new_password=ser.validated_data["new_password"],
            request=request,
        )
        notify(request.user, "security", "security.password_changed.title", "security.password_changed.body")
        return ok(
            {"other_sessions_signed_out": revoked},
            _("Your password has been changed. Other devices have been signed out."),
        )


class PasswordResetRequestView(AuthThrottleMixin, APIView):
    """Account recovery step 1: send a code to the registered mobile AND to the email address."""

    permission_classes = [AllowAny]
    authentication_classes: list = []

    @extend_schema(request=s.PasswordResetRequestSerializer)
    def post(self, request):
        ser = s.PasswordResetRequestSerializer(data=request.data)
        ser.is_valid(raise_exception=True)
        codes = services.request_password_reset(identifier=ser.validated_data["identifier"], request=request)
        data = _otp_meta()
        if codes and settings.ENVIRONMENT == "development" and settings.SMS_PROVIDER == "console":
            data["dev_codes"] = codes
        return ok(
            data,
            _("If an account matches, we have sent one code to its mobile number and another to its email."),
        )


class PasswordResetView(AuthThrottleMixin, APIView):
    """Account recovery step 2: both codes + a new password. Signs out every device."""

    permission_classes = [AllowAny]
    authentication_classes: list = []

    @extend_schema(request=s.PasswordResetSerializer)
    def post(self, request):
        ser = s.PasswordResetSerializer(data=request.data)
        ser.is_valid(raise_exception=True)
        services.reset_password(request=request, **ser.validated_data)
        return ok(None, _("Your password has been reset. Please sign in with your new password."))


class EmailChangeView(APIView):
    permission_classes = [IsAuthenticated]

    @extend_schema(request=s.EmailChangeSerializer)
    def post(self, request):
        ser = s.EmailChangeSerializer(data=request.data)
        ser.is_valid(raise_exception=True)
        email = ser.validated_data["email"].strip().lower()
        if User.objects.filter(email__iexact=email).exclude(id=request.user.id).exists():
            raise Conflict(_("This email address is already registered."), code="email_taken")
        if not request.user.check_password(ser.validated_data["current_password"]):
            raise ValidationError({"current_password": [_("Your current password is incorrect.")]})
        _step_up(request, ser.validated_data["code"])
        old = request.user.email
        request.user.email = email
        request.user.email_verified_at = None
        request.user.save(update_fields=["email", "email_verified_at", "updated_at"])
        audit(
            "auth.email_changed",
            actor=request.user,
            target=request.user,
            before={"email": old},
            after={"email": email},
            request=request,
        )
        notify(request.user, "security", "security.email_changed.title", "security.email_changed.body")
        return ok(s.MeSerializer(request.user).data, _("Your email address has been updated."))


class DeviceTokenView(APIView):
    permission_classes = [IsAuthenticated]

    @extend_schema(request=s.DeviceTokenSerializer)
    def post(self, request):
        ser = s.DeviceTokenSerializer(data=request.data)
        ser.is_valid(raise_exception=True)
        device, _created = DeviceToken.objects.update_or_create(
            token=ser.validated_data["token"],
            defaults={
                "user": request.user,
                "platform": ser.validated_data["platform"],
                "app_version": ser.validated_data.get("app_version", ""),
                "last_seen_at": timezone.now(),
                "revoked_at": None,
            },
        )
        return ok(s.DeviceTokenSerializer(device).data, status=status.HTTP_201_CREATED)


class DeviceTokenDeleteView(APIView):
    permission_classes = [IsAuthenticated]

    def delete(self, request, device_id):
        updated = DeviceToken.objects.filter(id=device_id, user=request.user, revoked_at__isnull=True).update(
            revoked_at=timezone.now()
        )
        if not updated:
            raise AppError(_("Not found."), code="not_found", status_code=404)
        return ok(None)


# ------------------------------------------------------------------ account deletion (Phase 5)


class DeletionRequestSerializer(serializers.Serializer):
    current_password = serializers.CharField(max_length=128, trim_whitespace=False)
    reason = serializers.CharField(max_length=500, required=False, allow_blank=True, default="")


def _deletion_data(req) -> dict | None:
    if req is None:
        return None
    return {
        "id": str(req.pk),
        "status": req.status,
        "created_at": req.created_at,
        "decided_at": req.decided_at,
        "decision_note": req.decision_note if req.status == req.Status.DECLINED else "",
    }


class AccountDeletionRequestView(APIView):
    """A member asks for their account to be deleted. Support processes the request
    (admin `users.deletion`); the member can cancel it while it is pending."""

    permission_classes = [IsMember]

    def get(self, request):
        req = AccountDeletionRequest.objects.filter(user=request.user).order_by("-created_at").first()
        return ok(_deletion_data(req))

    @extend_schema(request=DeletionRequestSerializer)
    def post(self, request):
        ser = DeletionRequestSerializer(data=request.data)
        ser.is_valid(raise_exception=True)
        if not request.user.check_password(ser.validated_data["current_password"]):
            raise ValidationError({"current_password": [_("Your current password is incorrect.")]})
        try:
            with transaction.atomic():
                req = AccountDeletionRequest.objects.create(
                    user=request.user, reason=ser.validated_data["reason"].strip()
                )
                audit("account.deletion_requested", actor=request.user, target=request.user, request=request)
        except IntegrityError:
            raise Conflict(
                _("Your deletion request is already being processed."), code="deletion_pending"
            ) from None
        return ok(_deletion_data(req), _("We have received your request to delete your account."), status=201)

    def delete(self, request):
        with transaction.atomic():
            req = (
                AccountDeletionRequest.objects.select_for_update()
                .filter(user=request.user, status=AccountDeletionRequest.Status.PENDING)
                .first()
            )
            if req is None:
                raise AppError(_("There is no pending request."), code="not_found", status_code=404)
            req.status = AccountDeletionRequest.Status.CANCELLED
            req.save(update_fields=["status", "updated_at"])
            audit("account.deletion_cancelled", actor=request.user, target=request.user, request=request)
        return ok(_deletion_data(req), _("Your deletion request has been cancelled."))


class DataExportView(APIView):
    """Self-service data export (product report §9 and §14). Needs a step-up OTP sent to the
    registered mobile, is limited per account per day, is audited, and returns the member's
    own data as JSON (see authentication/data_export.py for what is and is not included)."""

    permission_classes = [IsAuthenticated]

    @extend_schema(request=s.StepUpSerializer)
    def post(self, request):
        from django.core.cache import cache

        from authentication.data_export import build_export
        from core.exceptions import RateLimited

        ser = s.StepUpSerializer(data=request.data)
        ser.is_valid(raise_exception=True)
        key = f"data-export:{request.user.pk}:{timezone.localdate().isoformat()}"
        limit = ps.get("account.data_exports_per_day")
        if (cache.get(key) or 0) >= limit:
            raise RateLimited(
                _("You have downloaded your data the maximum number of times today. Try again tomorrow."),
                code="export_limit",
            )
        _step_up(request, ser.validated_data["code"])
        data = build_export(request.user)
        cache.set(key, (cache.get(key) or 0) + 1, 60 * 60 * 24)
        audit("account.data_exported", actor=request.user, target=request.user, request=request)
        return ok(data, _("Your data is ready."))
