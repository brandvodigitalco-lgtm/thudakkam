/**
 * Build-time settings. Set them in eas.json (per build profile) or in a local `.env` file as
 * EXPO_PUBLIC_* variables; they are compiled into the app, so they must never hold secrets.
 */
const DEV_API = "http://10.0.2.2:8000/api/v1/"; // the Android emulator's address for the host machine

function withSlash(url: string): string {
  return url.endsWith("/") ? url : `${url}/`;
}

export const config = {
  apiBaseUrl: withSlash(process.env.EXPO_PUBLIC_API_BASE_URL || DEV_API),
  portalUrl: (process.env.EXPO_PUBLIC_PORTAL_URL || "http://10.0.2.2:3001").replace(/\/$/, ""),
  publicSiteUrl: (process.env.EXPO_PUBLIC_SITE_URL || "http://10.0.2.2:3000").replace(/\/$/, ""),
};

/** Release builds refuse to talk to the API over plain http. */
export function assertSecureConfig(isDev: boolean): void {
  if (!isDev && !config.apiBaseUrl.startsWith("https://")) {
    throw new Error("EXPO_PUBLIC_API_BASE_URL must be an https:// URL in release builds.");
  }
}
