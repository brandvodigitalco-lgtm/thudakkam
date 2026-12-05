"use client";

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
  StatCard,
  Textarea,
  useApiQuery,
  useI18n,
} from "@thudakkam/shared/components";
import { QueryView, fmtDate, useMutation, usePaged } from "@thudakkam/shared/profile";
import Link from "next/link";
import { type FormEvent, useEffect, useMemo, useState } from "react";

import { can } from "./access";
import { PageTitle, RequireArea, useAdmin } from "./admin-shell";

/* Admin broker management. Reviewers see business details, plan and usage counts only —
 * never candidate profiles, contact details or messages. Every decision is audited by the
 * backend, which also re-checks each role. */

type BrokerStatus = "pending" | "approved" | "rejected" | "suspended" | "deactivated";

interface AdminBroker {
  id: string;
  user_id: string;
  full_name: string;
  business_name: string;
  service_areas: string[];
  languages: { id: string; name_en: string; name_ml: string }[];
  office_address: string;
  about: string;
  phone: string;
  email: string;
  phone_verified: boolean;
  status: BrokerStatus;
  account_status: string;
  submitted_at: string | null;
  decided_at: string | null;
  decision_reason: string;
  created_at: string;
}

interface Price {
  id: string;
  period_months: number;
  amount: string;
  currency: string;
  market: string;
  is_active: boolean;
}

interface Plan {
  id: string;
  code: string;
  name_en: string;
  name_ml: string;
  description_en: string;
  description_ml: string;
  is_free: boolean;
  is_active: boolean;
  sort_order?: number;
  max_clients: number | null;
  daily_profile_views: number | null;
  monthly_suggestions: number | null;
  prices: Price[];
}

interface Sub {
  id: string;
  plan_code: string;
  status: string;
  started_at: string | null;
  current_period_end: string | null;
  cancel_at_period_end: boolean;
  price: Price | null;
  end_reason: string;
}

interface BrokerDetail extends AdminBroker {
  plan: Plan | null;
  subscription: Sub | null;
  subscriptions: Sub[];
  usage: { active_clients: number; pending_invitations: number; profile_views_today: number; suggestions_this_month: number };
  clients_by_status: Record<string, number>;
  open_reports: number;
}

interface Report {
  id: string;
  reason: string;
  details: string;
  status: "open" | "reviewing" | "actioned" | "dismissed";
  admin_note: string;
  broker: { id: string; full_name: string };
  reporter: { id: string; full_name: string };
  created_at: string;
  resolved_at: string | null;
}

const STATUS_TONE: Record<BrokerStatus, "warning" | "success" | "danger" | "neutral"> = {
  pending: "warning",
  approved: "success",
  rejected: "danger",
  suspended: "danger",
  deactivated: "neutral",
};

/** Mirrors brokers.services.ADMIN_TRANSITIONS: allowed source states and whether a reason is required. */
const ACTIONS: { action: "approve" | "reject" | "suspend" | "reinstate" | "deactivate"; from: BrokerStatus[]; reason: boolean }[] = [
  { action: "approve", from: ["pending"], reason: false },
  { action: "reject", from: ["pending"], reason: true },
  { action: "suspend", from: ["approved"], reason: true },
  { action: "reinstate", from: ["suspended"], reason: false },
  { action: "deactivate", from: ["pending", "approved", "rejected", "suspended"], reason: true },
];

const limit = (v: number | null, t: (k: string) => string) => (v === null ? t("broker.plan.unlimited") : String(v));

function BrokerBadge({ status }: { status: BrokerStatus }) {
  const { t } = useI18n();
  return <Badge tone={STATUS_TONE[status]}>{t(`broker.status.${status}`)}</Badge>;
}

// ------------------------------------------------------------------ list / review queue

