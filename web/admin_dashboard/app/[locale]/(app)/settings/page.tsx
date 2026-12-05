"use client";

import { Alert, ApiError, Button, Card, FormField, Input, Select, api, useApiQuery, useErrorMessage, useI18n, useToast } from "@thudakkam/shared/components";
import { QueryView, useMutation, usePaged } from "@thudakkam/shared/profile";
import { useEffect, useMemo, useState } from "react";

import { PageTitle, RequireArea } from "@/components/admin-shell";
import { Filter, FilterBar, ReasonDialog, qs } from "@/components/ops";

/* Platform settings: grouped, validated by the backend, every change recorded with its reason and
 * revertible. Security settings are editable by super admins only. No secret or credential is a
 * platform setting, so none can appear here. */

type Value = string | number | boolean | string[];
interface Item {
  key: string;
  group: string;
  type: "bool" | "int" | "str" | "list";
  value: Value;
  default: Value;
  editable: boolean;
  choices: string[] | null;
}
interface Change {
  id: string;
  key: string;
  before: Value | null;
  after: Value | null;
  changed_by: string | null;
  reason_code: string;
  reason_text: string;
  rollback_of: string | null;
  created_at: string;
}

const GROUP_ORDER = ["platform", "features", "profiles", "matching", "messaging", "family", "brokers", "moderation", "support", "notifications", "billing", "content", "security", "other"];

const show = (v: Value | null | undefined): string => (v === null || v === undefined ? "—" : Array.isArray(v) ? v.join(", ") : String(v));

function parse(raw: string, item: Item): Value {
  if (item.type === "int") return Number(raw);
  if (item.type === "bool") return raw === "true";
  if (item.type === "list") return raw.split(",").map((s) => s.trim()).filter(Boolean);
  return raw;
}

function useLabel() {
  const { t } = useI18n();
  return (key: string) => {
    const id = `admin.set.k.${key.replace(".", "__")}`;
    const label = t(id);
    return label === id ? key : label;
  };
}

/** The control for one setting. FormField passes `id` and the aria attributes through `rest`, so
 * they must reach the real input or the label would not be linked to it. */
function SettingInput({
  item,
  value,
  onChange,
  ...rest
}: { item: Item; value: string; onChange: (v: string) => void; id?: string; "aria-describedby"?: string; "aria-invalid"?: boolean }) {
  const { t } = useI18n();
  if (item.type === "bool")
    return (
      <Select {...rest} value={value} disabled={!item.editable} onChange={(e) => onChange(e.target.value)}>
        <option value="true">{t("admin.set.on")}</option>
        <option value="false">{t("admin.set.off")}</option>
      </Select>
    );
  if (item.choices && item.type !== "list")
    return (
      <Select {...rest} value={value} disabled={!item.editable} onChange={(e) => onChange(e.target.value)}>
        {item.choices.map((c) => <option key={c} value={c}>{c}</option>)}
      </Select>
    );
  return <Input {...rest} type={item.type === "int" ? "number" : "text"} min={0} value={value} disabled={!item.editable} lang={item.key.endsWith("_ml") ? "ml" : undefined} onChange={(e) => onChange(e.target.value)} />;
}

function HistoryCard({ keys, onRolledBack }: { keys: string[]; onRolledBack: () => void }) {
  const { t, formatDate } = useI18n();
  const label = useLabel();
  const [key, setKey] = useState("");
  const { query, pager } = usePaged<Change>(`/api/backend/admin/settings/history${qs({ key })}`);
  const { run, busy } = useMutation();
  const [rolling, setRolling] = useState<Change | null>(null);
  return (
    <Card title={t("admin.set.history")}>
      <FilterBar>
        <Filter label={t("admin.set.setting")} value={key} onChange={setKey} options={[["", t("admin.ops.all")], ...keys.map((k): [string, string] => [k, label(k)])]} />
      </FilterBar>
      <QueryView query={query} empty={(d) => d.length === 0}>
        {(rows) => (
          <ul className="divide-y divide-line">
            {rows.map((c) => (
              <li key={c.id} className="flex flex-wrap items-start justify-between gap-3 py-3">
                <div className="min-w-0">
                  <p className="font-medium">{label(c.key)} <code className="text-xs text-muted">{c.key}</code></p>
                  <p className="text-sm">
                    {show(c.before)} → <strong>{show(c.after)}</strong>
                  </p>
                  <p className="text-sm text-muted">
                    {c.changed_by ?? t("admin.system")} · {formatDate(c.created_at)}
                    {c.rollback_of && ` · ${t("admin.set.wasRollback")}`}
                    {c.reason_text && ` · ${c.reason_text}`}
                  </p>
                </div>
                <Button variant="secondary" onClick={() => setRolling(c)}>{t("admin.set.rollback")}</Button>
              </li>
            ))}
          </ul>
        )}
      </QueryView>
      <div className="mt-4">{pager}</div>
      <ReasonDialog
        open={rolling !== null}
        title={t("admin.set.rollback")}
        intro={rolling ? t("admin.set.rollbackIntro", { setting: label(rolling.key), value: show(rolling.before) }) : undefined}
        busy={busy === "rollback"}
        onClose={() => setRolling(null)}
        onConfirm={async (reason) => {
          const ok = await run("rollback", `/api/backend/admin/settings/history/${rolling!.id}/rollback`, "POST", { reason_text: reason });
          if (ok) {
            query.reload();
            onRolledBack();
          }
          return !!ok;
        }}
      />
    </Card>
  );
}

