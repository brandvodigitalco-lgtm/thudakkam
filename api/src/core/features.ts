import { AppError } from "./errors.js";
import { getSetting, type SettingKey } from "./settings.js";

export type Feature = "registration" | "discovery" | "interests" | "guardian_invitations" | "broker_invitations" | "messaging";

export async function featureEnabled(name: Feature): Promise<boolean> {
  return Boolean(await getSetting(`features.${name}_enabled` as SettingKey));
}

export async function requireFeature(name: Feature): Promise<void> {
  if (!(await featureEnabled(name))) {
    throw new AppError("This feature is turned off for now. Please try again later.", "feature_disabled", 503, { feature: name });
  }
}
