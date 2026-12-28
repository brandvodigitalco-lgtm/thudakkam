"use client";

import type { KeyboardEvent } from "react";

import { cx } from "./primitives";

/** Pill-style tab switcher (ARIA tabs pattern: arrow keys move between tabs). Each tab controls
 * the panel with id `${idPrefix}-panel-${key}`; give the panel role="tabpanel". */
export function SegmentedTabs<K extends string>({
  tabs,
  value,
  onChange,
  label,
  idPrefix,
}: {
  tabs: { key: K; label: string }[];
  value: K;
  onChange: (key: K) => void;
  label: string;
  idPrefix: string;
}) {
  function onKey(e: KeyboardEvent<HTMLDivElement>) {
    if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
    e.preventDefault();
    const i = tabs.findIndex((t) => t.key === value);
    const next = tabs[(i + (e.key === "ArrowRight" ? 1 : tabs.length - 1)) % tabs.length]!.key;
    onChange(next);
    document.getElementById(`${idPrefix}-tab-${next}`)?.focus();
  }
  return (
    <div role="tablist" aria-label={label} onKeyDown={onKey} className="flex w-full gap-1 rounded-full bg-blue-50 p-1 ring-1 ring-line/70 dark:bg-accent-soft sm:inline-flex sm:w-auto">
      {tabs.map((tab) => {
        const selected = tab.key === value;
        return (
          <button
            key={tab.key}
            id={`${idPrefix}-tab-${tab.key}`}
            type="button"
            role="tab"
            aria-selected={selected}
            aria-controls={`${idPrefix}-panel-${tab.key}`}
            tabIndex={selected ? 0 : -1}
            onClick={() => onChange(tab.key)}
            className={cx(
              "min-h-touch flex-1 rounded-full px-3 py-1.5 text-sm font-semibold leading-tight transition-all sm:flex-none sm:px-5 sm:text-base",
              selected ? "bg-navy-900 text-gold-200 shadow-md dark:bg-gold-200 dark:text-navy-900" : "text-muted hover:text-fg",
            )}
          >
            {tab.label}
          </button>
        );
      })}
    </div>
  );
}
