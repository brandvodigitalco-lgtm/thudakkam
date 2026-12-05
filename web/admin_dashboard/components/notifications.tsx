"use client";

import { Alert, Badge, Button, Card, DataTable, FormField, Input, Select, StatCard, Textarea, api, useApiQuery, useErrorMessage, useI18n } from "@thudakkam/shared/components";
import { QueryView, useMutation, usePaged } from "@thudakkam/shared/profile";
import { useState } from "react";

import { PageTitle, RequireArea } from "./admin-shell";
import { ReasonDialog } from "./ops";

/* Notification templates (English/Malayalam overrides that must keep the built-in placeholders)
 * and in-app announcements. OTP texts are locked (fixed for SMS registration). */

interface Template {
  key: string;
  default_en: string;
  default_ml: string;
  override_en: string | null;
  override_ml: string | null;
  placeholders: string[];
  editable: boolean;
}

interface Announcement {
  id: string;
  audience: string;
  title_en: string;
  title_ml: string;
  body_en: string;
  body_ml: string;
  recipients: number;
  status: "scheduled" | "published" | "cancelled";
  publish_at: string | null;
  published_at: string | null;
  created_by: string;
  created_at: string;
}

interface Preview {
  en: { title: string; body: string };
  ml: { title: string; body: string };
  recipients: number;
}

interface Stats {
  days: number;
  in_app: { created: number; read: number; hidden_by_preference: number };
  by_channel: Record<string, Record<string, number>>;
  by_category: Record<string, number>;
  stuck_sending: number;
  recent_failures: { channel: string; provider: string; error_code: string; type: string; attempt: number; created_at: string }[];
}

interface ProviderRow {
  channel: string;
  provider: string;
  configured: boolean;
  simulated: boolean;
  enabled: boolean;
  setting: string | null;
}

const STATUS_TONE = { scheduled: "info", published: "success", cancelled: "neutral" } as const;
const DELIVERY_STATUSES = ["sent", "delivered", "simulated", "skipped", "failed", "sending"];

function TemplateRow({ tpl, onSaved }: { tpl: Template; onSaved: () => void }) {
  const { t } = useI18n();
  const { run, busy } = useMutation();
  const [editing, setEditing] = useState(false);
  const [en, setEn] = useState(tpl.override_en ?? tpl.default_en);
  const [ml, setMl] = useState(tpl.override_ml ?? tpl.default_ml);
  const [confirm, setConfirm] = useState<"save" | "reset" | null>(null);
  return (
    <li className="space-y-2 py-4">
      <p className="flex flex-wrap items-center gap-2">
        <code className="text-sm">{tpl.key}</code>
        {tpl.override_en && <Badge tone="gold">{t("admin.notif.customised")}</Badge>}
        {!tpl.editable && <Badge>{t("admin.notif.locked")}</Badge>}
      </p>
      {!editing ? (
        <>
          <p>{tpl.override_en ?? tpl.default_en}</p>
          <p lang="ml">{tpl.override_ml ?? tpl.default_ml}</p>
          {tpl.editable && (
            <div className="flex gap-2">
              <Button variant="secondary" onClick={() => setEditing(true)}>{t("common.edit")}</Button>
              {tpl.override_en && <Button variant="ghost" onClick={() => setConfirm("reset")}>{t("admin.notif.reset")}</Button>}
            </div>
          )}
        </>
      ) : (
        <div className="space-y-3">
          {tpl.placeholders.length > 0 && <p className="text-sm text-muted">{t("admin.notif.placeholders", { names: tpl.placeholders.map((p) => `{${p}}`).join(", ") })}</p>}
          <FormField label={t("admin.valueEn")}>
            <Textarea value={en} onChange={(e) => setEn(e.target.value)} maxLength={1000} className="min-h-20" />
          </FormField>
          <FormField label={t("admin.valueMl")}>
            <Textarea lang="ml" value={ml} onChange={(e) => setMl(e.target.value)} maxLength={1000} className="min-h-20" />
          </FormField>
          <div className="flex gap-2">
            <Button onClick={() => setConfirm("save")}>{t("common.save")}</Button>
            <Button variant="secondary" onClick={() => setEditing(false)}>{t("common.cancel")}</Button>
          </div>
        </div>
      )}
      <ReasonDialog
        open={confirm !== null}
        title={confirm === "reset" ? t("admin.notif.reset") : t("admin.notif.saveTitle")}
        busy={busy === "save"}
        onClose={() => setConfirm(null)}
        onConfirm={async (reason) => {
          const ok = await run("save", `/api/backend/admin/notifications/templates/${tpl.key}`, "PUT", { value_en: en, value_ml: ml, reason_text: reason, reset: confirm === "reset" }, t("admin.notif.saved"));
          if (ok) {
            setEditing(false);
            onSaved();
          }
          return !!ok;
        }}
      />
    </li>
  );
}

