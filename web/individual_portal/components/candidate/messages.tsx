"use client";

/* Candidate messaging (Phase 7). Conversations exist only between two candidates who both accepted
   an interest; the backend re-checks that on every read and send, so this page only renders what
   it is given. Messages are plain text and rendered as text (never as HTML). There is no realtime
   channel yet: an open conversation refreshes every 15 seconds while the tab is visible. */

import {
  Alert,
  Badge,
  Button,
  Checkbox,
  FormField,
  Modal,
  Select,
  Textarea,
  ApiError,
  api,
  useErrorMessage,
  useI18n,
  useToast,
} from "@thudakkam/shared/components";
import { BackLink, PhotoThumb, QueryView, REPORT_CATEGORIES, usePaged } from "@thudakkam/shared/profile";
import type { MemberCard } from "@thudakkam/shared/profile";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { localePath } from "@thudakkam/shared/i18n";

import { EmptyPhoto } from "@/components/couple-photo";
import { PageHeader } from "@/components/page-header";

interface ConversationSummary {
  id: string;
  profile: MemberCard;
  since: string;
  last_message_at: string | null;
  last_message: { mine: boolean; preview: string; created_at: string } | null;
  unread: number;
}

interface ChatMessage {
  id: string;
  mine: boolean;
  body: string;
  created_at: string;
  read: boolean;
}

const POLL_MS = 15_000;
const MAX_LENGTH = 2000;
/** Ready-made first messages. Tapping one fills the box, so it can be changed before sending. */
const OPENERS = ["hello", "family", "work", "weekend"];

