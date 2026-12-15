"use client";

import { Alert, Button, Card, Checkbox, DataTable, FormField, Input, Modal, Select, Textarea, useApiQuery, useI18n } from "@thudakkam/shared/components";
import { BackLink, QueryView, useMutation, usePaged } from "@thudakkam/shared/profile";
import Link from "next/link";
import { useState } from "react";

import { PageTitle, RequireArea, useAdmin, useCan } from "./admin-shell";
import { CaseStatus, Facts, Filter, FilterBar, ReasonDialog, qs } from "./ops";
import { localePath } from "@thudakkam/shared/i18n";

/* Reports and moderation. Moderators see the report, the people involved (names, roles, profile
 * code — no phone or email) and earlier actions. There is no access to private conversations.
 * The reported member is never told who reported them. */

interface Person {
  id: string;
  name: string;
  status: string;
  roles: string[];
  profile_code: string | null;
}

interface ReportRow {
  id: string;
  category: string;
  target_kind: string;
  target: { id: string; name: string };
  status: string;
  assigned_to: string | null;
  created_at: string;
}

export interface ActionRow {
  id: string;
  user_id: string;
  action: string;
  reason: string;
  report_id: string | null;
  created_by: string;
  created_at: string;
  ends_at: string | null;
  lifted_at: string | null;
  lift_reason: string;
  active: boolean;
}

interface ReportDetail extends Omit<ReportRow, "target" | "assigned_to"> {
  assigned_to: string | null;
  description: string;
  content_ref: string;
  profile_code: string | null;
  reporter: Person & { dismissed_in_bad_faith: number };
  target: Person;
  resolution_note: string;
  resolved_by: string | null;
  resolved_at: string | null;
  malicious: boolean;
  other_reports_against_target: Record<string, number>;
  actions_on_target: ActionRow[];
}

export const REPORT_CATEGORIES = ["fake_profile", "harassment", "inappropriate_content", "scam_or_fraud", "underage", "offensive_behaviour", "privacy_violation", "other"];
const ACTIONS = ["warning", "restrict_interests", "hide_from_discovery", "temporary_suspension", "suspension"];

export function ReportQueuePage() {
  const { t, locale, formatDate } = useI18n();
  const [status, setStatus] = useState("active");
  const [category, setCategory] = useState("");
  const [assigned, setAssigned] = useState("");
  const [search, setSearch] = useState("");
  const [applied, setApplied] = useState("");
  const { query, pager } = usePaged<ReportRow>(`/api/backend/admin/reports${qs({ status, category, assigned, search: applied })}`);
  return (
    <RequireArea area="reports">
      <PageTitle intro={t("admin.rep.intro")}>{t("admin.nav_reports")}</PageTitle>
      <FilterBar>
        <Filter
          label={t("admin.ops.status")}
          value={status}
          onChange={setStatus}
          options={[["active", t("admin.rep.activeStatuses")], ...["open", "under_review", "resolved", "dismissed"].map((s): [string, string] => [s, t(`caseStatus.${s}`)])]}
        />
        <Filter label={t("admin.rep.category")} value={category} onChange={setCategory} options={[["", t("admin.ops.all")], ...REPORT_CATEGORIES.map((c): [string, string] => [c, t(`reportCategory.${c}`)])]} />
        <Filter label={t("admin.ops.assignment")} value={assigned} onChange={setAssigned} options={[["", t("admin.ops.anyone")], ["me", t("admin.ops.assignedToMe")], ["unassigned", t("admin.ops.unassigned")]]} />
        <form
          className="flex items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            setApplied(search.trim());
          }}
        >
          <FormField label={t("admin.ops.profileCode")}>
            <Input value={search} onChange={(e) => setSearch(e.target.value)} />
          </FormField>
          <Button type="submit" variant="secondary">{t("common.search")}</Button>
        </form>
      </FilterBar>
      <QueryView query={query}>
        {(rows) => (
          <DataTable
            caption={t("admin.nav_reports")}
            rows={rows}
            rowKey={(r) => r.id}
            columns={[
              { key: "cat", header: t("admin.rep.category"), cell: (r) => <Link href={localePath(locale, `/reports/${r.id}`)}>{t(`reportCategory.${r.category}`)}</Link> },
              { key: "target", header: t("admin.rep.reported"), cell: (r) => r.target.name },
              { key: "status", header: t("admin.ops.status"), cell: (r) => <CaseStatus status={r.status} /> },
              { key: "assigned", header: t("admin.ops.assignedTo"), cell: (r) => r.assigned_to ?? t("admin.ops.unassigned") },
              { key: "created", header: t("admin.ops.received"), cell: (r) => formatDate(r.created_at) },
            ]}
          />
        )}
      </QueryView>
      <div className="mt-4">{pager}</div>
    </RequireArea>
  );
}

