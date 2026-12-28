"use client";

// Member billing pages shared by the individual portal (candidates) and the broker dashboard.
// The browser never decides whether a payment succeeded: every status shown here is read from
// the backend, which changes it only after a verified provider event.

import {
  Alert,
  Badge,
  Button,
  Card,
  DataTable,
  EmptyState,
  Modal,
  Spinner,
  api,
  useApiQuery,
  useErrorMessage,
  useI18n,
  useToast,
} from "@thudakkam/shared/components";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { type ReactNode, useEffect, useRef, useState } from "react";

import { QueryView, fmtDate, useMutation, usePaged } from "../profile/common";
import type { BillingInvoice, BillingOrder, BillingOverview, BillingPlan, BillingPrice, BillingTerms, Entitlement } from "./types";

const API = "/api/backend/billing";
type T = (key: string, params?: Record<string, string | number>) => string;
type Tone = "neutral" | "success" | "warning" | "danger" | "info" | "gold";

const STATUS_TONES: Record<string, Tone> = {
  active: "success",
  paid: "success",
  pending: "warning",
  created: "warning",
  scheduled: "info",
  past_due: "warning",
  review: "warning",
  processing: "info",
  failed: "danger",
  cancelled: "neutral",
  expired: "neutral",
  refunded: "neutral",
  partially_refunded: "info",
  free: "gold",
};

export function formatMoney(amount: string, currency: string, locale: string): string {
  try {
    return new Intl.NumberFormat(locale === "ml" ? "ml-IN" : "en-IN", { style: "currency", currency }).format(Number(amount));
  } catch {
    return `${currency} ${amount}`;
  }
}

export function planName(plan: { name_en: string; name_ml: string } | null | undefined, locale: string): string {
  if (!plan) return "—";
  return locale === "ml" && plan.name_ml ? plan.name_ml : plan.name_en;
}

export function BillingStatusBadge({ status }: { status: string }) {
  const { t } = useI18n();
  return <Badge tone={STATUS_TONES[status] ?? "neutral"}>{t(`billing.status.${status}`)}</Badge>;
}

function newKey(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) return crypto.randomUUID();
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}

function featureLabel(code: string, t: T) {
  return t(`billing.feature.${code}`);
}

function limitValue(value: unknown, t: T): string {
  if (value === null || value === undefined) return t("billing.unlimited");
  if (typeof value === "boolean") return value ? t("billing.included") : t("billing.notIncluded");
  return String(value);
}

// ------------------------------------------------------------------ overview

/** `header` replaces the plain title, for apps with their own page tops. */
export function BillingOverviewPage({ base, intro, header }: { base: string; intro?: string; header?: ReactNode }) {
  const { t, locale } = useI18n();
  const query = useApiQuery<BillingOverview>(API);
  const { run, busy } = useMutation();
  const [choice, setChoice] = useState<{ plan: BillingPlan; price: BillingPrice } | null>(null);

  return (
    <div className="space-y-6">
      {header ?? (
        <header className="space-y-1">
          <h1 className="text-2xl font-semibold">{t("billing.title")}</h1>
          <p className="text-muted">{intro ?? t("billing.intro")}</p>
        </header>
      )}
      <QueryView query={query}>
        {(data) => (
          <>
            <CurrentPlanCard data={data} busy={busy} onCancel={async () => (await run("cancel", `${API}/cancel`, "POST")) && query.reload()} onResume={async () => (await run("resume", `${API}/cancel`, "DELETE")) && query.reload()} />
            {data.pending_checkout && (
              <Alert tone="info" title={t("billing.pending.title")}>
                <p>{t("billing.pending.body")}</p>
                <div className="mt-3 flex flex-wrap gap-2">
                  <Link className="font-semibold" href={`${base}/orders/${data.pending_checkout.id}`}>
                    {t("billing.pending.view")}
                  </Link>
                </div>
              </Alert>
            )}
            <EntitlementsCard rows={data.entitlements} planLabel={planName(data.plan, locale)} />
            {!data.payments_available && <Alert tone="warning" title={t("billing.unavailable.title")}>{t("billing.unavailable.body")}</Alert>}
            <section aria-labelledby="plans-heading" className="space-y-4">
              <h2 id="plans-heading" className="text-lg font-semibold">
                {t("billing.available")}
              </h2>
              {data.available_plans.length === 0 ? (
                <EmptyState title={t("billing.noPlans")} />
              ) : (
                <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
                  {data.available_plans.map((plan) => (
                    <PlanCard key={plan.id} plan={plan} current={data.plan?.code === plan.code} canBuy={data.payments_available && !data.scheduled} onChoose={(price) => setChoice({ plan, price })} />
                  ))}
                </div>
              )}
              {data.scheduled && <p className="text-sm text-muted">{t("billing.scheduledBlocks")}</p>}
              <p className="text-sm text-muted">{t("billing.paymentNote")}</p>
            </section>
            <nav aria-label={t("billing.records")} className="flex flex-wrap gap-4">
              <Link href={`${base}/payments`} className="font-semibold">
                {t("billing.paymentsTitle")}
              </Link>
              <Link href={`${base}/invoices`} className="font-semibold">
                {t("billing.invoicesTitle")}
              </Link>
            </nav>
            {choice && <ConfirmCheckout base={base} plan={choice.plan} price={choice.price} terms={data.terms} onClose={() => setChoice(null)} />}
          </>
        )}
      </QueryView>
    </div>
  );
}

