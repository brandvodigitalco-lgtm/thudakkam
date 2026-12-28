"use client";

import { Alert, Button, Card, Checkbox, DataTable, useApiQuery, useI18n } from "@thudakkam/shared/components";
import { QueryView, useMutation, usePaged } from "@thudakkam/shared/profile";
import Link from "next/link";
import { useEffect, useState } from "react";

import { PageTitle, RequireArea, useAdmin, useCan } from "./admin-shell";
import { CaseStatus, Facts, Filter, FilterBar, ReasonDialog, qs } from "./ops";
import { localePath } from "@thudakkam/shared/i18n";

/* Deletion requests, admin roles and per-account history. */

interface DeletionRow {
  id: string;
  user: { id: string; name: string; status: string; roles: string[] };
  reason: string;
  status: string;
  created_at: string;
  decided_at: string | null;
  decided_by: string | null;
  decision_note: string;
  purge_after: string | null;
}

export function DeletionRequestsPage() {
  const { t, locale, formatDate } = useI18n();
  const can = useCan();
  const [status, setStatus] = useState("pending");
  const { query, pager } = usePaged<DeletionRow>(`/api/backend/admin/deletion-requests${qs({ status })}`);
  const { run, busy } = useMutation();
  const [deciding, setDeciding] = useState<{ row: DeletionRow; decision: "complete" | "decline" } | null>(null);
  return (
    <RequireArea area="deletion">
      <PageTitle intro={t("admin.del.intro")}>{t("admin.nav_deletion")}</PageTitle>
      <Alert tone="info">{t("admin.del.retention")}</Alert>
      <div className="mt-4">
        <FilterBar>
          <Filter label={t("admin.ops.status")} value={status} onChange={setStatus} options={["pending", "completed", "declined", "cancelled"].map((s) => [s, t(`caseStatus.${s}`)])} />
        </FilterBar>
      </div>
      <QueryView query={query}>
        {(rows) => (
          <DataTable
            caption={t("admin.nav_deletion")}
            rows={rows}
            rowKey={(r) => r.id}
            columns={[
              { key: "who", header: t("admin.ops.name"), cell: (r) => (can("users") ? <Link href={localePath(locale, `/users/${r.user.id}`)}>{r.user.name}</Link> : r.user.name) },
              { key: "roles", header: t("admin.rep.roles"), cell: (r) => r.user.roles.map((x) => t(`roles.${x}`)).join(", ") },
              { key: "reason", header: t("admin.ops.reason"), cell: (r) => r.reason || "—" },
              { key: "status", header: t("admin.ops.status"), cell: (r) => <CaseStatus status={r.status} /> },
              { key: "when", header: t("admin.ops.received"), cell: (r) => formatDate(r.created_at) },
              {
                key: "act",
                header: <span className="sr-only">{t("admin.ops.actions")}</span>,
                cell: (r) =>
                  r.status === "pending" ? (
                    <div className="flex flex-wrap gap-2">
                      <Button variant="danger" onClick={() => setDeciding({ row: r, decision: "complete" })}>{t("admin.del.complete")}</Button>
                      <Button variant="secondary" onClick={() => setDeciding({ row: r, decision: "decline" })}>{t("admin.del.decline")}</Button>
                    </div>
                  ) : (
                    <span className="text-sm text-muted">
                      {r.decided_by} {r.decision_note && `· ${r.decision_note}`} {r.purge_after && `· ${t("admin.del.purgeAfter", { when: formatDate(r.purge_after) })}`}
                    </span>
                  ),
              },
            ]}
          />
        )}
      </QueryView>
      <div className="mt-4">{pager}</div>
      <ReasonDialog
        open={deciding !== null}
        title={deciding?.decision === "complete" ? t("admin.del.complete") : t("admin.del.decline")}
        intro={deciding?.decision === "complete" ? t("admin.del.completeIntro", { name: deciding.row.user.name }) : t("admin.del.declineIntro")}
        required={deciding?.decision === "decline"}
        label={t("admin.del.note")}
        danger={deciding?.decision === "complete"}
        busy={busy === "decide"}
        onClose={() => setDeciding(null)}
        onConfirm={async (note) => {
          const ok = await run("decide", `/api/backend/admin/deletion-requests/${deciding!.row.id}/decision`, "POST", { decision: deciding!.decision, note }, t("admin.del.done"));
          if (ok) query.reload();
          return !!ok;
        }}
      />
    </RequireArea>
  );
}

interface RoleData {
  code: string;
  name_en: string;
  name_ml: string;
  editable: boolean;
  permissions: string[];
  members: number;
}
interface Catalogue {
  code: string;
  label: string;
  area: string;
  locked: boolean;
}

