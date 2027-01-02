/* Line icons for navigation (24px grid, stroke follows currentColor). Decorative: always aria-hidden. */

import type { ReactNode } from "react";

const paths: Record<string, ReactNode> = {
  grid: <path d="M4 4h7v7H4V4Zm9 0h7v7h-7V4ZM4 13h7v7H4v-7Zm9 0h7v7h-7v-7Z" />,
  list: <path d="M4 5h5v5H4V5Zm0 9h5v5H4v-5Zm8.5-7.5H20m-7.5 9H20" />,
  eye: (
    <>
      <path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12Z" />
      <circle cx="12" cy="12" r="3" />
    </>
  ),
  home: <path d="M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6h-6v6H4a1 1 0 0 1-1-1v-9.5Z" />,
  discover: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="m15.5 8.5-2 5-5 2 2-5 5-2Z" />
    </>
  ),
  heart: <path d="M12 20s-7.5-4.6-9-9.3C2 7.4 4.3 4.5 7.4 4.5c2 0 3.6 1.2 4.6 2.8 1-1.6 2.6-2.8 4.6-2.8 3.1 0 5.4 2.9 4.4 6.2C19.5 15.4 12 20 12 20Z" />,
  chat: <path d="M4 5h16v11H9l-5 4V5Z" />,
  user: (
    <>
      <circle cx="12" cy="8" r="4" />
      <path d="M4 21c1.2-4 4.3-6 8-6s6.8 2 8 6" />
    </>
  ),
  bell: <path d="M6 16V11a6 6 0 1 1 12 0v5l2 2H4l2-2Zm4 4h4" />,
  star: <path d="m12 3 2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1L3.2 9.5l6.1-.9L12 3Z" />,
  shield: <path d="M12 3 4 6v6c0 4.4 3.4 8.2 8 9 4.6-.8 8-4.6 8-9V6l-8-3Zm-3.5 9 2.5 2.5 4.5-5" />,
  family: (
    <>
      <circle cx="8" cy="8" r="3" />
      <circle cx="17" cy="9" r="2.5" />
      <path d="M2.5 20c.8-3.5 2.9-5.5 5.5-5.5s4.7 2 5.5 5.5M14 15.5c2.6-.6 5.6.8 6.5 4.5" />
    </>
  ),
  briefcase: <path d="M3 8h18v12H3V8Zm6 0V5h6v3M3 13h18" />,
  card: <path d="M3 6h18v12H3V6Zm0 4h18M7 15h4" />,
  clock: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v5l3 2" />
    </>
  ),
  help: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .9-1 1.6v.6M12 17h.01" />
    </>
  ),
  settings: (
    <>
      <circle cx="12" cy="12" r="3" />
      <path d="M12 2v3m0 14v3M4.9 4.9l2.1 2.1m10 10 2.1 2.1M2 12h3m14 0h3M4.9 19.1 7 17M17 7l2.1-2.1" />
    </>
  ),
  image: <path d="M3 5h18v14H3V5Zm0 11 5-5 4 4 3-3 6 6M15.5 9.5h.01" />,
  sliders: <path d="M4 6h8m4 0h4M4 12h2m4 0h10M4 18h10m4 0h2M14 4v4M8 10v4M16 16v4" />,
  lock: <path d="M6 11h12v10H6V11Zm2 0V8a4 4 0 1 1 8 0v3" />,
  mail: <path d="M3 6h18v12H3V6Zm0 0 9 7 9-7" />,
  link: <path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1" />,
  notes: <path d="M6 3h9l4 4v14H6V3Zm9 0v4h4M9 12h7M9 16h5" />,
  flag: <path d="M5 21V4m0 0h11l-2 4 2 4H5" />,
  menu: <path d="M4 7h16M4 12h16M4 17h16" />,
  close: <path d="M6 6l12 12M18 6 6 18" />,
  search: (
    <>
      <circle cx="11" cy="11" r="7" />
      <path d="m20 20-4-4" />
    </>
  ),
  arrow: <path d="M7 17 17 7M9 7h8v8" />,
  pin: (
    <>
      <path d="M12 21s7-6.2 7-12a7 7 0 1 0-14 0c0 5.8 7 12 7 12Z" />
      <circle cx="12" cy="9" r="2.5" />
    </>
  ),
  check: <path d="m5 12 4.5 4.5L19 7" />,
  cap: <path d="M12 4 2 9l10 5 10-5-10-5ZM6 11.5V16c1.5 1.700 3.600 2.5 6 2.5s4.5-.8 6-2.5v-4.5M21 9.5V15" />,
  moon: <path d="M20 14.5A8.5 8.5 0 0 1 9.5 4 8.5 8.5 0 1 0 20 14.5Z" />,
  flower: (
    <>
      <circle cx="12" cy="12" r="2" />
      <path d="M12 10c-3-3-2-7 0-7s3 4 0 7Zm1.900 1.400c1-4 5-4.5 5.600-2.600s-2.800 4-5.600 2.600Zm-.7 2.200c4.100.3 5.300 4.200 3.700 5.300s-4.700-1.5-3.700-5.300Zm-2.400 0c1 3.800-2.100 6.400-3.700 5.300s-.4-5 3.700-5.300Zm-.7-2.200c-2.800 1.400-6.200-.7-5.600-2.600s4.600-1.400 5.600 2.600Z" />
    </>
  ),
  edit: <path d="M4 20h4L19 9l-4-4L4 16v4ZM13.5 6.5l4 4" />,
  sparkle: <path d="M12 3v4m0 10v4M3 12h4m10 0h4M6 6l2.5 2.5m7 7L18 18M18 6l-2.5 2.5m-7 7L6 18" />,
};

export type IconName = keyof typeof paths;

export function Icon({ name, className = "h-5 w-5" }: { name: IconName | string; className?: string }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className={className}>
      {paths[name] ?? paths.sparkle}
    </svg>
  );
}

/** An icon on a soft gold tile, for the start of a heading or a row. */
export function IconChip({ name, className = "h-10 w-10" }: { name: IconName | string; className?: string }) {
  return (
    <span aria-hidden className={`inline-flex shrink-0 items-center justify-center rounded-2xl bg-gold-50 text-gold-600 ring-1 ring-gold-200 dark:bg-accent-soft dark:text-gold-200 dark:ring-gold-200/30 ${className}`}>
      <Icon name={name} className="h-5 w-5" />
    </span>
  );
}
