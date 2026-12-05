from django.utils.translation import gettext_lazy as _
from rest_framework import serializers

from authentication.models import DeviceToken, OTPVerification, User, UserSession
from authentication.phone import normalize_phone

# Login OTPs are only sent after a correct password (LoginView), never on request (D-16).
PUBLIC_OTP_PURPOSES = [OTPVerification.Purpose.REGISTER]


class PhoneField(serializers.CharField):
    def __init__(self, **kwargs):
        kwargs.setdefault("max_length", 20)
        super().__init__(**kwargs)

    def to_internal_value(self, data):
        return normalize_phone(super().to_internal_value(data))


class SendOTPSerializer(serializers.Serializer):
    phone = PhoneField(required=False)
    purpose = serializers.ChoiceField(choices=[*PUBLIC_OTP_PURPOSES, OTPVerification.Purpose.STEP_UP])


class VerifyOTPSerializer(serializers.Serializer):
    phone = PhoneField()
    purpose = serializers.ChoiceField(choices=[OTPVerification.Purpose.REGISTER])
    code = serializers.CharField(max_length=6, min_length=6)


class RegisterSerializer(serializers.Serializer):
    verification_token = serializers.CharField(max_length=500)
    full_name = serializers.CharField(max_length=150, min_length=2)
    email = serializers.EmailField(max_length=254)
    account_type = serializers.ChoiceField(choices=["candidate", "guardian", "broker_owner"])
    preferred_language = serializers.ChoiceField(choices=User.LanguageChoice.choices, default="en")
    is_adult_confirmed = serializers.BooleanField()
    terms_version = serializers.CharField(max_length=20)
    password = serializers.CharField(max_length=128, write_only=True, style={"input_type": "password"})
    device_name = serializers.CharField(max_length=120, required=False, allow_blank=True)
    platform = serializers.ChoiceField(choices=["android", "ios", "web"], required=False)


class LoginSerializer(serializers.Serializer):
    identifier = serializers.CharField(max_length=254, help_text="Registered mobile number or email address")
    password = serializers.CharField(max_length=128, write_only=True, style={"input_type": "password"})


class LoginChallengeSerializer(serializers.Serializer):
    challenge = serializers.CharField(max_length=1000)


class LoginVerifySerializer(LoginChallengeSerializer):
    code = serializers.CharField(max_length=6, min_length=6)
    device_name = serializers.CharField(max_length=120, required=False, allow_blank=True)
    platform = serializers.ChoiceField(choices=["android", "ios", "web"], required=False)


class MFAChallengeSerializer(serializers.Serializer):
    challenge = serializers.CharField(max_length=1000)


class MFACodeSerializer(MFAChallengeSerializer):
    code = serializers.CharField(max_length=6, required=False, allow_blank=True)
    recovery_code = serializers.CharField(max_length=20, required=False, allow_blank=True)

    def validate(self, attrs):
        if not attrs.get("code") and not attrs.get("recovery_code"):
            raise serializers.ValidationError({"code": [_("Enter the code from your authenticator app.")]})
        return attrs


class RefreshSerializer(serializers.Serializer):
    refresh = serializers.CharField(max_length=2000)


class LogoutSerializer(serializers.Serializer):
    refresh = serializers.CharField(max_length=2000, required=False, allow_blank=True)


class MeSerializer(serializers.ModelSerializer):
    roles = serializers.SerializerMethodField()
    has_password = serializers.SerializerMethodField()
    mfa_enabled = serializers.SerializerMethodField()
    workspaces = serializers.SerializerMethodField()
    admin_permissions = serializers.SerializerMethodField()

    class Meta:
        model = User
        fields = [
            "id",
            "full_name",
            "phone",
            "email",
            "email_verified_at",
            "preferred_language",
            "status",
            "roles",
            "workspaces",
            "admin_permissions",
            "has_password",
            "mfa_enabled",
            "created_at",
        ]
        read_only_fields = ["id", "phone", "email", "email_verified_at", "status", "created_at"]

    def get_roles(self, obj) -> list[str]:
        return sorted(obj.role_codes)

    def get_admin_permissions(self, obj) -> list[str]:
        """Drives the admin dashboard's navigation only; every endpoint checks again."""
        if not obj.is_privileged:
            return []
        from authentication.admin_permissions import admin_permissions_for

        return sorted(admin_permissions_for(obj))

    def get_has_password(self, obj) -> bool:
        return obj.has_usable_password()

    def get_mfa_enabled(self, obj) -> bool:
        device = getattr(obj, "mfa_device", None)
        return bool(device and device.confirmed_at)

    def get_workspaces(self, obj) -> list[str]:
        roles = obj.role_codes
        spaces = []
        if "candidate" in roles:
            spaces.append("candidate")
        if "guardian" in roles:
            spaces.append("guardian")
        if roles.intersection({"broker_owner", "broker_staff"}):
            spaces.append("broker")
        if obj.is_privileged:
            spaces.append("admin")
        return spaces


class MeUpdateSerializer(serializers.ModelSerializer):
    class Meta:
        model = User
        fields = ["full_name", "preferred_language"]


class SessionSerializer(serializers.ModelSerializer):
    current = serializers.SerializerMethodField()

    class Meta:
        model = UserSession
        fields = [
            "id",
            "device_name",
            "platform",
            "ip",
            "user_agent",
            "created_at",
            "last_used_at",
            "current",
        ]

    def get_current(self, obj) -> bool:
        return str(obj.id) == str(self.context.get("current_session_id"))


class StepUpSerializer(serializers.Serializer):
    code = serializers.CharField(max_length=6, min_length=6, help_text="OTP sent with purpose=step_up")


class PasswordChangeSerializer(StepUpSerializer):
    current_password = serializers.CharField(max_length=128, write_only=True)
    new_password = serializers.CharField(max_length=128, write_only=True)


class EmailChangeSerializer(StepUpSerializer):
    email = serializers.EmailField(max_length=254)
    current_password = serializers.CharField(max_length=128, write_only=True)


class PasswordResetRequestSerializer(serializers.Serializer):
    identifier = serializers.CharField(max_length=254, help_text="Registered mobile number or email address")


class PasswordResetSerializer(PasswordResetRequestSerializer):
    sms_code = serializers.CharField(max_length=6, min_length=6)
    email_code = serializers.CharField(max_length=6, min_length=6)
    new_password = serializers.CharField(max_length=128, write_only=True)


class DeviceTokenSerializer(serializers.ModelSerializer):
    class Meta:
        model = DeviceToken
        fields = ["id", "platform", "token", "app_version", "last_seen_at"]
        read_only_fields = ["id", "last_seen_at"]
        extra_kwargs = {"token": {"validators": []}}