export function BrokersListPage() {
  const { t, locale } = useI18n();
  const admin = useAdmin();
  const [search, setSearch] = useState("");
  const [debounced, setDebounced] = useState("");
  const [status, setStatus] = useState("pending");
  const [submitted, setSubmitted] = useState(true);
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(search.trim()), 300);
    return () => clearTimeout(timer);
  }, [search]);
  const path = useMemo(() => {
    const q = new URLSearchParams();
    if (status) q.set("status", status);
    if (submitted) q.set("submitted", "1");
    if (debounced) q.set("search", debounced);
    return `/api/backend/admin/brokers?${q}`;
  }, [status, submitted, debounced]);
  const { query, pager } = usePaged<AdminBroker>(path);
  return (
    <RequireArea area="brokers">
      <PageTitle intro={t("admin.brokers.intro")}>{t("admin.nav_brokers")}</PageTitle>
      {can(admin.roles, "brokerReports") && (
        <p className="mb-4">
          <Link href={`/${locale}/brokers/reports`}>{t("admin.brokers.reportsLink")}</Link>
        </p>
      )}
      <div className="mb-4 grid gap-4 md:grid-cols-[2fr_1fr_1fr] md:items-end">
        <FormField label={t("common.search")}>
          <Input type="search" placeholder={t("admin.brokers.searchHint")} value={search} onChange={(e) => setSearch(e.target.value)} />
        </FormField>
        <FormField label={t("admin.filterStatus")}>
          <Select value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="">{t("common.all")}</option>
            {(["pending", "approved", "rejected", "suspended", "deactivated"] as const).map((s) => (
              <option key={s} value={s}>
                {t(`broker.status.${s}`)}
              </option>
            ))}
          </Select>
        </FormField>
        <Checkbox label={t("admin.brokers.submittedOnly")} checked={submitted} onChange={(e) => setSubmitted(e.target.checked)} />
      </div>
      <QueryView query={query} empty={(rows) => rows.length === 0}>
        {(rows) => (
          <div className="space-y-4">
            <DataTable
              caption={t("admin.nav_brokers")}
              rows={rows}
              rowKey={(b) => b.id}
              columns={[
                {
                  key: "name",
                  header: t("auth.fullName"),
                  cell: (b) => (
                    <Link href={`/${locale}/brokers/${b.id}`} className="font-medium">
                      {b.full_name}
                    </Link>
                  ),
                },
                { key: "business", header: t("broker.field.businessName"), cell: (b) => b.business_name || "—" },
                { key: "areas", header: t("broker.field.serviceAreas"), cell: (b) => b.service_areas.join(", ") || "—" },
                { key: "status", header: t("common.status"), cell: (b) => <BrokerBadge status={b.status} /> },
                { key: "submitted", header: t("admin.brokers.submitted"), cell: (b) => fmtDate(b.submitted_at, locale) },
              ]}
            />
            {pager}
          </div>
        )}
      </QueryView>
    </RequireArea>
  );
}

// ------------------------------------------------------------------ detail

function DecisionPanel({ broker, onDone }: { broker: AdminBroker; onDone: () => void }) {
  const { t } = useI18n();
  const { run, busy } = useMutation();
  const [action, setAction] = useState<(typeof ACTIONS)[number] | null>(null);
  const [reason, setReason] = useState("");
  const available = ACTIONS.filter((a) => a.from.includes(broker.status) && (a.action !== "approve" || broker.submitted_at));
  if (available.length === 0) return null;
  return (
    <Card title={t("admin.brokers.decision")}>
      {broker.status === "pending" && !broker.submitted_at && <Alert tone="info">{t("admin.brokers.notSubmitted")}</Alert>}
      <div className="mt-2 flex flex-wrap gap-2">
        {available.map((a) => (
          <Button
            key={a.action}
            variant={a.action === "approve" || a.action === "reinstate" ? "primary" : a.action === "deactivate" ? "danger" : "secondary"}
            onClick={() => {
              setReason("");
              setAction(a);
            }}
          >
            {t(`admin.brokers.action.${a.action}`)}
          </Button>
        ))}
      </div>
      <Modal
        open={!!action}
        title={action ? t(`admin.brokers.action.${action.action}`) : ""}
        onClose={() => setAction(null)}
        footer={
          <Button
            variant={action?.action === "deactivate" ? "danger" : "primary"}
            disabled={!!action?.reason && !reason.trim()}
            loading={busy === "decide"}
            onClick={async () => {
              if (action && (await run("decide", `/api/backend/admin/brokers/${broker.id}/decision`, "POST", { action: action.action, reason }))) {
                setAction(null);
                onDone();
              }
            }}
          >
            {t("common.confirm")}
          </Button>
        }
      >
        {action && <p className="text-muted">{t(`admin.brokers.explain.${action.action}`)}</p>}
        <FormField label={t("admin.brokers.reason")} hint={action?.reason ? t("admin.brokers.reasonRequired") : t("admin.brokers.reasonShown")} optionalLabel={action?.reason ? undefined : t("common.optional")}>
          <Textarea value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} className="min-h-20" />
        </FormField>
      </Modal>
    </Card>
  );
}

