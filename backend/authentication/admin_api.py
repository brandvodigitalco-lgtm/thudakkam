"""Admin API — users and roles. Every mutating call requires a reason and is audited."""

from django.db import transaction
from django.db.models import Q
from django.utils import timezone
from django.utils.translation import gettext_lazy as _
from drf_spectacular.utils import extend_schema
from rest_framework import generics, serializers

from authentication import tokens
from authentication.models import PRIVILEGED_ROLES, Role, RoleCode, User, UserRole
from authentication.permissions import HasAdminRole
from core.audit import audit
from core.exceptions import AppError, Conflict, Forbidden
from core.responses import ok
from notifications.services import notify


class ReasonSerializer(serializers.Serializer):
    reason_code = serializers.CharField(max_length=60)
    reason_text = serializers.CharField(max_length=2000, required=False, allow_blank=True)


class RoleGrantSerializer(ReasonSerializer):
    role = serializers.ChoiceField(choices=RoleCode.choices)


class AdminUserSerializer(serializers.ModelSerializer):
    roles = serializers.SerializerMethodField()
    mfa_enabled = serializers.SerializerMethodField()

    class Meta:
        model = User
        fields = [
            "id",
            "full_name",
            "phone",
            "email",
            "status",
            "preferred_language",
            "roles",
            "mfa_enabled",
            "created_at",
            "last_login",
            "locked_until",
        ]

    def get_roles(self, obj) -> list[str]:
        return sorted(obj.role_codes)

    def get_mfa_enabled(self, obj) -> bool:
        device = getattr(obj, "mfa_device", None)
        return bool(device and device.confirmed_at)


def _mask_email(email: str) -> str:
    local, _sep, domain = email.partition("@")
    return f"{local[:1]}***@{domain}" if domain else "***"


class AdminUserListSerializer(AdminUserSerializer):
    """List view: contact details masked. Full details only on the audited detail endpoint."""

    phone = serializers.SerializerMethodField()
    email = serializers.SerializerMethodField()

    def get_phone(self, obj) -> str:
        return obj.masked_phone

    def get_email(self, obj) -> str:
        return _mask_email(obj.email)


def _actor_role(user) -> str:
    return ",".join(sorted(user.role_codes.intersection(PRIVILEGED_ROLES)))


def _get_user(user_id) -> User:
    user = User.objects.filter(id=user_id).first()
    if user is None:
        raise AppError(_("Not found."), code="not_found", status_code=404)
    return user


class AdminUserList(generics.ListAPIView):
    permission_classes = [HasAdminRole("support_admin", "moderator")]
    serializer_class = AdminUserListSerializer

    def get_queryset(self):
        qs = User.objects.all().select_related("mfa_device").order_by("-created_at")
        params = self.request.query_params
        if search := params.get("search", "").strip():
            qs = qs.filter(
                Q(full_name__icontains=search) | Q(email__icontains=search) | Q(phone__icontains=search)
            )
        if user_status := params.get("status"):
            qs = qs.filter(status=user_status)
        if role := params.get("role"):
            qs = qs.filter(user_roles__role__code=role, user_roles__revoked_at__isnull=True)
        return qs.distinct()


class AdminUserDetail(generics.GenericAPIView):
    permission_classes = [HasAdminRole("support_admin", "moderator")]

    @extend_schema(responses=AdminUserSerializer)
    def get(self, request, user_id):
        user = _get_user(user_id)
        audit(
            "admin.user_viewed",
            actor=request.user,
            actor_role=_actor_role(request.user),
            target=user,
            request=request,
        )
        return ok(AdminUserSerializer(user).data)


class AdminUserSuspend(generics.GenericAPIView):
    permission_classes = [HasAdminRole("moderator")]

    @extend_schema(request=ReasonSerializer, responses=AdminUserSerializer)
    def post(self, request, user_id):
        ser = ReasonSerializer(data=request.data)
        ser.is_valid(raise_exception=True)
        user = _get_user(user_id)
        if user.id == request.user.id:
            raise Forbidden(_("You cannot suspend your own account."), code="self_action_forbidden")
        if "super_admin" in user.role_codes and "super_admin" not in request.user.role_codes:
            raise Forbidden(_("Only a super admin can suspend another admin."))
        if user.status == User.Status.SUSPENDED:
            raise Conflict(_("This account is already suspended."), code="invalid_transition")
        with transaction.atomic():
            before = user.status
            user.status = User.Status.SUSPENDED
            user.save(update_fields=["status", "updated_at"])
            revoked = tokens.revoke_all_sessions(user, "suspended")
            audit(
                "admin.user_suspended",
                actor=request.user,
                actor_role=_actor_role(request.user),
                target=user,
                reason_code=ser.validated_data["reason_code"],
                reason_text=ser.validated_data.get("reason_text", ""),
                before={"status": before},
                after={"status": user.status, "sessions_revoked": revoked},
                request=request,
            )
            notify(user, "account", "account.suspended.title", "account.suspended.body")
        return ok(AdminUserSerializer(user).data, _("The account has been suspended."))


