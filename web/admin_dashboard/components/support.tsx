"use client";

import { Alert, Badge, Button, Card, Checkbox, DataTable, FormField, Input, Select, Textarea, useApiQuery, useI18n } from "@thudakkam/shared/components";
import { BackLink, QueryView, useMutation, usePaged } from "@thudakkam/shared/profile";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useState } from "react";

import { PageTitle, RequireArea, useCan } from "./admin-shell";
import { CaseStatus, Facts, Filter, FilterBar, PriorityBadge, qs } from "./ops";
import { localePath } from "@thudakkam/shared/i18n";

/* Support desk. Internal notes are visible to support staff only — the member never sees them
 * (the member API filters them out). Members are notified of public replies and status changes. */

interface CaseRow {
  id: string;
  category: string;
  subject: string;
  reference: string;
  status: string;
  priority: string;
  requester: { id: string; name: string; roles: string[] };
  assigned_to: { id: string; name: string } | null;
  created_at: string;
  updated_at: string;
  resolved_at: string | null;
}

interface CaseDetail extends CaseRow {
  description: string;
  requester_status: string;
  messages: { id: string; author: string; from_staff: boolean; is_internal: boolean; body: string; created_at: string }[];
}

export const SUPPORT_CATEGORIES = ["account", "profile", "verification", "payments", "safety", "technical", "matchmaking", "callback", "other"];
const STATUSES = ["open", "in_progress", "waiting_on_user", "resolved", "closed"];
const PRIORITIES = ["low", "normal", "high", "urgent"];

export function SupportQueuePage() {
  const { t, locale, formatDate } = useI18n();
  const params = useSearchParams();
  const [status, setStatus] = useState("active");
  const [category, setCategory] = useState("");
  const [priority, setPriority] = useState("");
  const [assigned, setAssigned] = useState(params.get("assigned") ?? "");
  const [search, setSearch] = useState("");
  const [applied, setApplied] = useState("");
  const { query, pager } = usePaged<CaseRow>(`/api/backend/admin/support${qs({ status, category, priority, assigned, search: applied })}`);
  return (
    <RequireArea area="support">
      <PageTitle intro={t("admin.sup.intro")}>{t("admin.nav_support")}</PageTitle>
      <FilterBar>
        <Filter label={t("admin.ops.status")} value={status} onChange={setStatus} options={[["active", t("admin.sup.unresolved")], ...STATUSES.map((s): [string, string] => [s, t(`caseStatus.${s}`)])]} />
        <Filter label={t("admin.rep.category")} value={category} onChange={setCategory} options={[["", t("admin.ops.all")], ...SUPPORT_CATEGORIES.map((c): [string, string] => [c, t(`supportCategory.${c}`)])]} />
        <Filter label={t("admin.sup.priority")} value={priority} onChange={setPriority} options={[["", t("admin.ops.all")], ...PRIORITIES.map((p): [string, string] => [p, t(`priority.${p}`)])]} />
        <Filter label={t("admin.ops.assignment")} value={assigned} onChange={setAssigned} options={[["", t("admin.ops.anyone")], ["me", t("admin.ops.assignedToMe")], ["unassigned", t("admin.ops.unassigned")]]} />
        <form
          className="flex items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            setApplied(search.trim());
          }}
        >
          <FormField label={t("admin.sup.searchLabel")}>
            <Input value={search} onChange={(e) => setSearch(e.target.value)} />
          </FormField>
          <Button type="submit" variant="secondary">{t("common.search")}</Button>
        </form>
      </FilterBar>
      <QueryView query={query}>
        {(rows) => (
          <DataTable
            caption={t("admin.nav_support")}
            rows={rows}
            rowKey={(r) => r.id}
            columns={[
              { key: "subject", header: t("admin.sup.subject"), cell: (r) => <Link href={localePath(locale, `/support/${r.id}`)}>{r.subject}</Link> },
              { key: "cat", header: t("admin.rep.category"), cell: (r) => t(`supportCategory.${r.category}`) },
              { key: "status", header: t("admin.ops.status"), cell: (r) => <CaseStatus status={r.status} /> },
              { key: "priority", header: t("admin.sup.priority"), cell: (r) => <PriorityBadge priority={r.priority} /> },
              { key: "who", header: t("admin.sup.requester"), cell: (r) => r.requester.name },
              { key: "assigned", header: t("admin.ops.assignedTo"), cell: (r) => r.assigned_to?.name ?? t("admin.ops.unassigned") },
              { key: "updated", header: t("admin.sup.updated"), cell: (r) => formatDate(r.updated_at) },
            ]}
          />
        )}
      </QueryView>
      <div className="mt-4">{pager}</div>
    </RequireArea>
  );
}