export default function SettingsPage() {
  const { t, locale } = useI18n();
  const label = useLabel();
  const errorMessage = useErrorMessage();
  const toast = useToast();
  const settings = useApiQuery<{ items: Item[] }>("/api/backend/admin/settings");
  const [saving, setSaving] = useState(false);
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [confirming, setConfirming] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [historyKey, setHistoryKey] = useState(0);

  useEffect(() => {
    if (settings.data) setDraft(Object.fromEntries(settings.data.items.map((i) => [i.key, show(i.value)])));
  }, [settings.data]);

  const groups = useMemo(() => {
    const items = settings.data?.items ?? [];
    const names = [...new Set(items.map((i) => i.group))].sort((a, b) => GROUP_ORDER.indexOf(a) - GROUP_ORDER.indexOf(b));
    return names.map((g) => ({ name: g, items: items.filter((i) => i.group === g) }));
  }, [settings.data]);
  const changed = (settings.data?.items ?? []).filter((i) => draft[i.key] !== undefined && draft[i.key] !== show(i.value));

  return (
    <RequireArea area="settings">
      <PageTitle
        intro={t("admin.settingsIntro")}
        actions={changed.length > 0 ? <Button onClick={() => setConfirming(true)}>{t("admin.set.review", { count: changed.length })}</Button> : undefined}
      >
        {t("admin.settingsTitle")}
      </PageTitle>
      <QueryView query={settings}>
        {(data) => (
          <div className="space-y-6">
            {Object.keys(fieldErrors).length > 0 && <Alert tone="danger">{fieldErrors._ ?? t("admin.set.fixErrors")}</Alert>}
            {data.items.some((i) => !i.editable) && <Alert tone="info">{t("admin.set.superOnly")}</Alert>}
            {groups.map((g) => (
              <Card key={g.name} title={t(`admin.set.group.${g.name}`)}>
                <div className="grid gap-5 md:grid-cols-2">
                  {g.items.map((item) => (
                    <FormField
                      key={item.key}
                      label={label(item.key)}
                      hint={<><code className="text-xs">{item.key}</code> · {t("admin.settingDefault", { value: show(item.default) || "—" })}</>}
                      error={fieldErrors[item.key]}
                    >
                      <SettingInput item={item} value={draft[item.key] ?? show(item.value)} onChange={(v) => setDraft((d) => ({ ...d, [item.key]: v }))} />
                    </FormField>
                  ))}
                </div>
              </Card>
            ))}
            <HistoryCard key={historyKey} keys={data.items.map((i) => i.key)} onRolledBack={settings.reload} />
          </div>
        )}
      </QueryView>
      <ReasonDialog
        open={confirming}
        title={t("admin.set.confirmTitle")}
        busy={saving}
        onClose={() => setConfirming(false)}
        onConfirm={async (reason) => {
          setFieldErrors({});
          setSaving(true);
          const values = Object.fromEntries(changed.map((i) => [i.key, parse(draft[i.key]!, i)]));
          try {
            // Called directly (not useMutation) so per-setting validation errors appear beside each field.
            const result = await api("/api/backend/admin/settings", { method: "PATCH", body: { values, reason_code: "admin_edit", reason_text: reason }, locale });
            toast(result.message || t("admin.settingsSaved"));
            settings.reload();
            setHistoryKey((k) => k + 1);
          } catch (err) {
            const perKey = err instanceof ApiError ? (err.details.values as Record<string, string[]> | undefined) : undefined;
            if (perKey) setFieldErrors(Object.fromEntries(Object.entries(perKey).map(([k, m]) => [k, m.join(" ")])));
            else setFieldErrors({ _: errorMessage(err) });
          } finally {
            setSaving(false);
          }
          return true;
        }}
      >
        <ul className="list-disc pl-5 text-sm">
          {changed.map((i) => (
            <li key={i.key}>
              {label(i.key)}: {show(i.value)} → <strong>{draft[i.key]}</strong>
            </li>
          ))}
        </ul>
      </ReasonDialog>
    </RequireArea>
  );
}
