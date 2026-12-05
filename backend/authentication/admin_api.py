"""Admin API — users and roles. Every mutating call requires a reason and is audited."""

from django.db import transaction
from django.db.models import Q
from django.utils import timezone
from django.utils.translation import gettext_lazy as _
from drf_spectacular.utils import extend_schema
from rest_framework import generics, serializers

from authentication import tokens
from authentication.admin_permissions import CATALOGUE, LOCKED, admin_permissions_for
from authentication.models import (
    PRIVILEGED_ROLES,
    AccountDeletionRequest,
    Role,
    RoleCode,
    RolePermission,
    User,
    UserRole,
)
from authentication.permissions import HasAdminPermission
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
    permission_classes = [HasAdminPermission("users.view")]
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
    permission_classes = [HasAdminPermission("users.view")]

    @extend_schema(responses=AdminUserSerializer)
    def get(self, request, user_id):
        user = _get_user(user_id)
        full_contact = "users.view_contact" in admin_permissions_for(request.user)
        audit(
            "admin.user_viewed",
            actor=request.user,
            actor_role=_actor_role(request.user),
            target=user,
            after={"contact_shown": full_contact},
            request=request,
        )
        serializer = AdminUserSerializer if full_contact else AdminUserListSerializer
        return ok(serializer(user).data)


class AdminUserSuspend(generics.GenericAPIView):
    permission_classes = [HasAdminPermission("users.suspend")]

    @extend_schema(request=ReasonSerializer, responses=AdminUserSerializer)
    def post(self, request, user_id):
        ser = ReasonSerializer(data=request.data)
        ser.is_valid(raise_exception=True)
        user = _get_user(user_id)
        if user.id == request.user.id:
            raise Forbidden(_("You cannot suspend your own account."), code="self_action_forbidden")
        if user.is_privileged and "super_admin" not in request.user.role_codes:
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
    permission_classes = [HasAdminPermission("users.suspend")]

    @extend_schema(request=ReasonSerializer, responses=AdminUserSerializer)
    def post(self, request, user_id):
        ser = ReasonSerializer(data=request.data)
        ser.is_valid(raise_exception=True)
        user = _get_user(user_id)
        perms = admin_permissions_for(request.user)
        allowed = {User.Status.SUSPENDED} | (
            {User.Status.DEACTIVATED} if "users.deactivate" in perms else set()
        )
        if user.status not in allowed:
            raise Conflict(_("Only suspended accounts can be reactivated."), code="invalid_transition")
        if user.is_privileged and "super_admin" not in request.user.role_codes:
            raise Forbidden(_("Only a super admin can reactivate an admin account."))
        before_status = user.status
        with transaction.atomic():
            from moderation.services import lift_suspensions_on_reactivation

            lift_suspensions_on_reactivation(
                user, actor=request.user, reason=ser.validated_data.get("reason_text", "") or "reactivated"
            )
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
                before={"status": before_status},
                after={"status": "active"},
                request=request,
            )
            notify(user, "account", "account.reactivated.title", "account.reactivated.body")
        return ok(AdminUserSerializer(user).data, _("The account has been reactivated."))


class AdminUserRoles(generics.GenericAPIView):
    permission_classes = [HasAdminPermission("roles.manage")]

    @extend_schema(request=RoleGrantSerializer, responses=AdminUserSerializer)
    def post(self, request, user_id):
        ser = RoleGrantSerializer(data=request.data)
        ser.is_valid(raise_exception=True)
        user = _get_user(user_id)
        code = ser.validated_data["role"]
        if user.id == request.user.id:
            raise Forbidden(_("You cannot change your own roles."), code="self_action_forbidden")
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
    permission_classes = [HasAdminPermission("roles.manage")]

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


# ------------------------------------------------------------------ role permissions (Phase 5)


class RolePermissionsSerializer(ReasonSerializer):
    permissions = serializers.ListField(child=serializers.CharField(max_length=60), allow_empty=True)


def _role_data(role: Role) -> dict:
    perms = (
        sorted(CATALOGUE)
        if role.code == "super_admin"
        else sorted(p for p in role.permissions.values_list("permission", flat=True) if p in CATALOGUE)
    )
    return {
        "code": role.code,
        "name_en": role.name_en,
        "name_ml": role.name_ml,
        "editable": role.code != "super_admin",
        "permissions": perms,
        "members": UserRole.objects.filter(role=role, revoked_at__isnull=True).count(),
    }


