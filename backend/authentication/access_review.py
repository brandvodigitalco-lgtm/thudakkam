"""Periodic access review of privileged accounts (PRD §14 "Admin security: ... periodic access
review"; SECURITY_BACKLOG SEC-05).

GET lists every account that holds an admin role now: roles with who granted them and when,
whether an authenticator is confirmed, account status, last sign-in and last session activity,
and flags for no MFA, inactivity beyond `admin.access_review_inactive_days`, and suspended or
deactivated accounts that still hold a role. It shows no contact details.

POST records that the review was done (who, when, how many accounts and flags, an optional note)
in the audit log, so reviews leave evidence. It changes no access: removing a role stays an
explicit, audited action on the roles endpoint.
"""

from datetime import timedelta

from django.db.models import Max, Prefetch, Q
from django.utils import timezone
from django.utils.translation import gettext_lazy as _
from drf_spectacular.utils import extend_schema
from rest_framework import serializers
from rest_framework.views import APIView

from authentication.models import PRIVILEGED_ROLES, User, UserRole
from authentication.permissions import HasAdminPermission
from core import platform_settings as ps
from core.audit import audit
from core.responses import ok


def _iso(value):
    return value.isoformat() if value else None


def review_rows() -> list[dict]:
    now = timezone.now()
    inactive_after = timedelta(days=ps.get("admin.access_review_inactive_days"))
    active_roles = UserRole.objects.filter(revoked_at__isnull=True, role__code__in=PRIVILEGED_ROLES)
    users = (
        User.objects.filter(user_roles__in=active_roles)
        .distinct()
        .annotate(last_activity=Max("sessions__last_used_at", filter=Q(sessions__revoked_at__isnull=True)))
        .prefetch_related(
            Prefetch(
                "user_roles",
                queryset=active_roles.select_related("role", "granted_by"),
                to_attr="admin_roles",
            )
        )
        .select_related("mfa_device")
        .order_by("full_name", "pk")
    )
    rows = []
    for user in users:
        device = getattr(user, "mfa_device", None)
        mfa = bool(device and device.confirmed_at)
        seen = max([d for d in (user.last_login, user.last_activity) if d], default=None)
        flags = []
        if not mfa:
            flags.append("no_mfa")
        if seen is None or now - seen > inactive_after:
            flags.append("inactive")
        if user.status != "active":
            flags.append("account_not_active")
        rows.append(
            {
                "id": str(user.pk),
                "name": user.full_name,
                "status": user.status,
                "roles": [
                    {
                        "code": r.role.code,
                        "granted_at": _iso(r.granted_at),
                        "granted_by": r.granted_by.full_name if r.granted_by_id else None,
                    }
                    for r in sorted(user.admin_roles, key=lambda r: r.role.code)
                ],
                "mfa_confirmed": mfa,
                "last_seen_at": _iso(seen),
                "flags": flags,
            }
        )
    return rows


class ReviewDoneSerializer(serializers.Serializer):
    note = serializers.CharField(max_length=1000, required=False, allow_blank=True, default="")


@extend_schema(tags=["admin"])
class AdminAccessReview(APIView):
    permission_classes = [HasAdminPermission("roles.manage")]

    def get(self, request):
        rows = review_rows()
        return ok(
            {
                "generated_at": _iso(timezone.now()),
                "inactive_days": ps.get("admin.access_review_inactive_days"),
                "accounts": rows,
                "flagged": sum(1 for r in rows if r["flags"]),
            }
        )

    @extend_schema(request=ReviewDoneSerializer)
    def post(self, request):
        ser = ReviewDoneSerializer(data=request.data)
        ser.is_valid(raise_exception=True)
        rows = review_rows()
        summary = {
            "accounts": len(rows),
            "flagged": {r["id"]: r["flags"] for r in rows if r["flags"]},
        }
        audit(
            "admin.access_review.completed",
            actor=request.user,
            actor_role="super_admin",
            reason_text=ser.validated_data["note"],
            after=summary,
            request=request,
        )
        return ok(summary, _("The access review was recorded."), status=201)