const AUDIENCES = ["all", "candidates", "guardians", "brokers"];

function Announcements() {
  const { t, locale, formatDate } = useI18n();
  const { query, pager } = usePaged<Announcement>("/api/backend/admin/announcements");
  const { run, busy } = useMutation();
  const empty = { audience: "all", title_en: "", title_ml: "", body_en: "", body_ml: "" };
  const [form, setForm] = useState(empty);
  const [when, setWhen] = useState("");
  const [preview, setPreview] = useState<Preview | null>(null);
  const [previewError, setPreviewError] = useState<string>();
  const [confirming, setConfirming] = useState(false);
  const [cancelling, setCancelling] = useState<Announcement | null>(null);
  const errorMessage = useErrorMessage();
  const set = (k: keyof typeof empty) => (v: string) => {
    setPreview(null);
    setForm((f) => ({ ...f, [k]: v }));
  };
  const complete = Object.values(form).every((v) => v.trim());
  // datetime-local is the admin's local time; the API receives an ISO instant.
  const publishAt = when ? new Date(when).toISOString() : null;
  const payload = { ...form, ...(publishAt ? { publish_at: publishAt } : {}) };
  async function showPreview() {
    setPreviewError(undefined);
    try {
      const r = await api<Preview>("/api/backend/admin/announcements/preview", { method: "POST", locale, body: payload });
      setPreview(r.data);
    } catch (error) {
      setPreviewError(errorMessage(error));
    }
  }
  return (
    <Card title={t("admin.notif.announcements")}>
      <Alert tone="info">{t("admin.notif.announceInfo")}</Alert>
      <div className="mt-4 grid gap-4 md:grid-cols-2">
        <FormField label={t("admin.notif.audience")}>
          <Select value={form.audience} onChange={(e) => set("audience")(e.target.value)}>
            {AUDIENCES.map((a) => <option key={a} value={a}>{t(`admin.notif.aud.${a}`)}</option>)}
          </Select>
        </FormField>
        <FormField label={t("admin.notif.when")} hint={t("admin.notif.whenHint")}>
          <Input type="datetime-local" value={when} onChange={(e) => setWhen(e.target.value)} />
        </FormField>
        <FormField label={t("admin.notif.titleEn")}><Input value={form.title_en} maxLength={120} onChange={(e) => set("title_en")(e.target.value)} /></FormField>
        <FormField label={t("admin.notif.titleMl")}><Input lang="ml" value={form.title_ml} maxLength={120} onChange={(e) => set("title_ml")(e.target.value)} /></FormField>
        <FormField label={t("admin.notif.bodyEn")}><Textarea value={form.body_en} maxLength={1000} onChange={(e) => set("body_en")(e.target.value)} className="min-h-24" /></FormField>
        <FormField label={t("admin.notif.bodyMl")}><Textarea lang="ml" value={form.body_ml} maxLength={1000} onChange={(e) => set("body_ml")(e.target.value)} className="min-h-24" /></FormField>
      </div>
      <div className="mt-4 flex flex-wrap gap-2">
        <Button variant="secondary" disabled={!complete} onClick={showPreview}>{t("admin.notif.preview")}</Button>
        <Button disabled={!complete || !preview} onClick={() => setConfirming(true)}>{when ? t("admin.notif.schedule") : t("admin.notif.send")}</Button>
      </div>
      {!preview && complete && <p className="mt-2 text-sm text-muted">{t("admin.notif.previewFirst")}</p>}
      {previewError && <Alert tone="danger">{previewError}</Alert>}
      {preview && (
        <div className="mt-4 grid gap-4 md:grid-cols-2" aria-live="polite">
          {(["en", "ml"] as const).map((lang) => (
            <div key={lang} className="rounded-md border border-line p-4" lang={lang}>
              <p className="text-xs uppercase text-muted">{lang === "en" ? "English" : "മലയാളം"}</p>
              <p className="font-medium">{preview[lang].title}</p>
              <p className="text-sm text-muted">{preview[lang].body}</p>
            </div>
          ))}
          <p className="text-sm md:col-span-2">{t("admin.notif.previewRecipients", { count: preview.recipients })}</p>
        </div>
      )}
      <div className="mt-6">
        <QueryView query={query}>
          {(rows) => (
            <DataTable
              caption={t("admin.notif.announcements")}
              rows={rows}
              rowKey={(r) => r.id}
              columns={[
                { key: "title", header: t("admin.notif.titleEn"), cell: (r) => r.title_en },
                { key: "aud", header: t("admin.notif.audience"), cell: (r) => t(`admin.notif.aud.${r.audience}`) },
                { key: "status", header: t("admin.notif.statusCol"), cell: (r) => <Badge tone={STATUS_TONE[r.status]}>{t(`admin.notif.status.${r.status}`)}</Badge> },
                { key: "when", header: t("admin.notif.whenCol"), cell: (r) => formatDate(r.published_at ?? r.publish_at) },
                { key: "n", header: t("admin.notif.recipients"), cell: (r) => r.recipients },
                { key: "by", header: t("admin.notif.sentBy"), cell: (r) => r.created_by },
                {
                  key: "act",
                  header: t("admin.notif.actionsCol"),
                  cell: (r) => (r.status === "scheduled" ? <Button variant="ghost" onClick={() => setCancelling(r)}>{t("admin.notif.cancel")}</Button> : null),
                },
              ]}
            />
          )}
        </QueryView>
        <div className="mt-4">{pager}</div>
      </div>
      <ReasonDialog
        open={confirming}
        title={when ? t("admin.notif.schedule") : t("admin.notif.send")}
        intro={t("admin.notif.sendIntro", { audience: t(`admin.notif.aud.${form.audience}`) })}
        required={false}
        busy={busy === "send"}
        onClose={() => setConfirming(false)}
        onConfirm={async () => {
          const r = await run("send", "/api/backend/admin/announcements", "POST", payload);
          if (r) {
            setForm(empty);
            setWhen("");
            setPreview(null);
            query.reload();
          }
          return !!r;
        }}
      />
      <ReasonDialog
        open={cancelling !== null}
        title={t("admin.notif.cancel")}
        intro={cancelling?.title_en}
        busy={busy === "cancel"}
        onClose={() => setCancelling(null)}
        onConfirm={async (reason) => {
          const r = cancelling && (await run("cancel", `/api/backend/admin/announcements/${cancelling.id}/cancel`, "POST", { reason_text: reason }));
          if (r) query.reload();
          return !!r;
        }}
      />
    </Card>
  );
}

