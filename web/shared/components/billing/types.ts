// Shapes returned by /api/v1/billing/ (subscriptions.billing_api). Plan names come in both
// languages; every other text is translated on the client from billing.* keys.

export interface BillingPrice {
  id: string;
  period_months: number;
  amount: string;
  currency: string;
  market: string;
  is_active: boolean;
  is_placeholder: boolean;
}

export interface PlanFeature {
  code: string;
  kind: "limit" | "flag";
  window: string;
  value: number | boolean | null;
}

export interface ChangeTerms {
  kind: "new" | "renewal" | "change";
  starts: "now" | "after_current";
  current_period_end?: string;
  forfeits_until?: string;
}

export interface BillingPlan {
  id: string;
  code: string;
  audience: "broker" | "individual";
  name_en: string;
  name_ml: string;
  description_en: string;
  description_ml: string;
  is_free: boolean;
  is_active: boolean;
  is_archived: boolean;
  sort_order: number;
  features: PlanFeature[];
  prices: BillingPrice[];
  change?: ChangeTerms | null;
  [limit: string]: unknown;
}

export interface BillingSubscription {
  id: string;
  plan_code: string;
  plan: { code: string; name_en: string; name_ml: string };
  status: string;
  source: "payment" | "admin_grant";
  started_at: string | null;
  current_period_end: string | null;
  scheduled_for: string | null;
  grace_until: string | null;
  cancel_at_period_end: boolean;
  price: BillingPrice | null;
  ended_at: string | null;
  end_reason: string;
}

export interface Entitlement {
  code: string;
  kind: "limit" | "flag";
  window?: string;
  limit?: number | null;
  used?: number;
  included?: boolean;
}

export interface BillingTerms {
  auto_renew: boolean;
  renewal_reminder_days: number;
  grace_period_days: number;
  plan_change_timing: "end_of_period" | "immediate";
  cancellation: string;
  refunds: string;
  tax_mode: "none" | "inclusive" | "exclusive";
  tax_label: string;
  tax_rate_percent: string;
  order_expiry_minutes: number;
}

export interface BillingOrder {
  id: string;
  status: string;
  kind: "new" | "renewal" | "change";
  plan: { code: string; name_en: string; name_ml: string };
  period_months: number;
  amount: string;
  subtotal: string;
  tax_amount: string;
  tax_mode: string;
  currency: string;
  refunded_amount: string;
  failure_code: string;
  created_at: string;
  expires_at: string | null;
  paid_at: string | null;
  subscription_status: string;
  invoice_id: string | null;
  sandbox: boolean;
  checkout?: Record<string, unknown> | null;
}

export interface BillingOverview {
  audience: "broker" | "individual";
  plan: BillingPlan | null;
  subscription: BillingSubscription | null;
  scheduled: BillingSubscription | null;
  pending_checkout: BillingOrder | null;
  entitlements: Entitlement[];
  available_plans: BillingPlan[];
  terms: BillingTerms;
  payments_available: boolean;
}

export interface BillingInvoice {
  id: string;
  number: string;
  issued_at: string;
  order_id: string;
  plan: { code: string; name_en: string; name_ml: string };
  period_months: number;
  period_start: string | null;
  period_end: string | null;
  currency: string;
  subtotal: string;
  tax_mode: string;
  tax_label: string;
  tax_rate_percent: string;
  tax_amount: string;
  total: string;
  billed_to: { name?: string };
  seller: { name?: string; address?: string; tax_id?: string };
  provider: string;
  provider_reference: string;
  refunded_amount: string;
  order_status: string;
}
