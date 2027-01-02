"use client";

import { Alert, Button, Card, FormField, Select, uploadForm, useApiQuery, useErrorMessage, useI18n, useToast } from "@thudakkam/shared/components";
import { PageHeader } from "@/components/page-header";
import { QueryView, useMutation } from "@thudakkam/shared/profile";
import { type FormEvent, useState } from "react";

/* Identity verification (a document check). It is separate from profile approval (a moderator
 * checks the profile follows the guidelines; see components/candidate/self-service.tsx). */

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
      <PageHeader art="verification" title={t("safety.verification.title")} />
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
