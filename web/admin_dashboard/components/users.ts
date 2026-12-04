export interface AdminUser {
  id: string;
  full_name: string;
  phone: string;
  email: string;
  status: string;
  preferred_language: string;
  roles: string[];
  mfa_enabled: boolean;
  created_at: string;
  last_login: string | null;
  locked_until: string | null;
}

export function statusTone(status: string): "success" | "danger" | "neutral" {
  return status === "active" ? "success" : status === "suspended" ? "danger" : "neutral";
}