function PersonFacts({ person, extra }: { person: Person; extra?: [string, string | number][] }) {
  const { t, locale } = useI18n();
  const can = useCan();
  return (
    <Facts
      rows={[
        [t("admin.ops.name"), can("users") ? <Link href={localePath(locale, `/users/${person.id}`)}>{person.name}</Link> : person.name],
        [t("admin.rep.account"), t(`status.${person.status}`)],
        [t("admin.rep.roles"), person.roles.map((r) => t(`roles.${r}`)).join(", ") || "—"],
        [t("admin.ops.profileCode"), person.profile_code ?? "—"],
        ...(extra ?? []),
      ]}
    />
  );
}

export function ReportDetailPage({ id }: { id: string }) {
  const { t, locale, formatDate } = useI18n();
  const me = useAdmin();
  const can = useCan();
  const query = useApiQuery<ReportDetail>(`/api/backend/admin/reports/${id}`);
  const { run, busy } = useMutation();
  const [closing, setClosing] = useState<"resolved" | "dismissed" | null>(null);
  const [malicious, setMalicious] = useState(false);
  const [note, setNote] = useState("");
  return (
    <RequireArea area="reports">
      <BackLink href={localePath(locale, `/reports`)}>{t("admin.nav_reports")}</BackLink>
      <QueryView query={query}>
        {(r) => {
          const open = r.status === "open" || r.status === "under_review";
          const mine = r.assigned_to === me.full_name;
          return (
            <div className="space-y-6">
              <PageTitle actions={<CaseStatus status={r.status} />}>{t(`reportCategory.${r.category}`)}</PageTitle>
              <Card title={t("admin.rep.report")}>
                <Facts
                  rows={[
                    [t("admin.ops.received"), formatDate(r.created_at)],
                    [t("admin.rep.about"), t(`admin.rep.kind.${r.target_kind}`)],
                    [t("admin.ops.profileCode"), r.profile_code ?? "—"],
                    [t("admin.ops.assignedTo"), r.assigned_to ?? t("admin.ops.unassigned")],
                  ]}
                />
                <p className="mt-4 whitespace-pre-line rounded-md bg-bg p-3">{r.description}</p>
                {r.content_ref && <p className="mt-2 text-sm text-muted">{t("admin.rep.contentRef")}: {r.content_ref}</p>}
                {!open && (
                  <Alert tone="info" title={t("admin.rep.outcome")}>
                    {r.resolution_note} {r.resolved_by && `— ${r.resolved_by}, ${formatDate(r.resolved_at)}`}
                    {r.malicious && <span className="block font-medium">{t("admin.rep.markedBadFaith")}</span>}
                  </Alert>
                )}
                {open && (
                  <div className="mt-4 flex flex-wrap gap-3">
                    {!r.assigned_to && (
                      <Button loading={busy === "take"} onClick={async () => { const x = await run("take", `/api/backend/admin/reports/${r.id}/take`, "POST", {}, t("admin.ops.taken")); if (x) query.setData(x.data as ReportDetail); }}>
                        {t("admin.ops.take")}
                      </Button>
                    )}
                    <Button variant="secondary" onClick={() => { setNote(""); setClosing("resolved"); }}>{t("admin.rep.resolve")}</Button>
                    <Button variant="secondary" onClick={() => { setNote(""); setMalicious(false); setClosing("dismissed"); }}>{t("admin.rep.dismiss")}</Button>
                    {r.assigned_to && !mine && <p className="text-sm text-muted">{t("admin.rep.handledBy", { name: r.assigned_to })}</p>}
                  </div>
                )}
              </Card>

              <div className="grid gap-6 lg:grid-cols-2">
                <Card title={t("admin.rep.reported")}>
                  <PersonFacts
                    person={r.target}
                    extra={Object.entries(r.other_reports_against_target).map(([s, n]): [string, number] => [t("admin.rep.otherReports", { status: t(`caseStatus.${s}`) }), n])}
                  />
                </Card>
                <Card title={t("admin.rep.reporter")}>
                  <PersonFacts person={r.reporter} extra={[[t("admin.rep.badFaithCount"), r.reporter.dismissed_in_bad_faith]]} />
                  <p className="mt-3 text-sm text-muted">{t("admin.rep.reporterPrivate")}</p>
                </Card>
              </div>

              <ModerationPanel userId={r.target.id} reportId={r.id} actions={r.actions_on_target} onChanged={query.reload} canAct={can("moderation")} />

              <Modal
                open={closing !== null}
                title={closing === "dismissed" ? t("admin.rep.dismiss") : t("admin.rep.resolve")}
                onClose={() => setClosing(null)}
                footer={
                  <Button
                    loading={busy === "close"}
                    onClick={async () => {
                      const x = await run("close", `/api/backend/admin/reports/${r.id}/close`, "POST", { outcome: closing, note, malicious: closing === "dismissed" && malicious }, t("admin.rep.closed"));
                      if (x) {
                        query.setData(x.data as ReportDetail);
                        setClosing(null);
                      }
                    }}
                  >
                    {t("common.confirm")}
                  </Button>
                }
              >
                <p className="text-muted">{t("admin.rep.closeIntro")}</p>
                <FormField label={t("admin.rep.note")}>
                  <Textarea value={note} onChange={(e) => setNote(e.target.value)} maxLength={1000} className="min-h-24" />
                </FormField>
                {closing === "dismissed" && (
                  <Checkbox label={t("admin.rep.badFaith")} hint={t("admin.rep.badFaithHint")} checked={malicious} onChange={(e) => setMalicious(e.target.checked)} />
                )}
              </Modal>
            </div>
          );
        }}
      </QueryView>
    </RequireArea>
  );
}

