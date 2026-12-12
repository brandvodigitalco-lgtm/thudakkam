"use client";

import { type FormEvent, type ReactNode, useState } from "react";

/* The quick search opens the portal's Discover page with the chosen filters. It navigates
 * instead of submitting the form across origins, because the site's Content-Security-Policy
 * allows form submissions to its own origin only (form-action 'self'). Empty fields are left out
 * of the link. Discovery itself needs a signed-in, approved member: the portal asks the visitor
 * to sign in first and keeps the filters through sign-in. The sign-up card uses the same form to
 * open registration with the chosen account type. */
export function QuickSearchForm({
  action,
  labelledBy,
  className,
  ageError,
  children,
}: {
  action: string;
  labelledBy: string;
  className?: string;
  /** Message shown when age_min is above age_max (search form only). */
  ageError?: string;
  children: ReactNode;
}) {
  const [error, setError] = useState<string | null>(null);

  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    const min = Number(data.get("age_min") || 0);
    const max = Number(data.get("age_max") || 0);
    if (ageError && min && max && min > max) {
      setError(ageError);
      e.currentTarget.querySelector<HTMLSelectElement>("[name=age_min]")?.focus();
      return;
    }
    setError(null);
    const query = new URLSearchParams();
    for (const [key, value] of data) {
      const text = String(value).trim();
      if (text) query.set(key, text);
    }
    const qs = query.toString();
    window.location.assign(qs ? `${action}?${qs}` : action);
  }
  const errorId = `${labelledBy}-error`;
  return (
    <form action={action} onSubmit={submit} onChange={() => error && setError(null)} aria-labelledby={labelledBy} aria-describedby={error ? errorId : undefined} className={className} noValidate>
      {children}
      {ageError && (
        <p id={errorId} role="alert" className={error ? "-mt-2 rounded-xl bg-danger-bg px-4 py-2.5 text-sm font-semibold text-danger" : "sr-only"}>
          {error ?? ""}
        </p>
      )}
    </form>
  );
}
