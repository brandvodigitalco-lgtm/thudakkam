"use client";

import { Alert, Button, Card, DataTable, FormField, Input, useApiQuery, useI18n } from "@thudakkam/shared/components";
import { BackLink, QueryView, useMutation, usePaged } from "@thudakkam/shared/profile";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useState } from "react";

import { PageTitle, RequireArea, useAdmin, useCan } from "./admin-shell";
import { CaseStatus, Facts, Filter, FilterBar, ReasonDialog, qs } from "./ops";
import { localePath } from "@thudakkam/shared/i18n";

/* Identity verification review. No external provider is connected (decision D-4 is open), so
 * cases are reviewed by hand. Documents are visible only to the reviewer the case is assigned to,
 * only while it is pending, streamed through the API with no-store caching, and every opening is
 * recorded in the audit log by the backend. */

interface CaseRow {
  id: string;
  profile_code: string | null;
  document_type: string;
  status: string;
  submitted_at: string;
  assigned_to: { id: string; name: string } | null;
  decided_at: string | null;
  version: number;
}

interface CaseDetail extends CaseRow {
  decision_reason: string;
  decided_by: string | null;
  applicant: { full_name: string; date_of_birth: string | null; profile_status: string | null };
  documents: { id: string; side: string; content_type: string; size_bytes: number }[];
  document_count: number;
  can_open_documents: boolean;
  documents_purged: boolean;
  history: { status: string; document_type: string; submitted_at: string; decided_at: string | null; reason: string }[];
}

const STATUSES = ["pending", "approved", "rejected", "resubmission_required", "withdrawn"];
const DOC_TYPES = ["passport", "driving_licence", "voter_id", "pan_card", "aadhaar_masked"];

export function VerificationQueuePage() {
  const { t, locale, formatDate } = useI18n();
  const params = useSearchParams();
  const [status, setStatus] = useState("pending");
  const [assigned, setAssigned] = useState(params.get("assigned") ?? "");
  const [docType, setDocType] = useState("");
  const [search, setSearch] = useState("");
  const [applied, setApplied] = useState("");
  const { query, pager } = usePaged<CaseRow>(`/api/backend/admin/verification${qs({ status, assigned, document_type: docType, search: applied })}`);
  return (
    <RequireArea area="verification">
      <PageTitle intro={t("admin.ver.intro")}>{t("admin.nav_verification")}</PageTitle>
      <FilterBar>
        <Filter label={t("admin.ops.status")} value={status} onChange={setStatus} options={STATUSES.map((s) => [s, t(`caseStatus.${s}`)])} />
        <Filter
          label={t("admin.ops.assignment")}
          value={assigned}
          onChange={setAssigned}
          options={[["", t("admin.ops.anyone")], ["me", t("admin.ops.assignedToMe")], ["unassigned", t("admin.ops.unassigned")]]}
        />
        <Filter label={t("admin.ver.documentType")} value={docType} onChange={setDocType} options={[["", t("admin.ops.all")], ...DOC_TYPES.map((d): [string, string] => [d, t(`docType.${d}`)])]} />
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
            caption={t("admin.nav_verification")}
            rows={rows}
            rowKey={(r) => r.id}
            columns={[
              { key: "case", header: t("admin.ver.case"), cell: (r) => <Link href={localePath(locale, `/verification/${r.id}`)}>{r.profile_code ?? r.id.slice(0, 8)}</Link> },
              { key: "type", header: t("admin.ver.documentType"), cell: (r) => t(`docType.${r.document_type}`) },
              { key: "status", header: t("admin.ops.status"), cell: (r) => <CaseStatus status={r.status} /> },
              { key: "assigned", header: t("admin.ops.assignedTo"), cell: (r) => r.assigned_to?.name ?? t("admin.ops.unassigned") },
              { key: "submitted", header: t("admin.ops.submitted"), cell: (r) => formatDate(r.submitted_at) },
            ]}
          />
        )}
      </QueryView>
      <div className="mt-4">{pager}</div>
    </RequireArea>
  );
}

type Decision = "approve" | "reject" | "request_resubmission";

