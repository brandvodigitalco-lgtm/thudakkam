"""Role-based permission classes. Every API view must declare permission_classes explicitly;
tests/backend/test_permissions_audit.py fails the build if one does not."""

from django.utils.translation import gettext_lazy as _
from rest_framework.permissions import BasePermission

from authentication.models import PRIVILEGED_ROLES
from core.exceptions import AppError


def _amr(request) -> list[str]:
    token = getattr(request, "auth", None)
    try:
        return list(token.get("amr", [])) if token is not None else []
    except AttributeError:
        return []


class IsPrivilegedWithMFA(BasePermission):
    """Admin API gate: a privileged role AND a session that completed MFA."""

    def has_permission(self, request, view) -> bool:
        user = request.user
        if not (user and user.is_authenticated):
            return False
        if not user.role_codes.intersection(PRIVILEGED_ROLES):
            return False
        if "mfa" not in _amr(request):
            raise AppError(_("Authenticator verification is required."), code="mfa_required", status_code=401)
        return True


def HasAdminPermission(*perms: str):  # noqa: N802 - reads like a class at call sites
    """IsPrivilegedWithMFA plus at least one of the given admin permissions. Permissions come from
    the configurable role matrix (authentication.admin_permissions) and are re-read per request."""
    from authentication.admin_permissions import CATALOGUE

    unknown = set(perms) - set(CATALOGUE)
    if unknown or not perms:
        raise ValueError(f"Unknown admin permission(s): {sorted(unknown) or 'none given'}")

    class _HasAdminPermission(IsPrivilegedWithMFA):
        required = frozenset(perms)

        def has_permission(self, request, view) -> bool:
            from authentication.admin_permissions import admin_permissions_for

            return super().has_permission(request, view) and bool(
                admin_permissions_for(request.user).intersection(self.required)
            )

    _HasAdminPermission.__name__ = f"HasAdminPermission({','.join(sorted(perms))})"
    return _HasAdminPermission


class _HasWorkspaceRole(BasePermission):
    """An active account holding `role` (candidate / guardian workspaces)."""

    role = ""

    def has_permission(self, request, view) -> bool:
        user = request.user
        return bool(user and user.is_authenticated and user.status == "active" and user.has_role(self.role))


class IsCandidate(_HasWorkspaceRole):
    role = "candidate"


class IsGuardian(_HasWorkspaceRole):
    role = "guardian"


class IsBroker(_HasWorkspaceRole):
    """Broker *account* (own profile, application, plan). Every client-facing broker feature
    additionally requires an approved broker profile — see brokers.access."""

    role = "broker_owner"


class IsMember(BasePermission):
    """An active candidate, guardian or broker account (reports, support cases)."""

    def has_permission(self, request, view) -> bool:
        user = request.user
        return bool(
            user
            and user.is_authenticated
            and user.status == "active"
            and user.role_codes.intersection({"candidate", "guardian", "broker_owner"})
        )