interface ActivityItem {
  id: string;
  action: string;
  profile_code?: string;
  details?: Record<string, unknown>;
  created_at?: string;
  actor_role?: string;
  reason_text?: string;
  occurred_at?: string;
}

function ActivityPanel({ brokerId }: { brokerId: string }) {
  const { t, locale } = useI18n();
  const [kind, setKind] = useState<"activity" | "audit">("activity");
  const { query, pager } = usePaged<ActivityItem>(`/api/backend/admin/brokers/${brokerId}/activity?kind=${kind}`);
  return (
    <Card
      title={t("admin.brokers.activity")}
      actions={
        <Select aria-label={t("admin.brokers.activityKind")} value={kind} onChange={(e) => setKind(e.target.value as "activity" | "audit")}>
          <option value="activity">{t("admin.brokers.kindActivity")}</option>
          <option value="audit">{t("admin.brokers.kindAudit")}</option>
        </Select>
      }
    >
      <QueryView query={query} empty={(rows) => rows.length === 0}>
        {(rows) => (
          <ol className="space-y-2 text-sm">
            {rows.map((a) => (
              <li key={a.id} className="flex flex-wrap justify-between gap-2 border-b border-line pb-2">
                <span>
                  <code className="text-xs">{a.action}</code>
                  {a.profile_code && ` · ${a.profile_code}`}
                  {a.reason_text && ` · ${a.reason_text}`}
                </span>
                <span className="text-muted">{fmtDate(a.created_at ?? a.occurred_at, locale)}</span>
              </li>
            ))}
          </ol>
        )}
      </QueryView>
      <div className="mt-3">{pager}</div>
    </Card>
  );
}

