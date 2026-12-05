"use client";

import {
  Alert,
  Badge,
  Button,
  Card,
  ErrorState,
  FormField,
  LoadingBlock,
  Modal,
  Select,
  api,
  type ApiResult,
  useApiQuery,
  useErrorMessage,
  useI18n,
  useToast,
} from "@thudakkam/shared/components";
import { useParams } from "next/navigation";
import { useState } from "react";

import { UserHistory } from "@/components/accounts";
import { can } from "@/components/access";
import { PageTitle, RequireArea, useAdmin } from "@/components/admin-shell";
import { UserModeration } from "@/components/moderation";
import { ReasonFields } from "@/components/reason-fields";
import { type AdminUser, statusTone } from "@/components/users";

const GRANTABLE = ["broker_staff", "moderator", "verification_officer", "finance_admin", "support_admin", "super_admin", "candidate", "guardian", "broker_owner"];

type Action = { kind: "suspend" | "reactivate" | "deactivate" | "recovery" } | { kind: "grant"; role: string } | { kind: "revoke"; role: string };

export default function UserDetailPage() {
  const { id } = useParams<{ id: string }>();
  const { t, locale, formatDate } = useI18n();
  const admin = useAdmin();
  const toast = useToast();
  const errorMessage = useErrorMessage();
  const user = useApiQuery<AdminUser>(`/api/backend/admin/users/${id}`);
  const [action, setAction] = useState<Action | null>(null);
  const [reasonCode, setReasonCode] = useState("policy_violation");
  const [reasonText, setReasonText] = useState("");
  const [grantRole, setGrantRole] = useState(GRANTABLE[0]!);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  function open(next: Action) {
    setAction(next);
    setReasonCode(next.kind === "reactivate" ? "resolved" : "policy_violation");
    setReasonText("");
    setError(undefined);
  }

  async function run() {
    if (!action || !user.data) return;
    setBusy(true);
    setError(undefined);
    const reason = { reason_code: reasonCode, reason_text: reasonText };
    try {
      const base = `/api/backend/admin/users/${user.data.id}`;
      if ((action.kind === "deactivate" || action.kind === "recovery") && !reasonText.trim()) {
        setError(t("admin.ops.reasonRequired"));
        return;
      }
      let result: ApiResult<AdminUser>;
      if (action.kind === "recovery") {
        const r = await api(`${base}/recovery`, { method: "POST", body: reason, locale });
        toast(r.message);
        setAction(null);
        return;
      }
      if (action.kind === "grant") {
        result = await api<AdminUser>(`${base}/roles`, { method: "POST", body: { ...reason, role: action.role }, locale });
      } else if (action.kind === "revoke") {
        result = await api<AdminUser>(`${base}/roles/${action.role}`, { method: "DELETE", body: reason, locale });
      } else {
        result = await api<AdminUser>(`${base}/${action.kind}`, { method: "POST", body: reason, locale });
      }
      toast(result.message);
      setAction(null);
      // The response carries the updated record; re-fetching would add another "viewed" audit entry.
      user.setData(result.data);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  const u = user.data;
  const title =
    action?.kind === "suspend" ? t("admin.suspendTitle")
    : action?.kind === "reactivate" ? t("admin.reactivateTitle")
    : action?.kind === "deactivate" ? t("admin.acct.deactivateTitle")
    : action?.kind === "recovery" ? t("admin.acct.recoveryTitle")
    : action?.kind === "grant" ? `${t("admin.grantRole")}: ${t(`roles.${action.role}`)}`
    : action?.kind === "revoke" ? `${t("admin.revokeRole")}: ${t(`roles.${action.role}`)}`
    : "";

  return (
    <RequireArea area="users">
      <PageTitle>{t("admin.userDetail")}</PageTitle>
      {user.loading && !u && <LoadingBlock />}
      {user.error && <ErrorState message={errorMessage(user.error)} onRetry={user.reload} />}
      {u && (
        <div className="space-y-6">
          <Alert tone="info">{t("admin.viewAudited")}</Alert>
          {!can(admin, "userContact") && <p className="text-sm text-muted">{t("admin.acct.contactHidden")}</p>}
          <Card title={u.full_name} actions={<Badge tone={statusTone(u.status)}>{t(`status.${u.status}`)}</Badge>}>
            <dl className="grid gap-4 sm:grid-cols-2">
              <div><dt className="text-sm text-muted">{t("account.phone")}</dt><dd className="tabular-nums">{u.phone}</dd></div>
              <div><dt className="text-sm text-muted">{t("auth.email")}</dt><dd className="break-all">{u.email}</dd></div>
              <div><dt className="text-sm text-muted">{t("auth.preferredLanguage")}</dt><dd>{u.preferred_language === "ml" ? "മലയാളം" : "English"}</dd></div>
              <div><dt className="text-sm text-muted">{t("admin.mfa")}</dt><dd>{u.mfa_enabled ? t("admin.mfaOn") : t("admin.mfaOff")}</dd></div>
              <div><dt className="text-sm text-muted">{t("common.created")}</dt><dd>{formatDate(u.created_at)}</dd></div>
              <div><dt className="text-sm text-muted">{t("admin.lastLogin")}</dt><dd>{u.last_login ? formatDate(u.last_login) : t("admin.never")}</dd></div>
            </dl>
            {u.locked_until && new Date(u.locked_until) > new Date() && (
              <p className="mt-4 text-warning">{t("admin.lockedUntil", { when: formatDate(u.locked_until) })}</p>
            )}
            {u.id !== admin.id && (
              <div className="mt-6 flex flex-wrap gap-3">
                {u.status === "suspended" && can(admin, "userActions") && (
                  <Button key="reactivate" onClick={() => open({ kind: "reactivate" })}>{t("admin.reactivate")}</Button>
                )}
                {u.status === "deactivated" && can(admin, "userDeactivate") && (
                  <Button key="reactivate-d" onClick={() => open({ kind: "reactivate" })}>{t("admin.reactivate")}</Button>
                )}
                {u.status === "active" && can(admin, "userActions") && (
                  <Button key="suspend" variant="danger" onClick={() => open({ kind: "suspend" })}>{t("admin.suspend")}</Button>
                )}
                {(u.status === "active" || u.status === "suspended") && can(admin, "userDeactivate") && (
                  <Button key="deactivate" variant="secondary" onClick={() => open({ kind: "deactivate" })}>{t("admin.acct.deactivate")}</Button>
                )}
                {u.status === "active" && can(admin, "userRecovery") && (
                  <Button key="recovery" variant="secondary" onClick={() => open({ kind: "recovery" })}>{t("admin.acct.recovery")}</Button>
                )}
              </div>
            )}
          </Card>

          <Card title={t("admin.rolesTitle")}>
            <ul className="divide-y divide-line">
              {u.roles.map((role) => (
                <li key={role} className="flex items-center justify-between gap-3 py-2">
                  <span>{t(`roles.${role}`)}</span>
                  {can(admin, "roles") && !(u.id === admin.id && role === "super_admin") && (
                    <Button variant="ghost" onClick={() => open({ kind: "revoke", role })}>{t("admin.revokeRole")}</Button>
                  )}
                </li>
              ))}
            </ul>
            {can(admin, "roles") && (
              <div className="mt-4 flex flex-wrap items-end gap-3">
                <div className="min-w-56">
                  <FormField label={t("admin.grantRole")}>
                    <Select value={grantRole} onChange={(e) => setGrantRole(e.target.value)}>
                      {GRANTABLE.filter((r) => !u.roles.includes(r)).map((r) => <option key={r} value={r}>{t(`roles.${r}`)}</option>)}
                    </Select>
                  </FormField>
                </div>
                <Button variant="secondary" disabled={u.roles.includes(grantRole)} onClick={() => open({ kind: "grant", role: grantRole })}>
                  {t("admin.grantRole")}
                </Button>
                <p className="w-full text-sm text-muted">{t("admin.roleChangeNote")}</p>
              </div>
            )}
          </Card>

          {can(admin, "reports") && !u.roles.some((r) => ["super_admin", "moderator", "verification_officer", "finance_admin", "support_admin"].includes(r)) && <UserModeration userId={u.id} />}
          <UserHistory userId={u.id} />
        </div>
      )}

      <Modal
        open={action !== null}
        title={title}
        onClose={() => setAction(null)}
        footer={
          <Button variant={action?.kind === "suspend" || action?.kind === "deactivate" ? "danger" : "primary"} loading={busy} onClick={run}>
            {t("common.confirm")}
          </Button>
        }
      >
        {action?.kind === "suspend" && <p className="text-muted">{t("admin.suspendIntro")}</p>}
        {action?.kind === "deactivate" && <p className="text-muted">{t("admin.acct.deactivateIntro")}</p>}
        {action?.kind === "recovery" && <p className="text-muted">{t("admin.acct.recoveryIntro")}</p>}
        {error && <Alert tone="danger">{error}</Alert>}
        <ReasonFields code={reasonCode} text={reasonText} onCode={setReasonCode} onText={setReasonText} />
      </Modal>
    </RequireArea>
  );
}
