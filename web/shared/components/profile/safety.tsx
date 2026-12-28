"use client";

import {
  Alert,
  Badge,
  Button,
  Card,
  FormField,
  Input,
  Modal,
  Select,
  Textarea,
  api,
  useApiQuery,
  useErrorMessage,
  useI18n,
  useToast,
} from "@thudakkam/shared/components";
import Link from "next/link";
import { type FormEvent, useState } from "react";

import type { AuthConfig } from "../../lib/types";
import { BackLink, QueryView, useMutation, usePaged } from "./common";

/* Member-side safety and help: reporting, support requests, account deletion requests and the
 * maintenance notice. Used by the portal (candidates, guardians) and the broker dashboard. */

export const REPORT_CATEGORIES = ["fake_profile", "harassment", "inappropriate_content", "scam_or_fraud", "underage", "offensive_behaviour", "privacy_violation", "other"];
export const SUPPORT_CATEGORIES = ["account", "profile", "verification", "payments", "safety", "technical", "matchmaking", "callback", "other"];
/** Requests the assisted matchmaking page opens and lists. */
export const ASSIST_CATEGORIES = ["matchmaking", "callback"];

const TONE: Record<string, "neutral" | "success" | "warning" | "info" | "gold"> = {
  open: "warning",
  under_review: "info",
  in_progress: "info",
  waiting_on_user: "gold",
  resolved: "success",
  dismissed: "neutral",
  closed: "neutral",
  pending: "warning",
  completed: "success",
  declined: "neutral",
  cancelled: "neutral",
};

export function CaseBadge({ status }: { status: string }) {
  const { t } = useI18n();
  return <Badge tone={TONE[status] ?? "neutral"}>{t(`caseStatus.${status}`)}</Badge>;
}

/* ------------------------------------------------------------------ reports */

/** Report a profile (profileId) or an account (userId). The other member is never told who reported. */
export function ReportDialog({ open, onClose, profileId, userId, name }: { open: boolean; onClose: () => void; profileId?: string; userId?: string; name: string }) {
  const { t, locale } = useI18n();
  const toast = useToast();
  const errorMessage = useErrorMessage();
  const [category, setCategory] = useState("");
  const [description, setDescription] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  async function submit() {
    if (!category || description.trim().length < 10) {
      setError(t("safety.report.incomplete"));
      return;
    }
    setBusy(true);
    setError(undefined);
    try {
      const body = { category, description: description.trim(), ...(profileId ? { profile_id: profileId } : { user_id: userId }) };
      const r = await api("/api/backend/reports", { method: "POST", body, locale });
      toast(r.message || t("safety.report.sent"));
      setCategory("");
      setDescription("");
      onClose();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal
      open={open}
      title={t("safety.report.title", { name })}
      onClose={onClose}
      footer={
        <Button variant="danger" loading={busy} onClick={submit}>
          {t("safety.report.submit")}
        </Button>
      }
    >
      <p className="text-muted">{t("safety.report.intro")}</p>
      <FormField label={t("safety.report.category")}>
        <Select value={category} onChange={(e) => setCategory(e.target.value)} required>
          <option value="">{t("safety.report.choose")}</option>
          {REPORT_CATEGORIES.map((c) => (
            <option key={c} value={c}>{t(`reportCategory.${c}`)}</option>
          ))}
        </Select>
      </FormField>
      <FormField label={t("safety.report.description")} hint={t("safety.report.descriptionHint")}>
        <Textarea value={description} maxLength={2000} onChange={(e) => setDescription(e.target.value)} className="min-h-28" />
      </FormField>
      {error && <Alert tone="danger">{error}</Alert>}
    </Modal>
  );
}

export function ReportButton({ profileId, userId, name }: { profileId?: string; userId?: string; name: string }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant="ghost" onClick={() => setOpen(true)}>{t("safety.report.button")}</Button>
      <ReportDialog open={open} onClose={() => setOpen(false)} profileId={profileId} userId={userId} name={name} />
    </>
  );
}

interface OwnReport {
  id: string;
  category: string;
  target_kind: string;
  profile_code: string | null;
  status: string;
  created_at: string;
  closed_at: string | null;
}

export function MyReports() {
  const { t, formatDate } = useI18n();
  const { query, pager } = usePaged<OwnReport>("/api/backend/reports");
  return (
    <Card title={t("safety.report.mine")}>
      <p className="mb-4 text-sm text-muted">{t("safety.report.mineIntro")}</p>
      <QueryView query={query} empty={(d) => d.length === 0}>
        {(rows) => (
          <ul className="divide-y divide-line">
            {rows.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 py-3">
                <span>
                  {t(`reportCategory.${r.category}`)} {r.profile_code && <span className="text-sm text-muted">· {r.profile_code}</span>}
                  <span className="block text-sm text-muted">{formatDate(r.created_at)}</span>
                </span>
                <CaseBadge status={r.status} />
              </li>
            ))}
          </ul>
        )}
      </QueryView>
      <div className="mt-4">{pager}</div>
    </Card>
  );
}

