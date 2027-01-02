/**
 * Settings from environment variables. Secrets are required in production and never have
 * defaults there; development and tests get fixed throwaway values.
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const env = process.env;

/**
 * Supabase's database certificates are signed by its own root CA, which Node does not trust by
 * default ("self-signed certificate in certificate chain"). The public root certificate ships in
 * api/certs (from Supabase's dashboard, SHA-256 80:70:25:AD:…:CA:FA, valid to 2031-04-26), so TLS
 * still verifies the server. DB_CA_CERT overrides it.
 */
function databaseCa(url: string): string {
  if (env.DB_CA_CERT) return env.DB_CA_CERT.replace(/\\n/g, "\n");
  if (!/\.supabase\.(com|co)\b/.test(url)) return "";
  return readFileSync(join(dirname(fileURLToPath(import.meta.url)), "../certs/supabase-prod-ca-2021.crt"), "utf8");
}

export const isProduction = env.NODE_ENV === "production";
export const isTest = env.NODE_ENV === "test" || env.VITEST === "true";

function secret(name: string, devValue: string): string {
  const value = env[name];
  if (value) {
    if (isProduction && value.length < 32) throw new Error(`${name} must be at least 32 characters in production.`);
    return value;
  }
  if (isProduction) throw new Error(`${name} is not set. Production needs it (see documentation/HOSTING_GUIDE.md).`);
  return devValue;
}

function int(name: string, fallback: number): number {
  const raw = env[name];
  if (raw === undefined || raw === "") return fallback;
  const value = Number.parseInt(raw, 10);
  if (!Number.isFinite(value)) throw new Error(`${name} must be a whole number.`);
  return value;
}

export const config = {
  environment: env.ENVIRONMENT ?? (isProduction ? "production" : isTest ? "test" : "development"),
  port: int("PORT", 8000),
  databaseUrl: env.DATABASE_URL ?? "postgres://thudakkam:thudakkam@localhost:5432/thudakkam",
  dbPoolMax: int("DB_POOL_MAX", 5),
  /** Supabase and other managed Postgres need TLS; local development does not. */
  dbSsl: env.DB_SSL === "true" || /sslmode=require/.test(env.DATABASE_URL ?? ""),
  /** Supabase's CA certificate (PEM), so the TLS connection is verified, not just encrypted. */
  dbCaCert: databaseCa(env.DATABASE_URL ?? ""),
  /** Signs access and refresh tokens (HS256). */
  jwtSigningKey: secret("JWT_SIGNING_KEY", "dev-only-jwt-signing-key-not-for-production-use"),
  /** Signs short-lived registration and sign-in challenges. */
  signingKey: secret("SECRET_KEY", "dev-only-secret-key-not-for-production-use-000000"),
  /** Hashes one-time codes before they are stored. */
  otpHmacKey: secret("OTP_HMAC_KEY", "dev-only-otp-hmac-key-not-for-production-use-0000"),
  /** Encrypts sensitive fields such as authenticator secrets (a Fernet key, same as Django's). */
  fieldEncryptionKey: secret("FIELD_ENCRYPTION_KEY", "ZGV2LW9ubHktZmllbGQta2V5LW5vdC1mb3ItcHJvZCE="),
  /** Protects the cron endpoint that Hostinger's scheduler calls. */
  cronSecret: secret("CRON_SECRET", "dev-only-cron-secret-not-for-production-use-00000"),
  accessMinutes: int("JWT_ACCESS_MINUTES", 10),
  refreshDays: int("JWT_REFRESH_DAYS", 14),
  /** How many reverse proxies sit in front of the app (Hostinger: 1). Used to read the client IP. */
  numProxies: int("NUM_PROXIES", 0),
  /** "whatsapp" (Meta WhatsApp Cloud API), or "console" in development. */
  smsProvider: env.SMS_PROVIDER ?? (isProduction ? "" : "console"),
  /**
   * Where sign-up, sign-in, step-up and reset codes go. "sms" (default) = the member's mobile (D-16).
   * "email" is a stop-gap until WhatsApp is set up: codes go to the member's email and new members'
   * mobile numbers stay unverified until their first sign-in by phone code.
   */
  otpChannel: (env.OTP_CHANNEL === "email" ? "email" : "sms") as "sms" | "email",
  /**
   * Meta WhatsApp Cloud API. Sign-in codes go out as an approved "authentication" template
   * (copy-code button). Other texts (invitations, notices) need an approved "utility" template
   * with one body variable; without it they are not sent by phone.
   */
  whatsapp: {
    token: env.WHATSAPP_ACCESS_TOKEN ?? "",
    phoneNumberId: env.WHATSAPP_PHONE_NUMBER_ID ?? "",
    otpTemplate: env.WHATSAPP_OTP_TEMPLATE ?? "",
    messageTemplate: env.WHATSAPP_MESSAGE_TEMPLATE ?? "",
    apiVersion: env.WHATSAPP_API_VERSION ?? "v23.0",
    /** Template languages approved in Meta, e.g. "en,ml"; others fall back to the first. */
    languages: (env.WHATSAPP_TEMPLATE_LANGUAGES ?? "en").split(",").map((l) => l.trim()).filter(Boolean),
  },
  /** "noop" records push as simulated (same default as Django). No real push provider is chosen yet. */
  pushProvider: env.PUSH_PROVIDER ?? "noop",
  /** Hostinger's email (SMTP) sends codes and notices. Empty host = development outbox. */
  email: {
    host: env.EMAIL_HOST ?? "",
    port: int("EMAIL_PORT", 465),
    secure: (env.EMAIL_USE_SSL ?? "true") === "true",
    user: env.EMAIL_HOST_USER ?? "",
    password: env.EMAIL_HOST_PASSWORD ?? "",
    from: env.DEFAULT_FROM_EMAIL ?? "Thudakkam <no-reply@thudakkam.local>",
  },
  /**
   * Payment provider (decision D-6 is open). "" = none: checkout and refunds answer 503
   * payment_provider_not_configured. "sandbox" = signed local simulator for development and tests
   * only; production refuses it.
   */
  payments: {
    provider: env.PAYMENT_PROVIDER ?? "",
    allowSandbox: env.PAYMENTS_ALLOW_SANDBOX === "true",
    sandboxSecret: env.PAYMENT_SANDBOX_SECRET ?? "",
  },
  passwordMinLength: 10,
  /** The member portal, for links in invitations (no trailing slash). */
  portalUrl: (env.PORTAL_URL ?? "http://localhost:3001").replace(/\/+$/, ""),
  /**
   * Private file storage. With S3_ENDPOINT_URL set (Supabase Storage's S3 endpoint), files go to
   * private buckets; otherwise to MEDIA_ROOT on local disk (development and tests only).
   */
  storage: {
    endpoint: (env.S3_ENDPOINT_URL ?? "").trim(),
    region: env.S3_REGION ?? "ap-south-1",
    accessKeyId: env.S3_ACCESS_KEY_ID ?? "",
    secretAccessKey: env.S3_SECRET_ACCESS_KEY ?? "",
    profileMediaBucket: env.S3_PROFILE_MEDIA_BUCKET ?? "profile-media",
    identityDocsBucket: env.S3_IDENTITY_DOCS_BUCKET ?? "identity-documents",
    mediaRoot: env.MEDIA_ROOT ?? "media",
  },
};

