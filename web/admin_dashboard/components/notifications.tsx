"use client";

import { Alert, Badge, Button, Card, DataTable, FormField, Input, Select, Textarea, useApiQuery, useI18n } from "@thudakkam/shared/components";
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
  created_by: string;
  created_at: string;
}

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
  const { t, formatDate } = useI18n();
  const { query, pager } = usePaged<Announcement>("/api/backend/admin/announcements");
  const { run, busy } = useMutation();
  const empty = { audience: "all", title_en: "", title_ml: "", body_en: "", body_ml: "" };
  const [form, setForm] = useState(empty);
  const [confirming, setConfirming] = useState(false);
  const set = (k: keyof typeof empty) => (v: string) => setForm((f) => ({ ...f, [k]: v }));
  const complete = Object.values(form).every((v) => v.trim());
  return (
    <Card title={t("admin.notif.announcements")}>
      <Alert tone="info">{t("admin.notif.announceInfo")}</Alert>
      <div className="mt-4 grid gap-4 md:grid-cols-2">
        <FormField label={t("admin.notif.audience")}>
          <Select value={form.audience} onChange={(e) => set("audience")(e.target.value)}>
            {AUDIENCES.map((a) => <option key={a} value={a}>{t(`admin.notif.aud.${a}`)}</option>)}
          </Select>
        </FormField>
        <div />
        <FormField label={t("admin.notif.titleEn")}><Input value={form.title_en} maxLength={120} onChange={(e) => set("title_en")(e.target.value)} /></FormField>
        <FormField label={t("admin.notif.titleMl")}><Input lang="ml" value={form.title_ml} maxLength={120} onChange={(e) => set("title_ml")(e.target.value)} /></FormField>
        <FormField label={t("admin.notif.bodyEn")}><Textarea value={form.body_en} maxLength={1000} onChange={(e) => set("body_en")(e.target.value)} className="min-h-24" /></FormField>
        <FormField label={t("admin.notif.bodyMl")}><Textarea lang="ml" value={form.body_ml} maxLength={1000} onChange={(e) => set("body_ml")(e.target.value)} className="min-h-24" /></FormField>
      </div>
      <Button className="mt-4" disabled={!complete} onClick={() => setConfirming(true)}>{t("admin.notif.send")}</Button>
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
                { key: "n", header: t("admin.notif.recipients"), cell: (r) => r.recipients },
                { key: "by", header: t("admin.notif.sentBy"), cell: (r) => `${r.created_by} · ${formatDate(r.created_at)}` },
              ]}
            />
          )}
        </QueryView>
        <div className="mt-4">{pager}</div>
      </div>
      <ReasonDialog
        open={confirming}
        title={t("admin.notif.send")}
        intro={t("admin.notif.sendIntro", { audience: t(`admin.notif.aud.${form.audience}`) })}
        required={false}
        busy={busy === "send"}
        onClose={() => setConfirming(false)}
        onConfirm={async () => {
          const r = await run("send", "/api/backend/admin/announcements", "POST", form);
          if (r) {
            setForm(empty);
            query.reload();
          }
          return !!r;
        }}
      />
    </Card>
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
