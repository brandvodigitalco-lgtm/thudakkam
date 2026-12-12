/* Line icons for the public site (24 px grid, 1.75 stroke, currentColor). Decorative: callers
 * give the surrounding text, so every icon is aria-hidden. */
import type { ReactNode } from "react";

function Icon({ children, className = "h-6 w-6" }: { children: ReactNode; className?: string }) {
  return (
    <svg aria-hidden viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round" className={className}>
      {children}
    </svg>
  );
}

type P = { className?: string };

export const ShieldCheck = (p: P) => (
  <Icon {...p}>
    <path d="M12 3l7 3v5c0 4.5-3 8.3-7 10-4-1.7-7-5.5-7-10V6l7-3z" />
    <path d="M9 12l2 2 4-4" />
  </Icon>
);
export const HandHeart = (p: P) => (
  <Icon {...p}>
    <path d="M12 9.5c-1-2-4-2-4.5.3C7 12 10 14 12 15.5c2-1.5 5-3.5 4.5-5.7-.5-2.3-3.5-2.3-4.5-.3z" />
    <path d="M3 19h4l3 1.5h5l5-3" />
  </Icon>
);
export const Family = (p: P) => (
  <Icon {...p}>
    <circle cx="8" cy="7" r="2.5" />
    <circle cx="16" cy="7" r="2.5" />
    <path d="M3.5 19v-2.5A3.5 3.5 0 017 13h2a3.5 3.5 0 013.5 3.5V19" />
    <path d="M11.5 19v-2.5A3.5 3.5 0 0115 13h2a3.5 3.5 0 013.5 3.5V19" />
  </Icon>
);
export const Language = (p: P) => (
  <Icon {...p}>
    <path d="M4 5h9M8.5 3v2M6 5c.5 3 2.5 5.5 5 6.5M11 5c-.5 3-3 6-6.5 7.5" />
    <path d="M13 21l3.5-9 3.5 9M14.2 18h4.6" />
  </Icon>
);
export const UserPlus = (p: P) => (
  <Icon {...p}>
    <circle cx="10" cy="8" r="3.5" />
    <path d="M3.5 20a6.5 6.5 0 0113 0M19 8v6M16 11h6" />
  </Icon>
);
export const BadgeCheck = (p: P) => (
  <Icon {...p}>
    <path d="M12 2.8l2.3 1.7 2.8-.2.9 2.7 2.3 1.7-.9 2.7.9 2.7-2.3 1.7-.9 2.7-2.8-.2L12 21.2l-2.3-1.7-2.8.2-.9-2.7-2.3-1.7.9-2.7-.9-2.7 2.3-1.7.9-2.7 2.8.2z" />
    <path d="M9 12l2 2 4-4" />
  </Icon>
);
export const Search = (p: P) => (
  <Icon {...p}>
    <circle cx="11" cy="11" r="6.5" />
    <path d="M20 20l-4.2-4.2" />
  </Icon>
);
export const Chat = (p: P) => (
  <Icon {...p}>
    <path d="M4 5h16v11H9l-5 4z" />
    <path d="M8.5 10.5h7" />
  </Icon>
);
export const Check = (p: P) => (
  <Icon {...p}>
    <path d="M5 12.5l4.5 4.5L19 7.5" />
  </Icon>
);
export const Briefcase = (p: P) => (
  <Icon {...p}>
    <rect x="3" y="7" width="18" height="13" rx="2" />
    <path d="M9 7V5h6v2M3 12.5h18" />
  </Icon>
);
export const Menu = (p: P) => (
  <Icon {...p}>
    <path d="M4 7h16M4 12h16M4 17h16" />
  </Icon>
);
export const ChevronDown = (p: P) => (
  <Icon {...p}>
    <path d="M6 9l6 6 6-6" />
  </Icon>
);

export const ArrowUpRight = (p: P) => (
  <Icon {...p}>
    <path d="M7 17 17 7M9 7h8v8" />
  </Icon>
);
export const XMark = (p: P) => (
  <Icon {...p}>
    <path d="M6.5 6.5l11 11M17.5 6.5l-11 11" />
  </Icon>
);
export const Phone = (p: P) => (
  <Icon {...p}>
    <rect x="7" y="2.5" width="10" height="19" rx="2.5" />
    <path d="M11 18.5h2" />
  </Icon>
);