function CurrentPlanCard({ data, busy, onCancel, onResume }: { data: BillingOverview; busy: string | null; onCancel: () => void; onResume: () => void }) {
  const { t, locale } = useI18n();
  const sub = data.subscription;
  return (
    <Card title={t("billing.current")}>
      {data.plan ? (
        <div className="space-y-4">
          <dl className="grid gap-3 sm:grid-cols-3">
            <div>
              <dt className="text-sm text-muted">{t("billing.plan")}</dt>
              <dd className="font-medium">{planName(data.plan, locale)}</dd>
            </div>
            <div>
              <dt className="text-sm text-muted">{t("billing.statusLabel")}</dt>
              <dd>
                <BillingStatusBadge status={sub?.status ?? "free"} />
              </dd>
            </div>
            <div>
              <dt className="text-sm text-muted">{sub?.cancel_at_period_end ? t("billing.endsOn") : t("billing.paidUntil")}</dt>
              <dd>{sub ? fmtDate(sub.current_period_end, locale) : t("billing.noEnd")}</dd>
            </div>
          </dl>
          {sub?.source === "admin_grant" && <p className="text-sm text-muted">{t("billing.grantedByTeam")}</p>}
          {sub?.status === "past_due" && (
            <Alert tone="warning" title={t("billing.pastDue.title")}>
              {t("billing.pastDue.body", { date: fmtDate(sub.grace_until, locale) })}
            </Alert>
          )}
          {data.scheduled && (
            <Alert tone="info" title={t("billing.scheduled.title")}>
              {t("billing.scheduled.body", { plan: planName(data.scheduled.plan, locale), date: fmtDate(data.scheduled.scheduled_for, locale) })}
            </Alert>
          )}
          {sub && sub.current_period_end && (
            <div className="flex flex-wrap items-center gap-3">
              {sub.cancel_at_period_end ? (
                !data.scheduled && (
                  <Button variant="secondary" loading={busy === "resume"} onClick={onResume}>
                    {t("billing.resume")}
                  </Button>
                )
              ) : (
                <Button variant="ghost" loading={busy === "cancel"} onClick={onCancel}>
                  {t("billing.cancel")}
                </Button>
              )}
              <p className="text-sm text-muted">{sub.cancel_at_period_end ? t("billing.cancelledNote") : t("billing.cancelNote")}</p>
            </div>
          )}
        </div>
      ) : (
        <p>{t("billing.noPlan")}</p>
      )}
    </Card>
  );
}

