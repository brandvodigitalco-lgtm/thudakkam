"""Admin permission catalogue (Phase 5).

Admin roles are configurable: a super admin decides which permissions each admin role holds
(`role_permissions` table). The catalogue of permission codes lives here, in code, so a
permission can never be invented through the API.

Rules:
* `super_admin` always holds every permission; its row set is not editable.
* LOCKED permissions belong to `super_admin` only and can never be granted to another role
  (managing admin accounts and role permissions), so no admin can raise their own privileges.
* Every check re-reads the database (see `admin_permissions_for`); there is no cross-request cache,
  so a change applies on the next request.
"""

from django.utils.translation import gettext_lazy as _

# code -> (label, area). Labels are translated; areas group the permissions in the UI.
CATALOGUE: dict[str, tuple] = {
    "dashboard.view": (_("View the admin dashboard"), "dashboard"),
    "audit.view": (_("View the audit log"), "dashboard"),
    "users.view": (_("Search and view accounts (masked contact details)"), "accounts"),
    "users.view_contact": (_("See an account's full phone number and email"), "accounts"),
    "users.suspend": (_("Suspend and reinstate accounts"), "accounts"),
    "users.deactivate": (_("Deactivate accounts"), "accounts"),
    "users.recovery": (_("Start account recovery for a user"), "accounts"),
    "users.deletion": (_("Process account deletion requests"), "accounts"),
    "roles.manage": (_("Grant and remove admin roles"), "administration"),
    "permissions.manage": (_("Change admin role permissions"), "administration"),
    "profiles.review": (_("Review candidate profiles"), "profiles"),
    "photos.review": (_("Review profile photos"), "profiles"),
    "verification.review": (_("Decide identity verification cases"), "verification"),
    "verification.documents": (_("Open identity documents"), "verification"),
    "reports.review": (_("Review reports and complaints"), "moderation"),
    "moderation.act": (_("Warn, restrict or suspend accounts after a report"), "moderation"),
    "support.view": (_("View support cases"), "support"),
    "support.manage": (_("Assign, answer and resolve support cases"), "support"),
    "brokers.view": (_("View brokers"), "brokers"),
    "brokers.decide": (_("Approve, reject, suspend or deactivate brokers"), "brokers"),
    "brokers.reports": (_("Handle reports about brokers"), "brokers"),
    "plans.manage": (_("Manage plans and prices"), "payments"),
    "payments.view": (_("View payment orders and exceptions"), "payments"),
    "payments.refund": (_("Issue refunds (needs a fresh authenticator code)"), "payments"),
    "subscriptions.view": (_("View members' subscriptions"), "payments"),
    "subscriptions.adjust": (_("Adjust a member's subscription (with a reason)"), "payments"),
    "content.manage": (_("Edit content pages and translations"), "configuration"),
    "reference.manage": (_("Edit reference data"), "configuration"),
    "settings.manage": (_("Change platform settings and feature flags"), "configuration"),
    "notifications.manage": (_("Edit notification templates and send announcements"), "configuration"),
}

LOCKED = frozenset({"roles.manage", "permissions.manage"})

# Initial matrix, seeded by migration 0005. Super admins can change it afterwards (audited).
DEFAULT_MATRIX: dict[str, list[str]] = {
    "moderator": [
        "dashboard.view",
        "users.view",
        "users.suspend",
        "profiles.review",
        "photos.review",
        "reports.review",
        "moderation.act",
        "brokers.reports",
    ],
    "verification_officer": [
        "dashboard.view",
        "profiles.review",
        "photos.review",
        "verification.review",
        "verification.documents",
        "brokers.view",
        "brokers.decide",
    ],
    "support_admin": [
        "dashboard.view",
        "users.view",
        "users.view_contact",
        "users.recovery",
        "users.deletion",
        "support.view",
        "support.manage",
        "brokers.view",
        "brokers.decide",
        "brokers.reports",
        "content.manage",
    ],
    "finance_admin": [
        "dashboard.view",
        "brokers.view",
        "plans.manage",
        "payments.view",
        "payments.refund",
        "subscriptions.view",
        "subscriptions.adjust",
    ],
}


def admin_permissions_for(user) -> frozenset[str]:
    """Permissions held by `user` through their active admin roles. Cached on the instance only
    (one request), never across requests."""
    cached = user.__dict__.get("_admin_permissions")
    if cached is not None:
        return cached
    codes = user.role_codes
    if "super_admin" in codes:
        perms = frozenset(CATALOGUE)
    else:
        from authentication.models import RolePermission

        perms = frozenset(
            RolePermission.objects.filter(role__code__in=codes, role__is_privileged=True).values_list(
                "permission", flat=True
            )
        ).intersection(CATALOGUE)
    user.__dict__["_admin_permissions"] = perms
    return perms