class AdminUserReactivate(generics.GenericAPIView):
    permission_classes = [HasAdminRole("moderator")]

    @extend_schema(request=ReasonSerializer, responses=AdminUserSerializer)
    def post(self, request, user_id):
        ser = ReasonSerializer(data=request.data)
        ser.is_valid(raise_exception=True)
        user = _get_user(user_id)
        if user.status != User.Status.SUSPENDED:
            raise Conflict(_("Only suspended accounts can be reactivated."), code="invalid_transition")
        with transaction.atomic():
            user.status = User.Status.ACTIVE
            user.locked_until = None
            user.failed_login_count = 0
            user.save(update_fields=["status", "locked_until", "failed_login_count", "updated_at"])
            audit(
                "admin.user_reactivated",
                actor=request.user,
                actor_role=_actor_role(request.user),
                target=user,
                reason_code=ser.validated_data["reason_code"],
                reason_text=ser.validated_data.get("reason_text", ""),
                before={"status": "suspended"},
                after={"status": "active"},
                request=request,
            )
            notify(user, "account", "account.reactivated.title", "account.reactivated.body")
        return ok(AdminUserSerializer(user).data, _("The account has been reactivated."))


class AdminUserRoles(generics.GenericAPIView):
    permission_classes = [HasAdminRole()]  # super_admin only

    @extend_schema(request=RoleGrantSerializer, responses=AdminUserSerializer)
    def post(self, request, user_id):
        ser = RoleGrantSerializer(data=request.data)
        ser.is_valid(raise_exception=True)
        user = _get_user(user_id)
        code = ser.validated_data["role"]
        if code in user.role_codes:
            raise Conflict(_("The user already has this role."), code="conflict")
        with transaction.atomic():
            UserRole.objects.create(user=user, role=Role.objects.get(code=code), granted_by=request.user)
            user.invalidate_role_cache()
            if code in PRIVILEGED_ROLES:
                # Existing sessions lack MFA for the new privilege; force a fresh sign-in.
                tokens.revoke_all_sessions(user, "privilege_change")
            audit(
                "admin.role_granted",
                actor=request.user,
                actor_role=_actor_role(request.user),
                target=user,
                reason_code=ser.validated_data["reason_code"],
                reason_text=ser.validated_data.get("reason_text", ""),
                after={"role": code},
                request=request,
            )
        return ok(AdminUserSerializer(user).data, _("Role granted."))


class AdminUserRoleRevoke(generics.GenericAPIView):
    permission_classes = [HasAdminRole()]

    @extend_schema(request=ReasonSerializer, responses=AdminUserSerializer)
    def delete(self, request, user_id, role_code):
        ser = ReasonSerializer(data=request.data)
        ser.is_valid(raise_exception=True)
        user = _get_user(user_id)
        if user.id == request.user.id and role_code == "super_admin":
            raise Forbidden(_("You cannot remove your own super admin role."), code="self_action_forbidden")
        with transaction.atomic():
            updated = UserRole.objects.filter(
                user=user, role__code=role_code, revoked_at__isnull=True
            ).update(revoked_at=timezone.now(), revoked_by=request.user)
            if not updated:
                raise AppError(_("The user does not have this role."), code="not_found", status_code=404)
            user.invalidate_role_cache()
            tokens.revoke_all_sessions(user, "privilege_change")
            audit(
                "admin.role_revoked",
                actor=request.user,
                actor_role=_actor_role(request.user),
                target=user,
                reason_code=ser.validated_data["reason_code"],
                reason_text=ser.validated_data.get("reason_text", ""),
                before={"role": role_code},
                request=request,
            )
        return ok(AdminUserSerializer(user).data, _("Role removed."))
