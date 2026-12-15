"use client";

import { Alert, Button, Card, DataTable, Input, FormField, useI18n } from "@thudakkam/shared/components";
import { BackLink, type ProfileData, ProfileSections, QueryView, useMutation, usePaged } from "@thudakkam/shared/profile";
import { useApiQuery } from "@thudakkam/shared/components";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useState } from "react";

import { PageTitle, RequireArea, useCan } from "./admin-shell";
import { CaseStatus, Facts, Filter, FilterBar, ReasonDialog, qs } from "./ops";
import { localePath } from "@thudakkam/shared/i18n";

/* Profile approval (moderation of submitted profiles) and photo review. Approval is separate from
 * identity verification: an approved profile can still be unverified and vice versa. Only approved
 * profiles appear in discovery (enforced by the backend). */

interface QueueRow {
  id: string;
  profile_code: string;
  display_name: string;
  status: string;
  completeness_pct: number;
  created_via: string;
  submitted_at: string | null;
  updated_at: string;
  version: number;
}

interface ProfileDetail {
  id: string;
  profile_code: string;
  status: string;
  status_reason_text: string;
  completeness_pct: number;
  version: number;
  display_name?: string;
  submitted_at: string | null;
  approved_at: string | null;
  account_status: string | null;
  identity_verification: { status: string; verified: boolean } | null;
  photos: { id: string; moderation_status: string; is_primary: boolean }[];
  reviews: { decision: string; reason: string; reviewer: string; profile_version: number; created_at: string }[];
}

interface PhotoRow {
  id: string;
  profile_code: string;
  is_primary: boolean;
  moderation_status: string;
  uploaded_by_self: boolean;
  created_at: string;
}

const SECTIONS = ["identity", "personal", "religion", "location", "education_career", "about", "family", "horoscope"];
const PROFILE_STATUSES = ["submitted", "changes_required", "approved", "rejected", "draft", "paused"];

export function AdminPhoto({ id, alt, className }: { id: string; alt: string; className?: string }) {
  // Streamed through the admin BFF; the backend checks photos.review and audits the view.
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={`/api/backend/admin/photos/${id}/file`} alt={alt} loading="lazy" className={className ?? "h-40 w-40 rounded-md object-cover"} />;
}

export function ProfileQueuePage() {
  const { t } = useI18n();
  const can = useCan();
  const params = useSearchParams();
  const [tab, setTab] = useState(params.get("tab") === "photos" || !can("profiles") ? "photos" : "profiles");
  return (
    <RequireArea area={["profiles", "photos"]}>
      <PageTitle intro={t("admin.prof.intro")}>{t("admin.nav_profiles")}</PageTitle>
      <div role="tablist" aria-label={t("admin.nav_profiles")} className="mb-4 flex gap-2">
        {can("profiles") && (
          <Button role="tab" aria-selected={tab === "profiles"} variant={tab === "profiles" ? "primary" : "secondary"} onClick={() => setTab("profiles")}>
            {t("admin.prof.tabProfiles")}
          </Button>
        )}
        {can("photos") && (
          <Button role="tab" aria-selected={tab === "photos"} variant={tab === "photos" ? "primary" : "secondary"} onClick={() => setTab("photos")}>
            {t("admin.prof.tabPhotos")}
          </Button>
        )}
      </div>
      {tab === "profiles" ? <ProfileQueue /> : <PhotoQueue />}
    </RequireArea>
  );
}

