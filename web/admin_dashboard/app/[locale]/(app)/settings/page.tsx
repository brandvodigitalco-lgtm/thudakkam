"use client";

import {
  Alert,
  ApiError,
  Button,
  Card,
  ErrorState,
  FormField,
  Input,
  LoadingBlock,
  Select,
  api,
  useApiQuery,
  useErrorMessage,
  useI18n,
  useToast,
} from "@thudakkam/shared/components";
import { useEffect, useState } from "react";

import { PageTitle, RequireArea } from "@/components/admin-shell";
import { ReasonFields } from "@/components/reason-fields";

type Value = string | number | boolean | string[];
interface SettingsData {
  values: Record<string, Value>;
  defaults: Record<string, Value>;
}

const CHOICES: Record<string, string[]> = { "auth.password_mode": ["disabled", "optional", "required_for_roles"], "i18n.default_language": ["en", "ml"] };

function parse(raw: string, sample: Value): Value {
  if (typeof sample === "number") return Number(raw);
  if (typeof sample === "boolean") return raw === "true";
  if (Array.isArray(sample)) return raw.split(",").map((s) => s.trim()).filter(Boolean);
  return raw;
}

function show(value: Value): string {
  return Array.isArray(value) ? value.join(", ") : String(value);
}

export default function SettingsPage() {
  const { t, locale } = useI18n();
  const toast = useToast();
  const errorMessage = useErrorMessage();
  const settings = useApiQuery<SettingsData>("/api/backend/admin/settings");
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [reasonCode, setReasonCode] = useState("other");
  const [reasonText, setReasonText] = useState("");
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (settings.data) setDraft(Object.fromEntries(Object.entries(settings.data.values).map(([k, v]) => [k, show(v)])));
  }, [settings.data]);

  if (settings.loading && !settings.data) return <LoadingBlock />;
  if (settings.error || !settings.data) return <ErrorState onRetry={settings.reload} />;
  const data = settings.data;
  const changed = Object.keys(data.values).filter((k) => draft[k] !== undefined && draft[k] !== show(data.values[k]!));

  async function save() {
    if (!changed.length) {
      toast(t("admin.noChanges"), "info");
      return;
    }
    setBusy(true);
    setError(undefined);
    try {
      const values = Object.fromEntries(changed.map((k) => [k, parse(draft[k]!, data.defaults[k]!)]));
      await api("/api/backend/admin/settings", { method: "PATCH", body: { values, reason_code: reasonCode, reason_text: reasonText }, locale });
      toast(t("admin.settingsSaved"));
      setReasonText("");
      settings.reload();
    } catch (err) {
      const perKey = err instanceof ApiError ? (err.details.values as Record<string, string[]> | undefined) : undefined;
      setError(perKey ? Object.entries(perKey).map(([k, m]) => `${k}: ${m.join(" ")}`).join(" · ") : errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <RequireArea area="settings">
      <PageTitle intro={t("admin.settingsIntro")}>{t("admin.settingsTitle")}</PageTitle>
      <Card>
        <div className="grid gap-5 md:grid-cols-2">
          {Object.entries(data.values).map(([key, value]) => {
            const sample = data.defaults[key]!;
            const hint = t("admin.settingDefault", { value: show(sample) || "—" });
            const onChange = (v: string) => setDraft((d) => ({ ...d, [key]: v }));
            return (
              <FormField key={key} label={<code className="text-sm">{key}</code>} hint={hint}>
                {CHOICES[key] ? (
                  <Select value={draft[key] ?? show(value)} onChange={(e) => onChange(e.target.value)}>
                    {CHOICES[key]!.map((c) => <option key={c} value={c}>{c}</option>)}
                  </Select>
                ) : typeof sample === "boolean" ? (
                  <Select value={draft[key] ?? show(value)} onChange={(e) => onChange(e.target.value)}>
                    <option value="true">{t("common.yes")}</option>
                    <option value="false">{t("common.no")}</option>
                  </Select>
                ) : (
                  <Input type={typeof sample === "number" ? "number" : "text"} min={0} value={draft[key] ?? show(value)} onChange={(e) => onChange(e.target.value)} />
                )}
              </FormField>
            );
          })}
        </div>
      </Card>
      <Card className="mt-6">
        <div className="space-y-4">
          <ReasonFields code={reasonCode} text={reasonText} onCode={setReasonCode} onText={setReasonText} />
          {error && <Alert tone="danger">{error}</Alert>}
          <Button onClick={save} loading={busy} disabled={!changed.length}>{t("common.save")} {changed.length ? `(${changed.length})` : ""}</Button>
        </div>
      </Card>
    </RequireArea>
  );
}
