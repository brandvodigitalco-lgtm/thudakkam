"use client";

import { useRouter } from "next/navigation";
import { type FormEvent, useState } from "react";

import { ApiError, api } from "../lib/api";
import type { AuthConfig, Me, SessionInfo } from "../lib/types";
import { Alert, Badge, Card, ErrorState, LoadingBlock } from "./display";
import { useApiQuery, useErrorMessage } from "./hooks";
import { isMultilingual, localePath } from "../i18n";
import { useI18n } from "./i18n-context";
import { OTPInput } from "./inputs";
import { Button, FormField, Input, Select } from "./primitives";
import { useToast } from "./toast";

export function DetailsCard({ me, onSaved }: { me: Me; onSaved: (me: Me) => void }) {
  const { t, locale } = useI18n();
  const toast = useToast();
  const errorMessage = useErrorMessage();
  const router = useRouter();
  const [fullName, setFullName] = useState(me.full_name);
  const [language, setLanguage] = useState(me.preferred_language);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  async function save(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(undefined);
    try {
      const result = await api<Me>("/api/backend/auth/me", { method: "PATCH", body: { full_name: fullName, preferred_language: language }, locale });
      onSaved(result.data);
      toast(t("account.detailsSaved"));
      if (language !== locale) router.replace(window.location.pathname.replace(`/${locale}/`, `/${language}/`));
    } catch (err) {
      setError(err instanceof ApiError ? (err.field("full_name") ?? errorMessage(err)) : errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card title={t("account.details")}>
      <form onSubmit={save} className="space-y-4">
        <FormField label={t("auth.fullName")} error={error}>
          <Input value={fullName} onChange={(e) => setFullName(e.target.value)} autoComplete="name" required />
        </FormField>
        {/* Hidden while English is the only language offered (see enabledLocales). */}
        {isMultilingual && (
        <FormField label={t("auth.preferredLanguage")}>
          <Select value={language} onChange={(e) => setLanguage(e.target.value as Me["preferred_language"])}>
            <option value="en">English</option>
            <option value="ml">മലയാളം</option>
          </Select>
        </FormField>
        )}
        <div>
          <p className="font-medium">{t("account.phone")}</p>
          <p className="tabular-nums">{me.phone ?? t("account.phoneNone")}</p>
          {me.phone && <p className="text-sm text-muted">{t("account.phoneFixed")}</p>}
        </div>
        <Button type="submit" loading={busy} disabled={!fullName.trim()}>
          {t("common.save")}
        </Button>
      </form>
    </Card>
  );
}

/** Request a step-up OTP to the user's own phone, then run `action(code)`. */
function StepUp({ children, submitLabel, onSubmit, disabled }: { children?: React.ReactNode; submitLabel: string; onSubmit: (code: string) => Promise<void>; disabled?: boolean }) {
  const { t, locale } = useI18n();
  const authConfig = useApiQuery<AuthConfig>("/api/auth/config");
  const errorMessage = useErrorMessage();
  const [sent, setSent] = useState(false);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  async function send() {
    setError(undefined);
    setBusy(true);
    try {
      await api("/api/backend/auth/send-otp", { method: "POST", body: { purpose: "step_up" }, locale });
      setSent(true);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(undefined);
    setBusy(true);
    try {
      await onSubmit(code);
      setSent(false);
      setCode("");
    } catch (err) {
      setError(err instanceof ApiError ? (err.field("current_password") ??
              err.field("new_password") ??
              err.field("password") ??
              err.field("email") ??
              errorMessage(err)) : errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="space-y-4">
      {children}
      {error && <Alert tone="danger">{error}</Alert>}
      {!sent ? (
        <Button variant="secondary" onClick={send} loading={busy} disabled={disabled}>
          {authConfig.data?.code_channel === "email" ? t("account.sendStepUpCodeEmail") : t("account.sendStepUpCode")}
        </Button>
      ) : (
        <>
          <FormField label={t("auth.codeLabel")}>
            <OTPInput value={code} onChange={(e) => setCode(e.target.value)} autoFocus />
          </FormField>
          <Button type="submit" loading={busy} disabled={code.length !== 6 || disabled}>
            {submitLabel}
          </Button>
        </>
      )}
    </form>
  );
}

export function EmailCard({ me, onSaved }: { me: Me; onSaved: (me: Me) => void }) {
  const { t, locale } = useI18n();
  const toast = useToast();
  const [editing, setEditing] = useState(false);
  const [email, setEmail] = useState("");
  const [currentPassword, setCurrentPassword] = useState("");
  return (
    <Card title={t("account.emailTitle")}>
      <p className="break-all">
        {me.email} {!me.email_verified_at && <Badge tone="warning">{t("account.emailUnverified")}</Badge>}
      </p>
      {!editing ? (
        <Button variant="secondary" className="mt-4" onClick={() => setEditing(true)}>
          {t("account.emailChange")}
        </Button>
      ) : (
        <div className="mt-4 space-y-3">
          <p className="text-muted">{t("account.emailChangeIntro")}</p>
          <StepUp
            submitLabel={t("common.save")}
            disabled={!email.includes("@") || !currentPassword}
            onSubmit={async (code) => {
              const result = await api<Me>("/api/backend/auth/email/change", {
                method: "POST",
                body: { email, code, current_password: currentPassword },
                locale,
              });
              onSaved(result.data);
              toast(result.message);
              setEditing(false);
              setEmail("");
              setCurrentPassword("");
            }}
          >
            <FormField label={t("account.newEmail")}>
              <Input type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} />
            </FormField>
            <FormField label={t("account.currentPassword")}>
              <Input
                type="password"
                autoComplete="current-password"
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
              />
            </FormField>
          </StepUp>
        </div>
      )}
    </Card>
  );
}

/** Change password (D-16): current password + new password + a step-up code to the registered mobile. */
export function PasswordCard({ onChanged }: { onChanged: () => void }) {
  const { t, locale } = useI18n();
  const toast = useToast();
  const [editing, setEditing] = useState(false);
  const [current, setCurrent] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const mismatch = confirm.length > 0 && confirm !== password;

  return (
    <Card title={t("account.passwordTitle")}>
      <p className="text-muted">{t("account.passwordIntro")}</p>
      {!editing ? (
        <Button variant="secondary" className="mt-4" onClick={() => setEditing(true)}>
          {t("account.changePassword")}
        </Button>
      ) : (
        <div className="mt-4">
          <StepUp
            submitLabel={t("common.save")}
            disabled={!current || password.length < 10 || password !== confirm}
            onSubmit={async (code) => {
              const result = await api("/api/backend/auth/password", {
                method: "POST",
                body: { code, current_password: current, new_password: password },
                locale,
              });
              toast(result.message);
              setCurrent("");
              setPassword("");
              setConfirm("");
              setEditing(false);
              onChanged();
            }}
          >
            <FormField label={t("account.currentPassword")}>
              <Input type="password" autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} />
            </FormField>
            <FormField label={t("account.newPassword")} hint={t("auth.passwordRules")}>
              <Input type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} />
            </FormField>
            <FormField label={t("auth.confirmPassword")} error={mismatch ? t("auth.passwordMismatch") : undefined}>
              <Input type="password" autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} />
            </FormField>
          </StepUp>
        </div>
      )}
    </Card>
  );
}

/** Self-service data export (product report §9, §14): a step-up code, then the member's own
 * data is saved as a JSON file. Nothing is stored on the server or in the browser. */
export function DataExportCard() {
  const { t, locale } = useI18n();
  const toast = useToast();
  return (
    <Card title={t("account.exportTitle")}>
      <p className="text-muted">{t("account.exportIntro")}</p>
      <p className="mt-2 text-sm text-muted">{t("account.exportNotIncluded")}</p>
      <div className="mt-4">
        <StepUp
          submitLabel={t("account.exportButton")}
          onSubmit={async (code) => {
            const result = await api<unknown>("/api/backend/account/export", {
              method: "POST",
              body: { code },
              locale,
            });
            const blob = new Blob([JSON.stringify(result.data, null, 2)], { type: "application/json" });
            const url = URL.createObjectURL(blob);
            const link = document.createElement("a");
            link.href = url;
            link.download = `thudakkam-my-data-${new Date().toISOString().slice(0, 10)}.json`;
            document.body.appendChild(link);
            link.click();
            link.remove();
            URL.revokeObjectURL(url);
            toast(t("account.exportDone"));
          }}
        />
      </div>
    </Card>
  );
}

export function SessionsCard() {
  const { t, locale, formatDate } = useI18n();
  const toast = useToast();
  const errorMessage = useErrorMessage();
  const sessions = useApiQuery<SessionInfo[]>("/api/backend/auth/sessions");
  const [busyId, setBusyId] = useState<string>();

  async function revoke(id: string) {
    setBusyId(id);
    try {
      const result = await api(`/api/backend/auth/sessions/${id}`, { method: "DELETE", locale });
      toast(result.message);
      sessions.reload();
    } catch (err) {
      toast(errorMessage(err), "danger");
    } finally {
      setBusyId(undefined);
    }
  }

  async function revokeAll() {
    setBusyId("all");
    try {
      await api("/api/backend/auth/logout-all", { method: "POST", body: {}, locale });
    } finally {
      window.location.assign(localePath(locale, `/login`));
    }
  }

  return (
    <Card
      title={t("account.sessionsTitle")}
      actions={
        <Button variant="secondary" loading={busyId === "all"} onClick={revokeAll}>
          {t("account.signOutAll")}
        </Button>
      }
    >
      <p className="mb-4 text-muted">{t("account.sessionsIntro")}</p>
      {sessions.loading && <LoadingBlock />}
      {sessions.error && <ErrorState onRetry={sessions.reload} />}
      <ul className="divide-y divide-line">
        {sessions.data?.map((s) => (
          <li key={s.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
            <div>
              <p className="font-medium">
                {s.device_name || t("account.unknownDevice")} {s.current && <Badge tone="info">{t("account.thisDevice")}</Badge>}
              </p>
              <p className="text-sm text-muted">
                {t("account.lastActive", { when: formatDate(s.last_used_at) })}
                {s.ip ? ` · ${s.ip}` : ""}
              </p>
            </div>
            {!s.current && (
              <Button variant="ghost" loading={busyId === s.id} onClick={() => revoke(s.id)}>
                {t("account.signOutDevice")}
              </Button>
            )}
          </li>
        ))}
      </ul>
    </Card>
  );
}