/**
 * SMS_PROVIDER=disabled lets the API run in production before the WhatsApp sender is set up.
 * Nothing is sent: every sign-up, sign-in and reset code request fails with 503 otp_delivery_failed,
 * so no account can be created or signed in to until a real provider is configured.
 */
export const smsDisabled = () => config.smsProvider === "disabled";
export const smsConfigured = () => Boolean(config.smsProvider) && !smsDisabled();

export function assertProductionConfig(): void {
  if (!isProduction) return;
  if (!config.smsProvider || config.smsProvider === "console") {
    throw new Error("SMS_PROVIDER must name a real provider in production (whatsapp), or be \"disabled\" until one is ready.");
  }
  if (config.otpChannel === "email") {
    console.warn("OTP_CHANNEL=email: verification codes go by email; mobile numbers are not verified until codes go by phone again.");
  } else if (smsDisabled()) {
    console.warn("SMS_PROVIDER=disabled: verification codes cannot be sent, so nobody can sign up or sign in until WhatsApp is configured.");
  }
  if (config.smsProvider === "whatsapp" && (!config.whatsapp.token || !config.whatsapp.phoneNumberId || !config.whatsapp.otpTemplate)) {
    throw new Error("SMS_PROVIDER=whatsapp needs WHATSAPP_ACCESS_TOKEN, WHATSAPP_PHONE_NUMBER_ID and WHATSAPP_OTP_TEMPLATE.");
  }
  if (!config.email.host) throw new Error("EMAIL_HOST must be set in production (Hostinger SMTP).");
  if (!config.portalUrl.startsWith("https://")) throw new Error("PORTAL_URL must be the https address of the member portal in production.");
  if (config.payments.provider === "sandbox" || config.payments.allowSandbox) {
    throw new Error("The sandbox payment provider is for development and tests only. Unset PAYMENT_PROVIDER and PAYMENTS_ALLOW_SANDBOX in production.");
  }
  if (!config.dbSsl) throw new Error("Production database connections must use TLS (sslmode=require).");
  const { endpoint, accessKeyId, secretAccessKey } = config.storage;
  if (!endpoint.startsWith("https://") || !accessKeyId || !secretAccessKey) {
    throw new Error("Production needs private file storage: S3_ENDPOINT_URL (https), S3_ACCESS_KEY_ID and S3_SECRET_ACCESS_KEY.");
  }
}