/** Actions against one account, with a form to add one and lift active ones. */
export function ModerationPanel({ userId, reportId, actions, onChanged, canAct }: { userId: string; reportId?: string; actions: ActionRow[]; onChanged: () => void; canAct: boolean }) {
  const { t, formatDate } = useI18n();
  const { run, busy } = useMutation();
  const [action, setAction] = useState(ACTIONS[0]!);
  const [days, setDays] = useState("7");
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string>();
  const [lifting, setLifting] = useState<ActionRow | null>(null);
  async function submit() {
    if (!reason.trim()) {
      setError(t("admin.ops.reasonRequired"));
      return;
    }
    setError(undefined);
    const body = { user_id: userId, action, reason: reason.trim(), days: action === "temporary_suspension" ? Number(days) : null, report_id: reportId ?? null };
    if (await run("act", "/api/backend/admin/moderation/actions", "POST", body, t("admin.mod.applied"))) {
      setReason("");
      onChanged();
    }
  }
  return (
    <Card title={t("admin.mod.title")}>
      {actions.length === 0 ? (
        <p className="text-muted">{t("admin.mod.none")}</p>
      ) : (
        <ul className="divide-y divide-line">
          {actions.map((a) => (
            <li key={a.id} className="flex flex-wrap items-start justify-between gap-3 py-3">
              <div>
                <p className="font-medium">
                  {t(`modAction.${a.action}`)} {a.active && <span className="text-sm text-danger">· {t("admin.mod.active")}</span>}
                </p>
                <p className="text-sm">{a.reason}</p>
                <p className="text-sm text-muted">
                  {a.created_by} · {formatDate(a.created_at)}
                  {a.ends_at && ` · ${t("admin.mod.until", { when: formatDate(a.ends_at) })}`}
                  {a.lifted_at && ` · ${t("admin.mod.lifted", { when: formatDate(a.lifted_at) })}`}
                </p>
              </div>
              {canAct && a.active && <Button variant="secondary" onClick={() => setLifting(a)}>{t("admin.mod.lift")}</Button>}
            </li>
          ))}
        </ul>
      )}
      {canAct && (
        <div className="mt-6 space-y-4 border-t border-line pt-4">
          <h3 className="font-semibold">{t("admin.mod.add")}</h3>
          <div className="grid gap-4 sm:grid-cols-2">
            <FormField label={t("admin.mod.action")} hint={t(`admin.mod.hint.${action}`)}>
              <Select value={action} onChange={(e) => setAction(e.target.value)}>
                {ACTIONS.map((a) => <option key={a} value={a}>{t(`modAction.${a}`)}</option>)}
              </Select>
            </FormField>
            {action === "temporary_suspension" && (
              <FormField label={t("admin.mod.days")}>
                <Input type="number" min={1} value={days} onChange={(e) => setDays(e.target.value)} />
              </FormField>
            )}
          </div>
          <FormField label={t("admin.prof.reasonForMember")} error={error}>
            <Textarea value={reason} maxLength={1000} onChange={(e) => setReason(e.target.value)} className="min-h-24" />
          </FormField>
          <Button variant={action.includes("suspension") ? "danger" : "primary"} loading={busy === "act"} onClick={submit}>
            {t("admin.mod.apply")}
          </Button>
        </div>
      )}
      <ReasonDialog
        open={lifting !== null}
        title={t("admin.mod.lift")}
        busy={busy === "lift"}
        onClose={() => setLifting(null)}
        onConfirm={async (r) => {
          const ok = await run("lift", `/api/backend/admin/moderation/actions/${lifting!.id}/lift`, "POST", { reason: r }, t("admin.mod.liftedDone"));
          if (ok) onChanged();
          return !!ok;
        }}
      />
    </Card>
  );
}

/** Moderation history for one account (used on the user page). */
export function UserModeration({ userId }: { userId: string }) {
  const can = useCan();
  const { query } = usePaged<ActionRow>(`/api/backend/admin/moderation/actions?user=${userId}`);
  return <ModerationPanel userId={userId} actions={query.data ?? []} onChanged={query.reload} canAct={can("moderation")} />;
}
