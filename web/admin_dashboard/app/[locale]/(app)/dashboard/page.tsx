"use client";

import { Card, ErrorState, LoadingBlock, StatCard, useApiQuery, useI18n } from "@thudakkam/shared/components";
import Link from "next/link";

import type { Area } from "@/components/access";
import { PageTitle, RequireArea, useCan } from "@/components/admin-shell";
import { localePath } from "@thudakkam/shared/i18n";

interface Stats {
  users_total: number;
  members: { candidates: number; guardians: number; brokers: number };
  accounts: Record<string, number>;
  profiles_by_status: Record<string, number>;
  queues: Record<string, number>;
  rejected: { profiles: number; verification: number; brokers: number };
  subscriptions: { active_paid: number; pending: number };
  exceptions: { payments_failed_30d: number; payments_stuck_pending_24h: number; notification_failures_7d: number };
  registrations_last_7_days: number;
  registrations_last_30_days: number;
  generated_at: string;
  recent_admin_actions?: { action: string; actor: string | null; target_type: string; target_id: string; occurred_at: string }[];
}

/** Work queues with the page that handles them and the permission needed to open it. */
const QUEUES: { key: string; path: string; area: Area }[] = [
  { key: "profiles_pending", path: "/profiles", area: "profiles" },
  { key: "photos_pending", path: "/profiles?tab=photos", area: "photos" },
  { key: "verification_pending", path: "/verification", area: "verification" },
  { key: "verification_unassigned", path: "/verification?assigned=unassigned", area: "verification" },
  { key: "reports_open", path: "/reports", area: "reports" },
  { key: "broker_reports_open", path: "/brokers/reports", area: "brokerReports" },
  { key: "broker_applications_pending", path: "/brokers", area: "brokers" },
  { key: "support_unresolved", path: "/support", area: "support" },
  { key: "support_unassigned", path: "/support?assigned=unassigned", area: "support" },
  { key: "deletion_requests_pending", path: "/deletion-requests", area: "deletion" },
];

function Rows({ rows }: { rows: [string, number][] }) {
  return (
    <dl className="divide-y divide-line">
      {rows.map(([label, count]) => (
        <div key={label} className="flex justify-between gap-4 py-2">
          <dt>{label}</dt>
          <dd className="font-semibold tabular-nums">{count}</dd>
        </div>
      ))}
    </dl>
  );
}

export default function DashboardPage() {
  const { t, locale, formatDate } = useI18n();
  const can = useCan();
  const stats = useApiQuery<Stats>("/api/backend/admin/dashboard");
  const d = stats.data;
  return (
    <RequireArea area="dashboard">
      <PageTitle intro={d ? t("admin.dash.generated", { when: formatDate(d.generated_at) }) : undefined}>{t("admin.nav_dashboard")}</PageTitle>
      {stats.loading && !d && <LoadingBlock />}
      {stats.error && <ErrorState onRetry={stats.reload} />}
      {d && (
        <div className="space-y-6">
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <StatCard label={t("admin.dash.candidates")} value={d.members.candidates} />
            <StatCard label={t("admin.dash.guardians")} value={d.members.guardians} />
            <StatCard label={t("admin.dash.brokers")} value={d.members.brokers} />
            <StatCard label={t("admin.dash.paidSubscriptions")} value={d.subscriptions.active_paid} />
          </div>

          <Card title={t("admin.dash.queues")}>
            <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {QUEUES.map((q) => {
                const count = d.queues[q.key] ?? 0;
                const label = t(`admin.dash.queue.${q.key}`);
                const body = (
                  <>
                    <span className="text-sm text-muted">{label}</span>
                    <span className="text-2xl font-semibold tabular-nums">{count}</span>
                  </>
                );
                return (
                  <li key={q.key}>
                    {can(q.area) ? (
                      <Link href={localePath(locale, `${q.path}`)} className="flex min-h-touch flex-col rounded-md border border-line p-3 text-fg no-underline hover:border-primary hover:no-underline">
                        {body}
                      </Link>
                    ) : (
                      <div className="flex flex-col rounded-md border border-line p-3">{body}</div>
                    )}
                  </li>
                );
              })}
            </ul>
          </Card>

          <div className="grid gap-6 lg:grid-cols-3">
            <Card title={t("admin.dash.accounts")}>
              <Rows rows={Object.entries(d.accounts).map(([k, v]) => [t(`status.${k}`), v])} />
            </Card>
            <Card title={t("admin.dash.profiles")}>
              <Rows rows={Object.entries(d.profiles_by_status).sort((a, b) => b[1] - a[1]).map(([k, v]) => [t(`caseStatus.${k}`), v])} />
            </Card>
            <Card title={t("admin.dash.registrations")}>
              <Rows
                rows={[
                  [t("admin.last7"), d.registrations_last_7_days],
                  [t("admin.last30"), d.registrations_last_30_days],
                  [t("admin.usersTotal"), d.users_total],
                ]}
              />
            </Card>
            <Card title={t("admin.dash.rejected")}>
              <Rows
                rows={[
                  [t("admin.dash.rejectedProfiles"), d.rejected.profiles],
                  [t("admin.dash.rejectedVerification"), d.rejected.verification],
                  [t("admin.dash.rejectedBrokers"), d.rejected.brokers],
                ]}
              />
            </Card>
            <Card title={t("admin.dash.exceptions")}>
              <Rows
                rows={[
                  [t("admin.dash.paymentsFailed"), d.exceptions.payments_failed_30d],
                  [t("admin.dash.paymentsStuck"), d.exceptions.payments_stuck_pending_24h],
                  [t("admin.dash.notificationFailures"), d.exceptions.notification_failures_7d],
                  [t("admin.dash.subscriptionsPending"), d.subscriptions.pending],
                ]}
              />
            </Card>
          </div>

          {d.recent_admin_actions && (
            <Card title={t("admin.dash.recent")} actions={<Link href={localePath(locale, `/audit`)}>{t("admin.dash.allAudit")}</Link>}>
              {d.recent_admin_actions.length === 0 ? (
                <p className="text-muted">{t("admin.dash.noRecent")}</p>
              ) : (
                <ul className="divide-y divide-line">
                  {d.recent_admin_actions.map((a, i) => (
                    <li key={i} className="flex flex-wrap justify-between gap-2 py-2">
                      <span>
                        <code className="text-sm">{a.action}</code> · {a.actor ?? t("admin.system")}
                      </span>
                      <span className="text-sm text-muted">{formatDate(a.occurred_at)}</span>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          )}
        </div>
      )}
    </RequireArea>
  );
}
