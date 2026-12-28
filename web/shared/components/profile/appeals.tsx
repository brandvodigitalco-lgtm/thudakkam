"use client";

/* Profile visibility (pause / resume), account restrictions and appeals.
 *
 * Backend contract (BACKEND_AUDIT.md §3, API_SPECIFICATION.md §2.13c):
 *   POST candidate/profile/pause/ · candidate/profile/resume/  → own profile data
 *   GET  account/restrictions/  → [{id, action, created_at, ends_at, appealed, can_appeal}]
 *   GET  account/appeals/       → paginated [{id, kind, moderation_action_id, status, statement, decision_reason, created_at, decided_at}]
 *   POST account/appeals/       → {kind, moderation_action_id?, statement}
 *
 * The backend decides who may pause, what can be appealed and when; these components only
 * show what it returned. The internal moderation reason and who decided are never returned,
 * so they are never shown. */

import { Alert, Badge, Button, Card, ErrorState, FormField, LoadingBlock, Textarea, api, type ApiResult, useApiQuery, useErrorMessage, useI18n, useToast } from "@thudakkam/shared/components";
import { useEffect } from "react";
import { type FormEvent, useState } from "react";

import { QueryView, usePaged } from "./common";

/** Minimum statement length; the backend enforces the same rule (`statement_too_short`). */
export const APPEAL_MIN_CHARS = 20;
export const APPEAL_MAX_CHARS = 2000;

export interface Restriction {
  id: string;
  action: string;
  created_at: string;
  ends_at: string | null;
  appealed: boolean;
  can_appeal: boolean;
}

export interface Appeal {
  id: string;
  kind: "moderation_action" | "profile_rejection";
  moderation_action_id: string | null;
  status: "open" | "upheld" | "overturned";
  statement: string;
  decision_reason: string;
  created_at: string;
  decided_at: string | null;
}

const APPEAL_TONE: Record<Appeal["status"], "info" | "success" | "neutral"> = { open: "info", overturned: "success", upheld: "neutral" };

/* ------------------------------------------------------------------ pause / resume */

/** Shown on the candidate's own profile page while it is approved or paused. */
export function ProfileVisibilityCard<P extends { status: string }>({ profile, onChange }: { profile: P; onChange: (p: P) => void }) {
  const { t, locale } = useI18n();
  const toast = useToast();
  const errorMessage = useErrorMessage();
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const paused = profile.status === "paused";
  if (!paused && profile.status !== "approved") return null;

  async function send(action: "pause" | "resume") {
    setBusy(true);
    try {
      const r = await api<P>(`/api/backend/candidate/profile/${action}`, { method: "POST", body: {}, locale });
      toast(t(`appeals.visibility.${action}d`));
      setConfirming(false);
      onChange(r.data);
    } catch (err) {
      toast(errorMessage(err), "danger");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card title={t("appeals.visibility.title")}>
      <p>{t(paused ? "appeals.visibility.pausedBody" : "appeals.visibility.activeBody")}</p>
      {paused ? (
        <Button className="mt-4" loading={busy} onClick={() => send("resume")}>
          {t("appeals.visibility.resume")}
        </Button>
      ) : confirming ? (
        <div className="mt-4 space-y-3" role="group" aria-label={t("appeals.visibility.confirmTitle")}>
          <Alert tone="warning" title={t("appeals.visibility.confirmTitle")}>
            {t("appeals.visibility.confirmBody")}
          </Alert>
          <div className="flex flex-wrap gap-3">
            <Button loading={busy} onClick={() => send("pause")}>
              {t("appeals.visibility.confirm")}
            </Button>
            <Button variant="secondary" disabled={busy} onClick={() => setConfirming(false)}>
              {t("common.cancel")}
            </Button>
          </div>
        </div>
      ) : (
        <Button className="mt-4" variant="secondary" onClick={() => setConfirming(true)}>
          {t("appeals.visibility.pause")}
        </Button>
      )}
    </Card>
  );
}

/* ------------------------------------------------------------------ appeal form */

export function AppealForm({
  kind,
  moderationActionId,
  onDone,
  onCancel,
  send,
}: {
  kind: Appeal["kind"];
  moderationActionId?: string;
  onDone: (appeal: Appeal) => void;
  onCancel?: () => void;
  /** Override where the statement goes (the signed appeal link posts the token with it). */
  send?: (statement: string) => Promise<ApiResult<Appeal>>;
}) {
  const { t, locale } = useI18n();
  const toast = useToast();
  const errorMessage = useErrorMessage();
  const [statement, setStatement] = useState("");
  const [error, setError] = useState<string>();
  const [sending, setSending] = useState(false);
  const length = statement.trim().length;

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (length < APPEAL_MIN_CHARS) {
      setError(t("appeals.form.tooShort", { min: APPEAL_MIN_CHARS }));
      return;
    }
    setSending(true);
    setError(undefined);
    try {
      const body = kind === "moderation_action" ? { kind, moderation_action_id: moderationActionId, statement: statement.trim() } : { kind, statement: statement.trim() };
      const r = send ? await send(statement.trim()) : await api<Appeal>("/api/backend/account/appeals", { method: "POST", body, locale });
      toast(r.message || t("appeals.form.sent"));
      onDone(r.data);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSending(false);
    }
  }

  return (
    <form className="space-y-4" onSubmit={submit} noValidate>
      <FormField label={t("appeals.form.statement")} hint={t("appeals.form.hint", { min: APPEAL_MIN_CHARS, count: length, max: APPEAL_MAX_CHARS })} error={error}>
        <Textarea value={statement} maxLength={APPEAL_MAX_CHARS} onChange={(e) => setStatement(e.target.value)} />
      </FormField>
      <div className="flex flex-wrap gap-3">
        <Button type="submit" loading={sending}>
          {t("appeals.form.send")}
        </Button>
        {onCancel && (
          <Button variant="secondary" disabled={sending} onClick={onCancel}>
            {t("common.cancel")}
          </Button>
        )}
      </div>
    </form>
  );
}