export function EntitlementsCard({ rows, planLabel }: { rows: Entitlement[]; planLabel: string }) {
  const { t } = useI18n();
  return (
    <Card title={t("billing.usageTitle", { plan: planLabel })}>
      <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {rows.map((row) => (
          <li key={row.code} className="rounded-md border border-line p-3">
            <p className="text-sm text-muted">{featureLabel(row.code, t)}</p>
            {row.kind === "flag" ? (
              <p className="font-medium">{row.included ? t("billing.included") : t("billing.notIncluded")}</p>
            ) : (
              <>
                <p className="font-medium">
                  {row.limit === null || row.limit === undefined
                    ? t("billing.usedUnlimited", { used: row.used ?? 0 })
                    : t("billing.usedOf", { used: row.used ?? 0, limit: row.limit })}
                </p>
                <p className="text-xs text-muted">{t(`billing.window.${row.window}`)}</p>
                {row.limit !== null && row.limit !== undefined && (row.used ?? 0) >= row.limit && <Badge tone="warning">{t("billing.limitReached")}</Badge>}
              </>
            )}
          </li>
        ))}
      </ul>
      {rows.some((row) => row.code === "max_clients") && <p className="mt-3 text-sm text-muted">{t("billing.clientsNote")}</p>}
    </Card>
  );
}

function PlanCard({ plan, current, canBuy, onChoose }: { plan: BillingPlan; current: boolean; canBuy: boolean; onChoose: (price: BillingPrice) => void }) {
  const { t, locale } = useI18n();
  const description = locale === "ml" && plan.description_ml ? plan.description_ml : plan.description_en;
  return (
    <Card title={planName(plan, locale)}>
      {description && <p className="mb-3 text-sm text-muted">{description}</p>}
      <ul className="mb-4 space-y-1 text-sm">
        {plan.features.map((f) => (
          <li key={f.code}>
            {featureLabel(f.code, t)}: <span className="font-medium">{limitValue(f.value, t)}</span>
            {f.kind === "limit" && f.value !== null && <span className="text-muted"> · {t(`billing.window.${f.window}`)}</span>}
          </li>
        ))}
      </ul>
      {current && <Badge tone="success">{t("billing.currentPlan")}</Badge>}
      {plan.is_free ? (
        <p className="mt-2 text-sm text-muted">{t("billing.free")}</p>
      ) : (
        <div className="mt-2 space-y-2">
          {plan.prices.map((price) => (
            <div key={price.id} className="space-y-1">
              <Button variant="secondary" block disabled={!canBuy} onClick={() => onChoose(price)}>
                {t(current ? "billing.renewFor" : "billing.chooseFor", { price: formatMoney(price.amount, price.currency, locale), months: price.period_months })}
              </Button>
              {price.is_placeholder && <Badge tone="warning">{t("billing.placeholderPrice")}</Badge>}
            </div>
          ))}
        </div>
      )}
    </Card>
  );
}

// ------------------------------------------------------------------ checkout confirmation

function startText(plan: BillingPlan, locale: string, t: T): string {
  const change = plan.change;
  if (!change || change.starts === "now") {
    if (change?.forfeits_until) return t("billing.confirm.startsNowForfeit", { date: fmtDate(change.forfeits_until, locale) });
    return t("billing.confirm.startsNow");
  }
  const date = fmtDate(change.current_period_end, locale);
  return change.kind === "renewal" ? t("billing.confirm.extends", { date }) : t("billing.confirm.startsLater", { date });
}