function RoleEditor({ role, catalogue, onSaved }: { role: RoleData; catalogue: Catalogue[]; onSaved: () => void }) {
  const { t, locale } = useI18n();
  const me = useAdmin();
  const can = useCan();
  const { run, busy } = useMutation();
  const [selected, setSelected] = useState<string[]>(role.permissions);
  const [confirming, setConfirming] = useState(false);
  useEffect(() => setSelected(role.permissions), [role.permissions]);
  const holds = me.roles.includes(role.code);
  const editable = role.editable && can("permissions") && !holds;
  const changed = [...selected].sort().join() !== [...role.permissions].sort().join();
  const areas = [...new Set(catalogue.map((c) => c.area))];
  return (
    <Card
      title={`${locale === "ml" ? role.name_ml : role.name_en} (${t("admin.roles.members", { count: role.members })})`}
      actions={editable && changed ? <Button onClick={() => setConfirming(true)}>{t("common.save")}</Button> : undefined}
    >
      {!role.editable && <p className="mb-3 text-sm text-muted">{t("admin.roles.superAll")}</p>}
      {role.editable && holds && <p className="mb-3 text-sm text-muted">{t("admin.roles.ownRole")}</p>}
      <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
        {areas.map((area) => (
          <fieldset key={area} className="space-y-2">
            <legend className="font-medium">{t(`admin.roles.area.${area}`)}</legend>
            {catalogue
              .filter((c) => c.area === area)
              .map((c) => (
                <Checkbox
                  key={c.code}
                  label={c.label}
                  hint={<code>{c.code}</code>}
                  checked={selected.includes(c.code)}
                  disabled={!editable || c.locked}
                  onChange={(e) => setSelected(e.target.checked ? [...selected, c.code] : selected.filter((x) => x !== c.code))}
                />
              ))}
          </fieldset>
        ))}
      </div>
      <ReasonDialog
        open={confirming}
        title={t("admin.roles.confirm")}
        intro={t("admin.roles.confirmIntro")}
        busy={busy === "save"}
        onClose={() => setConfirming(false)}
        onConfirm={async (reason) => {
          const ok = await run("save", `/api/backend/admin/roles/${role.code}/permissions`, "PUT", { permissions: selected, reason_code: "policy_change", reason_text: reason });
          if (ok) onSaved();
          return !!ok;
        }}
      />
    </Card>
  );
}

export function RolesPage() {
  const { t } = useI18n();
  const query = useApiQuery<{ roles: RoleData[]; catalogue: Catalogue[] }>("/api/backend/admin/roles");
  return (
    <RequireArea area={["roles", "permissions"]}>
      <PageTitle intro={t("admin.roles.intro")}>{t("admin.nav_roles")}</PageTitle>
      <QueryView query={query}>
        {(d) => (
          <div className="space-y-6">
            <Alert tone="info">{t("admin.roles.locked")}</Alert>
            {d.roles.map((r) => (
              <RoleEditor key={r.code} role={r} catalogue={d.catalogue} onSaved={query.reload} />
            ))}
          </div>
        )}
      </QueryView>
    </RequireArea>
  );
}

interface History {
  user: { id: string; status: string; roles: string[]; created_at: string; deleted_at: string | null };
  profile: { id: string; profile_code: string; status: string; reviews: { decision: string; reason: string; created_at: string }[] } | null;
  verification: { status: string; verified: boolean } | null;
  moderation_actions: { id: string; action: string; created_at: string; ends_at: string | null; lifted_at: string | null }[];
  reports_against: number;
  open_reports_against: number;
  deletion_requests: { id: string; status: string; created_at: string; decided_at: string | null }[];
  support_cases?: { id: string; subject: string; status: string; created_at: string }[];
  audit?: { action: string; occurred_at: string; actor_role: string; reason_code: string }[];
}

export function UserHistory({ userId }: { userId: string }) {
  const { t, locale, formatDate } = useI18n();
  const can = useCan();
  const query = useApiQuery<History>(`/api/backend/admin/users/${userId}/history`);
  return (
    <QueryView query={query}>
      {(h) => (
        <div className="space-y-6">
          <Card title={t("admin.hist.title")}>
            <Facts
              rows={[
                [t("admin.hist.profile"), h.profile ? (can("profiles") ? <Link href={localePath(locale, `/profiles/${h.profile.id}`)}>{h.profile.profile_code}</Link> : h.profile.profile_code) : "—"],
                [t("admin.hist.profileStatus"), h.profile ? <CaseStatus status={h.profile.status} /> : "—"],
                [t("admin.prof.identity"), h.verification ? <CaseStatus status={h.verification.status} /> : "—"],
                [t("admin.hist.reports"), t("admin.hist.reportsValue", { total: h.reports_against, open: h.open_reports_against })],
                [t("admin.hist.deleted"), formatDate(h.user.deleted_at)],
              ]}
            />
          </Card>
          {h.profile && h.profile.reviews.length > 0 && (
            <Card title={t("admin.prof.reviews")}>
              <ul className="divide-y divide-line">
                {h.profile.reviews.map((r, i) => (
                  <li key={i} className="py-2">
                    {t(`admin.prof.decision.${r.decision}`)} · <span className="text-sm text-muted">{formatDate(r.created_at)}</span>
                    {r.reason && <p className="text-sm">{r.reason}</p>}
                  </li>
                ))}
              </ul>
            </Card>
          )}
          {h.deletion_requests.length > 0 && (
            <Card title={t("admin.nav_deletion")}>
              <ul className="divide-y divide-line">
                {h.deletion_requests.map((d) => (
                  <li key={d.id} className="py-2"><CaseStatus status={d.status} /> <span className="text-sm text-muted">{formatDate(d.created_at)}</span></li>
                ))}
              </ul>
            </Card>
          )}
          {h.support_cases && h.support_cases.length > 0 && (
            <Card title={t("admin.nav_support")}>
              <ul className="divide-y divide-line">
                {h.support_cases.map((c) => (
                  <li key={c.id} className="py-2">
                    <Link href={localePath(locale, `/support/${c.id}`)}>{c.subject}</Link> <CaseStatus status={c.status} />
                  </li>
                ))}
              </ul>
            </Card>
          )}
          {h.audit && (
            <Card title={t("admin.hist.audit")}>
              {h.audit.length === 0 ? (
                <p className="text-muted">—</p>
              ) : (
                <ul className="divide-y divide-line">
                  {h.audit.map((a, i) => (
                    <li key={i} className="flex flex-wrap justify-between gap-2 py-2">
                      <code className="text-sm">{a.action}</code>
                      <span className="text-sm text-muted">{a.actor_role || t("admin.system")} · {formatDate(a.occurred_at)}</span>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          )}
        </div>
      )}
    </QueryView>
  );
}
