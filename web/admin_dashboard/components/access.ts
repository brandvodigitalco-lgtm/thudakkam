/** Mirrors backend permissions (core/admin_api.py, authentication/admin_api.py). The backend
 * remains the authority — this only decides what to show. super_admin can do everything. */
export type Area =
  | "dashboard"
  | "users"
  | "userActions"
  | "roles"
  | "audit"
  | "reference"
  | "translations"
  | "cms"
  | "settings"
  | "brokers"
  | "brokerActions"
  | "brokerReports"
  | "plans";

const RULES: Record<Area, string[]> = {
  dashboard: ["moderator", "verification_officer", "finance_admin", "support_admin"],
  users: ["support_admin", "moderator"],
  userActions: ["moderator"],
  roles: [],
  audit: [],
  reference: [],
  translations: ["support_admin"],
  cms: ["support_admin"],
  settings: [],
  // Mirrors brokers/admin_api.py: VIEWERS, REVIEWERS, SUPPORT, FINANCE.
  brokers: ["verification_officer", "support_admin", "finance_admin"],
  brokerActions: ["verification_officer", "support_admin"],
  brokerReports: ["support_admin"],
  plans: ["finance_admin"],
};

export function can(roles: string[], area: Area): boolean {
  return roles.includes("super_admin") || RULES[area].some((r) => roles.includes(r));
}

export const NAV: { area: Area; path: string; label: string }[] = [
  { area: "dashboard", path: "/dashboard", label: "admin.nav_dashboard" },
  { area: "users", path: "/users", label: "admin.nav_users" },
  { area: "brokers", path: "/brokers", label: "admin.nav_brokers" },
  { area: "plans", path: "/plans", label: "admin.nav_plans" },
  { area: "audit", path: "/audit", label: "admin.nav_audit" },
  { area: "reference", path: "/reference", label: "admin.nav_reference" },
  { area: "translations", path: "/translations", label: "admin.nav_translations" },
  { area: "cms", path: "/cms", label: "admin.nav_cms" },
  { area: "settings", path: "/settings", label: "admin.nav_settings" },
];

export const REASON_CODES = ["policy_violation", "user_request", "safety_concern", "fraud_suspected", "resolved", "other"];