function ProfileQueue() {
  const { t, locale, formatDate } = useI18n();
  const [status, setStatus] = useState("submitted");
  const [search, setSearch] = useState("");
  const [applied, setApplied] = useState("");
  const { query, pager } = usePaged<QueueRow>(`/api/backend/admin/profiles${qs({ status, search: applied })}`);
  return (
    <>
      <FilterBar>
        <Filter label={t("admin.ops.status")} value={status} onChange={setStatus} options={PROFILE_STATUSES.map((s) => [s, t(`caseStatus.${s}`)])} />
        <form
          className="flex items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            setApplied(search.trim());
          }}
        >
          <FormField label={t("admin.ops.profileCode")}>
            <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="TH-" />
          </FormField>
          <Button type="submit" variant="secondary">{t("common.search")}</Button>
        </form>
      </FilterBar>
      <QueryView query={query}>
        {(rows) => (
          <DataTable
            caption={t("admin.prof.tabProfiles")}
            rows={rows}
            rowKey={(r) => r.id}
            columns={[
              { key: "code", header: t("admin.ops.profileCode"), cell: (r) => <Link href={localePath(locale, `/profiles/${r.id}`)}>{r.profile_code}</Link> },
              { key: "name", header: t("admin.ops.name"), cell: (r) => r.display_name || "—" },
              { key: "status", header: t("admin.ops.status"), cell: (r) => <CaseStatus status={r.status} /> },
              { key: "complete", header: t("admin.prof.completeness"), cell: (r) => `${r.completeness_pct}%` },
              { key: "via", header: t("admin.prof.createdVia"), cell: (r) => t(`admin.prof.via.${r.created_via}`) },
              { key: "submitted", header: t("admin.ops.submitted"), cell: (r) => formatDate(r.submitted_at) },
            ]}
          />
        )}
      </QueryView>
      <div className="mt-4">{pager}</div>
    </>
  );
}

