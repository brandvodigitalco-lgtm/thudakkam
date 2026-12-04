"use client";

import { Card, ErrorState, LoadingBlock, StatCard, useApiQuery, useI18n } from "@thudakkam/shared/components";

import { PageTitle, RequireArea } from "@/components/admin-shell";

interface Stats {
  users_total: number;
  users_by_status: Record<string, number>;
  users_by_role: Record<string, number>;
  registrations_last_7_days: number;
  registrations_last_30_days: number;
}

function Breakdown({ title, rows, prefix }: { title: string; rows: Record<string, number>; prefix: string }) {
  const { t } = useI18n();
  const entries = Object.entries(rows).sort((a, b) => b[1] - a[1]);
  return (
    <Card title={title}>
      <dl className="divide-y divide-line">
        {entries.map(([key, count]) => (
          <div key={key} className="flex justify-between py-2">
            <dt>{t(`${prefix}.${key}`)}</dt>
            <dd className="font-semibold tabular-nums">{count}</dd>
          </div>
        ))}
      </dl>
    </Card>
  );
}

export default function DashboardPage() {
  const { t } = useI18n();
  const stats = useApiQuery<Stats>("/api/backend/admin/dashboard");
  return (
    <RequireArea area="dashboard">
      <PageTitle>{t("admin.nav_dashboard")}</PageTitle>
      {stats.loading && <LoadingBlock />}
      {stats.error && <ErrorState onRetry={stats.reload} />}
      {stats.data && (
        <div className="space-y-6">
          <div className="grid gap-4 sm:grid-cols-3">
            <StatCard label={t("admin.usersTotal")} value={stats.data.users_total} />
            <StatCard label={t("admin.last7")} value={stats.data.registrations_last_7_days} />
            <StatCard label={t("admin.last30")} value={stats.data.registrations_last_30_days} />
          </div>
          <div className="grid gap-6 lg:grid-cols-2">
            <Breakdown title={t("admin.byStatus")} rows={stats.data.users_by_status} prefix="status" />
            <Breakdown title={t("admin.byRole")} rows={stats.data.users_by_role} prefix="roles" />
          </div>
        </div>
      )}
    </RequireArea>
  );
}