export function BrokerDetailPage({ id }: { id: string }) {
  const { t, locale } = useI18n();
  const admin = useAdmin();
  const query = useApiQuery<BrokerDetail>(`/api/backend/admin/brokers/${id}`);
  const name = (p: Plan) => (locale === "ml" && p.name_ml ? p.name_ml : p.name_en);
  return (
    <RequireArea area="brokers">
      <p className="mb-4">
        <Link href={`/${locale}/brokers`}>← {t("admin.nav_brokers")}</Link>
      </p>
      <QueryView query={query}>
        {(b) => (
          <div className="space-y-6">
            <PageTitle intro={b.business_name || undefined}>{b.full_name}</PageTitle>
            <div className="flex flex-wrap items-center gap-2">
              <BrokerBadge status={b.status} />
              <Badge>{t(`status.${b.account_status}`)}</Badge>
              {b.open_reports > 0 && <Badge tone="danger">{t("admin.brokers.openReports", { count: b.open_reports })}</Badge>}
            </div>
            {b.decision_reason && (
              <Alert tone="info" title={t("admin.brokers.lastDecision", { date: fmtDate(b.decided_at, locale) })}>
                {b.decision_reason}
              </Alert>
            )}
            {can(admin.roles, "brokerActions") && <DecisionPanel broker={b} onDone={query.reload} />}
            <Card title={t("broker.application.business")}>
              <dl className="grid gap-3 sm:grid-cols-2">
                <div>
                  <dt className="text-sm text-muted">{t("account.phone")}</dt>
                  <dd className="tabular-nums">
                    {b.phone} {b.phone_verified && <Badge tone="success">{t("broker.verified")}</Badge>}
                  </dd>
                </div>
                <div>
                  <dt className="text-sm text-muted">{t("auth.email")}</dt>
                  <dd>{b.email}</dd>
                </div>
                <div>
                  <dt className="text-sm text-muted">{t("broker.field.serviceAreas")}</dt>
                  <dd>{b.service_areas.join(", ") || "—"}</dd>
                </div>
                <div>
                  <dt className="text-sm text-muted">{t("broker.field.languages")}</dt>
                  <dd>{b.languages.map((l) => (locale === "ml" ? l.name_ml : l.name_en)).join(", ") || "—"}</dd>
                </div>
                <div className="sm:col-span-2">
                  <dt className="text-sm text-muted">{t("broker.field.officeAddress")}</dt>
                  <dd>{b.office_address || "—"}</dd>
                </div>
                <div className="sm:col-span-2">
                  <dt className="text-sm text-muted">{t("broker.field.about")}</dt>
                  <dd className="whitespace-pre-line">{b.about || "—"}</dd>
                </div>
                <div>
                  <dt className="text-sm text-muted">{t("admin.brokers.submitted")}</dt>
                  <dd>{fmtDate(b.submitted_at, locale)}</dd>
                </div>
                <div>
                  <dt className="text-sm text-muted">{t("common.created")}</dt>
                  <dd>{fmtDate(b.created_at, locale)}</dd>
                </div>
              </dl>
              <p className="mt-3 text-sm text-muted">{t("admin.brokers.documentsPending")}</p>
            </Card>
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <StatCard label={t("broker.overview.clients")} value={b.usage.active_clients} />
              <StatCard label={t("broker.overview.pendingInvitations")} value={b.usage.pending_invitations} />
              <StatCard label={t("broker.plan.viewsToday")} value={b.usage.profile_views_today} />
              <StatCard label={t("broker.plan.suggestionsMonth")} value={b.usage.suggestions_this_month} />
            </div>
            <Card title={t("admin.brokers.clientsByStatus")}>
              <p>
                {Object.entries(b.clients_by_status).length === 0
                  ? "—"
                  : Object.entries(b.clients_by_status)
                      .map(([s, n]) => `${t(`broker.clientStatus.${s}`)}: ${n}`)
                      .join(" · ")}
              </p>
            </Card>
            <Card title={t("admin.brokers.subscription")}>
              {b.plan && (
                <p className="mb-3">
                  {name(b.plan)} — {t("broker.plan.clients")}: {limit(b.plan.max_clients, t)} · {t("broker.plan.viewsToday")}: {limit(b.plan.daily_profile_views, t)} ·{" "}
                  {t("broker.plan.suggestionsMonth")}: {limit(b.plan.monthly_suggestions, t)}
                </p>
              )}
              {b.subscriptions.length === 0 ? (
                <p className="text-muted">{t("admin.brokers.noSubscriptions")}</p>
              ) : (
                <DataTable
                  caption={t("admin.brokers.subscription")}
                  rows={b.subscriptions}
                  rowKey={(s) => s.id}
                  columns={[
                    { key: "plan", header: t("broker.plan.name"), cell: (s) => s.plan_code },
                    { key: "status", header: t("common.status"), cell: (s) => t(`broker.plan.status.${s.status}`) },
                    { key: "start", header: t("admin.brokers.started"), cell: (s) => fmtDate(s.started_at, locale) },
                    { key: "end", header: t("broker.plan.renewsOn"), cell: (s) => fmtDate(s.current_period_end, locale) },
                  ]}
                />
              )}
            </Card>
            <ActivityPanel brokerId={b.id} />
          </div>
        )}
      </QueryView>
    </RequireArea>
  );
}

// ------------------------------------------------------------------ reports