function PhotoQueue() {
  const { t, formatDate } = useI18n();
  const [status, setStatus] = useState("pending");
  const { query, pager } = usePaged<PhotoRow>(`/api/backend/admin/photos${qs({ status })}`);
  const { run, busy } = useMutation();
  const [rejecting, setRejecting] = useState<PhotoRow | null>(null);
  return (
    <>
      <FilterBar>
        <Filter label={t("admin.ops.status")} value={status} onChange={setStatus} options={["pending", "approved", "rejected"].map((s) => [s, t(`caseStatus.${s}`)])} />
      </FilterBar>
      <QueryView query={query} empty={(d) => d.length === 0}>
        {(rows) => (
          <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {rows.map((p) => (
              <li key={p.id} className="space-y-2 rounded-lg border border-line bg-surface p-3">
                <AdminPhoto id={p.id} alt={t("admin.prof.photoOf", { code: p.profile_code })} className="aspect-square w-full rounded-md object-cover" />
                <p className="text-sm">
                  {p.profile_code} · <CaseStatus status={p.moderation_status} />
                </p>
                <p className="text-sm text-muted">
                  {p.uploaded_by_self ? t("admin.prof.uploadedBySelf") : t("admin.prof.uploadedByOther")} · {formatDate(p.created_at)}
                </p>
                {p.moderation_status === "pending" && (
                  <div className="flex flex-wrap gap-2">
                    <Button loading={busy === `a${p.id}`} onClick={async () => (await run(`a${p.id}`, `/api/backend/admin/photos/${p.id}/decision`, "POST", { decision: "approve" }, t("admin.prof.photoApproved"))) && query.reload()}>
                      {t("admin.ops.approve")}
                    </Button>
                    <Button variant="secondary" onClick={() => setRejecting(p)}>{t("admin.ops.reject")}</Button>
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </QueryView>
      <div className="mt-4">{pager}</div>
      <ReasonDialog
        open={rejecting !== null}
        title={t("admin.prof.rejectPhoto")}
        busy={busy === "reject"}
        danger
        onClose={() => setRejecting(null)}
        onConfirm={async (reason) => {
          const ok = await run("reject", `/api/backend/admin/photos/${rejecting!.id}/decision`, "POST", { decision: "reject", reason }, t("admin.prof.photoRejected"));
          if (ok) query.reload();
          return !!ok;
        }}
      />
    </>
  );
}

type Decision = "approve" | "request_changes" | "reject";

export function ProfileDetailPage({ id }: { id: string }) {
  const { t, locale, formatDate } = useI18n();
  const can = useCan();
  const query = useApiQuery<ProfileDetail>(`/api/backend/admin/profiles/${id}`);
  const { run, busy } = useMutation();
  const [deciding, setDeciding] = useState<Decision | null>(null);
  return (
    <RequireArea area="profiles">
      <BackLink href={localePath(locale, `/profiles`)}>{t("admin.nav_profiles")}</BackLink>
      <QueryView query={query}>
        {(p) => (
          <div className="space-y-6">
            <PageTitle intro={t("admin.prof.detailIntro")} actions={<CaseStatus status={p.status} />}>
              {String(p.display_name ?? "")} · {p.profile_code}
            </PageTitle>
            <Card title={t("admin.prof.summary")}>
              <Facts
                rows={[
                  [t("admin.ops.submitted"), formatDate(p.submitted_at)],
                  [t("admin.prof.approvedAt"), formatDate(p.approved_at)],
                  [t("admin.prof.completeness"), `${p.completeness_pct}%`],
                  [t("admin.prof.version"), p.version],
                  [t("admin.prof.accountStatus"), p.account_status ? t(`status.${p.account_status}`) : "—"],
                  [t("admin.prof.identity"), p.identity_verification ? <CaseStatus status={p.identity_verification.status} /> : "—"],
                ]}
              />
              <p className="mt-4 text-sm text-muted">{t("admin.prof.separateFromVerification")}</p>
              {p.status_reason_text && <Alert tone="warning" title={t("admin.prof.lastReason")}>{p.status_reason_text}</Alert>}
            </Card>

            {p.status === "submitted" ? (
              <Card title={t("admin.prof.decide")}>
                <div className="flex flex-wrap gap-3">
                  <Button onClick={() => setDeciding("approve")}>{t("admin.ops.approve")}</Button>
                  <Button variant="secondary" onClick={() => setDeciding("request_changes")}>{t("admin.prof.requestChanges")}</Button>
                  <Button variant="danger" onClick={() => setDeciding("reject")}>{t("admin.ops.reject")}</Button>
                </div>
              </Card>
            ) : (
              <Alert tone="info">{t("admin.prof.notSubmitted")}</Alert>
            )}

            {p.photos.length > 0 && (
              <Card title={t("admin.prof.photos")}>
                {can("photos") ? (
                  <ul className="flex flex-wrap gap-3">
                    {p.photos.map((ph) => (
                      <li key={ph.id} className="space-y-1">
                        <AdminPhoto id={ph.id} alt={t("admin.prof.photoOf", { code: p.profile_code })} />
                        <CaseStatus status={ph.moderation_status} />
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-muted">{t("admin.prof.photoCount", { count: p.photos.length })}</p>
                )}
              </Card>
            )}

            <ProfileSections profile={p as unknown as ProfileData} sections={SECTIONS} actions={() => null} editing={null} renderForm={() => null} />

            <Card title={t("admin.prof.reviews")}>
              {p.reviews.length === 0 ? (
                <p className="text-muted">{t("admin.prof.noReviews")}</p>
              ) : (
                <ol className="space-y-2">
                  {p.reviews.map((r, i) => (
                    <li key={i} className="rounded-md border border-line p-3">
                      <p className="font-medium">
                        {t(`admin.prof.decision.${r.decision}`)} · <span className="text-sm font-normal text-muted">{r.reviewer} · {formatDate(r.created_at)} · v{r.profile_version}</span>
                      </p>
                      {r.reason && <p className="text-sm">{r.reason}</p>}
                    </li>
                  ))}
                </ol>
              )}
            </Card>

            <ReasonDialog
              open={deciding !== null}
              title={deciding ? t(`admin.prof.decision.${deciding}`) : ""}
              intro={deciding ? t(`admin.prof.decisionIntro.${deciding}`) : undefined}
              required={deciding !== "approve"}
              label={t("admin.prof.reasonForMember")}
              danger={deciding === "reject"}
              busy={busy === "decide"}
              onClose={() => setDeciding(null)}
              onConfirm={async (reason) => {
                const result = await run("decide", `/api/backend/admin/profiles/${p.id}/decision`, "POST", { decision: deciding, reason, version: p.version }, t("admin.prof.decided"));
                if (result) query.setData(result.data as ProfileDetail);
                else query.reload();
                return !!result;
              }}
            />
          </div>
        )}
      </QueryView>
    </RequireArea>
  );
}
