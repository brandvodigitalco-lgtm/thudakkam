"use client";

import { type ReactNode, useEffect, useRef } from "react";

import { useI18n } from "./i18n-context";
import { IconChip } from "./icons";
import { Button, cx } from "./primitives";

export function Card({ title, icon, actions, children, className }: { title?: ReactNode; icon?: string; actions?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={cx("rounded-3xl border border-line/70 bg-surface p-5 shadow-[0_1px_2px_rgb(84_12_36/0.04),0_8px_24px_-12px_rgb(84_12_36/0.12)] sm:p-7", className)}>
      {(title || actions) && (
        <header className="mb-4 flex flex-wrap items-center justify-between gap-3">
          {title && (
            <h2 className={cx("text-lg font-semibold text-fg", Boolean(icon) && "flex items-center gap-3")}>
              {icon && <IconChip name={icon} />}
              {title}
            </h2>
          )}
          {actions}
        </header>
      )}
      {children}
    </section>
  );
}

export function StatCard({ label, value }: { label: ReactNode; value: ReactNode }) {
  return (
    <div className="rounded-3xl border border-line/70 bg-surface p-5 shadow-sm">
      <p className="text-sm text-muted">{label}</p>
      <p className="mt-1 text-3xl font-semibold text-fg tabular-nums">{value}</p>
    </div>
  );
}

type Tone = "neutral" | "success" | "warning" | "danger" | "info" | "gold";
const tones: Record<Tone, string> = {
  neutral: "bg-bg text-muted border-line",
  success: "bg-success-bg text-success border-transparent",
  warning: "bg-warning-bg text-warning border-transparent",
  danger: "bg-danger-bg text-danger border-transparent",
  info: "bg-rose-50 text-rose-700 border-transparent dark:bg-accent-soft dark:text-link",
  gold: "bg-gold-50 text-maroon-900 border-gold-200 dark:bg-accent-soft dark:text-gold-200",
};

export function Badge({ tone = "neutral", children }: { tone?: Tone; children: ReactNode }) {
  return <span className={cx("inline-flex items-center rounded-full border px-2.5 py-0.5 text-sm font-medium", tones[tone])}>{children}</span>;
}

export function Alert({ tone = "info", title, children }: { tone?: Exclude<Tone, "neutral" | "gold">; title?: ReactNode; children: ReactNode }) {
  return (
    <div role={tone === "danger" ? "alert" : "status"} className={cx("rounded-2xl border px-4 py-3", tones[tone])}>
      {title && <p className="font-semibold">{title}</p>}
      <div className={title ? "mt-1" : undefined}>{children}</div>
    </div>
  );
}

export function Avatar({ name }: { name: string }) {
  const initials = name.split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0]?.toUpperCase()).join("");
  return (
    <span aria-hidden className="inline-flex h-10 w-10 items-center justify-center rounded-full bg-gold-50 font-semibold text-maroon-900 ring-1 ring-gold-200">
      {initials || "?"}
    </span>
  );
}

export function Skeleton({ className }: { className?: string }) {
  return <div aria-hidden className={cx("animate-pulse rounded-xl bg-line/60", className ?? "h-5 w-full")} />;
}

export function LoadingBlock() {
  const { t } = useI18n();
  return (
    <div role="status" aria-live="polite" className="space-y-3">
      <span className="sr-only">{t("common.loading")}</span>
      <Skeleton className="h-6 w-1/3" />
      <Skeleton />
      <Skeleton className="h-5 w-2/3" />
    </div>
  );
}

/** Three jasmine flowers, so an empty box is not just a line of text. */
function JasmineSprig() {
  const flowers = [
    { x: 22, y: 26, r: 9 },
    { x: 42, y: 18, r: 11 },
    { x: 62, y: 27, r: 8 },
  ];
  return (
    <svg aria-hidden viewBox="0 0 84 44" className="mx-auto mb-3 h-11 w-[5.25rem]">
      <path d="M6 36Q42 14 78 38" fill="none" stroke="#4C9A78" strokeWidth="2" strokeLinecap="round" />
      <path d="M8 35c-6-1-7-7-7-7s7 0 7 7Zm68 1c7 0 7-7 7-7s-7 0-7 7Z" fill="#4C9A78" />
      {flowers.map((f) => (
        <g key={f.x} transform={`translate(${f.x} ${f.y})`} className="fill-surface stroke-gold-400 dark:fill-gold-50">
          {[0, 72, 144, 216, 288].map((deg) => (
            <ellipse key={deg} cy={-f.r * 0.62} rx={f.r * 0.36} ry={f.r * 0.58} strokeWidth="1" transform={`rotate(${deg})`} />
          ))}
          <circle r={f.r * 0.26} className="fill-gold-400" stroke="none" />
        </g>
      ))}
    </svg>
  );
}

