/**
 * Invoices / receipts (port of backend/payments/invoices.py).
 *
 * - One immutable invoice per paid order, created in the transaction that marks the order paid.
 *   Numbers are gap-free per series: "{prefix}-{financial year}-{000001}", e.g. TDK-2026-27-000001.
 * - The invoice copies the tax split computed at checkout and the seller details configured at
 *   issue time. With tax mode "none" (the default) it is a payment receipt with no tax line, and
 *   blank seller details stay blank: never invented.
 * - Only the member's name is stored (no phone, email or address). No card data exists here.
 */
import { randomUUID } from "node:crypto";

import { translate, type Language } from "../core/i18n.js";
import { getSetting } from "../core/settings.js";
import { one, query, type Db } from "../db/pool.js";

const DISPLAY_TIME_ZONE = "Asia/Kolkata";

export async function financialYearLabel(date: Date): Promise<string> {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: DISPLAY_TIME_ZONE, year: "numeric", month: "numeric" }).formatToParts(date);
  const year = Number(parts.find((p) => p.type === "year")!.value);
  const month = Number(parts.find((p) => p.type === "month")!.value);
  const startMonth = await getSetting("billing.financial_year_start_month");
  if (startMonth === 1) return String(year);
  const start = month >= startMonth ? year : year - 1;
  return `${start}-${String((start + 1) % 100).padStart(2, "0")}`;
}

/** Next gap-free number of the series, under a row lock (a rollback never burns a number). */
async function nextNumber(db: Db, issuedAt: Date): Promise<string> {
  const series = `${await getSetting("billing.invoice_prefix")}-${await financialYearLabel(issuedAt)}`;
  await query(db, "INSERT INTO invoice_counters (id, created_at, updated_at, series, last_number) VALUES ($1, now(), now(), $2, 0) ON CONFLICT (series) DO NOTHING", [randomUUID(), series]);
  const row = (await one<{ last_number: number }>(db, "UPDATE invoice_counters SET last_number = last_number + 1, updated_at = now() WHERE series = $1 RETURNING last_number", [series]))!;
  return `${series}-${String(row.last_number).padStart(6, "0")}`;
}

interface IssueOrder {
  id: string;
  user_id: string;
  paid_at: Date | null;
  currency: string;
  subtotal: string;
  tax_mode: string;
  tax_rate_bp: number;
  tax_amount: string;
  amount: string;
  provider: string;
  provider_order_id: string | null;
  plan_code: string;
  plan_name_en: string;
  plan_name_ml: string;
  period_months: number;
}

/** Must be called inside the transaction that marks the order paid. Returns the invoice number. */
export async function issueInvoice(
  db: Db,
  order: IssueOrder,
  sub: { status: string; started_at: Date | null; scheduled_for: Date | null; current_period_end: Date | null },
): Promise<string> {
  const existing = await one<{ number: string }>(db, "SELECT number FROM invoices WHERE order_id = $1", [order.id]);
  if (existing) return existing.number;
  const issuedAt = order.paid_at ?? new Date();
  const number = await nextNumber(db, issuedAt);
  const fullName = (await one<{ full_name: string }>(db, "SELECT full_name FROM users WHERE id = $1", [order.user_id]))!.full_name;
  await query(
    db,
    `INSERT INTO invoices (id, created_at, number, issued_at, plan_code, plan_name_en, plan_name_ml, period_months, period_start, period_end, currency,
       subtotal, tax_mode, tax_label, tax_rate_bp, tax_amount, total, billed_to, seller, provider, provider_reference, order_id, user_id)
     VALUES ($1, now(), $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22)`,
    [
      randomUUID(),
      number,
      issuedAt,
      order.plan_code,
      order.plan_name_en,
      order.plan_name_ml,
      order.period_months,
      sub.status === "active" ? sub.started_at : sub.scheduled_for,
      sub.current_period_end,
      order.currency,
      order.subtotal,
      order.tax_mode,
      order.tax_mode !== "none" ? await getSetting("billing.tax_label") : "",
      order.tax_rate_bp,
      order.tax_amount,
      order.amount,
      JSON.stringify({ name: fullName }),
      JSON.stringify({ name: await getSetting("billing.seller_name"), address: await getSetting("billing.seller_address"), tax_id: await getSetting("billing.seller_tax_id") }),
      order.provider,
      order.provider_order_id ?? "",
      order.id,
      order.user_id,
    ],
  );
  return number;
}

export const INVOICE_SELECT = `SELECT i.id, i.number, i.issued_at, i.order_id, i.plan_code, i.plan_name_en, i.plan_name_ml, i.period_months, i.period_start, i.period_end,
       i.currency, i.subtotal::text AS subtotal, i.tax_mode, i.tax_label, i.tax_rate_bp, i.tax_amount::text AS tax_amount, i.total::text AS total,
       i.billed_to, i.seller, i.provider, i.provider_reference, o.refunded_amount::text AS refunded_amount, o.status AS order_status
  FROM invoices i JOIN payment_orders o ON o.id = i.order_id`;

export interface InvoiceRow {
  id: string;
  number: string;
  issued_at: Date;
  order_id: string;
  plan_code: string;
  plan_name_en: string;
  plan_name_ml: string;
  period_months: number;
  period_start: Date | null;
  period_end: Date | null;
  currency: string;
  subtotal: string;
  tax_mode: string;
  tax_label: string;
  tax_rate_bp: number;
  tax_amount: string;
  total: string;
  billed_to: { name?: string };
  seller: { name?: string; address?: string; tax_id?: string };
  provider: string;
  provider_reference: string;
  refunded_amount: string;
  order_status: string;
}

