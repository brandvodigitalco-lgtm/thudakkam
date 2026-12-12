import type { FastifyInstance } from "fastify";

import { route } from "../app.js";
import { config } from "../config.js";
import { getSetting } from "../core/settings.js";

/** GET auth/config/ — public sign-in settings for the apps. */
export function registerAuthConfig(app: FastifyInstance): void {
  route(app, "GET", "auth/config/", "none", async () => ({
    data: {
      allowed_phone_regions: await getSetting("auth.allowed_phone_regions"),
      password_required: true,
      password_min_length: config.passwordMinLength,
      login_identifiers: ["phone", "email"],
      email_verification_enabled: await getSetting("auth.require_email_verification"),
      otp_length: 6,
      // "sms" (codes to the mobile) or "email" (stop-gap until WhatsApp is set up).
      code_channel: config.otpChannel,
      terms_version: await getSetting("auth.terms_version"),
      languages: ["en", "ml"],
      registration_enabled: await getSetting("features.registration_enabled"),
      maintenance: {
        active: await getSetting("platform.maintenance_mode"),
        message_en: await getSetting("platform.maintenance_message_en"),
        message_ml: await getSetting("platform.maintenance_message_ml"),
      },
    },
  }));
}