export function SupportDetailPage({ id }: { id: string }) {
  const { t, locale, formatDate } = useI18n();
  const can = useCan();
  const manage = can("supportManage");
  const query = useApiQuery<CaseDetail>(`/api/backend/admin/support/${id}`);
  const { run, busy } = useMutation();
  const [body, setBody] = useState("");
  const [internal, setInternal] = useState(false);
  async function update(key: string, patch: Record<string, unknown>) {
    const r = await run(key, `/api/backend/admin/support/${id}/update`, "PATCH", patch, t("admin.sup.updatedToast"));
    if (r) query.setData(r.data as CaseDetail);
  }
  return (
    <RequireArea area="support">
      <BackLink href={localePath(locale, `/support`)}>{t("admin.nav_support")}</BackLink>
      <QueryView query={query}>
        {(c) => (
          <div className="space-y-6">
            <PageTitle actions={<CaseStatus status={c.status} />}>{c.subject}</PageTitle>
            <Card title={t("admin.sup.case")}>
              <Facts
                rows={[
                  [t("admin.rep.category"), t(`supportCategory.${c.category}`)],
                  [t("admin.sup.priority"), <PriorityBadge key="p" priority={c.priority} />],
                  [t("admin.sup.requester"), can("users") ? <Link href={localePath(locale, `/users/${c.requester.id}`)}>{c.requester.name}</Link> : c.requester.name],
                  [t("admin.rep.roles"), c.requester.roles.map((r) => t(`roles.${r}`)).join(", ") || "—"],
                  [t("admin.sup.reference"), c.reference || "—"],
                  [t("admin.ops.assignedTo"), c.assigned_to?.name ?? t("admin.ops.unassigned")],
                  [t("admin.ops.received"), formatDate(c.created_at)],
                  [t("admin.rep.account"), t(`status.${c.requester_status}`)],
                ]}
              />
              <p className="mt-4 whitespace-pre-line rounded-md bg-bg p-3">{c.description}</p>
              {manage && (
                <div className="mt-4 grid gap-4 sm:grid-cols-3">
                  <FormField label={t("admin.ops.status")}>
                    <Select value={c.status} disabled={busy !== null} onChange={(e) => update("status", { status: e.target.value })}>
                      {STATUSES.map((s) => <option key={s} value={s}>{t(`caseStatus.${s}`)}</option>)}
                    </Select>
                  </FormField>
                  <FormField label={t("admin.sup.priority")}>
                    <Select value={c.priority} disabled={busy !== null} onChange={(e) => update("priority", { priority: e.target.value })}>
                      {PRIORITIES.map((p) => <option key={p} value={p}>{t(`priority.${p}`)}</option>)}
                    </Select>
                  </FormField>
                  <div className="flex items-end gap-2">
                    {c.assigned_to ? (
                      <Button variant="secondary" loading={busy === "unassign"} onClick={() => update("unassign", { unassign: true })}>{t("admin.ops.release")}</Button>
                    ) : (
                      <Button loading={busy === "assign"} onClick={() => update("assign", { assign_to_me: true })}>{t("admin.ops.take")}</Button>
                    )}
                  </div>
                </div>
              )}
            </Card>

            <Card title={t("admin.sup.conversation")}>
              {c.messages.length === 0 ? (
                <p className="text-muted">{t("admin.sup.noMessages")}</p>
              ) : (
                <ol className="space-y-3">
                  {c.messages.map((m) => (
                    <li key={m.id} className={`rounded-md border p-3 ${m.is_internal ? "border-gold-200 bg-gold-50/50 dark:bg-accent-soft" : "border-line"}`}>
                      <p className="flex flex-wrap items-center gap-2 text-sm text-muted">
                        <span className="font-medium text-fg">{m.author}</span>
                        {m.from_staff ? t("admin.sup.staff") : t("admin.sup.member")} · {formatDate(m.created_at)}
                        {m.is_internal && <Badge tone="gold">{t("admin.sup.internal")}</Badge>}
                      </p>
                      <p className="mt-1 whitespace-pre-line">{m.body}</p>
                    </li>
                  ))}
                </ol>
              )}
              {manage && (
                <form
                  className="mt-6 space-y-3 border-t border-line pt-4"
                  onSubmit={async (e) => {
                    e.preventDefault();
                    if (!body.trim()) return;
                    const r = await run("msg", `/api/backend/admin/support/${id}/messages`, "POST", { body: body.trim(), internal }, internal ? t("admin.sup.noteAdded") : t("admin.sup.replySent"));
                    if (r) {
                      setBody("");
                      query.setData(r.data as CaseDetail);
                    }
                  }}
                >
                  <FormField label={internal ? t("admin.sup.internalNote") : t("admin.sup.reply")}>
                    <Textarea value={body} onChange={(e) => setBody(e.target.value)} maxLength={4000} className="min-h-24" />
                  </FormField>
                  <Checkbox label={t("admin.sup.markInternal")} hint={t("admin.sup.internalHint")} checked={internal} onChange={(e) => setInternal(e.target.checked)} />
                  {!internal && <Alert tone="info">{t("admin.sup.replyNotice")}</Alert>}
                  <Button type="submit" loading={busy === "msg"} disabled={!body.trim()}>{internal ? t("admin.sup.addNote") : t("admin.sup.send")}</Button>
                </form>
              )}
            </Card>
          </div>
        )}
      </QueryView>
    </RequireArea>
  );
}