class AdminRoleList(generics.GenericAPIView):
    """Admin roles with their permissions and the permission catalogue."""

    permission_classes = [HasAdminPermission("roles.manage", "permissions.manage")]

    def get(self, request):
        roles = Role.objects.filter(is_privileged=True).order_by("code")
        catalogue = [
            {"code": code, "label": str(label), "area": area, "locked": code in LOCKED}
            for code, (label, area) in CATALOGUE.items()
        ]
        return ok({"roles": [_role_data(r) for r in roles], "catalogue": catalogue})


class AdminRolePermissions(generics.GenericAPIView):
    """Replace one admin role's permissions. Super admin only (LOCKED permission). The super_admin
    role and LOCKED permissions cannot be changed, and nobody can change a role they hold."""

    permission_classes = [HasAdminPermission("permissions.manage")]

    @extend_schema(request=RolePermissionsSerializer)
    def put(self, request, role_code):
        ser = RolePermissionsSerializer(data=request.data)
        ser.is_valid(raise_exception=True)
        role = Role.objects.filter(code=role_code, is_privileged=True).first()
        if role is None:
            raise AppError(_("Not found."), code="not_found", status_code=404)
        if role.code == "super_admin":
            raise Forbidden(_("The super admin role always has every permission."), code="role_not_editable")
        if role.code in request.user.role_codes:
            raise Forbidden(
                _("You cannot change the permissions of a role you hold."), code="self_action_forbidden"
            )
        wanted = set(ser.validated_data["permissions"])
        unknown = wanted - set(CATALOGUE)
        if unknown:
            raise AppError(
                _("Unknown permission."), code="unknown_permission", details={"permissions": sorted(unknown)}
            )
        locked = wanted & LOCKED
        if locked:
            raise Forbidden(
                _("This permission is reserved for super admins."),
                code="permission_locked",
                details={"permissions": sorted(locked)},
            )
        with transaction.atomic():
            Role.objects.select_for_update().filter(pk=role.pk).first()
            before = set(role.permissions.values_list("permission", flat=True))
            RolePermission.objects.filter(role=role).exclude(permission__in=wanted).delete()
            for perm in sorted(wanted - before):
                RolePermission.objects.create(role=role, permission=perm, granted_by=request.user)
            audit(
                "admin.role_permissions_changed",
                actor=request.user,
                actor_role=_actor_role(request.user),
                target=role,
                reason_code=ser.validated_data["reason_code"],
                reason_text=ser.validated_data.get("reason_text", ""),
                before={"permissions": sorted(before)},
                after={"permissions": sorted(wanted)},
                request=request,
            )
        return ok(_role_data(role), _("Role permissions saved."))


# ------------------------------------------------------------------ account management (Phase 5)


class RequiredReasonSerializer(ReasonSerializer):
    reason_text = serializers.CharField(max_length=2000)


def _guard_target(request, user) -> None:
    if user.id == request.user.id:
        raise Forbidden(_("You cannot do this to your own account."), code="self_action_forbidden")
    if user.is_privileged and "super_admin" not in request.user.role_codes:
        raise Forbidden(_("Only a super admin can change another admin account."))


def _end_links(user, actor, request, reason: str) -> dict:
    """Close guardian and broker links of a deactivated or deleted member (both directions)."""
    from brokers.models import BrokerClient
    from guardians.models import CandidateGuardian

    now = timezone.now()
    guardians = CandidateGuardian.objects.filter(status="active").filter(
        Q(candidate_profile__owner_user=user) | Q(guardian=user)
    )
    brokers = BrokerClient.objects.filter(status="active").filter(
        Q(candidate_profile__owner_user=user) | Q(broker=user)
    )
    counts = {"guardian_links": guardians.count(), "broker_links": brokers.count()}
    guardians.update(status="revoked", updated_at=now)
    brokers.update(status="closed", updated_at=now)
    return counts