/** Basis points as Python prints bp / 100 (1800 → "18.0", 1850 → "18.5"); "0" when none. */
const ratePercent = (bp: number) => (bp ? (Number.isInteger(bp / 100) ? `${bp / 100}.0` : String(bp / 100)) : "0");

export function invoiceData(inv: InvoiceRow) {
  return {
    id: inv.id,
    number: inv.number,
    issued_at: inv.issued_at,
    order_id: inv.order_id,
    plan: { code: inv.plan_code, name_en: inv.plan_name_en, name_ml: inv.plan_name_ml },
    period_months: inv.period_months,
    period_start: inv.period_start,
    period_end: inv.period_end,
    currency: inv.currency,
    subtotal: inv.subtotal,
    tax_mode: inv.tax_mode,
    tax_label: inv.tax_label,
    tax_rate_percent: ratePercent(inv.tax_rate_bp),
    tax_amount: inv.tax_amount,
    total: inv.total,
    billed_to: inv.billed_to,
    seller: inv.seller,
    provider: inv.provider,
    provider_reference: inv.provider_reference,
    refunded_amount: inv.refunded_amount,
    order_status: inv.order_status,
  };
}

const escapeHtml = (value: unknown) =>
  String(value ?? "").replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#x27;" })[ch]!);
const ymd = (date: Date | null) => (date ? date.toISOString().slice(0, 10) : "");

/** Self-contained printable receipt (no external assets, no scripts). Every value is escaped. */
export function renderInvoiceHtml(inv: InvoiceRow, language: Language): string {
  const t = (text: string) => escapeHtml(translate(language, text));
  const title = inv.tax_mode === "none" ? t("Payment receipt") : t("Invoice");
  const planName = language === "ml" && inv.plan_name_ml ? inv.plan_name_ml : inv.plan_name_en;
  const months = translate(language, inv.period_months === 1 ? "%(months)s month" : language === "ml" ? "%(months)s month" : "%(months)s months", { months: inv.period_months });
  const seller = inv.seller ?? {};
  const rows = [
    `<tr>
      <td>${escapeHtml(planName)}
        — ${escapeHtml(months)}
        ${inv.period_start ? `<br><span class="muted">${ymd(inv.period_start)} – ${ymd(inv.period_end)}</span>` : ""}
      </td>
      <td class="num">${escapeHtml(inv.currency)} ${escapeHtml(inv.subtotal)}</td>
    </tr>`,
  ];
  if (inv.tax_mode !== "none") {
    const label = inv.tax_label ? escapeHtml(inv.tax_label) : t("Tax");
    rows.push(
      `<tr><td>${label} (${escapeHtml(ratePercent(inv.tax_rate_bp))}%${inv.tax_mode === "inclusive" ? `, ${t("included in price")}` : ""})</td><td class="num">${escapeHtml(inv.currency)} ${escapeHtml(inv.tax_amount)}</td></tr>`,
    );
  }
  rows.push(`<tr class="total"><td>${t("Total paid")}</td><td class="num">${escapeHtml(inv.currency)} ${escapeHtml(inv.total)}</td></tr>`);
  if (inv.refunded_amount !== "0.00" && inv.refunded_amount !== "0") {
    rows.push(`<tr><td>${t("Refunded")}</td><td class="num">${escapeHtml(inv.currency)} ${escapeHtml(inv.refunded_amount)}</td></tr>`);
  }
  return `<!doctype html>
<html lang="${language}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title} ${escapeHtml(inv.number)}</title>
<style>
  body { font-family: system-ui, "Noto Sans Malayalam", sans-serif; color: #10233f; margin: 32px; }
  h1 { color: #14336b; font-size: 22px; margin: 0 0 4px; }
  .muted { color: #55657e; }
  table { border-collapse: collapse; width: 100%; margin-top: 16px; }
  td, th { border-bottom: 1px solid #d9e0ea; padding: 8px 4px; text-align: left; }
  td.num, th.num { text-align: right; }
  .total td { font-weight: 700; border-top: 2px solid #c9a227; }
  .grid { display: flex; gap: 32px; flex-wrap: wrap; margin-top: 16px; }
  @media print { body { margin: 0; } }
</style>
</head>
<body>
<h1>THUDAKKAM — ${title}</h1>
<div class="muted">${t("Number")}: ${escapeHtml(inv.number)} · ${t("Date")}: ${ymd(inv.issued_at)}</div>
<div class="grid">
  <div>
    <strong>${t("Billed to")}</strong><br>${escapeHtml(inv.billed_to?.name)}
  </div>
  <div>
    <strong>${t("Seller")}</strong><br>
    ${seller.name ? escapeHtml(seller.name) : "—"}<br>
    ${seller.address ? `${escapeHtml(seller.address).replace(/\r?\n/g, "<br>")}<br>` : ""}
    ${seller.tax_id ? `${t("Tax ID")}: ${escapeHtml(seller.tax_id)}` : ""}
  </div>
</div>
<table>
  <thead><tr><th>${t("Description")}</th><th class="num">${t("Amount")}</th></tr></thead>
  <tbody>
    ${rows.join("\n    ")}
  </tbody>
</table>
<p class="muted">${t("Payment reference")}: ${escapeHtml(inv.provider_reference)}${inv.provider === "sandbox" ? ` — ${t("SANDBOX TEST PAYMENT: no money was taken.")}` : ""}</p>
</body>
</html>
`;
}
