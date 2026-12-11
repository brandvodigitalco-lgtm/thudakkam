/**
 * SMS and email delivery. Development and tests record messages in an outbox instead of sending
 * them; production refuses the outbox. The SMS provider is still to be chosen (decision B-1), so
 * production has no SMS provider wired yet and refuses to start without one.
 */
import nodemailer, { type Transporter } from "nodemailer";

import { config, isProduction } from "../config.js";

export interface OutboxMessage {
  channel: "sms" | "email";
  to: string;
  subject?: string;
  text: string;
  templateId?: string;
}

/** Messages recorded in development and tests (never in production). */
export const outbox: OutboxMessage[] = [];

export async function sendSms(to: string, text: string, templateId = ""): Promise<void> {
  if (config.smsProvider === "console" && !isProduction) {
    outbox.push({ channel: "sms", to, text, templateId });
    return;
  }
  throw new Error(`SMS provider "${config.smsProvider}" is not available`);
}

let transport: Transporter | null = null;

export async function sendEmail(to: string, subject: string, text: string): Promise<void> {
  if (!config.email.host) {
    if (isProduction) throw new Error("Email is not configured");
    outbox.push({ channel: "email", to, subject, text });
    return;
  }
  transport ??= nodemailer.createTransport({
    host: config.email.host,
    port: config.email.port,
    secure: config.email.secure,
    auth: config.email.user ? { user: config.email.user, pass: config.email.password } : undefined,
    requireTLS: !config.email.secure,
  });
  await transport.sendMail({ from: config.email.from, to, subject, text });
}