export function ConfirmCheckout({ base, plan, price, terms, onClose }: { base: string; plan: BillingPlan; price: BillingPrice; terms: BillingTerms; onClose: () => void }) {
  const { t, locale } = useI18n();
  const router = useRouter();
  const toast = useToast();
  const errorMessage = useErrorMessage();
  const [busy, setBusy] = useState(false);
  // One key per confirmation: a double click or a network retry reuses the same order.
  const key = useRef(newKey());

  async function confirm() {
    setBusy(true);
    try {
      const result = await api<BillingOrder>(`${API}/checkout`, { method: "POST", body: { price_id: price.id }, locale, idempotencyKey: key.current });
      router.push(`${base}/orders/${result.data.id}`);
    } catch (error) {
      toast(errorMessage(error), "danger");
      setBusy(false);
    }
  }

  return (
    <Modal
      open
      title={t("billing.confirm.title", { plan: planName(plan, locale) })}
      onClose={onClose}
      footer={
        <Button loading={busy} onClick={confirm}>
          {t("billing.confirm.continue")}
        </Button>
      }
    >
      <dl className="grid grid-cols-2 gap-2 text-sm">
        <dt className="text-muted">{t("billing.confirm.price")}</dt>
        <dd className="font-semibold">{formatMoney(price.amount, price.currency, locale)}</dd>
        <dt className="text-muted">{t("billing.confirm.period")}</dt>
        <dd>{t("billing.months", { months: price.period_months })}</dd>
        {terms.tax_mode !== "none" && (
          <>
            <dt className="text-muted">{terms.tax_label || t("billing.tax")}</dt>
            <dd>{t(terms.tax_mode === "inclusive" ? "billing.confirm.taxIncluded" : "billing.confirm.taxAdded", { rate: terms.tax_rate_percent })}</dd>
          </>
        )}
      </dl>
      <div>
        <h3 className="text-sm font-semibold">{t("billing.confirm.includes")}</h3>
        <ul className="list-disc space-y-1 ps-5 text-sm">
          {plan.features.map((f) => (
            <li key={f.code}>
              {featureLabel(f.code, t)}: {limitValue(f.value, t)}
              {f.kind === "limit" && f.value !== null && ` · ${t(`billing.window.${f.window}`)}`}
            </li>
          ))}
        </ul>
      </div>
      <ul className="space-y-1 text-sm">
        <li>{startText(plan, locale, t)}</li>
        <li>{terms.auto_renew ? t("billing.confirm.autoRenew") : t("billing.confirm.noAutoRenew", { days: terms.renewal_reminder_days })}</li>
        <li>{t("billing.confirm.cancellation")}</li>
        {terms.grace_period_days > 0 && <li>{t("billing.confirm.grace", { days: terms.grace_period_days })}</li>}
        <li>{t("billing.confirm.refunds")}</li>
        <li>{t("billing.confirm.expiry", { minutes: terms.order_expiry_minutes })}</li>
      </ul>
      {price.is_placeholder && <Alert tone="warning">{t("billing.placeholderBody")}</Alert>}
      <p className="text-sm text-muted">{t("billing.paymentNote")}</p>
    </Modal>
  );
}

// ------------------------------------------------------------------ order status

const OPEN = new Set(["created", "pending"]);
const POLL_MS = 3000;
const POLL_LIMIT = 40; // ~2 minutes, then the member refreshes by hand

