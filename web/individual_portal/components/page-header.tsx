import type { ReactNode } from "react";

/** Small Kerala scenes in an arched window, public/images/art-<name>.svg. */
export type ArtName =
  | "account"
  | "brokers"
  | "connections"
  | "family"
  | "help"
  | "history"
  | "interests"
  | "matches"
  | "messages"
  | "notifications"
  | "photos"
  | "plans"
  | "preferences"
  | "privacy"
  | "profile"
  | "search"
  | "shortlist"
  | "story"
  | "verification"
  | "views";

export function Art({ name, className = "" }: { name: ArtName; className?: string }) {
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={`/images/art-${name}.svg`} alt="" width={200} height={200} decoding="async" className={className} />;
}

/** The top of a member page: its name, what it is for in a line or two, and its picture. */
export function PageHeader({ title, intro, art }: { title: ReactNode; intro?: ReactNode; art: ArtName }) {
  return (
    <header className="flex items-end justify-between gap-3 overflow-hidden rounded-3xl bg-blue-100/70 pl-5 pr-3 pt-3 dark:bg-surface sm:gap-8 sm:pl-8 sm:pr-10">
      <div className="min-w-0 self-center pb-3">
        <h1 className="text-2xl font-semibold sm:text-3xl">{title}</h1>
        {intro && <div className="mt-1.5 max-w-prose text-sm text-muted sm:text-base">{intro}</div>}
      </div>
      <Art name={art} className="h-20 w-20 shrink-0 sm:h-32 sm:w-32" />
    </header>
  );
}
