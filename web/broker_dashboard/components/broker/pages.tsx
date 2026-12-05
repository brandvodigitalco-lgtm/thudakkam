"use client";

import {
  Alert,
  Button,
  Card,
  DataTable,
  DetailsCard,
  EmailCard,
  EmptyState,
  FormField,
  Input,
  Modal,
  PasswordCard,
  Select,
  SessionsCard,
  StatCard,
  Textarea,
  api,
  useApiQuery,
  useErrorMessage,
  useI18n,
  useToast,
} from "@thudakkam/shared/components";
import type { Me } from "@thudakkam/shared/lib/types";
import { DeletionRequestCard, MyReports, Notifications, QueryView, StatusBadge, SupportCaseDetail, SupportCases, fmtDate, useMutation, usePaged } from "@thudakkam/shared/profile";
import Link from "next/link";
import { type FormEvent, useEffect, useMemo, useState } from "react";

import { BrokerStatusBadge, BusinessDetailsForm, ContactSummary } from "./application";
import { PageTitle, formatMoney, limitText, linkButton, useBroker } from "./shell";
import type { BrokerClient, BrokerInvitation, Overview, Plan, SubscriptionPage, Usage } from "./types";

// ------------------------------------------------------------------ overview

export function OverviewPage() {
  const { t, locale } = useI18n();
  const query = useApiQuery<Overview>("/api/backend/brokers/overview");
  const base = `/${locale}/dashboard`;
  return (
    <div className="space-y-6">
      <PageTitle intro={t("broker.overview.intro")}>{t("broker.overview.title")}</PageTitle>
      <QueryView query={query}>
        {(data) => (
          <>
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
              <StatCard label={t("broker.overview.clients")} value={data.active_clients} />
              <StatCard label={t("broker.overview.pendingInvitations")} value={data.pending_invitations} />
              <StatCard label={t("broker.overview.sharedWaiting")} value={data.shared_suggestions_waiting} />
              <StatCard label={t("broker.overview.interestsAttention")} value={data.interests_needing_attention} />
              <StatCard label={t("broker.overview.activeMatches")} value={data.active_matches} />
            </div>
            <p className="text-sm text-muted">{t("broker.overview.countsNote")}</p>
            <UsageCard plan={data.plan} usage={data.usage} />
            <div className="flex flex-wrap gap-3">
              <Link className={linkButton.primary} href={`${base}/invitations`}>{t("broker.invite.cta")}</Link>
              <Link className={linkButton.secondary} href={`${base}/clients`}>{t("broker.nav.clients")}</Link>
            </div>
          </>
        )}
      </QueryView>
    </div>
  );
}

function UsageMeter({ label, used, limit }: { label: string; used: number; limit: number | null }) {
  const { t } = useI18n();
  const pct = limit ? Math.min(100, Math.round((used / limit) * 100)) : 0;
  return (
    <div>
      <div className="flex justify-between text-sm">
        <span>{label}</span>
        <span className="tabular-nums text-muted">
          {used} / {limitText(limit, t)}
        </span>
      </div>
      {limit !== null && (
        <div className="mt-1 h-2 rounded bg-line" role="progressbar" aria-label={label} aria-valuenow={used} aria-valuemin={0} aria-valuemax={limit}>
          <div className={`h-2 rounded ${pct >= 100 ? "bg-danger" : "bg-primary"}`} style={{ width: `${pct}%` }} />
        </div>
      )}
    </div>
  );
}

export function UsageCard({ plan, usage }: { plan: Plan | null; usage: Usage }) {
  const { t, locale } = useI18n();
  if (!plan) return <Alert tone="warning" title={t("broker.plan.none")}>{t("broker.plan.noneBody")}</Alert>;
  return (
    <Card title={t("broker.plan.usageTitle", { plan: locale === "ml" && plan.name_ml ? plan.name_ml : plan.name_en })}>
      <div className="grid gap-4 md:grid-cols-3">
        <UsageMeter label={t("broker.plan.clients")} used={usage.active_clients + usage.pending_invitations} limit={plan.max_clients} />
        <UsageMeter label={t("broker.plan.viewsToday")} used={usage.profile_views_today} limit={plan.daily_profile_views} />
        <UsageMeter label={t("broker.plan.suggestionsMonth")} used={usage.suggestions_this_month} limit={plan.monthly_suggestions} />
      </div>
      <p className="mt-3 text-sm text-muted">{t("broker.plan.clientsNote")}</p>
    </Card>
  );
}

