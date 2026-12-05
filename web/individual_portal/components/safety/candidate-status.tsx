"use client";

import { Alert, Button, Card, FormField, Select, uploadForm, useApiQuery, useErrorMessage, useI18n, useToast } from "@thudakkam/shared/components";
import { type ProfileData, ProfileSections, QueryView, useMutation } from "@thudakkam/shared/profile";
import Link from "next/link";
import { type FormEvent, useState } from "react";

/* The candidate's own profile approval status and identity verification. Approval (a moderator
 * checks the profile follows the guidelines) and identity verification (a document check) are
 * separate; only approved profiles are shown to other members. */

const SECTIONS = ["identity", "personal", "religion", "location", "education_career", "about", "family", "horoscope"];
const STATUS_TONE: Record<string, "info" | "success" | "warning" | "danger"> = {
  draft: "info",
  submitted: "info",
  approved: "success",
  changes_required: "warning",
  rejected: "danger",
  paused: "info",
};

export function ProfileStatusPage() {
  const { t, locale } = useI18n();
  const query = useApiQuery<ProfileData & { status_reason_text: string; completeness_pct: number }>("/api/backend/candidate/profile");
  const { run, busy } = useMutation();
  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-semibold">{t("safety.profile.title")}</h1>
      <QueryView query={query}>
        {(p) => {
          const status = String(p.status);
          return (
            <>
              <Alert tone={STATUS_TONE[status] ?? "info"} title={t(`caseStatus.${status}`)}>
                {t(`safety.profile.explain.${status}`)}
                {p.status_reason_text && status !== "approved" && (
                  <span className="mt-2 block">
                    <strong>{t("safety.profile.reason")}:</strong> {p.status_reason_text}
                  </span>
                )}
              </Alert>
              <Card title={t("safety.profile.summary")}>
                <p>{t("safety.profile.completeness", { pct: p.completeness_pct })}</p>
                <p className="mt-2 text-sm text-muted">{t("safety.profile.editWhere")}</p>
                <div className="mt-4 flex flex-wrap gap-3">
                  {(status === "draft" || status === "changes_required") && (
                    <Button
                      loading={busy === "submit"}
                      onClick={async () => {
                        const r = await run("submit", "/api/backend/candidate/profile/submit", "POST", {}, t("safety.profile.submitted"));
                        if (r) query.setData(r.data as typeof p);
                      }}
                    >
                      {t("safety.profile.submit")}
                    </Button>
                  )}
                  <Link className="inline-flex min-h-touch items-center" href={`/${locale}/candidate/verification`}>
                    {t("safety.verification.title")}
                  </Link>
                </div>
              </Card>
              <ProfileSections profile={p} sections={SECTIONS} actions={() => null} editing={null} renderForm={() => null} />
            </>
          );
        }}
      </QueryView>
    </div>
  );
}

interface VerificationStatus {
  status: string;
  verified: boolean;
  can_submit: boolean;
  document_types: string[];
  latest: { id: string; document_type: string; status: string; submitted_at: string; decided_at: string | null; reason: string } | null;
}

export function VerificationPage() {
  const { t, locale, formatDate } = useI18n();
  const toast = useToast();
  const errorMessage = useErrorMessage();
  const query = useApiQuery<VerificationStatus>("/api/backend/candidate/verification");
  const { run, busy } = useMutation();
  const [docType, setDocType] = useState("");
  const [front, setFront] = useState<File | null>(null);
  const [back, setBack] = useState<File | null>(null);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string>();

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!docType || !front) {
      setError(t("safety.verification.incomplete"));
      return;
    }
    setSending(true);
    setError(undefined);
    try {
      const form = new FormData();
      form.append("document_type", docType);
      form.append("front", front);
      if (back) form.append("back", back);
      const r = await uploadForm<VerificationStatus>("/api/backend/candidate/verification", form, locale);
      toast(t("safety.verification.sent"));
      setFront(null);
      setBack(null);
      query.setData(r.data);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSending(false);
    }
  }

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-semibold">{t("safety.verification.title")}</h1>
      <QueryView query={query}>
        {(v) => (
          <>
            <Alert tone={v.verified ? "success" : v.status === "rejected" ? "danger" : v.status === "resubmission_required" ? "warning" : "info"} title={t(`caseStatus.${v.status}`)}>
              {t(`safety.verification.explain.${v.status}`)}
              {v.latest?.reason && !v.verified && (
                <span className="mt-2 block">
                  <strong>{t("safety.profile.reason")}:</strong> {v.latest.reason}
                </span>
              )}
            </Alert>
            {v.latest?.status === "pending" && (
              <Card title={t("safety.verification.waiting")}>
                <p>{t("safety.verification.submittedOn", { type: t(`docType.${v.latest.document_type}`), when: formatDate(v.latest.submitted_at) })}</p>
                <Button
                  className="mt-4"
                  variant="secondary"
                  loading={busy === "withdraw"}
                  onClick={async () => {
                    const r = await run("withdraw", `/api/backend/candidate/verification/${v.latest!.id}/withdraw`, "POST", {}, t("safety.verification.withdrawn"));
                    if (r) query.setData(r.data as VerificationStatus);
                  }}
                >
                  {t("safety.verification.withdraw")}
                </Button>
              </Card>
            )}
            {v.can_submit && (
              <Card title={t("safety.verification.upload")}>
                <form className="space-y-4" onSubmit={submit}>
                  <Alert tone="info">{t("safety.verification.privacy")}</Alert>
                  <FormField label={t("safety.verification.documentType")}>
                    <Select value={docType} onChange={(e) => setDocType(e.target.value)} required>
                      <option value="">{t("safety.report.choose")}</option>
                      {v.document_types.map((d) => (
                        <option key={d} value={d}>{t(`docType.${d}`)}</option>
                      ))}
                    </Select>
                  </FormField>
                  <FormField label={t("safety.verification.front")} hint={t("safety.verification.fileHint")}>
                    <input type="file" accept="image/jpeg,image/png,image/webp" className="block w-full" onChange={(e) => setFront(e.target.files?.[0] ?? null)} />
                  </FormField>
                  <FormField label={t("safety.verification.back")} optionalLabel={t("common.optional")}>
                    <input type="file" accept="image/jpeg,image/png,image/webp" className="block w-full" onChange={(e) => setBack(e.target.files?.[0] ?? null)} />
                  </FormField>
                  {error && <Alert tone="danger">{error}</Alert>}
                  <Button type="submit" loading={sending}>{t("safety.verification.send")}</Button>
                </form>
              </Card>
            )}
            {!v.can_submit && !v.verified && v.latest?.status !== "pending" && <Alert tone="info">{t("safety.verification.unavailable")}</Alert>}
          </>
        )}
      </QueryView>
    </div>
  );
}