/** On the candidate's profile page when the profile was rejected. */
export function ProfileRejectionAppeal({ onDone }: { onDone?: () => void }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [sent, setSent] = useState(false);
  if (sent) return <Alert tone="success">{t("appeals.form.sentBody")}</Alert>;
  return (
    <Card title={t("appeals.rejection.title")}>
      <p>{t("appeals.rejection.body")}</p>
      {open ? (
        <div className="mt-4">
          <AppealForm
            kind="profile_rejection"
            onCancel={() => setOpen(false)}
            onDone={() => {
              setSent(true);
              onDone?.();
            }}
          />
        </div>
      ) : (
        <Button className="mt-4" variant="secondary" onClick={() => setOpen(true)}>
          {t("appeals.rejection.start")}
        </Button>
      )}
    </Card>
  );
}

/* ------------------------------------------------------------------ restrictions + history */

export function RestrictionsAndAppeals() {
  const { t, formatDate } = useI18n();
  const restrictions = useApiQuery<Restriction[]>("/api/backend/account/restrictions");
  const { query: appeals, pager } = usePaged<Appeal>("/api/backend/account/appeals");
  const [appealing, setAppealing] = useState<string | null>(null);

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-semibold">{t("appeals.title")}</h1>
      <p className="text-muted">{t("appeals.intro")}</p>

      <Card title={t("appeals.restrictions.title")}>
        <QueryView query={restrictions}>
          {(rows) =>
            rows.length === 0 ? (
              <p>{t("appeals.restrictions.none")}</p>
            ) : (
              <ul className="space-y-4">
                {rows.map((r) => (
                  <li key={r.id} className="rounded-md border border-line p-4">
                    <p className="font-semibold">{t(`modAction.${r.action}`)}</p>
                    <p className="text-sm text-muted">
                      {t("appeals.restrictions.since", { when: formatDate(r.created_at) })}
                      {" · "}
                      {r.ends_at ? t("appeals.restrictions.until", { when: formatDate(r.ends_at) }) : t("appeals.restrictions.noEnd")}
                    </p>
                    {r.appealed && <p className="mt-2"><Badge tone="info">{t("appeals.restrictions.appealed")}</Badge></p>}
                    {!r.appealed && !r.can_appeal && <p className="mt-2 text-sm text-muted">{t("appeals.restrictions.windowClosed")}</p>}
                    {r.can_appeal &&
                      (appealing === r.id ? (
                        <div className="mt-4">
                          <AppealForm
                            kind="moderation_action"
                            moderationActionId={r.id}
                            onCancel={() => setAppealing(null)}
                            onDone={() => {
                              setAppealing(null);
                              restrictions.reload();
                              appeals.reload();
                            }}
                          />
                        </div>
                      ) : (
                        <Button className="mt-3" variant="secondary" onClick={() => setAppealing(r.id)}>
                          {t("appeals.restrictions.appeal")}
                        </Button>
                      ))}
                  </li>
                ))}
              </ul>
            )
          }
        </QueryView>
      </Card>

      <Card title={t("appeals.history.title")}>
        <QueryView query={appeals}>
          {(rows) =>
            rows.length === 0 ? (
              <p>{t("appeals.history.none")}</p>
            ) : (
              <ul className="space-y-4">
                {rows.map((a) => (
                  <li key={a.id} className="rounded-md border border-line p-4">
                    <p className="flex flex-wrap items-center gap-2 font-semibold">
                      {t(`appeals.kind.${a.kind}`)} <Badge tone={APPEAL_TONE[a.status]}>{t(`appeals.status.${a.status}`)}</Badge>
                    </p>
                    <p className="text-sm text-muted">{t("appeals.history.sent", { when: formatDate(a.created_at) })}</p>
                    <p className="mt-2 whitespace-pre-line text-sm">{a.statement}</p>
                    {a.status !== "open" && (
                      <p className="mt-2 text-sm">
                        <strong>{t("appeals.history.outcome")}:</strong> {t(`appeals.outcome.${a.status}`)}
                        {a.decision_reason && <span className="mt-1 block">{a.decision_reason}</span>}
                      </p>
                    )}
                  </li>
                ))}
              </ul>
            )
          }
        </QueryView>
        {pager}
      </Card>
    </div>
  );
}