// ------------------------------------------------------------------ invitations

function InviteForm({ onSent }: { onSent: () => void }) {
  const { t } = useI18n();
  const { run, busy } = useMutation();
  const [channel, setChannel] = useState<"phone" | "email">("phone");
  const [contact, setContact] = useState("");
  const [label, setLabel] = useState("");
  const [message, setMessage] = useState("");
  async function submit(event: FormEvent) {
    event.preventDefault();
    const ok = await run("invite", "/api/backend/brokers/invitations", "POST", { channel, contact, client_label: label, message });
    if (ok) {
      setContact("");
      setLabel("");
      setMessage("");
      onSent();
    }
  }
  return (
    <form onSubmit={submit} className="grid gap-4 md:grid-cols-2" noValidate>
      <FormField label={t("broker.invite.label")} hint={t("broker.invite.labelHint")}>
        <Input value={label} maxLength={80} required onChange={(e) => setLabel(e.target.value)} />
      </FormField>
      <FormField label={t("broker.invite.channel")}>
        <Select value={channel} onChange={(e) => setChannel(e.target.value as "phone" | "email")}>
          <option value="phone">{t("account.phone")}</option>
          <option value="email">{t("auth.email")}</option>
        </Select>
      </FormField>
      <FormField label={channel === "phone" ? t("account.phone") : t("auth.email")} hint={t("broker.invite.contactHint")}>
        <Input
          value={contact}
          required
          type={channel === "phone" ? "tel" : "email"}
          inputMode={channel === "phone" ? "tel" : "email"}
          autoComplete="off"
          placeholder={channel === "phone" ? "+91" : ""}
          onChange={(e) => setContact(e.target.value)}
        />
      </FormField>
      <FormField label={`${t("broker.invite.message")} (${t("common.optional")})`}>
        <Textarea value={message} maxLength={300} rows={2} onChange={(e) => setMessage(e.target.value)} />
      </FormField>
      <div className="md:col-span-2">
        <Alert tone="info">{t("broker.invite.consent")}</Alert>
      </div>
      <div>
        <Button type="submit" loading={busy === "invite"}>{t("broker.invite.send")}</Button>
      </div>
    </form>
  );
}

const INVITATION_STATUSES = ["pending", "accepted", "declined", "expired", "revoked"];

