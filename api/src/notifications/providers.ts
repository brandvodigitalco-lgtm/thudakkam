/**
 * Phone and email delivery. Development and tests record messages in an outbox instead of sending
 * them; production refuses the outbox. Phone messages go through Meta's WhatsApp Cloud API
 * (SMS_PROVIDER=whatsapp): sign-in codes as an authentication template, other texts as a utility
 * template when one is configured.
 */
import nodemailer, { type Transporter } from "nodemailer";

import { config, isProduction } from "../config.js";

export interface OutboxMessage {
  channel: "sms" | "email";
  to: string;
  subject?: string;
  text: string;
  html?: string;
  templateId?: string;
}

/** Messages recorded in development and tests (never in production). */
export const outbox: OutboxMessage[] = [];

export interface PhoneMessageOptions {
  /** The one-time code, for providers that send codes through a template (WhatsApp). */
  code?: string;
  language?: string;
}

export class PhoneDeliveryError extends Error {
  override name = "PhoneDeliveryError";
}

export async function sendSms(to: string, text: string, templateId = "", opts: PhoneMessageOptions = {}): Promise<void> {
  if (config.smsProvider === "console" && !isProduction) {
    outbox.push({ channel: "sms", to, text, templateId });
    return;
  }
  if (config.smsProvider === "whatsapp") {
    await sendWhatsApp(to, text, templateId, opts);
    return;
  }
  if (config.smsProvider === "disabled") throw new PhoneDeliveryError("Phone messages are switched off (SMS_PROVIDER=disabled)");
  throw new PhoneDeliveryError(`SMS provider "${config.smsProvider}" is not available`);
}

const templateLanguage = (wanted = "en") => {
  const langs = config.whatsapp.languages.length ? config.whatsapp.languages : ["en"];
  return langs.includes(wanted) ? wanted : langs[0]!;
};

/** The request body for Meta's /messages endpoint (exported for tests). */
export function whatsAppPayload(to: string, text: string, templateId: string, opts: PhoneMessageOptions): Record<string, unknown> | null {
  const recipient = to.replace(/^\+/, "");
  const language = { code: templateLanguage(opts.language) };
  if (templateId === "otp") {
    if (!opts.code) throw new PhoneDeliveryError("A code is required for the authentication template");
    return {
      messaging_product: "whatsapp",
      recipient_type: "individual",
      to: recipient,
      type: "template",
      template: {
        name: config.whatsapp.otpTemplate,
        language,
        components: [
          { type: "body", parameters: [{ type: "text", text: opts.code }] },
          { type: "button", sub_type: "url", index: "0", parameters: [{ type: "text", text: opts.code }] },
        ],
      },
    };
  }
  if (!config.whatsapp.messageTemplate) return null;
  return {
    messaging_product: "whatsapp",
    recipient_type: "individual",
    to: recipient,
    type: "template",
    template: {
      name: config.whatsapp.messageTemplate,
      language,
      // WhatsApp template variables may not contain new lines or long runs of spaces.
      components: [{ type: "body", parameters: [{ type: "text", text: text.replace(/\s+/g, " ").trim().slice(0, 900) }] }],
    },
  };
}

async function sendWhatsApp(to: string, text: string, templateId: string, opts: PhoneMessageOptions): Promise<void> {
  const { token, phoneNumberId, apiVersion } = config.whatsapp;
  if (!token || !phoneNumberId) throw new PhoneDeliveryError("WhatsApp is not configured");
  const payload = whatsAppPayload(to, text, templateId, opts);
  if (!payload) throw new PhoneDeliveryError("No WhatsApp template is configured for this message");
  const response = await fetch(`https://graph.facebook.com/${apiVersion}/${encodeURIComponent(phoneNumberId)}/messages`, {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) {
    // Log Meta's error code only: the body can echo the recipient.
    let code = "unknown";
    try {
      code = String(((await response.json()) as { error?: { code?: unknown } }).error?.code ?? "unknown");
    } catch {
      /* not JSON */
    }
    throw new PhoneDeliveryError(`WhatsApp send failed status=${response.status} code=${code}`);
  }
}

let transport: Transporter | null = null;

export interface EmailExtras {
  html?: string;
  /** Images referenced from the HTML as cid:<cid>, sent as inline attachments. */
  images?: { cid: string; filename: string; content: Buffer; contentType: string }[];
}

export async function sendEmail(to: string, subject: string, text: string, extras: EmailExtras = {}): Promise<void> {
  if (!config.email.host) {
    if (isProduction) throw new Error("Email is not configured");
    outbox.push({ channel: "email", to, subject, text, html: extras.html });
    return;
  }
  transport ??= nodemailer.createTransport({
    host: config.email.host,
    port: config.email.port,
    secure: config.email.secure,
    auth: config.email.user ? { user: config.email.user, pass: config.email.password } : undefined,
    requireTLS: !config.email.secure,
  });
  await transport.sendMail({
    from: config.email.from,
    to,
    subject,
    text,
    ...(extras.html
      ? { html: extras.html, attachments: (extras.images ?? []).map((i) => ({ ...i, contentDisposition: "inline" as const })) }
      : {}),
  });
}
