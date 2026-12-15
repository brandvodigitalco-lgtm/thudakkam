/** API shapes shared by the web apps (mirror documentation/API_SPECIFICATION.md). */

export type Workspace = "candidate" | "guardian" | "broker" | "admin";
export type AccountType = "candidate" | "guardian" | "broker_owner";

export interface Me {
  id: string;
  full_name: string;
  /** Empty for members who signed up with only an email. */
  phone: string | null;
  email: string;
  email_verified_at: string | null;
  preferred_language: "en" | "ml";
  status: "active" | "suspended" | "deactivated" | "deleted";
  roles: string[];
  workspaces: Workspace[];
  has_password: boolean;
  mfa_enabled: boolean;
  created_at: string;
  /** Admin permission codes for privileged accounts (empty for members). */
  admin_permissions?: string[];
}

export interface AuthConfig {
  allowed_phone_regions: string[];
  password_required: boolean;
  password_min_length: number;
  login_identifiers: Array<"phone" | "email">;
  email_verification_enabled: boolean;
  otp_length: number;
  /** "email" while sign-in codes go by email (until WhatsApp is set up). Older APIs omit it. */
  code_channel?: "sms" | "email";
  terms_version: string;
  languages: string[];
  registration_enabled?: boolean;
  maintenance?: { active: boolean; message_en: string; message_ml: string };
}

export interface PageMeta {
  page: number;
  page_size: number;
  total: number;
  total_pages: number;
  /** Notification lists: unread count across all pages. */
  unread?: number;
}

export interface Envelope<T> {
  success: boolean;
  message: string;
  data: T;
  meta?: PageMeta;
  error?: { code: string; details: Record<string, string[] | Record<string, string[]>> };
}

export interface SessionInfo {
  id: string;
  device_name: string;
  platform: string;
  ip: string | null;
  user_agent: string;
  created_at: string;
  last_used_at: string;
  current: boolean;
}

/** Result of a sign-in step returned by the web BFF (never contains tokens). */
export type SignInResult =
  | { status: "signed_in"; me: Me }
  | { status: "mfa_setup_required" }
  | { status: "mfa_required" };