export function OrderStatusPage({ base, orderId }: { base: string; orderId: string }) {
  const { t, locale } = useI18n();
  const query = useApiQuery<BillingOrder>(`${API}/orders/${orderId}`);
  const { run, busy } = useMutation();
  const polls = useRef(0);
  const [stalled, setStalled] = useState(false);
  const { data, reload } = query;

  // Poll the server (never the provider page) until the order leaves pending.
  useEffect(() => {
    if (!data || !OPEN.has(data.status)) return;
    if (polls.current >= POLL_LIMIT) {
      setStalled(true);
      return;
    }
    const timer = setTimeout(() => {
      polls.current += 1;
      reload();
    }, POLL_MS);
    return () => clearTimeout(timer);
  }, [data, reload]);

  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <Link href={base} className="text-sm">
        ← {t("billing.title")}
      </Link>
      <h1 className="text-2xl font-semibold">{t("billing.order.title")}</h1>
      <QueryView query={query}>
        {(order) => (
          <Card>
            <div className="space-y-4" aria-live="polite">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <p className="font-medium">
                  {planName(order.plan, locale)} · {t("billing.months", { months: order.period_months })}
                </p>
                <BillingStatusBadge status={order.status} />
              </div>
              <p className="text-lg font-semibold">{formatMoney(order.amount, order.currency, locale)}</p>
              {OPEN.has(order.status) && (
                <>
                  <div className="flex items-center gap-3">
                    <Spinner label={t("billing.order.waiting")} />
                    <span>{t("billing.order.waiting")}</span>
                  </div>
                  <p className="text-sm text-muted">{t("billing.order.waitingBody")}</p>
                  {order.sandbox && <Alert tone="warning" title={t("billing.order.sandboxTitle")}>{t("billing.order.sandboxBody")}</Alert>}
                  {stalled && (
                    <Alert tone="info">
                      {t("billing.order.stalled")}{" "}
                      <Button
                        variant="ghost"
                        onClick={() => {
                          polls.current = 0;
                          setStalled(false);
                          reload();
                        }}
                      >
                        {t("billing.order.refresh")}
                      </Button>
                    </Alert>
                  )}
                  <p className="text-sm text-muted">{t("billing.order.expires", { date: fmtDate(order.expires_at, locale) })}</p>
                  <Button variant="secondary" loading={busy === "cancel"} onClick={async () => (await run("cancel", `${API}/orders/${order.id}/cancel`, "POST")) && query.reload()}>
                    {t("billing.order.cancel")}
                  </Button>
                </>
              )}
              {order.status === "paid" && (
                <Alert tone="success" title={t("billing.order.paidTitle")}>
                  {order.subscription_status === "scheduled" ? t("billing.order.paidScheduled") : t("billing.order.paidBody")}
                  {order.invoice_id && (
                    <span className="mt-2 block">
                      <Link href={`${base}/invoices/${order.invoice_id}`} className="font-semibold">
                        {t("billing.order.viewReceipt")}
                      </Link>
                    </span>
                  )}
                </Alert>
              )}
              {["failed", "cancelled", "expired"].includes(order.status) && (
                <Alert tone={order.status === "failed" ? "danger" : "info"} title={t(`billing.order.${order.status}Title`)}>
                  <p>{t(`billing.order.${order.status}Body`)}</p>
                  <Link href={base} className="mt-2 inline-block font-semibold">
                    {t("billing.order.tryAgain")}
                  </Link>
                </Alert>
              )}
              {order.status === "review" && <Alert tone="warning" title={t("billing.order.reviewTitle")}>{t("billing.order.reviewBody")}</Alert>}
              {(order.status === "refunded" || order.status === "partially_refunded") && (
                <Alert tone="info">{t("billing.order.refunded", { amount: formatMoney(order.refunded_amount, order.currency, locale) })}</Alert>
              )}
            </div>
          </Card>
        )}
      </QueryView>
    </div>
  );
}

// ------------------------------------------------------------------ history and invoices

export function PaymentHistoryPage({ base }: { base: string }) {
  const { t, locale } = useI18n();
  const { query, pager } = usePaged<BillingOrder>(`${API}/payments`);
  return (
    <div className="space-y-6">
      <Link href={base} className="text-sm">
        ← {t("billing.title")}
      </Link>
      <h1 className="text-2xl font-semibold">{t("billing.paymentsTitle")}</h1>
      <QueryView query={query}>
        {(rows) => (
          <>
            <DataTable
              caption={t("billing.paymentsTitle")}
              rows={rows}
              rowKey={(r) => r.id}
              columns={[
                { key: "date", header: t("billing.col.date"), cell: (r) => fmtDate(r.created_at, locale) },
                { key: "plan", header: t("billing.plan"), cell: (r) => `${planName(r.plan, locale)} · ${t("billing.months", { months: r.period_months })}` },
                { key: "amount", header: t("billing.col.amount"), cell: (r) => formatMoney(r.amount, r.currency, locale) },
                { key: "status", header: t("billing.statusLabel"), cell: (r) => <BillingStatusBadge status={r.status} /> },
                {
                  key: "open",
                  header: <span className="sr-only">{t("billing.col.details")}</span>,
                  cell: (r) =>
                    r.invoice_id ? (
                      <Link href={`${base}/invoices/${r.invoice_id}`}>{t("billing.order.viewReceipt")}</Link>
                    ) : (
                      <Link href={`${base}/orders/${r.id}`}>{t("billing.col.details")}</Link>
                    ),
                },
              ]}
            />
            {pager}
          </>
        )}
      </QueryView>
    </div>
  );
}

