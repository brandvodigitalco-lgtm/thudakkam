"use client";

import { Badge, Button, FormField, Modal, Select, Textarea, useI18n } from "@thudakkam/shared/components";
import { type ReactNode, useEffect, useState } from "react";

/* Small building blocks shared by the Phase 5 admin screens. */

type Tone = "neutral" | "success" | "warning" | "danger" | "info" | "gold";

const STATUS_TONES: Record<string, Tone> = {
  pending: "warning",
  submitted: "info",
  open: "warning",
  under_review: "info",
  in_progress: "info",
  waiting_on_user: "gold",
  approved: "success",
  completed: "success",
  resolved: "success",
  verified: "success",
  active: "success",
  rejected: "danger",
  changes_required: "warning",
  resubmission_required: "warning",
  suspended: "danger",
  declined: "neutral",
  dismissed: "neutral",
  withdrawn: "neutral",
  cancelled: "neutral",
  closed: "neutral",
  deactivated: "neutral",
  deleted: "neutral",
  draft: "neutral",
  not_started: "neutral",
};

/** Status label for profiles, verification, reports, support cases and deletion requests. */
export function CaseStatus({ status }: { status: string }) {
  const { t } = useI18n();
  return <Badge tone={STATUS_TONES[status] ?? "neutral"}>{t(`caseStatus.${status}`)}</Badge>;
}

export function PriorityBadge({ priority }: { priority: string }) {
  const { t } = useI18n();
  const tone: Tone = priority === "urgent" ? "danger" : priority === "high" ? "warning" : "neutral";
  return <Badge tone={tone}>{t(`priority.${priority}`)}</Badge>;
}

/** Definition list of label/value pairs. */
export function Facts({ rows }: { rows: [ReactNode, ReactNode][] }) {
  return (
    <dl className="grid gap-x-6 gap-y-3 sm:grid-cols-2">
      {rows.map(([label, value], i) => (
        <div key={i}>
          <dt className="text-sm text-muted">{label}</dt>
          <dd className="break-words">{value ?? "—"}</dd>
        </div>
      ))}
    </dl>
  );
}

/** A labelled select used in queue filter bars. */
export function Filter({ label, value, onChange, options }: { label: string; value: string; onChange: (v: string) => void; options: [string, string][] }) {
  return (
    <div className="min-w-44">
      <FormField label={label}>
        <Select value={value} onChange={(e) => onChange(e.target.value)}>
          {options.map(([v, l]) => (
            <option key={v} value={v}>{l}</option>
          ))}
        </Select>
      </FormField>
    </div>
  );
}

export function FilterBar({ children }: { children: ReactNode }) {
  return <div className="mb-4 flex flex-wrap items-end gap-4">{children}</div>;
}

/** Builds "?a=1&b=2" from non-empty values. */
export function qs(params: Record<string, string | undefined>): string {
  const entries = Object.entries(params).filter(([, v]) => v);
  return entries.length ? `?${new URLSearchParams(entries as [string, string][]).toString()}` : "";
}

/**
 * Confirmation dialog with a required (or optional) reason. `onConfirm` returns true on success,
 * which closes the dialog. The reason is sent to the backend, which validates it again.
 */
export function ReasonDialog({
  open,
  title,
  intro,
  label,
  required = true,
  confirmLabel,
  danger = false,
  busy,
  children,
  onClose,
  onConfirm,
}: {
  open: boolean;
  title: ReactNode;
  intro?: ReactNode;
  label?: string;
  required?: boolean;
  confirmLabel?: string;
  danger?: boolean;
  busy: boolean;
  children?: ReactNode;
  onClose: () => void;
  onConfirm: (reason: string) => Promise<boolean>;
}) {
  const { t } = useI18n();
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string>();
  useEffect(() => {
    if (open) {
      setReason("");
      setError(undefined);
    }
  }, [open]);
  async function confirm() {
    if (required && !reason.trim()) {
      setError(t("admin.ops.reasonRequired"));
      return;
    }
    if (await onConfirm(reason.trim())) onClose();
  }
  return (
    <Modal
      open={open}
      title={title}
      onClose={onClose}
      footer={
        <Button variant={danger ? "danger" : "primary"} loading={busy} onClick={confirm}>
          {confirmLabel ?? t("common.confirm")}
        </Button>
      }
    >
      {intro && <p className="text-muted">{intro}</p>}
      {children}
      <FormField label={label ?? t("admin.ops.reason")} optionalLabel={required ? undefined : t("common.optional")} error={error}>
        <Textarea value={reason} maxLength={1000} onChange={(e) => setReason(e.target.value)} className="min-h-24" />
      </FormField>
    </Modal>
  );
}
