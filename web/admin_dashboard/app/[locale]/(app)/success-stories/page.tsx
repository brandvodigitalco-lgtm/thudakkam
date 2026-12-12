"use client";

import {
  Alert,
  Badge,
  Button,
  Card,
  ErrorState,
  FormField,
  LoadingBlock,
  Modal,
  Pagination,
  SegmentedTabs,
  Textarea,
  api,
  useApiQuery,
  useErrorMessage,
  useI18n,
  useToast,
} from "@thudakkam/shared/components";
import { useState } from "react";

import { PageTitle, RequireArea } from "@/components/admin-shell";

type Status = "pending" | "approved" | "rejected" | "withdrawn";
type Decision = "approve" | "reject" | "unpublish";

interface Story {
  id: string;
  couple_names: string;
  partner_profile_code: string;
  story: string;
  how_met: string;
  location: string;
  show_location: boolean;
  married_on: string | null;
  has_photo: boolean;
  consent_photo: boolean;
  status: Status;
  decision_reason: string;
  submitter_name: string;
  created_at: string;
}

const STATUSES: Status[] = ["pending", "approved", "rejected", "withdrawn"];

/** Members' success stories. Nothing reaches the public website until someone here publishes it. */
export default function SuccessStoriesAdmin() {
  const { t, locale, formatDate } = useI18n();
  const toast = useToast();
  const errorMessage = useErrorMessage();
  const [status, setStatus] = useState<Status>("pending");
  const [page, setPage] = useState(1);
  const stories = useApiQuery<Story[]>(`/api/backend/admin/success-stories?status=${status}&page=${page}`);
  const [pending, setPending] = useState<{ story: Story; decision: Decision } | null>(null);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  async function decide(story: Story, decision: Decision, why = "") {
    setBusy(true);
    setError(undefined);
    try {
      const r = await api(`/api/backend/admin/success-stories/${story.id}/decision`, { method: "POST", body: { decision, reason: why }, locale });
      toast(r.message || t(`admin.stories.${decision}`));
      setPending(null);
      setReason("");
      stories.reload();
    } catch (err) {
      if (pending) setError(errorMessage(err));
      else toast(errorMessage(err), "danger");
    } finally {
      setBusy(false);
    }
  }

  return (
    <RequireArea area="cms">
      <PageTitle intro={t("admin.stories.intro")}>{t("admin.stories.title")}</PageTitle>
      <div className="mb-4">
        <SegmentedTabs
          idPrefix="stories"
          label={t("common.status")}
          tabs={STATUSES.map((s) => ({ key: s, label: t(`match.story.status.${s}`) }))}
          value={status}
          onChange={(s) => {
            setStatus(s);
            setPage(1);
          }}
        />
      </div>
      {stories.loading && !stories.data && <LoadingBlock />}
      {stories.error && <ErrorState onRetry={stories.reload} />}
      {stories.data && stories.data.length === 0 && <p className="text-muted">{t("admin.stories.empty")}</p>}
      {stories.data && stories.data.length > 0 && (
        <div className="space-y-4">
          {stories.data.map((s) => (
            <Card key={s.id} title={s.couple_names}>
              <dl className="mb-3 grid gap-x-6 gap-y-1 text-sm sm:grid-cols-2">
                <div>
                  <dt className="inline text-muted">{t("admin.stories.submitter")}: </dt>
                  <dd className="inline">{s.submitter_name}</dd>
                </div>
                <div>
                  <dt className="inline text-muted">{t("common.created")}: </dt>
                  <dd className="inline">{formatDate(s.created_at)}</dd>
                </div>
                {s.partner_profile_code && (
                  <div>
                    <dt className="inline text-muted">{t("admin.stories.partnerCode")}: </dt>
                    <dd className="inline">{s.partner_profile_code}</dd>
                  </div>
                )}
                {s.location && (
                  <div>
                    <dt className="inline text-muted">{t("match.story.location")}: </dt>
                    <dd className="inline">{s.show_location ? s.location : t("admin.stories.locationHidden", { location: s.location })}</dd>
                  </div>
                )}
                {s.married_on && (
                  <div>
                    <dt className="inline text-muted">{t("match.story.marriedOn")}: </dt>
                    <dd className="inline">{formatDate(s.married_on)}</dd>
                  </div>
                )}
                <div>
                  <dt className="inline text-muted">{t("admin.stories.photo")}: </dt>
                  <dd className="inline">
                    {!s.has_photo ? t("admin.stories.noPhoto") : <Badge tone={s.consent_photo ? "success" : "neutral"}>{s.consent_photo ? t("admin.stories.photoPublic") : t("admin.stories.photoPrivate")}</Badge>}
                  </dd>
                </div>
              </dl>
              {s.how_met && <p className="mb-2 text-sm text-muted">{s.how_met}</p>}
              <p className="whitespace-pre-line">{s.story}</p>
              {s.has_photo && (
                // Streamed by the API after the permission check; never a storage URL.
                // eslint-disable-next-line @next/next/no-img-element
                <img src={`/api/backend/admin/success-stories/${s.id}/photo`} alt={t("admin.stories.photo")} className="mt-3 h-40 w-auto rounded-lg object-cover" />
              )}
              {s.decision_reason && <p className="mt-3 text-sm text-muted">{t("match.story.reason", { reason: s.decision_reason })}</p>}
              <div className="mt-4 flex flex-wrap gap-2">
                {s.status === "pending" && (
                  <>
                    <Button loading={busy} onClick={() => decide(s, "approve")}>{t("admin.stories.approve")}</Button>
                    <Button variant="secondary" onClick={() => setPending({ story: s, decision: "reject" })}>{t("admin.stories.reject")}</Button>
                  </>
                )}
                {s.status === "approved" && (
                  <Button variant="danger" onClick={() => setPending({ story: s, decision: "unpublish" })}>{t("admin.stories.unpublish")}</Button>
                )}
              </div>
            </Card>
          ))}
          {stories.meta && <Pagination page={stories.meta.page} totalPages={stories.meta.total_pages} onChange={setPage} />}
        </div>
      )}
      <Modal
        open={pending !== null}
        title={pending ? t(`admin.stories.${pending.decision}`) : ""}
        onClose={() => {
          setPending(null);
          setError(undefined);
        }}
        footer={
          <Button loading={busy} disabled={!reason.trim()} onClick={() => pending && decide(pending.story, pending.decision, reason.trim())}>
            {pending ? t(`admin.stories.${pending.decision}`) : ""}
          </Button>
        }
      >
        <FormField label={t("admin.stories.reason")}>
          <Textarea value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} />
        </FormField>
        {error && <Alert tone="danger">{error}</Alert>}
      </Modal>
    </RequireArea>
  );
}