/* ------------------------------------------------------------------ support */

interface MemberCase {
  id: string;
  category: string;
  subject: string;
  reference: string;
  status: string;
  created_at: string;
  updated_at: string;
  description?: string;
  messages?: { id: string; from_staff: boolean; body: string; created_at: string }[];
}

export function NewCaseForm({ onCreated, categories = SUPPORT_CATEGORIES, initialCategory }: { onCreated: (c: MemberCase) => void; categories?: string[]; initialCategory?: string }) {
  const { t, locale } = useI18n();
  const toast = useToast();
  const errorMessage = useErrorMessage();
  const first = initialCategory ?? categories[0]!;
  const [form, setForm] = useState({ category: first, subject: "", description: "", reference: "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(undefined);
    try {
      const r = await api<MemberCase>("/api/backend/support/cases", { method: "POST", body: form, locale });
      toast(t("safety.support.created"));
      setForm({ category: first, subject: "", description: "", reference: "" });
      onCreated(r.data);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }
  return (
    <form onSubmit={submit} className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <FormField label={t("safety.support.category")}>
          <Select value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })}>
            {categories.map((c) => (
              <option key={c} value={c}>{t(`supportCategory.${c}`)}</option>
            ))}
          </Select>
        </FormField>
        <FormField label={t("safety.support.reference")} optionalLabel={t("common.optional")} hint={t("safety.support.referenceHint")}>
          <Input value={form.reference} maxLength={100} onChange={(e) => setForm({ ...form, reference: e.target.value })} />
        </FormField>
      </div>
      <FormField label={t("safety.support.subject")}>
        <Input value={form.subject} maxLength={150} required onChange={(e) => setForm({ ...form, subject: e.target.value })} />
      </FormField>
      <FormField label={t("safety.support.description")}>
        <Textarea value={form.description} maxLength={4000} required onChange={(e) => setForm({ ...form, description: e.target.value })} />
      </FormField>
      {form.category === "callback" && <Alert tone="info">{t("safety.support.callbackNote")}</Alert>}
      <Alert tone="info">{t("safety.support.noSecrets")}</Alert>
      {error && <Alert tone="danger">{error}</Alert>}
      <Button type="submit" loading={busy}>{t("safety.support.submit")}</Button>
    </form>
  );
}

/** The member's support requests and a form to open a new one. `base` is the page path. */
export function SupportCases({ base, categories, intro }: { base: string; categories?: string[]; intro?: string }) {
  const { t, formatDate } = useI18n();
  const { query, pager } = usePaged<MemberCase>(`/api/backend/support/cases${categories ? `?category=${categories.join(",")}` : ""}`);
  const [creating, setCreating] = useState(false);
  return (
    <div className="space-y-6">
      <Card title={t("safety.support.new")} actions={!creating ? <Button onClick={() => setCreating(true)}>{t("safety.support.new")}</Button> : undefined}>
        {creating ? (
          <NewCaseForm
            categories={categories}
            onCreated={() => {
              setCreating(false);
              query.reload();
            }}
          />
        ) : (
          <p className="text-muted">{intro ?? t("safety.support.intro")}</p>
        )}
      </Card>
      <Card title={t("safety.support.mine")}>
        <QueryView query={query} empty={(d) => d.length === 0}>
          {(rows) => (
            <ul className="divide-y divide-line">
              {rows.map((c) => (
                <li key={c.id} className="flex flex-wrap items-center justify-between gap-2 py-3">
                  <span>
                    <Link href={`${base}/${c.id}`}>{c.subject}</Link>
                    <span className="block text-sm text-muted">
                      {t(`supportCategory.${c.category}`)} · {formatDate(c.updated_at)}
                    </span>
                  </span>
                  <CaseBadge status={c.status} />
                </li>
              ))}
            </ul>
          )}
        </QueryView>
        <div className="mt-4">{pager}</div>
      </Card>
    </div>
  );
}