export function VerificationDetailPage({ id }: { id: string }) {
  const { t, locale, formatDate } = useI18n();
  const me = useAdmin();
  const can = useCan();
  const query = useApiQuery<CaseDetail>(`/api/backend/admin/verification/${id}`);
  const { run, busy } = useMutation();
  const [deciding, setDeciding] = useState<Decision | null>(null);
  const [shown, setShown] = useState<string | null>(null);
  return (
    <RequireArea area="verification">
      <BackLink href={localePath(locale, `/verification`)}>{t("admin.nav_verification")}</BackLink>
      <QueryView query={query}>
        {(c) => {
          const mine = c.assigned_to?.id === me.id;
          const pending = c.status === "pending";
          const assign = async (release: boolean) => {
            const r = await run("assign", `/api/backend/admin/verification/${c.id}/assign`, "POST", { release }, release ? t("admin.ops.released") : t("admin.ops.taken"));
            if (r) query.setData(r.data as CaseDetail);
            setShown(null);
          };
          return (
            <div className="space-y-6">
              <PageTitle actions={<CaseStatus status={c.status} />}>{t("admin.ver.caseTitle", { code: c.profile_code ?? "—" })}</PageTitle>
              <Card title={t("admin.ver.compare")}>
                <Facts
                  rows={[
                    [t("admin.ver.nameOnAccount"), c.applicant.full_name],
                    [t("admin.ver.dateOfBirth"), c.applicant.date_of_birth ?? "—"],
                    [t("admin.ver.documentType"), t(`docType.${c.document_type}`)],
                    [t("admin.ver.profileStatus"), c.applicant.profile_status ? t(`caseStatus.${c.applicant.profile_status}`) : "—"],
                    [t("admin.ops.submitted"), formatDate(c.submitted_at)],
                    [t("admin.ops.assignedTo"), c.assigned_to?.name ?? t("admin.ops.unassigned")],
                  ]}
                />
                {c.decision_reason && <p className="mt-4"><span className="text-muted">{t("admin.ops.reason")}:</span> {c.decision_reason}</p>}
                {c.decided_by && <p className="text-sm text-muted">{t("admin.ops.decidedBy", { name: c.decided_by, when: formatDate(c.decided_at) })}</p>}
              </Card>

              {pending && (
                <Card title={t("admin.ver.review")}>
                  <div className="flex flex-wrap gap-3">
                    {!c.assigned_to && <Button loading={busy === "assign"} onClick={() => assign(false)}>{t("admin.ops.take")}</Button>}
                    {mine && <Button variant="secondary" loading={busy === "assign"} onClick={() => assign(true)}>{t("admin.ops.release")}</Button>}
                    {c.assigned_to && !mine && <p className="text-muted">{t("admin.ver.assignedElsewhere", { name: c.assigned_to.name })}</p>}
                  </div>
                  {mine && (
                    <>
                      <div className="mt-6 space-y-3">
                        <h3 className="font-semibold">{t("admin.ver.documents", { count: c.document_count })}</h3>
                        {!can("verificationDocs") && <Alert tone="info">{t("admin.ver.noDocPermission")}</Alert>}
                        {c.documents_purged && <Alert tone="info">{t("admin.ver.purged")}</Alert>}
                        <Alert tone="warning">{t("admin.ver.docWarning")}</Alert>
                        <div className="flex flex-wrap gap-3">
                          {c.documents.map((d) => (
                            <Button key={d.id} variant={shown === d.id ? "primary" : "secondary"} onClick={() => setShown(shown === d.id ? null : d.id)}>
                              {shown === d.id ? t("admin.ver.hide", { side: t(`admin.ver.side.${d.side}`) }) : t("admin.ver.show", { side: t(`admin.ver.side.${d.side}`) })}
                            </Button>
                          ))}
                        </div>
                        {shown && (
                          // Streamed through the BFF from the private store; never cached.
                          // eslint-disable-next-line @next/next/no-img-element
                          <img
                            src={`/api/backend/admin/verification/${c.id}/documents/${shown}`}
                            alt={t("admin.ver.documentImage")}
                            className="max-h-[70vh] w-auto max-w-full rounded-md border border-line"
                            referrerPolicy="no-referrer"
                          />
                        )}
                      </div>
                      <div className="mt-6 flex flex-wrap gap-3 border-t border-line pt-4">
                        <Button onClick={() => setDeciding("approve")}>{t("admin.ops.approve")}</Button>
                        <Button variant="secondary" onClick={() => setDeciding("request_resubmission")}>{t("admin.ver.requestResubmission")}</Button>
                        <Button variant="danger" onClick={() => setDeciding("reject")}>{t("admin.ops.reject")}</Button>
                      </div>
                    </>
                  )}
                </Card>
              )}

              <Card title={t("admin.ver.earlier")}>
                {c.history.length === 0 ? (
                  <p className="text-muted">{t("admin.ver.noEarlier")}</p>
                ) : (
                  <ul className="divide-y divide-line">
                    {c.history.map((h, i) => (
                      <li key={i} className="py-2">
                        <CaseStatus status={h.status} /> {t(`docType.${h.document_type}`)} · <span className="text-sm text-muted">{formatDate(h.submitted_at)}</span>
                        {h.reason && <p className="text-sm">{h.reason}</p>}
                      </li>
                    ))}
                  </ul>
                )}
              </Card>

              <ReasonDialog
                open={deciding !== null}
                title={deciding ? t(`admin.ver.decision.${deciding}`) : ""}
                required={deciding !== "approve"}
                label={t("admin.prof.reasonForMember")}
                danger={deciding === "reject"}
                busy={busy === "decide"}
                onClose={() => setDeciding(null)}
                onConfirm={async (reason) => {
                  const r = await run("decide", `/api/backend/admin/verification/${c.id}/decision`, "POST", { decision: deciding, reason, version: c.version }, t("admin.ver.decided"));
                  if (r) {
                    setShown(null);
                    query.setData(r.data as CaseDetail);
                  } else query.reload();
                  return !!r;
                }}
              />
            </div>
          );
        }}
      </QueryView>
    </RequireArea>
  );
}
