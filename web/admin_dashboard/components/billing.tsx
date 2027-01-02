"use client";

// Admin billing (Phase 6): plans for both audiences, subscriptions, payments and refunds.
// The backend enforces every permission and needs a reason for each adjustment; refunds also
// need a fresh authenticator code. This UI only decides what to show.

import {
  Alert,
  Badge,
  Button,
  Card,
  Checkbox,
  DataTable,
  FormField,
  Input,
  Modal,
  Select,
  Textarea,
  api,
  useApiQuery,
  useErrorMessage,
  useI18n,
  useToast,
} from "@thudakkam/shared/components";
import { BillingStatusBadge, EntitlementsCard, formatMoney, planName } from "@thudakkam/shared/billing";
import type { BillingOrder, BillingPlan, BillingPrice, BillingSubscription, Entitlement } from "@thudakkam/shared/billing";
import { QueryView, fmtDate, useMutation, usePaged } from "@thudakkam/shared/profile";
import Link from "next/link";
import { type FormEvent, useRef, useState } from "react";

import { PageTitle, RequireArea, useCan } from "./admin-shell";
import { localePath } from "@thudakkam/shared/i18n";

const A = "/api/backend/admin";
const numOrNull = (v: string): number | null => (v.trim() === "" ? null : Number(v));
const toField = (v: unknown): string => (v === null || v === undefined ? "" : String(v));
const newKey = () => (typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`);

// ------------------------------------------------------------------ plans

function PlanEditor({ plan, onSaved }: { plan: BillingPlan; onSaved: () => void }) {
  const { t } = useI18n();
  const { run, busy } = useMutation();
  const limits = plan.features.filter((f) => f.kind === "limit");
  const flags = plan.features.filter((f) => f.kind === "flag");
  const [form, setForm] = useState<Record<string, string | boolean>>({
    name_en: plan.name_en,
    name_ml: plan.name_ml,
    description_en: plan.description_en,
    description_ml: plan.description_ml,
    is_active: plan.is_active,
    ...Object.fromEntries(limits.map((f) => [f.code, toField(f.value)])),
    ...Object.fromEntries(flags.map((f) => [f.code, Boolean(f.value)])),
  });
  const text = (k: string) => (e: { target: { value: string } }) => setForm({ ...form, [k]: e.target.value });

  async function save(e: FormEvent) {
    e.preventDefault();
    const body: Record<string, unknown> = {
      name_en: form.name_en,
      name_ml: form.name_ml,
      description_en: form.description_en,
      description_ml: form.description_ml,
      is_active: form.is_active,
    };
    for (const f of limits) body[f.code] = numOrNull(String(form[f.code] ?? ""));
    for (const f of flags) body[f.code] = Boolean(form[f.code]);
    if (await run("plan", `${A}/plans/${plan.id}`, "PATCH", body)) onSaved();
  }

  return (
    <form onSubmit={save} className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <FormField label={t("admin.plans.nameEn")}>
          <Input value={String(form.name_en)} maxLength={80} required onChange={text("name_en")} />
        </FormField>
        <FormField label={t("admin.plans.nameMl")}>
          <Input value={String(form.name_ml)} maxLength={120} lang="ml" onChange={text("name_ml")} />
        </FormField>
        <FormField label={t("admin.billing.descriptionEn")}>
          <Textarea value={String(form.description_en)} maxLength={300} rows={2} onChange={text("description_en")} />
        </FormField>
        <FormField label={t("admin.billing.descriptionMl")}>
          <Textarea value={String(form.description_ml)} maxLength={500} rows={2} lang="ml" onChange={text("description_ml")} />
        </FormField>
        {limits.map((f) => (
          <FormField key={f.code} label={`${t(`billing.feature.${f.code}`)} · ${t(`billing.window.${f.window}`)}`} hint={t("admin.plans.blankUnlimited")}>
            <Input type="number" min={0} max={100000} value={String(form[f.code])} onChange={text(f.code)} />
          </FormField>
        ))}
      </div>
      {flags.map((f) => (
        <Checkbox key={f.code} label={t(`billing.feature.${f.code}`)} checked={Boolean(form[f.code])} onChange={(e) => setForm({ ...form, [f.code]: e.target.checked })} />
      ))}
      <Checkbox
        label={t("admin.plans.active")}
        hint={plan.is_free ? t("admin.plans.freeActiveHint") : t("admin.plans.paidActiveHint")}
        checked={Boolean(form.is_active)}
        onChange={(e) => setForm({ ...form, is_active: e.target.checked })}
      />
      <Button type="submit" loading={busy === "plan"}>
        {t("common.save")}
      </Button>
    </form>
  );
}

function PriceEditor({ plan, onSaved }: { plan: BillingPlan; onSaved: () => void }) {
  const { t, locale } = useI18n();
  const { run, busy } = useMutation();
  const [form, setForm] = useState({ period_months: "1", amount: "", currency: "INR", market: "IN", is_placeholder: false });
  const set = (k: "period_months" | "amount" | "currency" | "market") => (e: { target: { value: string } }) => setForm({ ...form, [k]: e.target.value });

  async function add(e: FormEvent) {
    e.preventDefault();
    const ok = await run("price", `${A}/plans/${plan.id}/prices`, "POST", {
      period_months: Number(form.period_months),
      amount: form.amount,
      currency: form.currency.toUpperCase(),
      market: form.market.toUpperCase(),
      is_placeholder: form.is_placeholder,
    });
    if (ok) {
      setForm({ ...form, amount: "" });
      onSaved();
    }
  }

  return (
    <div className="space-y-4">
      {plan.prices.length === 0 ? (
        <p className="text-muted">{t("admin.plans.noPrices")}</p>
      ) : (
        <DataTable<BillingPrice>
          caption={t("admin.plans.prices")}
          rows={plan.prices}
          rowKey={(p) => p.id}
          columns={[
            { key: "period", header: t("admin.plans.period"), cell: (p) => t("admin.plans.months", { count: p.period_months }) },
            { key: "amount", header: t("admin.plans.amount"), cell: (p) => formatMoney(p.amount, p.currency, locale) },
            { key: "market", header: t("admin.plans.market"), cell: (p) => p.market },
            {
              key: "active",
              header: t("common.status"),
              cell: (p) => (
                <span className="flex flex-wrap gap-1">
                  {p.is_active ? <Badge tone="success">{t("admin.plans.priceActive")}</Badge> : <Badge>{t("admin.plans.priceInactive")}</Badge>}
                  {p.is_placeholder && <Badge tone="warning">{t("billing.placeholderPrice")}</Badge>}
                </span>
              ),
            },
            {
              key: "act",
              header: t("common.actions"),
              cell: (p) =>
                p.is_active && !plan.is_archived ? (
                  <Button variant="ghost" loading={busy === p.id} onClick={async () => (await run(p.id, `${A}/plans/${plan.id}/prices/${p.id}/deactivate`, "POST")) && onSaved()}>
                    {t("admin.plans.deactivatePrice")}
                  </Button>
                ) : null,
            },
          ]}
        />
      )}
      {!plan.is_archived && (
        <form onSubmit={add} className="space-y-3">
          <div className="grid gap-4 sm:grid-cols-5 sm:items-end">
            <FormField label={t("admin.plans.period")}>
              <Select value={form.period_months} onChange={set("period_months")}>
                {[1, 3, 6, 12].map((m) => (
                  <option key={m} value={m}>
                    {t("admin.plans.months", { count: m })}
                  </option>
                ))}
              </Select>
            </FormField>
            <FormField label={t("admin.plans.amount")}>
              <Input type="number" min={1} step="0.01" required value={form.amount} onChange={set("amount")} />
            </FormField>
            <FormField label={t("admin.plans.currency")}>
              <Input value={form.currency} maxLength={3} required pattern="[A-Za-z]{3}" onChange={set("currency")} />
            </FormField>
            <FormField label={t("admin.plans.market")}>
              <Input value={form.market} maxLength={2} required pattern="[A-Za-z]{2}" onChange={set("market")} />
            </FormField>
            <Button type="submit" loading={busy === "price"}>
              {t("admin.plans.addPrice")}
            </Button>
          </div>
          <Checkbox label={t("admin.billing.placeholderLabel")} hint={t("admin.billing.placeholderHint")} checked={form.is_placeholder} onChange={(e) => setForm({ ...form, is_placeholder: e.target.checked })} />
        </form>
      )}
      <p className="text-sm text-muted">{t("admin.plans.priceNote")}</p>
    </div>
  );
}

function CreatePlan({ audience, onCreated }: { audience: string; onCreated: () => void }) {
  const { t } = useI18n();
  const { run, busy } = useMutation();
  const [form, setForm] = useState({ code: "", name_en: "", is_free: false });
  async function create(e: FormEvent) {
    e.preventDefault();
    if (await run("create", `${A}/plans`, "POST", { ...form, audience, is_active: false })) {
      setForm({ code: "", name_en: "", is_free: false });
      onCreated();
    }
  }
  return (
    <form onSubmit={create} className="space-y-3">
      <div className="grid gap-4 sm:grid-cols-3 sm:items-end">
        <FormField label={t("admin.billing.code")} hint={t("admin.billing.codeHint")}>
          <Input value={form.code} required maxLength={40} pattern="[a-z0-9_\-]+" onChange={(e) => setForm({ ...form, code: e.target.value })} />
        </FormField>
        <FormField label={t("admin.plans.nameEn")}>
          <Input value={form.name_en} required maxLength={80} onChange={(e) => setForm({ ...form, name_en: e.target.value })} />
        </FormField>
        <Button type="submit" loading={busy === "create"}>
          {t("admin.billing.createPlan")}
        </Button>
      </div>
      <Checkbox label={t("admin.billing.freePlan")} checked={form.is_free} onChange={(e) => setForm({ ...form, is_free: e.target.checked })} />
    </form>
  );
}

export function PlansPage() {
  const { t, locale } = useI18n();
  const [audience, setAudience] = useState("individual");
  const [archived, setArchived] = useState(false);
  const query = useApiQuery<BillingPlan[]>(`${A}/plans?audience=${audience}${archived ? "&archived=true" : ""}`);
  const { run, busy } = useMutation();
  const [archiving, setArchiving] = useState<BillingPlan | null>(null);
  return (
    <RequireArea area="plans">
      <PageTitle intro={t("admin.billing.plansIntro")}>{t("admin.nav_plans")}</PageTitle>
      <Alert tone="warning" title={t("admin.plans.pendingTitle")}>
        {t("admin.billing.pricesPending")}
      </Alert>
      <div className="mt-6 flex flex-wrap items-end gap-4">
        <FormField label={t("admin.billing.audience")}>
          <Select value={audience} onChange={(e) => setAudience(e.target.value)}>
            <option value="individual">{t("admin.billing.audience_individual")}</option>
            <option value="broker">{t("admin.billing.audience_broker")}</option>
          </Select>
        </FormField>
        <Checkbox label={t("admin.billing.showArchived")} checked={archived} onChange={(e) => setArchived(e.target.checked)} />
      </div>
      <div className="mt-6 space-y-6">
        <Card title={t("admin.billing.newPlan")}>
          <CreatePlan audience={audience} onCreated={query.reload} />
        </Card>
        <QueryView query={query} empty={(rows) => rows.length === 0}>
          {(plans) => (
            <>
              {plans.map((plan) => (
                <Card
                  key={`${plan.id}-${plan.is_active}-${plan.prices.length}-${plan.is_archived}`}
                  title={`${planName(plan, locale)} (${plan.code})`}
                  actions={
                    <span className="flex flex-wrap items-center gap-2">
                      {plan.is_archived ? <Badge>{t("admin.billing.archived")}</Badge> : plan.is_active ? <Badge tone="success">{t("admin.plans.active")}</Badge> : <Badge>{t("admin.plans.inactive")}</Badge>}
                      {!plan.is_archived && (
                        <Button variant="ghost" onClick={() => setArchiving(plan)}>
                          {t("admin.billing.archive")}
                        </Button>
                      )}
                    </span>
                  }
                >
                  {plan.is_archived ? (
                    <p className="text-muted">{t("admin.billing.archivedBody")}</p>
                  ) : (
                    <div className="space-y-6">
                      <PlanEditor plan={plan} onSaved={query.reload} />
                      {!plan.is_free && (
                        <section aria-label={t("admin.plans.prices")} className="border-t border-line pt-4">
                          <h3 className="mb-3 font-semibold">{t("admin.plans.prices")}</h3>
                          <PriceEditor plan={plan} onSaved={query.reload} />
                        </section>
                      )}
                    </div>
                  )}
                </Card>
              ))}
            </>
          )}
        </QueryView>
      </div>
      <Modal
        open={archiving !== null}
        title={t("admin.billing.archiveTitle")}
        onClose={() => setArchiving(null)}
        footer={
          <Button
            variant="danger"
            loading={busy === "archive"}
            onClick={async () => {
              if (archiving && (await run("archive", `${A}/plans/${archiving.id}/archive`, "POST"))) {
                setArchiving(null);
                query.reload();
              }
            }}
          >
            {t("admin.billing.archive")}
          </Button>
        }
      >
        <p>{t("admin.billing.archiveBody")}</p>
      </Modal>
    </RequireArea>
  );
}

// ------------------------------------------------------------------ subscriptions

interface AdminSubscriptionRow extends BillingSubscription {
  user: { id: string; full_name: string; roles: string[] };
  audience: string;
  created_at: string;
}

const SUB_STATUSES = ["active", "past_due", "scheduled", "cancelled", "expired", "failed", "refunded"];

export function SubscriptionsPage() {
  const { t, locale } = useI18n();
  const [filters, setFilters] = useState({ status: "", audience: "", source: "", q: "" });
  const [applied, setApplied] = useState(filters);
  const qs = new URLSearchParams(Object.entries(applied).filter(([, v]) => v) as [string, string][]).toString();
  const { query, pager } = usePaged<AdminSubscriptionRow>(`${A}/subscriptions${qs ? `?${qs}` : ""}`);
  return (
    <RequireArea area="subscriptions">
      <PageTitle intro={t("admin.billing.subsIntro")}>{t("admin.nav_subscriptions")}</PageTitle>
      <form
        className="mb-6 grid gap-4 sm:grid-cols-5 sm:items-end"
        onSubmit={(e) => {
          e.preventDefault();
          setApplied(filters);
        }}
      >
        <FormField label={t("admin.billing.search")}>
          <Input value={filters.q} maxLength={100} onChange={(e) => setFilters({ ...filters, q: e.target.value })} />
        </FormField>
        <FormField label={t("billing.statusLabel")}>
          <Select value={filters.status} onChange={(e) => setFilters({ ...filters, status: e.target.value })}>
            <option value="">{t("admin.billing.any")}</option>
            {SUB_STATUSES.map((s) => (
              <option key={s} value={s}>
                {t(`billing.status.${s}`)}
              </option>
            ))}
          </Select>
        </FormField>
        <FormField label={t("admin.billing.audience")}>
          <Select value={filters.audience} onChange={(e) => setFilters({ ...filters, audience: e.target.value })}>
            <option value="">{t("admin.billing.any")}</option>
            <option value="individual">{t("admin.billing.audience_individual")}</option>
            <option value="broker">{t("admin.billing.audience_broker")}</option>
          </Select>
        </FormField>
        <FormField label={t("admin.billing.source")}>
          <Select value={filters.source} onChange={(e) => setFilters({ ...filters, source: e.target.value })}>
            <option value="">{t("admin.billing.any")}</option>
            <option value="payment">{t("admin.billing.source_payment")}</option>
            <option value="admin_grant">{t("admin.billing.source_admin_grant")}</option>
          </Select>
        </FormField>
        <Button type="submit">{t("admin.billing.filter")}</Button>
      </form>
      <QueryView query={query}>
        {(rows) => (
          <>
            <DataTable<AdminSubscriptionRow>
              caption={t("admin.nav_subscriptions")}
              rows={rows}
              rowKey={(r) => r.id}
              columns={[
                { key: "member", header: t("admin.billing.member"), cell: (r) => <Link href={localePath(locale, `/subscriptions/${r.user.id}`)}>{r.user.full_name}</Link> },
                { key: "plan", header: t("billing.plan"), cell: (r) => planName(r.plan, locale) },
                { key: "status", header: t("billing.statusLabel"), cell: (r) => <BillingStatusBadge status={r.status} /> },
                { key: "source", header: t("admin.billing.source"), cell: (r) => t(`admin.billing.source_${r.source}`) },
                { key: "end", header: t("billing.paidUntil"), cell: (r) => fmtDate(r.current_period_end ?? r.scheduled_for, locale) },
              ]}
            />
            {pager}
          </>
        )}
      </QueryView>
    </RequireArea>
  );
}

interface AdminOrderRow {
  id: string;
  user: { id: string; full_name: string };
  plan: { code: string; name_en: string; audience: string };
  kind: string;
  status: string;
  amount: string;
  subtotal: string;
  tax_amount: string;
  currency: string;
  refunded_amount: string;
  provider: string;
  provider_order_id: string | null;
  failure_code: string;
  review_reason: string;
  subscription_status: string;
  invoice_number: string | null;
  created_at: string;
  expires_at: string | null;
  paid_at: string | null;
}

interface MemberBilling {
  user: { id: string; full_name: string; roles: string[] };
  audience: string;
  plan: BillingPlan | null;
  subscription: BillingSubscription | null;
  scheduled: BillingSubscription | null;
  entitlements: Entitlement[];
  subscriptions: BillingSubscription[];
  orders: AdminOrderRow[];
}

function AdjustForm({ member, onDone }: { member: MemberBilling; onDone: () => void }) {
  const { t, locale } = useI18n();
  const { run, busy } = useMutation();
  const plans = useApiQuery<BillingPlan[]>(`${A}/plans?audience=${member.audience}`);
  const [form, setForm] = useState({ action: "extend", days: "7", plan_id: "", months: "1", reason: "" });
  const needsPlan = form.action === "grant";
  async function submit(e: FormEvent) {
    e.preventDefault();
    const body: Record<string, unknown> = { action: form.action, reason: form.reason };
    if (form.action === "extend") body.days = Number(form.days);
    if (needsPlan) Object.assign(body, { plan_id: form.plan_id, months: Number(form.months) });
    if (await run("adjust", `${A}/billing/members/${member.user.id}/adjust`, "POST", body)) {
      setForm({ ...form, reason: "" });
      onDone();
    }
  }
  return (
    <form onSubmit={submit} className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-3">
        <FormField label={t("admin.billing.action")}>
          <Select value={form.action} onChange={(e) => setForm({ ...form, action: e.target.value })}>
            {["extend", "grant", "end_now", "cancel_at_period_end", "resume"].map((a) => (
              <option key={a} value={a}>
                {t(`admin.billing.action_${a}`)}
              </option>
            ))}
          </Select>
        </FormField>
        {form.action === "extend" && (
          <FormField label={t("admin.billing.days")}>
            <Input type="number" min={1} max={365} required value={form.days} onChange={(e) => setForm({ ...form, days: e.target.value })} />
          </FormField>
        )}
        {needsPlan && (
          <>
            <FormField label={t("billing.plan")}>
              <Select required value={form.plan_id} onChange={(e) => setForm({ ...form, plan_id: e.target.value })}>
                <option value="">—</option>
                {(plans.data ?? [])
                  .filter((p) => !p.is_free)
                  .map((p) => (
                    <option key={p.id} value={p.id}>
                      {planName(p, locale)}
                    </option>
                  ))}
              </Select>
            </FormField>
            <FormField label={t("admin.billing.months")}>
              <Input type="number" min={1} max={36} required value={form.months} onChange={(e) => setForm({ ...form, months: e.target.value })} />
            </FormField>
          </>
        )}
      </div>
      <FormField label={t("admin.billing.reason")} hint={t("admin.billing.reasonHint")}>
        <Textarea required minLength={10} maxLength={500} rows={2} value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })} />
      </FormField>
      <p className="text-sm text-muted">{t("admin.billing.adjustNote")}</p>
      <Button type="submit" loading={busy === "adjust"}>
        {t("admin.billing.apply")}
      </Button>
    </form>
  );
}

export function MemberBillingPage({ userId }: { userId: string }) {
  const { t, locale } = useI18n();
  const can = useCan();
  const query = useApiQuery<MemberBilling>(`${A}/billing/members/${userId}`);
  return (
    <RequireArea area="subscriptions">
      <Link href={localePath(locale, `/subscriptions`)} className="text-sm">
        ← {t("admin.nav_subscriptions")}
      </Link>
      <QueryView query={query}>
        {(m) => (
          <div className="mt-4 space-y-6">
            <PageTitle intro={t(`admin.billing.audience_${m.audience}`)}>{m.user.full_name}</PageTitle>
            <Card title={t("billing.current")}>
              <p className="font-medium">
                {planName(m.plan, locale)} {m.subscription && <BillingStatusBadge status={m.subscription.status} />}
              </p>
              {m.subscription && (
                <p className="text-sm text-muted">
                  {t("billing.paidUntil")}: {fmtDate(m.subscription.current_period_end, locale)}
                  {m.subscription.cancel_at_period_end && ` · ${t("billing.cancelledNote")}`}
                </p>
              )}
              {m.scheduled && <p className="text-sm">{t("billing.scheduled.body", { plan: planName(m.scheduled.plan, locale), date: fmtDate(m.scheduled.scheduled_for, locale) })}</p>}
            </Card>
            <EntitlementsCard rows={m.entitlements} planLabel={planName(m.plan, locale)} />
            {can("subscriptionAdjust") && (
              <Card title={t("admin.billing.adjustTitle")}>
                <AdjustForm member={m} onDone={query.reload} />
              </Card>
            )}
            <Card title={t("admin.billing.history")}>
              <DataTable<BillingSubscription>
                caption={t("admin.billing.history")}
                rows={m.subscriptions}
                rowKey={(s) => s.id}
                columns={[
                  { key: "plan", header: t("billing.plan"), cell: (s) => planName(s.plan, locale) },
                  { key: "status", header: t("billing.statusLabel"), cell: (s) => <BillingStatusBadge status={s.status} /> },
                  { key: "source", header: t("admin.billing.source"), cell: (s) => t(`admin.billing.source_${s.source}`) },
                  { key: "start", header: t("admin.billing.started"), cell: (s) => fmtDate(s.started_at ?? s.scheduled_for, locale) },
                  { key: "end", header: t("billing.paidUntil"), cell: (s) => fmtDate(s.current_period_end, locale) },
                  { key: "reason", header: t("admin.billing.endReason"), cell: (s) => s.end_reason || "—" },
                ]}
              />
            </Card>
            {can("payments") && (
              <Card title={t("admin.nav_payments")}>
                <OrdersTable rows={m.orders} />
              </Card>
            )}
          </div>
        )}
      </QueryView>
    </RequireArea>
  );
}

// ------------------------------------------------------------------ payments

function OrdersTable({ rows }: { rows: AdminOrderRow[] }) {
  const { t, locale } = useI18n();
  return (
    <DataTable<AdminOrderRow>
      caption={t("admin.nav_payments")}
      rows={rows}
      rowKey={(r) => r.id}
      columns={[
        { key: "date", header: t("billing.col.date"), cell: (r) => <Link href={localePath(locale, `/payments/${r.id}`)}>{fmtDate(r.created_at, locale)}</Link> },
        { key: "member", header: t("admin.billing.member"), cell: (r) => r.user.full_name },
        { key: "plan", header: t("billing.plan"), cell: (r) => `${r.plan.name_en} · ${t(`admin.billing.kind_${r.kind}`)}` },
        { key: "amount", header: t("billing.col.amount"), cell: (r) => formatMoney(r.amount, r.currency, locale) },
        {
          key: "status",
          header: t("billing.statusLabel"),
          cell: (r) => (
            <span className="flex flex-wrap gap-1">
              <BillingStatusBadge status={r.status} />
              {r.review_reason && <Badge tone="warning">{t(`admin.billing.review_${r.review_reason.startsWith("paid_after") ? "paid_after_close" : r.review_reason}`)}</Badge>}
            </span>
          ),
        },
        { key: "invoice", header: t("billing.invoice.number"), cell: (r) => r.invoice_number ?? "—" },
      ]}
    />
  );
}

const ORDER_STATUSES = ["attention", "pending", "paid", "failed", "review", "cancelled", "expired", "partially_refunded", "refunded"];

export function PaymentsPage() {
  const { t } = useI18n();
  const [filters, setFilters] = useState({ status: "", audience: "", q: "" });
  const [applied, setApplied] = useState(filters);
  const qs = new URLSearchParams(Object.entries(applied).filter(([, v]) => v) as [string, string][]).toString();
  const { query, pager } = usePaged<AdminOrderRow>(`${A}/payments${qs ? `?${qs}` : ""}`);
  return (
    <RequireArea area="payments">
      <PageTitle intro={t("admin.billing.paymentsIntro")}>{t("admin.nav_payments")}</PageTitle>
      <form
        className="mb-6 grid gap-4 sm:grid-cols-4 sm:items-end"
        onSubmit={(e) => {
          e.preventDefault();
          setApplied(filters);
        }}
      >
        <FormField label={t("admin.billing.searchPayments")}>
          <Input value={filters.q} maxLength={100} onChange={(e) => setFilters({ ...filters, q: e.target.value })} />
        </FormField>
        <FormField label={t("billing.statusLabel")}>
          <Select value={filters.status} onChange={(e) => setFilters({ ...filters, status: e.target.value })}>
            <option value="">{t("admin.billing.any")}</option>
            {ORDER_STATUSES.map((s) => (
              <option key={s} value={s}>
                {s === "attention" ? t("admin.billing.attention") : t(`billing.status.${s}`)}
              </option>
            ))}
          </Select>
        </FormField>
        <FormField label={t("admin.billing.audience")}>
          <Select value={filters.audience} onChange={(e) => setFilters({ ...filters, audience: e.target.value })}>
            <option value="">{t("admin.billing.any")}</option>
            <option value="individual">{t("admin.billing.audience_individual")}</option>
            <option value="broker">{t("admin.billing.audience_broker")}</option>
          </Select>
        </FormField>
        <Button type="submit">{t("admin.billing.filter")}</Button>
      </form>
      <QueryView query={query}>
        {(rows) => (
          <>
            <OrdersTable rows={rows} />
            {pager}
          </>
        )}
      </QueryView>
    </RequireArea>
  );
}

interface RefundRow {
  id: string;
  amount: string;
  currency: string;
  status: string;
  reason_code: string;
  reason_text: string;
  requested_by: string;
  created_at: string;
  processed_at: string | null;
  failure_code: string;
}

interface OrderDetail extends AdminOrderRow {
  events: { event_type: string; outcome: string; received_at: string }[];
  refunds: RefundRow[];
  refundable: string;
}

const REFUND_REASONS = ["duplicate_payment", "service_issue", "goodwill", "paid_after_close", "amount_mismatch", "other"];

function RefundForm({ order, onDone }: { order: OrderDetail; onDone: (o: OrderDetail) => void }) {
  const { t, locale } = useI18n();
  const toast = useToast();
  const errorMessage = useErrorMessage();
  const [form, setForm] = useState({ amount: order.refundable, reason_code: "service_issue", reason_text: "", mfa_code: "" });
  const [busy, setBusy] = useState(false);
  const key = useRef(newKey());
  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      const r = await api<OrderDetail>(`${A}/payments/${order.id}/refund`, { method: "POST", body: form, locale, idempotencyKey: key.current });
      toast(r.message);
      key.current = newKey();
      onDone(r.data);
    } catch (error) {
      toast(errorMessage(error), "danger");
    } finally {
      setBusy(false);
      setForm((f) => ({ ...f, mfa_code: "" }));
    }
  }
  return (
    <form onSubmit={submit} className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-3">
        <FormField label={t("admin.billing.refundAmount")} hint={t("admin.billing.refundable", { amount: formatMoney(order.refundable, order.currency, locale) })}>
          <Input type="number" min={0.01} max={Number(order.refundable)} step="0.01" required value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} />
        </FormField>
        <FormField label={t("admin.billing.refundReason")}>
          <Select value={form.reason_code} onChange={(e) => setForm({ ...form, reason_code: e.target.value })}>
            {REFUND_REASONS.map((r) => (
              <option key={r} value={r}>
                {t(`admin.billing.refundReason_${r}`)}
              </option>
            ))}
          </Select>
        </FormField>
        <FormField label={t("admin.billing.mfaCode")} hint={t("admin.billing.mfaHint")}>
          <Input inputMode="numeric" autoComplete="one-time-code" pattern="\d{6}" maxLength={6} required value={form.mfa_code} onChange={(e) => setForm({ ...form, mfa_code: e.target.value })} />
        </FormField>
      </div>
      <FormField label={t("admin.billing.explanation")} hint={t("admin.billing.reasonHint")}>
        <Textarea required minLength={10} maxLength={500} rows={2} value={form.reason_text} onChange={(e) => setForm({ ...form, reason_text: e.target.value })} />
      </FormField>
      <Alert tone="info">{t("admin.billing.refundNote")}</Alert>
      <Button type="submit" variant="danger" loading={busy}>
        {t("admin.billing.refund")}
      </Button>
    </form>
  );
}

export function PaymentDetailPage({ id }: { id: string }) {
  const { t, locale } = useI18n();
  const can = useCan();
  const query = useApiQuery<OrderDetail>(`${A}/payments/${id}`);
  return (
    <RequireArea area="payments">
      <Link href={localePath(locale, `/payments`)} className="text-sm">
        ← {t("admin.nav_payments")}
      </Link>
      <QueryView query={query}>
        {(o) => (
          <div className="mt-4 space-y-6">
            <PageTitle actions={<BillingStatusBadge status={o.status} />}>{t("admin.billing.orderTitle", { amount: formatMoney(o.amount, o.currency, locale) })}</PageTitle>
            <Card>
              <dl className="grid gap-2 text-sm sm:grid-cols-2">
                <dt className="text-muted">{t("admin.billing.member")}</dt>
                <dd>{can("subscriptions") ? <Link href={localePath(locale, `/subscriptions/${o.user.id}`)}>{o.user.full_name}</Link> : o.user.full_name}</dd>
                <dt className="text-muted">{t("billing.plan")}</dt>
                <dd>
                  {o.plan.name_en} · {t(`admin.billing.kind_${o.kind}`)}
                </dd>
                <dt className="text-muted">{t("billing.invoice.subtotal")}</dt>
                <dd>{formatMoney(o.subtotal, o.currency, locale)}</dd>
                <dt className="text-muted">{t("billing.tax")}</dt>
                <dd>{formatMoney(o.tax_amount, o.currency, locale)}</dd>
                <dt className="text-muted">{t("billing.invoice.refunded")}</dt>
                <dd>{formatMoney(o.refunded_amount, o.currency, locale)}</dd>
                <dt className="text-muted">{t("admin.billing.provider")}</dt>
                <dd className="break-all">
                  {o.provider} · {o.provider_order_id ?? "—"}
                </dd>
                <dt className="text-muted">{t("billing.invoice.number")}</dt>
                <dd>{o.invoice_number ?? "—"}</dd>
                <dt className="text-muted">{t("admin.billing.created")}</dt>
                <dd>{fmtDate(o.created_at, locale)}</dd>
                <dt className="text-muted">{t("admin.billing.paidAt")}</dt>
                <dd>{fmtDate(o.paid_at, locale)}</dd>
                {o.failure_code && (
                  <>
                    <dt className="text-muted">{t("admin.billing.failure")}</dt>
                    <dd>{o.failure_code}</dd>
                  </>
                )}
              </dl>
              {o.review_reason && (
                <Alert tone="warning" title={t("admin.billing.reviewTitle")}>
                  {t(`admin.billing.review_${o.review_reason.startsWith("paid_after") ? "paid_after_close" : o.review_reason}`)}
                </Alert>
              )}
            </Card>
            <Card title={t("admin.billing.events")}>
              <DataTable
                caption={t("admin.billing.events")}
                rows={o.events}
                rowKey={(e) => `${e.event_type}-${e.received_at}`}
                columns={[
                  { key: "type", header: t("admin.billing.eventType"), cell: (e) => e.event_type },
                  { key: "outcome", header: t("admin.billing.outcome"), cell: (e) => e.outcome },
                  { key: "at", header: t("billing.col.date"), cell: (e) => new Date(e.received_at).toLocaleString(locale === "ml" ? "ml-IN" : "en-IN") },
                ]}
              />
            </Card>
            <Card title={t("admin.billing.refunds")}>
              <div className="space-y-4">
                <DataTable<RefundRow>
                  caption={t("admin.billing.refunds")}
                  rows={o.refunds}
                  rowKey={(r) => r.id}
                  columns={[
                    { key: "amount", header: t("billing.col.amount"), cell: (r) => formatMoney(r.amount, r.currency, locale) },
                    { key: "status", header: t("billing.statusLabel"), cell: (r) => <BillingStatusBadge status={r.status} /> },
                    { key: "reason", header: t("admin.billing.refundReason"), cell: (r) => `${t(`admin.billing.refundReason_${r.reason_code}`)} — ${r.reason_text}` },
                    { key: "by", header: t("admin.billing.requestedBy"), cell: (r) => r.requested_by },
                    { key: "at", header: t("billing.col.date"), cell: (r) => fmtDate(r.created_at, locale) },
                  ]}
                />
                {can("refunds") && Number(o.refundable) > 0 && !o.refunds.some((r) => r.status === "processing") && <RefundForm order={o} onDone={query.setData} />}
                {o.refunds.some((r) => r.status === "processing") && <Alert tone="info">{t("admin.billing.refundProcessing")}</Alert>}
              </div>
            </Card>
          </div>
        )}
      </QueryView>
    </RequireArea>
  );
}

export type { BillingOrder };
