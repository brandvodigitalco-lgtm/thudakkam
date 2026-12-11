export interface Me {
  id: string;
  full_name: string;
  phone: string;
  email: string;
  email_verified_at: string | null;
  preferred_language: "en" | "ml";
  status: string;
  roles: string[];
  workspaces: string[];
  has_password: boolean;
  mfa_enabled: boolean;
  created_at: string;
}

export interface IssuedTokens {
  access: string;
  refresh: string;
  access_expires_in: number;
  session_id: string;
}

export interface LoginChallenge {
  otp_required: true;
  challenge: string;
  phone_hint: string;
  expires_in: number;
  resend_available_in: number;
  /** Only in DEBUG builds of the backend. */
  dev_code?: string;
}

export interface AuthConfig {
  password_min_length: number;
  terms_version: string;
  registration_enabled: boolean;
  maintenance: { active: boolean; message_en: string; message_ml: string };
}

/** The app serves members and families. Brokers and admins use the website. */
export const APP_WORKSPACES = ["candidate", "guardian"] as const;

export function canUseApp(me: Pick<Me, "workspaces">): boolean {
  return me.workspaces.some((space) => (APP_WORKSPACES as readonly string[]).includes(space));
}