class AdminUserDeactivate(generics.GenericAPIView):
    permission_classes = [HasAdminPermission("users.deactivate")]

    @extend_schema(request=RequiredReasonSerializer, responses=AdminUserSerializer)
    def post(self, request, user_id):
        ser = RequiredReasonSerializer(data=request.data)
        ser.is_valid(raise_exception=True)
        user = _get_user(user_id)
        _guard_target(request, user)
        if user.status not in (User.Status.ACTIVE, User.Status.SUSPENDED):
            raise Conflict(_("This account cannot be deactivated."), code="invalid_transition")
        with transaction.atomic():
            before = user.status
            user.status = User.Status.DEACTIVATED
            user.save(update_fields=["status", "updated_at"])
            revoked = tokens.revoke_all_sessions(user, "deactivated")
            links = _end_links(user, request.user, request, ser.validated_data["reason_text"])
            audit(
                "admin.user_deactivated",
                actor=request.user,
                actor_role=_actor_role(request.user),
                target=user,
                reason_code=ser.validated_data["reason_code"],
                reason_text=ser.validated_data["reason_text"],
                before={"status": before},
                after={"status": user.status, "sessions_revoked": revoked, **links},
                request=request,
            )
            notify(user, "account", "account.deactivated.title", "account.deactivated.body")
        return ok(AdminUserListSerializer(user).data, _("The account has been deactivated."))


class AdminUserRecovery(generics.GenericAPIView):
    """Start the standard recovery flow for a member: codes go to the member's own mobile and
    email, and every session is signed out. The admin never sees or sets a password or code."""

    permission_classes = [HasAdminPermission("users.recovery")]

    @extend_schema(request=RequiredReasonSerializer)
    def post(self, request, user_id):
        from datetime import timedelta

        from authentication import services as auth_services
        from core.models import AuditLog

        ser = RequiredReasonSerializer(data=request.data)
        ser.is_valid(raise_exception=True)
        user = _get_user(user_id)
        _guard_target(request, user)
        if not user.is_active:
            raise Conflict(_("Recovery is only possible for active accounts."), code="invalid_transition")
        recent = AuditLog.objects.filter(
            action="admin.recovery_started",
            target_id=str(user.pk),
            occurred_at__gte=timezone.now() - timedelta(days=1),
        ).count()
        if recent >= 3:
            raise AppError(
                _("Recovery was started too often today for this account."),
                code="rate_limited",
                status_code=429,
            )
        with transaction.atomic():
            revoked = tokens.revoke_all_sessions(user, "admin_recovery")
            audit(
                "admin.recovery_started",
                actor=request.user,
                actor_role=_actor_role(request.user),
                target=user,
                reason_code=ser.validated_data["reason_code"],
                reason_text=ser.validated_data["reason_text"],
                after={"sessions_revoked": revoked},
                request=request,
            )
            notify(user, "security", "account.recovery.title", "account.recovery.body")
        # Sends one code to the registered mobile and another to the email (D-16 recovery).
        # The codes are not returned here.
        auth_services.request_password_reset(identifier=user.phone, request=request)
        return ok(
            {"sessions_revoked": revoked},
            _("Recovery codes have been sent to the member's own mobile number and email."),
        )


class AdminUserHistory(generics.GenericAPIView):
    """Status, approval, verification, moderation and support history of one account. Sections
    the admin has no permission for are left out."""

    permission_classes = [HasAdminPermission("users.view")]

    def get(self, request, user_id):
        from candidates.models import CandidateProfile
        from core.models import AuditLog
        from moderation.models import ModerationAction, Report
        from support.models import SupportCase
        from verification.services import status_for

        user = _get_user(user_id)
        perms = admin_permissions_for(request.user)
        profile = CandidateProfile.objects.filter(owner_user=user).first()
        data = {
            "user": {
                "id": str(user.id),
                "status": user.status,
                "roles": sorted(user.role_codes),
                "created_at": user.created_at,
                "deleted_at": user.deleted_at,
            },
            "profile": {
                "id": str(profile.pk),
                "profile_code": profile.profile_code,
                "status": profile.status,
                "reviews": [
                    {"decision": r.decision, "reason": r.reason, "created_at": r.created_at}
                    for r in profile.reviews.order_by("-created_at")[:10]
                ],
            }
            if profile
            else None,
            "verification": {k: v for k, v in status_for(user).items() if k in ("status", "verified")}
            if "candidate" in user.role_codes
            else None,
            "moderation_actions": [
                {
                    "id": str(a.pk),
                    "action": a.action,
                    "created_at": a.created_at,
                    "ends_at": a.ends_at,
                    "lifted_at": a.lifted_at,
                }
                for a in ModerationAction.objects.filter(target_user=user).order_by("-created_at")[:20]
            ],
            "reports_against": Report.objects.filter(target_user=user).count(),
            "open_reports_against": Report.objects.filter(
                target_user=user, status__in=Report.OPEN_STATUSES
            ).count(),
            "deletion_requests": [
                {"id": str(d.pk), "status": d.status, "created_at": d.created_at, "decided_at": d.decided_at}
                for d in AccountDeletionRequest.objects.filter(user=user).order_by("-created_at")[:5]
            ],
        }
        if "support.view" in perms:
            data["support_cases"] = [
                {"id": str(c.pk), "subject": c.subject, "status": c.status, "created_at": c.created_at}
                for c in SupportCase.objects.filter(requester=user).order_by("-created_at")[:10]
            ]
        if "audit.view" in perms:
            data["audit"] = [
                {
                    "action": a.action,
                    "occurred_at": a.occurred_at,
                    "actor_role": a.actor_role,
                    "reason_code": a.reason_code,
                }
                for a in AuditLog.objects.filter(target_id=str(user.pk)).order_by("-occurred_at")[:50]
            ]
        return ok(data)