export function BrokerReportsPage() {
  const { t, locale } = useI18n();
  const [status, setStatus] = useState("open");
  const { query, pager } = usePaged<Report>(`/api/backend/admin/brokers/reports${status ? `?status=${status}` : ""}`);
  const { run, busy } = useMutation();
  const [active, setActive] = useState<Report | null>(null);
  const [next, setNext] = useState("reviewing");
  const [note, setNote] = useState("");
  return (
    <RequireArea area="brokerReports">
      <PageTitle intro={t("admin.brokers.reportsIntro")}>{t("admin.brokers.reportsTitle")}</PageTitle>
      <div className="mb-4 max-w-xs">
        <FormField label={t("admin.filterStatus")}>
          <Select value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="">{t("common.all")}</option>
            {["open", "reviewing", "actioned", "dismissed"].map((s) => (
              <option key={s} value={s}>
                {t(`admin.brokers.reportStatus.${s}`)}
              </option>
            ))}
          </Select>
        </FormField>
      </div>
      <QueryView query={query} empty={(rows) => rows.length === 0}>
        {(rows) => (
          <div className="space-y-4">
            <DataTable
              caption={t("admin.brokers.reportsTitle")}
              rows={rows}
              rowKey={(r) => r.id}
              columns={[
                { key: "broker", header: t("admin.brokers.broker"), cell: (r) => r.broker.full_name },
                { key: "reason", header: t("candidate.brokers.reportReason"), cell: (r) => t(`brokerReport.${r.reason}`) },
                { key: "details", header: t("candidate.brokers.reportDetails"), cell: (r) => <span className="whitespace-pre-line">{r.details || "—"}</span> },
                { key: "status", header: t("common.status"), cell: (r) => t(`admin.brokers.reportStatus.${r.status}`) },
                { key: "created", header: t("common.created"), cell: (r) => fmtDate(r.created_at, locale) },
                {
                  key: "act",
                  header: t("common.actions"),
                  cell: (r) =>
                    r.status === "open" || r.status === "reviewing" ? (
                      <Button
                        variant="secondary"
                        onClick={() => {
                          setNext(r.status === "open" ? "reviewing" : "actioned");
                          setNote(r.admin_note);
                          setActive(r);
                        }}
                      >
                        {t("admin.brokers.updateReport")}
                      </Button>
                    ) : (
                      r.admin_note || null
                    ),
                },
              ]}
            />
            {pager}
          </div>
        )}
      </QueryView>
      <Modal
        open={!!active}
        title={t("admin.brokers.updateReport")}
        onClose={() => setActive(null)}
        footer={
          <Button
            loading={busy === "report"}
            onClick={async () => {
              if (active && (await run("report", `/api/backend/admin/brokers/reports/${active.id}`, "POST", { status: next, note }))) {
                setActive(null);
                query.reload();
              }
            }}
          >
            {t("common.save")}
          </Button>
        }
      >
        <FormField label={t("common.status")}>
          <Select value={next} onChange={(e) => setNext(e.target.value)}>
            {["reviewing", "actioned", "dismissed"].map((s) => (
              <option key={s} value={s}>
                {t(`admin.brokers.reportStatus.${s}`)}
              </option>
            ))}
          </Select>
        </FormField>
        <FormField label={t("admin.brokers.adminNote")} optionalLabel={t("common.optional")}>
          <Textarea value={note} maxLength={1000} onChange={(e) => setNote(e.target.value)} className="min-h-20" />
        </FormField>
      </Modal>
    </RequireArea>
  );
}

// ------------------------------------------------------------------ plans

const numOrNull = (v: string): number | null => (v.trim() === "" ? null : Number(v));
const toField = (v: number | null): string => (v === null ? "" : String(v));

function PlanEditor({ plan, onSaved }: { plan: Plan; onSaved: () => void }) {
  const { t } = useI18n();
  const { run, busy } = useMutation();
  const [form, setForm] = useState({
    name_en: plan.name_en,
    name_ml: plan.name_ml,
    max_clients: toField(plan.max_clients),
    daily_profile_views: toField(plan.daily_profile_views),
    monthly_suggestions: toField(plan.monthly_suggestions),
    is_active: plan.is_active,
  });
  const set = (k: keyof typeof form) => (e: { target: { value: string } }) => setForm({ ...form, [k]: e.target.value });

  async function save(e: FormEvent) {
    e.preventDefault();
    const ok = await run("plan", `/api/backend/admin/plans/${plan.id}`, "PATCH", {
      name_en: form.name_en,
      name_ml: form.name_ml,
      max_clients: numOrNull(form.max_clients),
      daily_profile_views: numOrNull(form.daily_profile_views),
      monthly_suggestions: numOrNull(form.monthly_suggestions),
      is_active: form.is_active,
    });
    if (ok) onSaved();
  }

  return (
    <form onSubmit={save} className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <FormField label={t("admin.plans.nameEn")}>
          <Input value={form.name_en} maxLength={80} required onChange={set("name_en")} />
        </FormField>
        <FormField label={t("admin.plans.nameMl")}>
          <Input value={form.name_ml} maxLength={120} lang="ml" onChange={set("name_ml")} />
        </FormField>
        <FormField label={t("broker.plan.clients")} hint={t("admin.plans.blankUnlimited")}>
          <Input type="number" min={0} value={form.max_clients} onChange={set("max_clients")} />
        </FormField>
        <FormField label={t("broker.plan.viewsToday")} hint={t("admin.plans.blankUnlimited")}>
          <Input type="number" min={0} value={form.daily_profile_views} onChange={set("daily_profile_views")} />
        </FormField>
        <FormField label={t("broker.plan.suggestionsMonth")} hint={t("admin.plans.blankUnlimited")}>
          <Input type="number" min={0} value={form.monthly_suggestions} onChange={set("monthly_suggestions")} />
        </FormField>
      </div>
      <Checkbox
        label={t("admin.plans.active")}
        hint={plan.is_free ? t("admin.plans.freeActiveHint") : t("admin.plans.paidActiveHint")}
        checked={form.is_active}
        onChange={(e) => setForm({ ...form, is_active: e.target.checked })}
      />
      <Button type="submit" loading={busy === "plan"}>
        {t("common.save")}
      </Button>
    </form>
  );
}

