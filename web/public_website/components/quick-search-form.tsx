"use client";

import type { FormEvent, ReactNode } from "react";

/* The quick search opens the portal's Discover page with the chosen filters. It navigates
 * instead of submitting the form across origins, because the site's Content-Security-Policy
 * allows form submissions to its own origin only (form-action 'self'). Empty fields are left out
 * of the link. Discovery itself needs a signed-in, approved member: the portal asks the visitor
 * to sign in first and keeps the filters through sign-in. */
export function QuickSearchForm({ action, labelledBy, className, children }: { action: string; labelledBy: string; className?: string; children: ReactNode }) {
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const query = new URLSearchParams();
    for (const [key, value] of new FormData(e.currentTarget)) {
      const text = String(value).trim();
      if (text) query.set(key, text);
    }
    const qs = query.toString();
    window.location.assign(qs ? `${action}?${qs}` : action);
  }
  return (
    <form action={action} onSubmit={submit} aria-labelledby={labelledBy} className={className}>
      {children}
    </form>
  );
}
