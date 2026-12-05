import type { MemberCard } from "@thudakkam/shared/profile";

export type BrokerScope =
  | "view_profile"
  | "edit_profile"
  | "suggest_matches"
  | "view_interest_status"
  | "send_interest"
  | "view_contact_details";

export const BROKER_SCOPES: BrokerScope[] = [
  "view_profile",
  "edit_profile",
  "view_contact_details",
  "suggest_matches",
  "send_interest",
  "view_interest_status",
];

/** Mirrors brokers.models.BROKER_SCOPE_REQUIRES. */
export const BROKER_SCOPE_REQUIRES: Partial<Record<BrokerScope, BrokerScope>> = {
  edit_profile: "view_profile",
  view_contact_details: "view_profile",
  send_interest: "suggest_matches",
};

export interface BrokerLanguage {
  id: string;
  code: string;
  name_en: string;
  name_ml: string;
}

export interface BrokerProfile {
  id: string;
  full_name: string;
  business_name: string;
  service_areas: string[];
  languages: BrokerLanguage[];
  office_address: string;
  about: string;
  phone: string;
  email: string;
  phone_verified: boolean;
  email_verified: boolean;
  status: "pending" | "approved" | "rejected" | "suspended" | "deactivated";
  submitted_at: string | null;
  decided_at: string | null;
  decision_reason: string;
  created_at: string;
}

export interface PlanPrice {
  id: string;
  period_months: number;
  amount: string;
  currency: string;
  market: string;
  is_active: boolean;
}

export interface Plan {
  id: string;
  code: string;
  name_en: string;
  name_ml: string;
  description_en: string;
  description_ml: string;
  is_free: boolean;
  is_active: boolean;
  max_clients: number | null;
  daily_profile_views: number | null;
  monthly_suggestions: number | null;
  prices: PlanPrice[];
}

export interface SubscriptionInfo {
  id: string;
  plan_code: string;
  status: string;
  started_at: string | null;
  current_period_end: string | null;
  cancel_at_period_end: boolean;
  price: PlanPrice | null;
  end_reason: string;
}

export interface Usage {
  active_clients: number;
  pending_invitations: number;
  profile_views_today: number;
  suggestions_this_month: number;
}

export interface SubscriptionPage {
  plan: Plan | null;
  subscription: SubscriptionInfo | null;
  pending_checkout: SubscriptionInfo | null;
  usage: Usage;
  available_plans: Plan[];
}

export interface Overview {
  usage: Usage;
  plan: Plan | null;
  subscription: SubscriptionInfo | null;
  active_clients: number;
  pending_invitations: number;
  shared_suggestions_waiting: number;
  interests_needing_attention: number;
  active_matches: number;
}

export interface BrokerInvitation {
  id: string;
  client_label: string;
  channel: "phone" | "email";
  contact_masked: string;
  message: string;
  status: "pending" | "accepted" | "declined" | "expired" | "revoked";
  created_at: string;
  expires_at: string;
  last_sent_at: string;
  resend_count: number;
  responded_at: string | null;
}

export interface Permission {
  scope: BrokerScope;
  fields: string[];
  granted_at: string;
  revoked_at: string | null;
}

export interface BrokerClient {
  id: string;
  client_label: string;
  status: "active" | "revoked" | "ended" | "closed";
  linked_at: string;
  ended_at: string | null;
  candidate: { display_name: string; profile_code: string; profile_status: string; completeness: number };
  scopes: Permission[];
  contact?: { phone: string; email: string };
  activity?: { action: string; created_at: string; details: Record<string, unknown> }[];
}

export interface Suggestion {
  id: string;
  status: "saved" | "shared" | "approved" | "dismissed" | "removed" | "unavailable";
  note: string;
  profile: MemberCard;
  shared_at: string | null;
  decided_at: string | null;
  created_at: string;
}

export interface InterestStatus {
  id: string;
  direction: "sent" | "received";
  status: string;
  source: string;
  submitted_by_broker: boolean;
  profile: MemberCard;
  sent_at: string | null;
  responded_at: string | null;
  expires_at: string | null;
}