export function MessagesPage() {
  const { t, locale, formatDate } = useI18n();
  const { query, pager } = usePaged<ConversationSummary>("/api/backend/candidate/conversations");
  return (
    <div className="space-y-6">
      <PageHeader art="messages" title={t("chat.title")} intro={t("chat.intro")} />
      <QueryView query={query} empty={(d) => d.length === 0} emptyMedia={<EmptyPhoto name="riverside" />}>
        {(rows) => (
          <ul className="divide-y divide-line/70 overflow-hidden rounded-3xl border border-line/70 bg-surface shadow-sm">
            {rows.map((c) => (
              <li key={c.id}>
                <Link
                  href={localePath(locale, `/candidate/messages/${c.id}`)}
                  className={`flex min-h-touch items-center gap-4 p-3 pr-4 text-fg no-underline hover:bg-blue-50/60 hover:no-underline dark:hover:bg-accent-soft ${c.unread > 0 ? "bg-blue-50/60 dark:bg-accent-soft/60" : ""}`}
                >
                  <PhotoThumb photoId={c.profile.primary_photo_id} name={c.profile.display_name} />
                  <span className="min-w-0 flex-1">
                    <span className="flex items-baseline justify-between gap-3">
                      <span className="truncate text-lg font-semibold">{c.profile.display_name}</span>
                      <span className="shrink-0 text-xs text-muted">{formatDate(c.last_message_at ?? c.since)}</span>
                    </span>
                    <span className="mt-0.5 flex items-center justify-between gap-3">
                      <span className={`truncate text-sm ${c.unread > 0 ? "font-semibold text-fg" : "text-muted"}`}>
                        {c.last_message ? `${c.last_message.mine ? t("chat.you") + ": " : ""}${c.last_message.preview}` : t("chat.noMessagesYet")}
                      </span>
                      {c.unread > 0 && <Badge tone="gold">{t("chat.unread", { count: c.unread })}</Badge>}
                    </span>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </QueryView>
      {query.data?.length === 0 && (
        <p className="text-sm text-muted">
          {t("chat.emptyHint")}{" "}
          <Link className="text-link" href={localePath(locale, `/candidate/interests`)}>
            {t("candidate.nav.interests")}
          </Link>
        </p>
      )}
      {pager}
      {(query.data?.length ?? 0) > 0 && <p className="text-sm text-muted">{t("chat.explain")}</p>}
    </div>
  );
}

function newClientId(): string {
  const c: Crypto = globalThis.crypto;
  if (typeof c.randomUUID === "function") return c.randomUUID();
  // Fallback for older browsers: RFC 4122 v4 from getRandomValues.
  const b = c.getRandomValues(new Uint8Array(16));
  b[6] = ((b[6] ?? 0) & 0x0f) | 0x40;
  b[8] = ((b[8] ?? 0) & 0x3f) | 0x80;
  const h = Array.from(b, (x: number) => x.toString(16).padStart(2, "0")).join("");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

function mergeMessages(current: ChatMessage[], incoming: ChatMessage[]): ChatMessage[] {
  const byId = new Map(current.map((m) => [m.id, m]));
  for (const m of incoming) byId.set(m.id, m);
  return [...byId.values()].sort((a, b) => a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id));
}

export function ConversationPage({ id }: { id: string }) {
  const { t, locale, formatDate } = useI18n();
  const errorMessage = useErrorMessage();
  const toast = useToast();
  const [summary, setSummary] = useState<ConversationSummary | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [nextBefore, setNextBefore] = useState<string | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "unavailable" | "notfound" | "error">("loading");
  const [loadError, setLoadError] = useState<string>();
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<string>();
  const [olderBusy, setOlderBusy] = useState(false);
  const [reportOpen, setReportOpen] = useState(false);
  const [blockOpen, setBlockOpen] = useState(false);
  const pendingId = useRef<string | null>(null);
  const bottom = useRef<HTMLDivElement>(null);
  const composer = useRef<HTMLTextAreaElement>(null);
  const base = `/api/backend/candidate/conversations/${id}`;

  const fail = useCallback(
    (error: unknown) => {
      if (error instanceof ApiError && error.status === 404) setState("notfound");
      else if (error instanceof ApiError && error.code === "conversation_unavailable") setState("unavailable");
      else {
        setLoadError(errorMessage(error));
        setState("error");
      }
    },
    [errorMessage],
  );

  const refresh = useCallback(
    async (first = false) => {
      try {
        const [conv, page] = await Promise.all([
          first ? api<ConversationSummary>(base, { locale }) : Promise.resolve(null),
          api<ChatMessage[]>(`${base}/messages`, { locale }),
        ]);
        if (conv) setSummary(conv.data);
        setMessages((cur) => mergeMessages(cur, page.data));
        if (first) {
          const meta = page.meta as unknown as { next_before?: string | null } | undefined;
          setNextBefore(meta?.next_before ?? null);
        }
        setState("ready");
        if (page.data.some((m) => !m.mine)) await api(`${base}/read`, { method: "POST", locale, body: {} }).catch(() => undefined);
      } catch (error) {
        fail(error);
      }
    },
    [base, locale, fail],
  );

  useEffect(() => {
    void refresh(true);
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") void refresh(false);
    }, POLL_MS);
    return () => window.clearInterval(timer);
  }, [refresh]);

  const count = messages.length;
  useEffect(() => {
    bottom.current?.scrollIntoView({ block: "end" });
  }, [count]);

  async function loadOlder() {
    if (!nextBefore) return;
    setOlderBusy(true);
    try {
      const page = await api<ChatMessage[]>(`${base}/messages?before=${encodeURIComponent(nextBefore)}`, { locale });
      setMessages((cur) => mergeMessages(cur, page.data));
      const meta = page.meta as unknown as { next_before?: string | null } | undefined;
      setNextBefore(meta?.next_before ?? null);
    } catch (error) {
      toast(errorMessage(error), "danger");
    } finally {
      setOlderBusy(false);
    }
  }

  async function send(e: React.FormEvent) {
    e.preventDefault();
    const body = draft.trim();
    if (!body) {
      setSendError(t("chat.writeSomething"));
      return;
    }
    // The same client id is reused if the member retries after a network error, so a retry can
    // never post the message twice.
    pendingId.current ??= newClientId();
    setSending(true);
    setSendError(undefined);
    try {
      const res = await api<ChatMessage>(`${base}/messages`, { method: "POST", locale, body: { body, client_id: pendingId.current } });
      setMessages((cur) => mergeMessages(cur, [res.data]));
      setDraft("");
      pendingId.current = null;
    } catch (error) {
      if (error instanceof ApiError && (error.code === "conversation_unavailable" || error.status === 404)) fail(error);
      else setSendError(errorMessage(error));
    } finally {
      setSending(false);
    }
  }

  const back = <BackLink href={localePath(locale, `/candidate/messages`)}>{t("chat.back")}</BackLink>;
  if (state === "loading") {
    return (
      <div className="space-y-4">
        {back}
        <p role="status" className="text-muted">{t("chat.loading")}</p>
      </div>
    );
  }
  if (state === "notfound" || state === "unavailable") {
    return (
      <div className="space-y-4">
        {back}
        <Alert tone="warning" title={t("chat.unavailableTitle")}>
          {t(state === "notfound" ? "chat.notFound" : "chat.unavailable")}
        </Alert>
      </div>
    );
  }
  if (state === "error") {
    return (
      <div className="space-y-4">
        {back}
        <Alert tone="danger">{loadError}</Alert>
        <Button variant="secondary" onClick={() => void refresh(true)}>{t("common.retry")}</Button>
      </div>
    );
  }

  const name = summary?.profile.display_name ?? "";
  return (
    <div className="space-y-4">
      {back}
      <header className="flex flex-wrap items-center gap-4">
        {summary && <PhotoThumb photoId={summary.profile.primary_photo_id} name={name} />}
        <div className="min-w-0 flex-1">
          <h1 className="text-2xl font-semibold">{name}</h1>
          {summary && (
            <Link className="text-sm text-link" href={localePath(locale, `/candidate/profiles/${summary.profile.id}`)}>
              {t("me.discover.view")}
            </Link>
          )}
        </div>
        <div className="flex gap-2">
          <Button variant="ghost" onClick={() => setReportOpen(true)}>{t("safety.report.button")}</Button>
          <Button variant="secondary" onClick={() => setBlockOpen(true)}>{t("chat.block")}</Button>
        </div>
      </header>
      <Alert tone="info">{t("chat.privacy")}</Alert>

      <section aria-label={t("chat.history")} className="rounded-3xl border border-line/70 bg-surface p-4 shadow-sm">
        {nextBefore && (
          <div className="mb-4 text-center">
            <Button variant="secondary" loading={olderBusy} onClick={loadOlder}>{t("chat.older")}</Button>
          </div>
        )}
        {messages.length === 0 ? (
          <div className="py-6 text-center">
            <p className="text-lg font-semibold">{t("chat.startHint", { name })}</p>
            <p className="mt-1 text-sm text-muted">{t("chat.openersHint")}</p>
            <ul className="mx-auto mt-4 flex max-w-2xl flex-col gap-2 sm:flex-row sm:flex-wrap sm:justify-center">
              {OPENERS.map((k) => (
                <li key={k}>
                  <button
                    type="button"
                    onClick={() => {
                      setDraft(t(`chat.opener.${k}`, { name }));
                      composer.current?.focus();
                    }}
                    className="min-h-touch w-full rounded-3xl border border-blue-100 bg-blue-50 px-4 py-2 text-left text-sm font-medium text-fg hover:border-blue-500 dark:border-line dark:bg-accent-soft sm:w-auto"
                  >
                    {t(`chat.opener.${k}`, { name })}
                  </button>
                </li>
              ))}
            </ul>
          </div>
        ) : (
          <ol className="space-y-3" aria-live="polite">
            {messages.map((m) => (
              <li key={m.id} className={m.mine ? "flex justify-end" : "flex justify-start"}>
                <div className={`max-w-[85%] rounded-2xl px-4 py-2 ${m.mine ? "rounded-br-md bg-primary text-primary-fg" : "rounded-bl-md bg-blue-50 text-fg dark:bg-accent-soft"}`}>
                  <p className="sr-only">{m.mine ? t("chat.you") : name}:</p>
                  <p className="whitespace-pre-wrap break-words">{m.body}</p>
                  <p className={`mt-1 text-xs ${m.mine ? "text-primary-fg/80" : "text-muted"}`}>
                    {formatDate(m.created_at)}
                    {m.mine && ` · ${m.read ? t("chat.read") : t("chat.sent")}`}
                  </p>
                </div>
              </li>
            ))}
          </ol>
        )}
        <div ref={bottom} />
      </section>

      <form onSubmit={send} className="space-y-2">
        <FormField label={t("chat.compose")} hint={t("chat.counter", { count: draft.length, max: MAX_LENGTH })} error={sendError}>
          <Textarea ref={composer} value={draft} maxLength={MAX_LENGTH} onChange={(e) => setDraft(e.target.value)} className="min-h-24" />
        </FormField>
        <Button type="submit" loading={sending} disabled={!draft.trim()}>{t("chat.send")}</Button>
      </form>

      <ReportConversation open={reportOpen} onClose={() => setReportOpen(false)} conversationId={id} name={name} onBlocked={() => setState("unavailable")} />
      <Modal
        open={blockOpen}
        title={t("chat.blockTitle", { name })}
        onClose={() => setBlockOpen(false)}
        footer={
          <Button
            variant="danger"
            onClick={async () => {
              try {
                await api(`${base}/block`, { method: "POST", locale, body: {} });
                toast(t("chat.blocked"));
                setBlockOpen(false);
                setState("unavailable");
              } catch (error) {
                toast(errorMessage(error), "danger");
              }
            }}
          >
            {t("chat.block")}
          </Button>
        }
      >
        <p>{t("chat.blockExplain")}</p>
      </Modal>
    </div>
  );
}

function ReportConversation({ open, onClose, conversationId, name, onBlocked }: { open: boolean; onClose: () => void; conversationId: string; name: string; onBlocked: () => void }) {
  const { t, locale } = useI18n();
  const toast = useToast();
  const errorMessage = useErrorMessage();
  const [category, setCategory] = useState("");
  const [description, setDescription] = useState("");
  const [block, setBlock] = useState(false);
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
      const r = await api(`/api/backend/candidate/conversations/${conversationId}/report`, {
        method: "POST",
        locale,
        body: { category, description: description.trim(), block },
      });
      toast(r.message || t("safety.report.sent"));
      onClose();
      if (block) onBlocked();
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
      <p className="text-muted">{t("chat.reportIntro")}</p>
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
      <Checkbox label={t("chat.alsoBlock")} checked={block} onChange={(e) => setBlock(e.target.checked)} />
      {error && <Alert tone="danger">{error}</Alert>}
    </Modal>
  );
}
