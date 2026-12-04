"""Authentication endpoints (API_SPECIFICATION.md §2.1)."""

from django.conf import settings
from django.db import transaction
from django.utils import timezone
from django.utils.translation import gettext_lazy as _
from drf_spectacular.utils import extend_schema
from rest_framework import status
from rest_framework.permissions import AllowAny, IsAuthenticated
from rest_framework.throttling import ScopedRateThrottle
from rest_framework.views import APIView

from authentication import mfa, otp, services, tokens
from authentication import serializers as s
from authentication.models import DeviceToken, OTPVerification, User, UserSession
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
                "password_mode": ps.get("auth.password_mode"),
                "email_verification_enabled": ps.get("auth.require_email_verification"),
                "otp_length": 6,
                "terms_version": ps.get("auth.terms_version"),
                "languages": [code for code, _label in settings.LANGUAGES],
            }
        )


class SendOTPView(AuthThrottleMixin, APIView):
    permission_classes = [AllowAny]

    @extend_schema(request=s.SendOTPSerializer)
    def post(self, request):
        ser = s.SendOTPSerializer(data=request.data)
        ser.is_valid(raise_exception=True)
        purpose = ser.validated_data["purpose"]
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
        if purpose == OTPVerification.Purpose.LOGIN:
            user = User.objects.filter(phone=phone).first()
            if user is None or not user.is_active:
                # Same response whether or not the number is registered (prevents enumeration),
                # but still count it against the send limits.
                otp._check_send_limits(phone, _ip(request))
                return ok(meta, _("If this number is registered, a verification code has been sent."))
            _record, code = otp.issue_otp(phone, purpose, user=user, ip=_ip(request), device=device)
            return ok(
                {**meta, **_dev_code(code)},
                _("If this number is registered, a verification code has been sent."),
            )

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


class LoginView(AuthThrottleMixin, APIView):
    permission_classes = [AllowAny]
    authentication_classes: list = []

    @extend_schema(request=s.LoginSerializer)
    def post(self, request):
        ser = s.LoginSerializer(data=request.data)
        ser.is_valid(raise_exception=True)
        data = ser.validated_data
        result = services.login(
            phone=data["phone"],
            code=data["code"],
            password=data.get("password", ""),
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
    """Optional password factor (D-16). Only available when auth.password_mode allows it."""

    permission_classes = [IsAuthenticated]

    @extend_schema(request=s.PasswordSetSerializer)
    def post(self, request):
        if not services.password_allowed():
            raise Forbidden(_("Password sign-in is not enabled."), code="password_disabled")
        ser = s.PasswordSetSerializer(data=request.data)
        ser.is_valid(raise_exception=True)
        services.check_password_policy(ser.validated_data["password"], request.user)
        _step_up(request, ser.validated_data["code"])
        request.user.set_password(ser.validated_data["password"])
        request.user.save(update_fields=["password", "updated_at"])
        audit("auth.password_set", actor=request.user, target=request.user, request=request)
        notify(request.user, "security", "security.password_changed.title", "security.password_changed.body")
        return ok(None, _("Your password has been saved."))

    @extend_schema(request=s.StepUpSerializer)
    def delete(self, request):
        ser = s.StepUpSerializer(data=request.data)
        ser.is_valid(raise_exception=True)
        required_roles = set(ps.get("auth.password_required_roles"))
        if ps.get("auth.password_mode") == "required_for_roles" and required_roles & request.user.role_codes:
            raise Forbidden(_("A password is required for your account type."), code="password_required")
        _step_up(request, ser.validated_data["code"])
        request.user.set_unusable_password()
        request.user.save(update_fields=["password", "updated_at"])
        audit("auth.password_removed", actor=request.user, target=request.user, request=request)
        return ok(None, _("Your password has been removed."))


class EmailChangeView(APIView):
    permission_classes = [IsAuthenticated]

    @extend_schema(request=s.EmailChangeSerializer)
    def post(self, request):
        ser = s.EmailChangeSerializer(data=request.data)
        ser.is_valid(raise_exception=True)
        email = ser.validated_data["email"].strip().lower()
        if User.objects.filter(email__iexact=email).exclude(id=request.user.id).exists():
            raise Conflict(_("This email address is already registered."), code="email_taken")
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
