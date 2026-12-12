/**
 * Admin-editable platform settings (same keys and defaults as the Django backend). Values come
 * from the platform_settings table when set, otherwise the default; cached for 60 seconds.
 */
import { query } from "../db/pool.js";
import { pool } from "../db/pool.js";

export const DEFAULTS = {
  // Authentication (D-1, D-15, D-16)
  "auth.allowed_phone_regions": ["IN"],
  "auth.require_email_verification": false,
  "auth.otp_ttl_seconds": 300,
  "auth.otp_max_attempts": 5,
  "auth.otp_resend_cooldown_seconds": 30,
  "auth.otp_send_limit_per_phone_10min": 3,
  "auth.otp_send_limit_per_phone_day": 10,
  "auth.otp_send_limit_per_ip_hour": 10,
  "auth.registration_token_ttl_seconds": 900,
  // Time to enter the mobile OTP after the password step of sign-in (D-16).
  "auth.login_challenge_ttl_seconds": 600,
  "auth.max_failed_logins": 5,
  "auth.lockout_minutes": 15,
  "auth.admin_idle_timeout_minutes": 30,
  "auth.terms_version": "2026-12-01",
  // Localisation
  "i18n.default_language": "en",
  // Brand runtime values (D-14)
  "brand.support_email": "support@example.com",
  "brand.logo_url": "",
  // Candidate profiles — Phase 2 minimum integration. Provisional defaults from
  // PHASE_2_IMPLEMENTATION_PLAN (P2D-*), pending product-owner approval; all admin-editable.
  "profile.gender_options": ["woman", "man"],
  "photos.max_per_profile": 6,
  "photos.max_size_mb": 8,
  // Interests (P2D-1, provisional)
  "interests.daily_limit": 10,
  "interests.expiry_days": 30,
  "discovery.recently_viewed_max": 50,
  "discovery.compare_max": 3,
  // Recommendations (D-10: admins configure ranking only, never eligibility).
  "recommendations.daily_count": 20,
  "recommendations.min_completeness": 60,
  "recommendations.freshness_days": 30,
  "recommendations.weight_preferences": 40,
  "recommendations.weight_completeness": 20,
  "recommendations.weight_verified": 15,
  "recommendations.weight_activity": 15,
  "recommendations.weight_photo": 10,
  // Parent & guardian system (Phase 3, provisional — PHASE_3_REPORT decisions P3D-*)
  "guardian.invitation_expiry_days": 7,
  "guardian.invitation_resend_cooldown_minutes": 10,
  "guardian.invitation_max_resends": 3,
  "guardian.invitations_per_day": 10,
  "guardian.max_active_per_candidate": 4,
  // Marriage broker system (Phase 4, provisional — PHASE_4_REPORT decisions P4D-*)
  "broker.invitation_expiry_days": 7,
  "broker.invitation_resend_cooldown_minutes": 10,
  "broker.invitation_max_resends": 3,
  "broker.invitations_per_day": 20,
  "broker.max_active_per_candidate": 1,
  "broker.max_service_areas": 10,
  "broker.actions_per_minute": 60,
  // Self-service data export (Phase 8, provisional)
  "account.data_exports_per_day": 3,
  // Identity verification (Phase 5, provisional — PHASE_5_REPORT P5D-*; document list is D-4)
  "verification.enabled": true,
  "verification.document_types": ["passport", "driving_licence", "voter_id", "pan_card"],
  "verification.max_document_mb": 8,
  "verification.submissions_per_day": 3,
  // 0 keeps documents until retention (D-12) is decided.
  "verification.purge_documents_after_days": 0,
  // Retention purge jobs (core/retention.ts). 0 keeps the data: every period stays 0 until the
  // retention decision D-12 is made (proposed values: PRIVACY_AND_DATA_PROTECTION §6).
  "retention.messages_after_connection_end_days": 0,
  "retention.otp_records_days": 0,
  "retention.ended_sessions_days": 0,
  "retention.recently_viewed_days": 0,
  // Reports and moderation (Phase 5, provisional)
  "moderation.reports_per_day": 5,
  "moderation.malicious_report_limit": 3,
  "moderation.max_temporary_days": 90,
  "moderation.appeal_window_days": 30,
  "admin.access_review_inactive_days": 90,
  // Support cases (Phase 5, provisional)
  "support.cases_per_day": 5,
  // Platform-wide switches (Phase 5). Maintenance mode answers member API calls with 503;
  // sign-in, admin, reference data, content pages and payment webhooks keep working.
  "platform.maintenance_mode": false,
  "platform.maintenance_message_en": "",
  "platform.maintenance_message_ml": "",
  // Feature flags (Phase 5)
  "features.registration_enabled": true,
  "features.discovery_enabled": true,
  "features.interests_enabled": true,
  "features.guardian_invitations_enabled": true,
  "features.broker_invitations_enabled": true,
  // Notification delivery switches (Phase 5). In-app notifications are always stored. Turning a
  // channel off is how an admin stops a broken provider; nothing is queued for it meanwhile.
  "notifications.email_enabled": true,
  "notifications.push_enabled": true,
  // Phase 7: SMS notifications cost money per message and need DLT-registered templates, so the
  // channel is off until the product owner approves a provider and templates (OTP SMS is a
  // separate security workflow and is not affected by this switch).
  "notifications.sms_enabled": false,
  // Candidate messaging (Phase 7, provisional). Mutual acceptance is always required; these only
  // limit volume.
  "features.messaging_enabled": true,
  "messaging.messages_per_minute": 30,
  "messaging.messages_per_day": 500,
  "messaging.max_length": 2000,
  // Billing (Phase 6). Provisional operating defaults (PHASE_6_REPORT P6D-*); prices, limits
  // and tax treatment are product decisions (D-2) and are NOT assumed here: tax mode "none"
  // and blank seller details until the product owner decides.
  "billing.enabled_currencies": ["INR"],
  "billing.default_market": "IN",
  "billing.order_expiry_minutes": 30,
  "billing.checkout_attempts_per_10min": 5,
  // 0 = no grace period: paid access ends exactly at the end of the paid period.
  "billing.grace_period_days": 0,
  // "end_of_period": a change to another paid plan starts when the current period ends (no
  // proration, no lost time). "immediate": it starts at once and unused time is forfeited
  // (stated to the member before checkout). Renewing the same plan always extends.
  "billing.plan_change_timing": "end_of_period",
  "billing.renewal_reminder_days": 7,
  "billing.refund_revokes_access": true,
  "billing.tax_mode": "none",
  "billing.tax_label": "",
  "billing.tax_rate_bp": 0,
  "billing.invoice_prefix": "TDK",
  "billing.financial_year_start_month": 4,
  "billing.seller_name": "",
  "billing.seller_address": "",
  "billing.seller_tax_id": "",
} as const;

export type SettingKey = keyof typeof DEFAULTS;
type Widen<T> = T extends string ? string : T extends number ? number : T extends boolean ? boolean : T extends readonly (infer U)[] ? Widen<U>[] : T;
export type SettingValue<K extends SettingKey> = Widen<(typeof DEFAULTS)[K]>;

const CACHE_MS = 60_000;
let cache: { at: number; values: Map<string, unknown> } | null = null;

async function load(): Promise<Map<string, unknown>> {
  if (cache && Date.now() - cache.at < CACHE_MS) return cache.values;
  const rows = await query<{ key: string; value: unknown }>(pool, "SELECT key, value FROM platform_settings");
  const values = new Map(rows.map((row) => [row.key, row.value]));
  cache = { at: Date.now(), values };
  return values;
}

export async function getSetting<K extends SettingKey>(key: K): Promise<SettingValue<K>> {
  const values = await load();
  return (values.has(key) ? values.get(key) : DEFAULTS[key]) as SettingValue<K>;
}

/** Forget cached values (after an admin change, and in tests). */
export function clearSettingsCache(): void {
  cache = null;
}