export function InvoiceListPage({ base }: { base: string }) {
  const { t, locale } = useI18n();
  const { query, pager } = usePaged<BillingInvoice>(`${API}/invoices`);
  return (
    <div className="space-y-6">
      <Link href={base} className="text-sm">
        ← {t("billing.title")}
      </Link>
      <h1 className="text-2xl font-semibold">{t("billing.invoicesTitle")}</h1>
      <QueryView query={query}>
        {(rows) => (
          <>
            <DataTable
              caption={t("billing.invoicesTitle")}
              rows={rows}
              rowKey={(r) => r.id}
              columns={[
                { key: "number", header: t("billing.invoice.number"), cell: (r) => <Link href={`${base}/invoices/${r.id}`}>{r.number}</Link> },
                { key: "date", header: t("billing.col.date"), cell: (r) => fmtDate(r.issued_at, locale) },
                { key: "plan", header: t("billing.plan"), cell: (r) => planName(r.plan, locale) },
                { key: "total", header: t("billing.col.amount"), cell: (r) => formatMoney(r.total, r.currency, locale) },
              ]}
            />
            {pager}
          </>
        )}
      </QueryView>
    </div>
  );
}

export function InvoicePage({ base, invoiceId }: { base: string; invoiceId: string }) {
  const { t, locale } = useI18n();
  const query = useApiQuery<BillingInvoice>(`${API}/invoices/${invoiceId}`);
  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <Link href={`${base}/invoices`} className="text-sm">
        ← {t("billing.invoicesTitle")}
      </Link>
      <QueryView query={query}>
        {(inv) => (
          <Card title={`${inv.tax_mode === "none" ? t("billing.invoice.receipt") : t("billing.invoice.invoice")} ${inv.number}`}>
            <dl className="grid grid-cols-2 gap-2 text-sm">
              <dt className="text-muted">{t("billing.col.date")}</dt>
              <dd>{fmtDate(inv.issued_at, locale)}</dd>
              <dt className="text-muted">{t("billing.invoice.billedTo")}</dt>
              <dd>{inv.billed_to.name ?? "—"}</dd>
              <dt className="text-muted">{t("billing.invoice.seller")}</dt>
              <dd>{inv.seller.name || "—"}</dd>
              {inv.seller.tax_id && (
                <>
                  <dt className="text-muted">{t("billing.invoice.taxId")}</dt>
                  <dd>{inv.seller.tax_id}</dd>
                </>
              )}
              <dt className="text-muted">{t("billing.plan")}</dt>
              <dd>
                {planName(inv.plan, locale)} · {t("billing.months", { months: inv.period_months })}
              </dd>
              <dt className="text-muted">{t("billing.invoice.period")}</dt>
              <dd>
                {fmtDate(inv.period_start, locale)} – {fmtDate(inv.period_end, locale)}
              </dd>
              <dt className="text-muted">{t("billing.invoice.subtotal")}</dt>
              <dd>{formatMoney(inv.subtotal, inv.currency, locale)}</dd>
              {inv.tax_mode !== "none" && (
                <>
                  <dt className="text-muted">
                    {inv.tax_label || t("billing.tax")} ({inv.tax_rate_percent}%)
                  </dt>
                  <dd>{formatMoney(inv.tax_amount, inv.currency, locale)}</dd>
                </>
              )}
              <dt className="font-semibold">{t("billing.invoice.total")}</dt>
              <dd className="font-semibold">{formatMoney(inv.total, inv.currency, locale)}</dd>
              {Number(inv.refunded_amount) > 0 && (
                <>
                  <dt className="text-muted">{t("billing.invoice.refunded")}</dt>
                  <dd>{formatMoney(inv.refunded_amount, inv.currency, locale)}</dd>
                </>
              )}
              <dt className="text-muted">{t("billing.invoice.reference")}</dt>
              <dd className="break-all">{inv.provider_reference}</dd>
            </dl>
            {inv.provider === "sandbox" && <Alert tone="warning">{t("billing.invoice.sandbox")}</Alert>}
            <a className="mt-4 inline-block font-semibold" href={`${API}/invoices/${inv.id}/download?lang=${locale}`} download>
              {t("billing.invoice.download")}
            </a>
          </Card>
        )}
      </QueryView>
    </div>
  );
}