/* ------------------------------------------------------------------ signed appeal link */

/* Suspended members cannot sign in, so their suspension notice links here with a signed token
 * (backend: POST appeal-link/check/ and appeal-link/, both public). The token is read once from
 * the address bar, removed from it straight away, kept only in memory and sent in POST bodies,
 * so it stays out of history, logs and referrers. It never signs anyone in. */

interface LinkedAction {
  action: string;
  created_at: string;
  ends_at: string | null;
  appealed: boolean;
}

export function AppealLinkPage({ helpHref }: { helpHref?: string }) {
  const { t, locale, formatDate } = useI18n();
  const errorMessage = useErrorMessage();
  const [token, setToken] = useState<string | null>(null);
  const [state, setState] = useState<{ loading: boolean; data?: LinkedAction; error?: unknown }>({ loading: true });
  const [sent, setSent] = useState(false);
  const [nonce, setNonce] = useState(0);

  useEffect(() => {
    const found = new URLSearchParams(window.location.search).get("token");
    if (found) window.history.replaceState(null, "", window.location.pathname);
    setToken(found ?? "");
  }, []);

  useEffect(() => {
    if (token === null) return;
    if (!token) {
      setState({ loading: false, error: new ApiErrorLike("appeal_link_invalid") });
      return;
    }
    setState({ loading: true });
    api<LinkedAction>("/api/backend/appeal-link/check", { method: "POST", body: { token }, locale })
      .then((r) => setState({ loading: false, data: r.data }))
      .catch((error: unknown) => setState({ loading: false, error }));
  }, [token, locale, nonce]);

  const invalid = (e: unknown) => (e as { code?: string })?.code === "appeal_link_invalid";

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-semibold">{t("appeals.link.title")}</h1>
      {state.loading ? (
        <LoadingBlock />
      ) : state.error ? (
        invalid(state.error) ? (
          <Alert tone="warning" title={t("appeals.link.invalidTitle")}>
            {t("appeals.link.invalidBody")}
            {helpHref && (
              <>
                {" "}
                <a href={helpHref}>{t("appeals.link.help")}</a>
              </>
            )}
          </Alert>
        ) : (
          <ErrorState message={errorMessage(state.error)} onRetry={() => setNonce((n) => n + 1)} />
        )
      ) : state.data ? (
        <>
          <Card title={t(`modAction.${state.data.action}`)}>
            <p className="text-sm text-muted">
              {t("appeals.restrictions.since", { when: formatDate(state.data.created_at) })}
              {" · "}
              {state.data.ends_at ? t("appeals.restrictions.until", { when: formatDate(state.data.ends_at) }) : t("appeals.restrictions.noEnd")}
            </p>
            <p className="mt-3">{t("appeals.link.explain")}</p>
          </Card>
          {sent || state.data.appealed ? (
            <Alert tone="success" title={t("appeals.restrictions.appealed")}>
              {t("appeals.link.sentBody")}
            </Alert>
          ) : (
            <Card title={t("appeals.restrictions.appeal")}>
              <AppealForm
                kind="moderation_action"
                send={(statement) => api<Appeal>("/api/backend/appeal-link", { method: "POST", body: { token, statement }, locale })}
                onDone={() => setSent(true)}
              />
            </Card>
          )}
        </>
      ) : null}
    </div>
  );
}

/** A missing token is shown exactly like an invalid one, without calling the backend. */
class ApiErrorLike {
  constructor(public readonly code: string) {}
}