function PriceEditor({ plan, onSaved }: { plan: Plan; onSaved: () => void }) {
  const { t, locale } = useI18n();
  const { run, busy } = useMutation();
  const [form, setForm] = useState({ period_months: "1", amount: "", currency: "INR", market: "IN" });
  const set = (k: keyof typeof form) => (e: { target: { value: string } }) => setForm({ ...form, [k]: e.target.value });

  async function add(e: FormEvent) {
    e.preventDefault();
    const ok = await run("price", `/api/backend/admin/plans/${plan.id}/prices`, "POST", {
      period_months: Number(form.period_months),
      amount: form.amount,
      currency: form.currency.toUpperCase(),
      market: form.market.toUpperCase(),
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
        <DataTable
          caption={t("admin.plans.prices")}
          rows={plan.prices}
          rowKey={(p) => p.id}
          columns={[
            { key: "period", header: t("admin.plans.period"), cell: (p) => t("admin.plans.months", { count: p.period_months }) },
            {
              key: "amount",
              header: t("admin.plans.amount"),
              cell: (p) => new Intl.NumberFormat(locale === "ml" ? "ml-IN" : "en-IN", { style: "currency", currency: p.currency }).format(Number(p.amount)),
            },
            { key: "market", header: t("admin.plans.market"), cell: (p) => p.market },
            { key: "active", header: t("common.status"), cell: (p) => (p.is_active ? <Badge tone="success">{t("admin.plans.priceActive")}</Badge> : <Badge>{t("admin.plans.priceInactive")}</Badge>) },
            {
              key: "act",
              header: t("common.actions"),
              cell: (p) =>
                p.is_active ? (
                  <Button variant="ghost" loading={busy === p.id} onClick={async () => (await run(p.id, `/api/backend/admin/plans/${plan.id}/prices/${p.id}/deactivate`, "POST")) && onSaved()}>
                    {t("admin.plans.deactivatePrice")}
                  </Button>
                ) : null,
            },
          ]}
        />
      )}
      <form onSubmit={add} className="grid gap-4 sm:grid-cols-5 sm:items-end">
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
      </form>
      <p className="text-sm text-muted">{t("admin.plans.priceNote")}</p>
    </div>
  );
}

export function PlansPage() {
  const { t, locale } = useI18n();
  const query = useApiQuery<Plan[]>("/api/backend/admin/plans?audience=broker");
  return (
    <RequireArea area="plans">
      <PageTitle intro={t("admin.plans.intro")}>{t("admin.nav_plans")}</PageTitle>
      <Alert tone="warning" title={t("admin.plans.pendingTitle")}>
        {t("admin.plans.pendingBody")}
      </Alert>
      <div className="mt-6 space-y-6">
        <QueryView query={query} empty={(rows) => rows.length === 0}>
          {(plans) => (
            <>
              {plans.map((plan) => (
                <Card
                  key={`${plan.id}-${plan.is_active}-${plan.prices.length}`}
                  title={`${locale === "ml" && plan.name_ml ? plan.name_ml : plan.name_en} (${plan.code})`}
                  actions={plan.is_active ? <Badge tone="success">{t("admin.plans.active")}</Badge> : <Badge>{t("admin.plans.inactive")}</Badge>}
                >
                  <div className="space-y-6">
                    <PlanEditor plan={plan} onSaved={query.reload} />
                    {!plan.is_free && (
                      <section aria-label={t("admin.plans.prices")} className="border-t border-line pt-4">
                        <h3 className="mb-3 font-semibold">{t("admin.plans.prices")}</h3>
                        <PriceEditor plan={plan} onSaved={query.reload} />
                      </section>
                    )}
                  </div>
                </Card>
              ))}
            </>
          )}
        </QueryView>
      </div>
    </RequireArea>
  );
}