export function InvitationsPage() {
  const { t, locale } = useI18n();
  const [status, setStatus] = useState("");
  const { query, pager } = usePaged<BrokerInvitation>(`/api/backend/brokers/invitations${status ? `?status=${status}` : ""}`);
  const { run, busy } = useMutation();
  const [resend, setResend] = useState<BrokerInvitation | null>(null);
  const [revoke, setRevoke] = useState<BrokerInvitation | null>(null);
  const [contact, setContact] = useState("");
  return (
    <div className="space-y-6">
      <PageTitle intro={t("broker.invite.intro")}>{t("broker.nav.invitations")}</PageTitle>
      <Card title={t("broker.invite.cta")}>
        <InviteForm onSent={query.reload} />
      </Card>
      <Card
        title={t("broker.invite.listTitle")}
        actions={
          <Select aria-label={t("broker.filterStatus")} value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="">{t("common.all")}</option>
            {INVITATION_STATUSES.map((s) => <option key={s} value={s}>{t(`family.status.${s}`)}</option>)}
          </Select>
        }
      >
        <QueryView query={query} empty={(rows) => rows.length === 0}>
          {(rows) => (
            <div className="space-y-4">
              <DataTable
                caption={t("broker.invite.listTitle")}
                rows={rows}
                rowKey={(r) => r.id}
                columns={[
                  { key: "label", header: t("broker.invite.label"), cell: (r) => <span className="font-medium">{r.client_label}</span> },
                  { key: "contact", header: t("broker.invite.sentTo"), cell: (r) => <span className="tabular-nums">{r.contact_masked}</span> },
                  { key: "status", header: t("common.status"), cell: (r) => <StatusBadge status={r.status} /> },
                  { key: "expires", header: t("broker.invite.expires"), cell: (r) => fmtDate(r.expires_at, locale) },
                  {
                    key: "actions",
                    header: t("common.actions"),
                    cell: (r) =>
                      r.status === "pending" ? (
                        <span className="flex flex-wrap gap-2">
                          <Button variant="secondary" onClick={() => { setContact(""); setResend(r); }}>{t("broker.invite.resend")}</Button>
                          <Button variant="ghost" onClick={() => setRevoke(r)}>{t("broker.invite.revoke")}</Button>
                        </span>
                      ) : null,
                  },
                ]}
              />
              {pager}
            </div>
          )}
        </QueryView>
      </Card>
      <Modal
        open={!!resend}
        title={t("broker.invite.resend")}
        onClose={() => setResend(null)}
        footer={
          <Button
            loading={busy === "resend"}
            onClick={async () => {
              if (resend && (await run("resend", `/api/backend/brokers/invitations/${resend.id}/resend`, "POST", { contact }))) {
                setResend(null);
                query.reload();
              }
            }}
          >
            {t("broker.invite.resend")}
          </Button>
        }
      >
        <FormField label={t("broker.invite.reenter")} hint={t("broker.invite.reenterHint", { masked: resend?.contact_masked ?? "" })}>
          <Input value={contact} onChange={(e) => setContact(e.target.value)} autoComplete="off" />
        </FormField>
      </Modal>
      <Modal
        open={!!revoke}
        title={t("broker.invite.revokeTitle")}
        onClose={() => setRevoke(null)}
        footer={
          <Button
            variant="danger"
            loading={busy === "revoke"}
            onClick={async () => {
              if (revoke && (await run("revoke", `/api/backend/brokers/invitations/${revoke.id}/revoke`, "POST"))) {
                setRevoke(null);
                query.reload();
              }
            }}
          >
            {t("broker.invite.revoke")}
          </Button>
        }
      >
        <p>{t("broker.invite.revokeBody", { label: revoke?.client_label ?? "" })}</p>
      </Modal>
    </div>
  );
}

// ------------------------------------------------------------------ clients

const CLIENT_STATUSES = ["active", "revoked", "ended", "closed"];

