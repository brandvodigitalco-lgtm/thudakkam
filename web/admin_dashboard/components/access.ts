/** What the admin UI shows is driven by the permission codes returned by /auth/me/
 * (`admin_permissions`), which come from the role → permission table the super admin manages.
 * The backend re-checks every request — this only decides what to show. */
import type { Me } from "@thudakkam/shared/lib/types";

export type Area =
  | "dashboard"
  | "users"
  | "userContact"
  | "userActions"
  | "userDeactivate"
  | "userRecovery"
  | "deletion"
  | "roles"
  | "permissions"
  | "audit"
  | "reference"
  | "translations"
  | "cms"
  | "settings"
  | "brokers"
  | "brokerActions"
  | "brokerReports"
  | "plans"
  | "subscriptions"
  | "subscriptionAdjust"
  | "payments"
  | "refunds"
  | "profiles"
  | "photos"
  | "verification"
  | "verificationDocs"
  | "reports"
  | "moderation"
  | "support"
  | "supportManage"
  | "notifications";

/** Each area needs any one of the listed permission codes (authentication/admin_permissions.py). */
const RULES: Record<Area, string[]> = {
  dashboard: ["dashboard.view"],
  users: ["users.view"],
  userContact: ["users.view_contact"],
  userActions: ["users.suspend"],
  userDeactivate: ["users.deactivate"],
  userRecovery: ["users.recovery"],
  deletion: ["users.deletion"],
  roles: ["roles.manage"],
  permissions: ["permissions.manage"],
  audit: ["audit.view"],
  reference: ["reference.manage"],
  translations: ["content.manage"],
  cms: ["content.manage"],
  settings: ["settings.manage"],
  brokers: ["brokers.view"],
  brokerActions: ["brokers.decide"],
  brokerReports: ["brokers.reports"],
  plans: ["plans.manage"],
  subscriptions: ["subscriptions.view"],
  subscriptionAdjust: ["subscriptions.adjust"],
  payments: ["payments.view"],
  refunds: ["payments.refund"],
  profiles: ["profiles.review"],
  photos: ["photos.review"],
  verification: ["verification.review"],
  verificationDocs: ["verification.documents"],
  reports: ["reports.review", "moderation.act"],
  moderation: ["moderation.act"],
  support: ["support.view"],
  supportManage: ["support.manage"],
  notifications: ["notifications.manage"],
};

export function can(me: Pick<Me, "admin_permissions">, ...areas: Area[]): boolean {
  const perms = me.admin_permissions ?? [];
  return areas.some((area) => RULES[area].some((code) => perms.includes(code)));
}

export const NAV: { areas: Area[]; path: string; label: string }[] = [
  { areas: ["dashboard"], path: "/dashboard", label: "admin.nav_dashboard" },
  { areas: ["profiles", "photos"], path: "/profiles", label: "admin.nav_profiles" },
  { areas: ["verification"], path: "/verification", label: "admin.nav_verification" },
  { areas: ["reports"], path: "/reports", label: "admin.nav_reports" },
  { areas: ["support"], path: "/support", label: "admin.nav_support" },
  { areas: ["users"], path: "/users", label: "admin.nav_users" },
  { areas: ["deletion"], path: "/deletion-requests", label: "admin.nav_deletion" },
  { areas: ["brokers"], path: "/brokers", label: "admin.nav_brokers" },
  { areas: ["plans"], path: "/plans", label: "admin.nav_plans" },
  { areas: ["subscriptions"], path: "/subscriptions", label: "admin.nav_subscriptions" },
  { areas: ["payments"], path: "/payments", label: "admin.nav_payments" },
  { areas: ["notifications"], path: "/notifications", label: "admin.nav_notifications" },
  { areas: ["roles", "permissions"], path: "/roles", label: "admin.nav_roles" },
  { areas: ["audit"], path: "/audit", label: "admin.nav_audit" },
  { areas: ["reference"], path: "/reference", label: "admin.nav_reference" },
  { areas: ["translations"], path: "/translations", label: "admin.nav_translations" },
  { areas: ["cms"], path: "/cms", label: "admin.nav_cms" },
  { areas: ["cms"], path: "/success-stories", label: "admin.nav_stories" },
  { areas: ["settings"], path: "/settings", label: "admin.nav_settings" },
];

export const REASON_CODES = ["policy_violation", "user_request", "safety_concern", "fraud_suspected", "resolved", "other"];