def _deletion_row(req) -> dict:
    return {
        "id": str(req.pk),
        "user": {
            "id": str(req.user_id),
            "name": req.user.full_name,
            "status": req.user.status,
            "roles": sorted(req.user.role_codes - PRIVILEGED_ROLES),
        },
        "reason": req.reason,
        "status": req.status,
        "created_at": req.created_at,
        "decided_at": req.decided_at,
        "decided_by": req.decided_by.full_name if req.decided_by_id else None,
        "decision_note": req.decision_note,
        "purge_after": req.purge_after,
    }


class AdminDeletionRequestList(generics.GenericAPIView):
    permission_classes = [HasAdminPermission("users.deletion")]

    def get(self, request):
        from core.pagination import paginate

        qs = AccountDeletionRequest.objects.select_related("user", "decided_by").order_by("created_at")
        qs = qs.filter(status=request.query_params.get("status", AccountDeletionRequest.Status.PENDING))
        return paginate(request, self, qs, _deletion_row)


class DeletionDecisionSerializer(serializers.Serializer):
    decision = serializers.ChoiceField(choices=["complete", "decline"])
    note = serializers.CharField(max_length=500, required=False, allow_blank=True, default="")


class AdminDeletionRequestDecision(generics.GenericAPIView):
    """complete: the account is hidden at once (status `deleted`, sessions signed out, links
    closed); data purge after the grace period waits for D-12. decline: needs a note (e.g. an
    open investigation), which the member sees."""

    permission_classes = [HasAdminPermission("users.deletion")]

    @extend_schema(request=DeletionDecisionSerializer)
    def post(self, request, pk):
        from datetime import timedelta

        ser = DeletionDecisionSerializer(data=request.data)
        ser.is_valid(raise_exception=True)
        decision, note = ser.validated_data["decision"], ser.validated_data["note"].strip()
        if decision == "decline" and not note:
            raise AppError(_("Give a reason for this decision."), code="reason_required")
        with transaction.atomic():
            req = (
                AccountDeletionRequest.objects.select_for_update()
                .select_related("user")
                .filter(pk=pk)
                .first()
            )
            if req is None:
                raise AppError(_("Not found."), code="not_found", status_code=404)
            if req.status != AccountDeletionRequest.Status.PENDING:
                raise Conflict(_("This request has already been handled."), code="invalid_state")
            user = req.user
            _guard_target(request, user)
            now = timezone.now()
            req.decided_by, req.decided_at, req.decision_note = request.user, now, note
            after = {}
            if decision == "complete":
                req.status = AccountDeletionRequest.Status.COMPLETED
                req.purge_after = now + timedelta(days=30)
                user.status = User.Status.DELETED
                user.deleted_at = now
                user.save(update_fields=["status", "deleted_at", "updated_at"])
                after = {
                    "sessions_revoked": tokens.revoke_all_sessions(user, "account_deleted"),
                    **_end_links(user, request.user, request, note),
                }
            else:
                req.status = AccountDeletionRequest.Status.DECLINED
                notify(user, "account", "account.deletion_declined.title", "account.deletion_declined.body")
            req.save()
            audit(
                "admin.deletion_completed" if decision == "complete" else "admin.deletion_declined",
                actor=request.user,
                actor_role=_actor_role(request.user),
                target=user,
                reason_text=note,
                after={"request_id": str(req.pk), "status": req.status, **after},
                request=request,
            )
        req = AccountDeletionRequest.objects.select_related("user", "decided_by").get(pk=req.pk)
        return ok(_deletion_row(req))