/** `media` is an optional picture above the words. */
export function EmptyState({ title, media, children }: { title?: ReactNode; media?: ReactNode; children?: ReactNode }) {
  const { t } = useI18n();
  return (
    <div className="rounded-3xl border border-dashed border-line px-6 py-10 text-center">
      {media ?? <JasmineSprig />}
      <p className="font-medium text-fg">{title ?? t("common.noResults")}</p>
      {children && <div className="mt-2 text-muted">{children}</div>}
    </div>
  );
}

export function ErrorState({ message, onRetry }: { message?: string; onRetry?: () => void }) {
  const { t } = useI18n();
  return (
    <div role="alert" className="rounded-3xl border border-danger/40 bg-danger-bg px-6 py-6 text-center">
      <p className="font-medium text-danger">{message ?? t("errors.generic")}</p>
      {onRetry && (
        <Button variant="secondary" className="mt-4" onClick={onRetry}>
          {t("common.retry")}
        </Button>
      )}
    </div>
  );
}

/** Accessible modal built on <dialog> (focus trap and Escape handling come from the browser). */
export function Modal({ open, title, onClose, children, footer }: { open: boolean; title: ReactNode; onClose: () => void; children: ReactNode; footer?: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  const { t } = useI18n();
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);
  return (
    <dialog
      ref={ref}
      onClose={onClose}
      onCancel={onClose}
      aria-labelledby="th-modal-title"
      className="w-[min(32rem,calc(100vw-2rem))] rounded-3xl border border-line bg-surface p-0 text-fg shadow-2xl backdrop:bg-maroon-900/50"
    >
      <div className="p-6">
        <h2 id="th-modal-title" className="text-lg font-semibold">
          {title}
        </h2>
        <div className="mt-3 space-y-4">{children}</div>
      </div>
      <div className="flex flex-wrap justify-end gap-3 border-t border-line px-6 py-4">
        <Button variant="secondary" onClick={onClose}>
          {t("common.cancel")}
        </Button>
        {footer}
      </div>
    </dialog>
  );
}

export interface Column<T> {
  key: string;
  header: ReactNode;
  cell: (row: T) => ReactNode;
  className?: string;
}

export function DataTable<T>({ columns, rows, rowKey, caption }: { columns: Column<T>[]; rows: T[]; rowKey: (row: T) => string; caption: string }) {
  if (!rows.length) return <EmptyState />;
  return (
    <div className="relative overflow-x-auto rounded-2xl border border-line bg-surface">
      <table className="min-w-full text-left">
        <caption className="sr-only">{caption}</caption>
        <thead className="bg-bg text-sm text-muted">
          <tr>
            {columns.map((c) => (
              <th key={c.key} scope="col" className={cx("px-4 py-3 font-medium", c.className)}>
                {c.header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-line">
          {rows.map((row) => (
            <tr key={rowKey(row)} className="align-top">
              {columns.map((c) => (
                <td key={c.key} className={cx("px-4 py-3", c.className)}>
                  {c.cell(row)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function Pagination({ page, totalPages, onChange }: { page: number; totalPages: number; onChange: (page: number) => void }) {
  const { t } = useI18n();
  if (totalPages <= 1) return null;
  return (
    <nav aria-label={t("common.pageOf", { page, total: totalPages })} className="flex items-center justify-between gap-4">
      <Button variant="secondary" disabled={page <= 1} onClick={() => onChange(page - 1)}>
        {t("common.previous")}
      </Button>
      <span className="text-muted" aria-live="polite">
        {t("common.pageOf", { page, total: totalPages })}
      </span>
      <Button variant="secondary" disabled={page >= totalPages} onClick={() => onChange(page + 1)}>
        {t("common.next")}
      </Button>
    </nav>
  );
}