export function SupportCaseDetail({ id, backHref }: { id: string; backHref: string }) {
  const { t, formatDate } = useI18n();
  const query = useApiQuery<MemberCase>(`/api/backend/support/cases/${id}`);
  const { run, busy } = useMutation();
  const [body, setBody] = useState("");
  return (
    <div className="space-y-6">
      <BackLink href={backHref}>{t("safety.support.mine")}</BackLink>
      <QueryView query={query}>
        {(c) => (
          <Card title={c.subject} actions={<CaseBadge status={c.status} />}>
            <p className="text-sm text-muted">
              {t(`supportCategory.${c.category}`)} · {formatDate(c.created_at)} {c.reference && `· ${c.reference}`}
            </p>
            <p className="mt-3 whitespace-pre-line rounded-md bg-bg p-3">{c.description}</p>
            <ol className="mt-4 space-y-3" aria-label={t("safety.support.conversation")}>
              {(c.messages ?? []).map((m) => (
                <li key={m.id} className={`rounded-md border p-3 ${m.from_staff ? "border-blue-200 bg-blue-50/50 dark:bg-accent-soft" : "border-line"}`}>
                  <p className="text-sm text-muted">
                    {m.from_staff ? t("safety.support.fromSupport") : t("safety.support.fromYou")} · {formatDate(m.created_at)}
                  </p>
                  <p className="mt-1 whitespace-pre-line">{m.body}</p>
                </li>
              ))}
            </ol>
            {c.status !== "closed" ? (
              <form
                className="mt-6 space-y-3 border-t border-line pt-4"
                onSubmit={async (e) => {
                  e.preventDefault();
                  if (!body.trim()) return;
                  const r = await run("reply", `/api/backend/support/cases/${id}/messages`, "POST", { body: body.trim() }, t("safety.support.replied"));
                  if (r) {
                    setBody("");
                    query.setData(r.data as MemberCase);
                  }
                }}
              >
                <FormField label={t("safety.support.reply")}>
                  <Textarea value={body} maxLength={4000} onChange={(e) => setBody(e.target.value)} className="min-h-24" />
                </FormField>
                <div className="flex flex-wrap gap-2">
                  <Button type="submit" loading={busy === "reply"} disabled={!body.trim()}>{t("safety.support.send")}</Button>
                  <Button
                    variant="secondary"
                    loading={busy === "close"}
                    onClick={async () => {
                      const r = await run("close", `/api/backend/support/cases/${id}/close`, "POST", {}, t("safety.support.closedToast"));
                      if (r) query.setData(r.data as MemberCase);
                    }}
                  >
                    {t("safety.support.close")}
                  </Button>
                </div>
              </form>
            ) : (
              <Alert tone="info">{t("safety.support.closedInfo")}</Alert>
            )}
          </Card>
        )}
      </QueryView>
    </div>
  );
}

/* ------------------------------------------------------------------ account deletion */

interface DeletionState {
  id: string;
  status: string;
  created_at: string;
  decided_at: string | null;
  decision_note: string;
}

export function DeletionRequestCard() {
  const { t, locale, formatDate } = useI18n();
  const toast = useToast();
  const errorMessage = useErrorMessage();
  const query = useApiQuery<DeletionState | null>("/api/backend/account/deletion-request");
  const [open, setOpen] = useState(false);
  const [password, setPassword] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  async function send(method: "POST" | "DELETE") {
    setBusy(true);
    setError(undefined);
    try {
      const r = await api<DeletionState>("/api/backend/account/deletion-request", { method, body: method === "POST" ? { current_password: password, reason } : {}, locale });
      toast(r.message);
      query.setData(r.data);
      setOpen(false);
      setPassword("");
      setReason("");
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }
  const req = query.data;
  return (
    <Card title={t("safety.deletion.title")}>
      {req?.status === "pending" ? (
        <div className="space-y-3">
          <Alert tone="warning">{t("safety.deletion.pending", { when: formatDate(req.created_at) })}</Alert>
          <Button variant="secondary" loading={busy} onClick={() => send("DELETE")}>{t("safety.deletion.cancel")}</Button>
        </div>
      ) : (
        <div className="space-y-3">
          {req?.status === "declined" && <Alert tone="info" title={t("safety.deletion.declined")}>{req.decision_note}</Alert>}
          <p className="text-muted">{t("safety.deletion.intro")}</p>
          <Button variant="danger" onClick={() => setOpen(true)}>{t("safety.deletion.request")}</Button>
        </div>
      )}
      {error && !open && <Alert tone="danger">{error}</Alert>}
      <Modal
        open={open}
        title={t("safety.deletion.request")}
        onClose={() => setOpen(false)}
        footer={
          <Button variant="danger" loading={busy} disabled={!password} onClick={() => send("POST")}>
            {t("safety.deletion.confirm")}
          </Button>
        }
      >
        <p className="text-muted">{t("safety.deletion.explain")}</p>
        <FormField label={t("safety.deletion.reason")} optionalLabel={t("common.optional")}>
          <Textarea value={reason} maxLength={1000} onChange={(e) => setReason(e.target.value)} className="min-h-20" />
        </FormField>
        <FormField label={t("safety.deletion.password")}>
          <Input type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
        </FormField>
        {error && <Alert tone="danger">{error}</Alert>}
      </Modal>
    </Card>
  );
}

/* ------------------------------------------------------------------ maintenance */

/** Shows the maintenance message while maintenance mode is on (read from the public auth config). */
export function MaintenanceBanner() {
  const { t, locale } = useI18n();
  const config = useApiQuery<AuthConfig>("/api/backend/auth/config");
  const m = config.data?.maintenance;
  if (!m?.active) return null;
  // Admins may switch maintenance on without writing a message; fall back to the standard notice.
  const text = (locale === "ml" ? m.message_ml : m.message_en) || m.message_en || t("safety.maintenance.default");
  return (
    <div className="mb-4">
      <Alert tone="warning">{text}</Alert>
    </div>
  );
}
