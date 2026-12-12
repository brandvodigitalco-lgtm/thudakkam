import { ApiError } from "../api/client";

type T = (key: string, params?: Record<string, string | number>) => string;

/** A message a person can act on. Prefers the backend's own (already translated) message. */
export function errorMessage(error: unknown, t: T): string {
  if (error instanceof ApiError) {
    if (error.code === "network_error") return t("errors.network");
    if (error.code === "workspace_forbidden") return t("mobile.workspaceNotInApp");
    if (error.message && error.message !== error.code) return error.message;
    if (error.status >= 500) return t("errors.generic");
  }
  return t("errors.generic");
}

/** The first field error the API returned, for showing under that field. */
export function fieldError(error: unknown, name: string): string | undefined {
  return error instanceof ApiError ? error.field(name) : undefined;
}