function Delivery() {
  const { t, formatDate } = useI18n();
  const [days, setDays] = useState("7");
  const stats = useApiQuery<Stats>(`/api/backend/admin/notifications/stats?days=${days}`);
  const providers = useApiQuery<ProviderRow[]>("/api/backend/admin/notifications/providers");
  return (
    <>
      <Card title={t("admin.notif.providers")}>
        <p className="mb-4 text-sm text-muted">{t("admin.notif.providersIntro")}</p>
        <QueryView query={providers}>
          {(rows) => (
            <DataTable
              caption={t("admin.notif.providers")}
              rows={rows}
              rowKey={(r) => r.channel}
              columns={[
                { key: "ch", header: t("admin.notif.channel"), cell: (r) => t(`notify.channel.${r.channel}`) },
                { key: "p", header: t("admin.notif.provider"), cell: (r) => <code>{r.provider || "—"}</code> },
                {
                  key: "s",
                  header: t("admin.notif.statusCol"),
                  cell: (r) =>
                    !r.configured ? <Badge tone="danger">{t("admin.notif.notConfigured")}</Badge>
                    : !r.enabled ? <Badge>{t("admin.notif.off")}</Badge>
                    : r.simulated ? <Badge tone="warning">{t("admin.notif.simulated")}</Badge>
                    : <Badge tone="success">{t("admin.notif.live")}</Badge>,
                },
                { key: "set", header: t("admin.notif.switch"), cell: (r) => (r.setting ? <code className="text-xs">{r.setting}</code> : "—") },
              ]}
            />
          )}
        </QueryView>
      </Card>
      <Card
        title={t("admin.notif.delivery")}
        actions={
          <Select aria-label={t("admin.notif.period")} className="w-auto" value={days} onChange={(e) => setDays(e.target.value)}>
            {["1", "7", "30", "90"].map((d) => <option key={d} value={d}>{t("admin.notif.lastDays", { count: d })}</option>)}
          </Select>
        }
      >
        <p className="mb-4 text-sm text-muted">{t("admin.notif.deliveryIntro")}</p>
        <QueryView query={stats}>
          {(s) => (
            <div className="space-y-6">
              <div className="grid gap-4 sm:grid-cols-3">
                <StatCard label={t("admin.notif.inAppCreated")} value={s.in_app.created} />
                <StatCard label={t("admin.notif.inAppRead")} value={s.in_app.read} />
                <StatCard label={t("admin.notif.stuck")} value={s.stuck_sending} />
              </div>
              <DataTable
                caption={t("admin.notif.byChannel")}
                rows={Object.entries(s.by_channel).map(([channel, counts]) => ({ channel, counts }))}
                rowKey={(r) => r.channel}
                columns={[
                  { key: "ch", header: t("admin.notif.channel"), cell: (r) => t(`notify.channel.${r.channel}`) },
                  ...DELIVERY_STATUSES.map((st) => ({ key: st, header: t(`admin.notif.ds.${st}`), cell: (r: { counts: Record<string, number> }) => r.counts[st] ?? 0 })),
                ]}
              />
              {s.recent_failures.length > 0 ? (
                <DataTable
                  caption={t("admin.notif.failures")}
                  rows={s.recent_failures}
                  rowKey={(r) => `${r.created_at}:${r.channel}:${r.attempt}`}
                  columns={[
                    { key: "at", header: t("admin.notif.whenCol"), cell: (r) => formatDate(r.created_at) },
                    { key: "ch", header: t("admin.notif.channel"), cell: (r) => t(`notify.channel.${r.channel}`) },
                    { key: "p", header: t("admin.notif.provider"), cell: (r) => r.provider },
                    { key: "type", header: t("admin.notif.type"), cell: (r) => <code className="text-xs">{r.type}</code> },
                    { key: "e", header: t("admin.notif.error"), cell: (r) => <code className="text-xs">{r.error_code}</code> },
                    { key: "a", header: t("admin.notif.attempt"), cell: (r) => r.attempt },
                  ]}
                />
              ) : (
                <p className="text-sm text-muted">{t("admin.notif.noFailures")}</p>
              )}
            </div>
          )}
        </QueryView>
      </Card>
    </>
  );
}

export function NotificationsAdminPage() {
  const { t } = useI18n();
  const [search, setSearch] = useState("");
  const templates = useApiQuery<Template[]>(`/api/backend/admin/notifications/templates${search ? `?search=${encodeURIComponent(search)}` : ""}`);
  return (
    <RequireArea area="notifications">
      <PageTitle intro={t("admin.notif.intro")}>{t("admin.nav_notifications")}</PageTitle>
      <div className="space-y-6">
        <Announcements />
        <Delivery />
        <Card title={t("admin.notif.templates")}>
          <FormField label={t("common.search")}>
            <Input value={search} onChange={(e) => setSearch(e.target.value.trim())} placeholder="support." />
          </FormField>
          <QueryView query={templates}>
            {(rows) => (
              <ul className="divide-y divide-line">
                {rows.map((tpl) => (
                  <TemplateRow key={`${tpl.key}:${tpl.override_en ?? ""}:${tpl.override_ml ?? ""}`} tpl={tpl} onSaved={templates.reload} />
                ))}
              </ul>
            )}
          </QueryView>
        </Card>
      </div>
    </RequireArea>
  );
}