export function ClientsPage() {
  const { t, locale } = useI18n();
  const [search, setSearch] = useState("");
  const [debounced, setDebounced] = useState("");
  const [status, setStatus] = useState("active");
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(search.trim()), 300);
    return () => clearTimeout(timer);
  }, [search]);
  const path = useMemo(() => {
    const q = new URLSearchParams({ status });
    if (debounced) q.set("q", debounced);
    return `/api/backend/brokers/clients?${q}`;
  }, [status, debounced]);
  const { query, pager } = usePaged<BrokerClient>(path);
  return (
    <div className="space-y-6">
      <PageTitle intro={t("broker.clients.intro")} actions={<Link className={linkButton.primary} href={`/${locale}/dashboard/invitations`}>{t("broker.invite.cta")}</Link>}>
        {t("broker.nav.clients")}
      </PageTitle>
      <div className="grid gap-4 md:grid-cols-[2fr_1fr]">
        <FormField label={t("common.search")}>
          <Input type="search" placeholder={t("broker.clients.searchHint")} value={search} onChange={(e) => setSearch(e.target.value)} />
        </FormField>
        <FormField label={t("broker.filterStatus")}>
          <Select value={status} onChange={(e) => setStatus(e.target.value)}>
            {CLIENT_STATUSES.map((s) => <option key={s} value={s}>{t(`broker.clientStatus.${s}`)}</option>)}
          </Select>
        </FormField>
      </div>
      <QueryView query={query}>
        {(rows) =>
          rows.length === 0 ? (
            <EmptyState title={t("broker.clients.empty")}>{t("broker.clients.emptyBody")}</EmptyState>
          ) : (
            <div className="space-y-4">
              <DataTable
                caption={t("broker.nav.clients")}
                rows={rows}
                rowKey={(c) => c.id}
                columns={[
                  {
                    key: "label",
                    header: t("broker.invite.label"),
                    cell: (c) =>
                      c.status === "active" ? (
                        <Link className="font-medium" href={`/${locale}/dashboard/clients/${c.id}`}>{c.client_label}</Link>
                      ) : (
                        <span>{c.client_label}</span>
                      ),
                  },
                  { key: "name", header: t("broker.clients.displayName"), cell: (c) => `${c.candidate.display_name} · ${c.candidate.profile_code}` },
                  { key: "status", header: t("common.status"), cell: (c) => t(`broker.clientStatus.${c.status}`) },
                  { key: "perms", header: t("broker.clients.permissions"), cell: (c) => t("broker.clients.permissionCount", { count: c.scopes.length }) },
                  { key: "linked", header: t("broker.clients.linked"), cell: (c) => fmtDate(c.linked_at, locale) },
                ]}
              />
              {pager}
            </div>
          )
        }
      </QueryView>
    </div>
  );
}

// ------------------------------------------------------------------ plan

export function PlanPage() {
  const { t, locale } = useI18n();
  const query = useApiQuery<SubscriptionPage>("/api/backend/brokers/subscription");
  const toast = useToast();
  const errorMessage = useErrorMessage();
  const { run, busy } = useMutation();
  const [buying, setBuying] = useState<string | null>(null);
  const name = (p: Plan) => (locale === "ml" && p.name_ml ? p.name_ml : p.name_en);

  async function buy(priceId: string) {
    setBuying(priceId);
    try {
      const result = await api<{ order_id: string; checkout: Record<string, unknown> }>("/api/backend/brokers/subscription/checkout", {
        method: "POST",
        body: { price_id: priceId },
        locale,
      });
      // The plan changes only after the provider confirms the payment to the server.
      toast(result.message || t("broker.plan.checkoutStarted"));
      query.reload();
    } catch (error) {
      toast(errorMessage(error), "danger");
    } finally {
      setBuying(null);
    }
  }

  return (
    <div className="space-y-6">
      <PageTitle intro={t("broker.plan.intro")}>{t("broker.nav.plan")}</PageTitle>
      <QueryView query={query}>
        {(data) => (
          <>
            <Card title={t("broker.plan.current")}>
              {data.plan ? (
                <dl className="grid gap-3 sm:grid-cols-3">
                  <div>
                    <dt className="text-sm text-muted">{t("broker.plan.name")}</dt>
                    <dd className="font-medium">{name(data.plan)}</dd>
                  </div>
                  <div>
                    <dt className="text-sm text-muted">{t("common.status")}</dt>
                    <dd>{t(`broker.plan.status.${data.subscription?.status ?? "free"}`)}</dd>
                  </div>
                  <div>
                    <dt className="text-sm text-muted">{data.subscription?.cancel_at_period_end ? t("broker.plan.endsOn") : t("broker.plan.renewsOn")}</dt>
                    <dd>{data.subscription ? fmtDate(data.subscription.current_period_end, locale) : t("broker.plan.noRenewal")}</dd>
                  </div>
                </dl>
              ) : (
                <p>{t("broker.plan.noneBody")}</p>
              )}
              {data.subscription && (
                <div className="mt-4">
                  {data.subscription.cancel_at_period_end ? (
                    <Button variant="secondary" loading={busy === "resume"} onClick={async () => (await run("resume", "/api/backend/brokers/subscription/cancel", "DELETE")) && query.reload()}>
                      {t("broker.plan.resume")}
                    </Button>
                  ) : (
                    <Button variant="ghost" loading={busy === "cancel"} onClick={async () => (await run("cancel", "/api/backend/brokers/subscription/cancel", "POST")) && query.reload()}>
                      {t("broker.plan.cancel")}
                    </Button>
                  )}
                </div>
              )}
            </Card>
            {data.pending_checkout && <Alert tone="info" title={t("broker.plan.pendingTitle")}>{t("broker.plan.pendingBody")}</Alert>}
            <UsageCard plan={data.plan} usage={data.usage} />
            <section aria-labelledby="plans-heading" className="space-y-4">
              <h2 id="plans-heading" className="text-lg font-semibold">{t("broker.plan.available")}</h2>
              <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
                {data.available_plans.map((plan) => (
                  <Card key={plan.id} title={name(plan)}>
                    <ul className="mb-4 space-y-1 text-sm">
                      <li>{t("broker.plan.clients")}: {limitText(plan.max_clients, t)}</li>
                      <li>{t("broker.plan.viewsToday")}: {limitText(plan.daily_profile_views, t)}</li>
                      <li>{t("broker.plan.suggestionsMonth")}: {limitText(plan.monthly_suggestions, t)}</li>
                    </ul>
                    {plan.is_free ? (
                      <p className="text-sm text-muted">{t("broker.plan.free")}</p>
                    ) : (
                      <div className="space-y-2">
                        {plan.prices.map((price) => (
                          <Button key={price.id} variant="secondary" block loading={buying === price.id} onClick={() => buy(price.id)}>
                            {t("broker.plan.buy", { price: formatMoney(price.amount, price.currency, locale), months: price.period_months })}
                          </Button>
                        ))}
                      </div>
                    )}
                  </Card>
                ))}
              </div>
              <p className="text-sm text-muted">{t("broker.plan.paymentNote")}</p>
            </section>
          </>
        )}
      </QueryView>
    </div>
  );
}

