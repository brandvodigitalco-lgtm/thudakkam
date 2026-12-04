"use client";

import { DataTable, ErrorState, FormField, Input, LoadingBlock, Pagination, useApiQuery, useI18n } from "@thudakkam/shared/components";
import { useEffect, useMemo, useState } from "react";

import { PageTitle, RequireArea } from "@/components/admin-shell";

interface AuditEntry {
  id: string;
  occurred_at: string;
  actor: string | null;
  actor_name: string | null;
  actor_role: string;
  action: string;
  target_type: string;
  target_id: string;
  reason_code: string;
  reason_text: string;
  ip: string | null;
}

export default function AuditPage() {
  const { t, formatDate } = useI18n();
  const [action, setAction] = useState("");
  const [debounced, setDebounced] = useState("");
  const [page, setPage] = useState(1);
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(action.trim()), 300);
    return () => clearTimeout(timer);
  }, [action]);
  useEffect(() => setPage(1), [debounced]);
  const path = useMemo(() => {
    const q = new URLSearchParams({ page: String(page) });
    if (debounced) q.set("action", debounced);
    return `/api/backend/admin/audit-logs?${q}`;
  }, [page, debounced]);
  const logs = useApiQuery<AuditEntry[]>(path);
  return (
    <RequireArea area="audit">
      <PageTitle>{t("admin.auditTitle")}</PageTitle>
      <div className="mb-4 max-w-md">
        <FormField label={t("admin.auditAction")}>
          <Input value={action} onChange={(e) => setAction(e.target.value)} placeholder="admin.user_suspended" />
        </FormField>
      </div>
      {logs.loading && !logs.data && <LoadingBlock />}
      {logs.error && <ErrorState onRetry={logs.reload} />}
      {logs.data && (
        <div className="space-y-4">
          <DataTable
            caption={t("admin.auditTitle")}
            rows={logs.data}
            rowKey={(e) => e.id}
            columns={[
              { key: "when", header: t("admin.auditWhen"), cell: (e) => <span className="whitespace-nowrap">{formatDate(e.occurred_at)}</span> },
              { key: "action", header: t("admin.auditAction"), cell: (e) => <code className="text-sm">{e.action}</code> },
              { key: "actor", header: t("admin.auditActor"), cell: (e) => <span>{e.actor_name ?? t("admin.system")}<br /><span className="text-sm text-muted">{e.actor_role}</span></span> },
              { key: "target", header: t("admin.auditTarget"), cell: (e) => <span className="text-sm text-muted">{e.target_type}<br /><span className="break-all">{e.target_id}</span></span> },
              { key: "reason", header: t("admin.auditReason"), cell: (e) => <span className="text-sm">{e.reason_code}{e.reason_text ? ` — ${e.reason_text}` : ""}</span> },
            ]}
          />
          {logs.meta && <Pagination page={logs.meta.page} totalPages={logs.meta.total_pages} onChange={setPage} />}
        </div>
      )}
    </RequireArea>
  );
}
