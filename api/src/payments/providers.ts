/**
 * Provider-neutral payment boundary (port of backend/payments/providers/__init__.py).
 *
 * The platform never trusts the browser or app about a payment: `createCheckout` only returns
 * what the client needs to open the provider's page, and a payment counts only when
 * `parseWebhook` has verified a provider-signed event. The real provider is decision D-6 (open):
 * - PAYMENT_PROVIDER="" → NotConfiguredProvider: checkout answers 503. No credentials invented.
 * - PAYMENT_PROVIDER="sandbox" → SandboxProvider: an HMAC-signed local simulator for development
 *   and automated tests only (needs PAYMENTS_ALLOW_SANDBOX; production refuses it).
 */
import { createHmac, timingSafeEqual } from "node:crypto";

import { config } from "../config.js";
import { AppError } from "../core/errors.js";

/** Events the platform understands. Anything else is recorded and ignored. */
export const EVENT_TYPES = ["payment.captured", "payment.failed", "payment.cancelled", "refund.processed", "refund.failed"];

/** A signed webhook older (or newer) than this is refused, so a captured request cannot be replayed. */
export const WEBHOOK_TOLERANCE_SECONDS = 300;

export interface WebhookEvent {
  event_id: string;
  event_type: string;
  provider_order_id: string;
  amount: string;
  currency: string;
  provider_payment_id: string;
  provider_refund_id: string;
}

export interface OrderRef {
  id: string;
  provider_order_id: string | null;
}

export interface PaymentProvider {
  name: string;
  createCheckout(order: OrderRef): Record<string, unknown> & { provider_order_id: string };
  describeCheckout(order: OrderRef): Record<string, unknown>;
  /** Verifies the signature over the raw body, with a timestamp check, or throws. */
  parseWebhook(body: Buffer, headers: Record<string, string | string[] | undefined>): WebhookEvent;
  /** The authoritative status check with the provider before a payment is applied. */
  confirmPayment(order: OrderRef, event: WebhookEvent): Promise<boolean>;
  /** Starts a refund; returns the provider's refund id. Its outcome arrives as a signed webhook. */
  refund(order: OrderRef, refund: { id: string }): Promise<string>;
}

const notConfigured = () => new AppError("Online payment is not available yet. Please contact support to upgrade.", "payment_provider_not_configured", 503);
const invalidWebhook = (code: string) => new AppError("The request could not be completed.", code, 400);

export class NotConfiguredProvider implements PaymentProvider {
  name = "not_configured";
  createCheckout(): never {
    throw notConfigured();
  }
  describeCheckout(order: OrderRef) {
    return { provider: this.name, provider_order_id: order.provider_order_id };
  }
  parseWebhook(): never {
    throw notConfigured();
  }
  async confirmPayment(): Promise<boolean> {
    throw notConfigured();
  }
  async refund(): Promise<string> {
    throw notConfigured();
  }
}

/**
 * Development/test simulator, never a real payment. Signature: hex HMAC-SHA256 with
 * PAYMENT_SANDBOX_SECRET over `"{timestamp}." + raw body`, sent as X-Sandbox-Signature, with the
 * Unix time in X-Sandbox-Timestamp. The sandbox has no status API, so confirmPayment accepts the
 * verified event; a real adapter must query the provider.
 */
export class SandboxProvider implements PaymentProvider {
  name = "sandbox";
  private readonly secret: string;

  constructor() {
    if (!config.payments.allowSandbox || !config.payments.sandboxSecret) throw new AppError("The request could not be completed.", "payment_provider_not_configured", 503);
    this.secret = config.payments.sandboxSecret;
  }

  sign(body: Buffer | string, timestamp: number | string): string {
    return createHmac("sha256", this.secret).update(`${timestamp}.`).update(body).digest("hex");
  }

  createCheckout(order: OrderRef) {
    return { provider: this.name, provider_order_id: `sbx_${order.id.replace(/-/g, "")}`, sandbox: true };
  }

  describeCheckout(order: OrderRef) {
    return { provider: this.name, provider_order_id: order.provider_order_id, sandbox: true };
  }

  parseWebhook(body: Buffer, headers: Record<string, string | string[] | undefined>): WebhookEvent {
    const given = String(headers["x-sandbox-signature"] ?? "");
    const stamp = String(headers["x-sandbox-timestamp"] ?? "");
    const expected = /^\d+$/.test(stamp) ? Buffer.from(this.sign(body, stamp)) : null;
    if (!given || !expected || given.length !== expected.length || !timingSafeEqual(Buffer.from(given), expected)) throw invalidWebhook("invalid_signature");
    if (Math.abs(Date.now() / 1000 - Number(stamp)) > WEBHOOK_TOLERANCE_SECONDS) throw invalidWebhook("stale_webhook");
    let data: Record<string, unknown>;
    try {
      data = JSON.parse(body.toString("utf8")) as Record<string, unknown>;
    } catch {
      throw invalidWebhook("invalid_payload");
    }
    if (!data || typeof data !== "object" || ["id", "type", "order_id", "amount", "currency"].some((k) => data[k] === undefined || data[k] === null)) {
      throw invalidWebhook("invalid_payload");
    }
    return {
      event_id: String(data.id).slice(0, 100),
      event_type: String(data.type).slice(0, 60),
      provider_order_id: String(data.order_id).slice(0, 100),
      amount: String(data.amount),
      currency: String(data.currency).slice(0, 3),
      provider_payment_id: String(data.payment_id ?? "").slice(0, 100),
      provider_refund_id: String(data.refund_id ?? "").slice(0, 100),
    };
  }

  async confirmPayment(): Promise<boolean> {
    return true;
  }

  async refund(_order: OrderRef, refund: { id: string }): Promise<string> {
    return `sbx_rfnd_${refund.id.replace(/-/g, "")}`;
  }
}

export function getProvider(name: string | null = null): PaymentProvider {
  return (name ?? config.payments.provider) === "sandbox" ? new SandboxProvider() : new NotConfiguredProvider();
}

/** A provider that can take payments right now. */
export function providerReady(): boolean {
  try {
    return !(getProvider() instanceof NotConfiguredProvider);
  } catch {
    return false;
  }
}

export function isSandbox(): boolean {
  try {
    return getProvider() instanceof SandboxProvider;
  } catch {
    return false;
  }
}