// ------------------------------------------------------------------ account

export function AccountPage() {
  const { t, locale } = useI18n();
  const { me: initialMe, broker, reload } = useBroker();
  const [me, setMe] = useState<Me>(initialMe);
  const reloadMe = () => api<Me>("/api/backend/auth/me", { locale }).then((r) => setMe(r.data));
  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <PageTitle actions={<BrokerStatusBadge status={broker.status} />}>{t("broker.nav.account")}</PageTitle>
      <Card title={t("broker.application.contact")}>
        <ContactSummary broker={broker} />
      </Card>
      {broker.status === "approved" && (
        <Card title={t("broker.application.business")}>
          <BusinessDetailsForm broker={broker} onSaved={reload} />
        </Card>
      )}
      <DetailsCard me={me} onSaved={setMe} />
      <EmailCard me={me} onSaved={setMe} />
      <PasswordCard onChanged={reloadMe} />
      <SessionsCard />
      <DeletionRequestCard />
    </div>
  );
}

// ------------------------------------------------------------------ notifications

export function NotificationsPage() {
  const { t } = useI18n();
  return (
    <div className="space-y-6">
      <PageTitle>{t("broker.nav.notifications")}</PageTitle>
      <Notifications endpoint="/api/backend/brokers/notifications" title={t("broker.nav.notifications")} />
    </div>
  );
}

// ------------------------------------------------------------------ support and reports

export function SupportPage() {
  const { t, locale } = useI18n();
  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <PageTitle>{t("safety.nav.support")}</PageTitle>
      <SupportCases base={`/${locale}/dashboard/support`} />
    </div>
  );
}

export function SupportCasePage({ id }: { id: string }) {
  const { locale } = useI18n();
  return (
    <div className="mx-auto max-w-3xl">
      <SupportCaseDetail id={id} backHref={`/${locale}/dashboard/support`} />
    </div>
  );
}

export function ReportsPage() {
  const { t } = useI18n();
  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <PageTitle>{t("safety.nav.reports")}</PageTitle>
      <MyReports />
    </div>
  );
}
