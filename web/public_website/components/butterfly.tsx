/* Decorative butterfly, echoing the one in the Thudakkam logo. Always aria-hidden. The wings
 * flap and the butterfly drifts (CSS in shared/styles/globals.css); motion stops when the
 * visitor prefers reduced motion. */

import type { CSSProperties } from "react";

type Tone = "gold" | "blue" | "light";

const WINGS: Record<Tone, [string, string]> = {
  gold: ["#F5E4B0", "#D4A853"],
  blue: ["#9CC3E8", "#3876A9"],
  light: ["#FFFFFF", "#EED790"],
};

export function Butterfly({
  tone = "gold",
  size = 48,
  className = "",
  drift = true,
  duration = 14,
  delay = 0,
  rotate = 0,
  style: extraStyle,
}: {
  tone?: Tone;
  size?: number;
  className?: string;
  drift?: boolean;
  duration?: number;
  delay?: number;
  rotate?: number;
  style?: CSSProperties;
}) {
  const [light, deep] = WINGS[tone];
  // Server-rendered only (no hydration), so a random id is safe and keeps gradients unique.
  const id = `th-bf-${tone}-${Math.random().toString(36).slice(2, 8)}`;
  const style = { ...extraStyle, "--th-drift-duration": `${duration}s`, "--th-drift-delay": `${delay}s` } as CSSProperties;
  return (
    <span aria-hidden className={`pointer-events-none inline-block ${drift ? "th-drift" : ""} ${className}`} style={style}>
      <svg viewBox="0 0 64 64" width={size} height={size} style={{ transform: `rotate(${rotate}deg)` }} className="drop-shadow-[0_6px_10px_rgba(4,26,63,0.35)]">
        <defs>
          <linearGradient id={id} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stopColor={light} />
            <stop offset="1" stopColor={deep} />
          </linearGradient>
        </defs>
        <g className="th-wing-l">
          <path d="M31 30 C 22 12, 6 8, 5 18 C 4 27, 15 33, 31 33 Z" fill={`url(#${id})`} />
          <path d="M31 34 C 18 35, 9 44, 13 51 C 17 57, 27 49, 31 37 Z" fill={`url(#${id})`} opacity="0.9" />
          <path d="M30 31 C 22 22, 13 17, 9 19" stroke="#072A63" strokeOpacity="0.35" strokeWidth="1" fill="none" />
          <circle cx="12" cy="20" r="2" fill="#072A63" fillOpacity="0.35" />
        </g>
        <g className="th-wing-r">
          <path d="M33 30 C 42 12, 58 8, 59 18 C 60 27, 49 33, 33 33 Z" fill={`url(#${id})`} />
          <path d="M33 34 C 46 35, 55 44, 51 51 C 47 57, 37 49, 33 37 Z" fill={`url(#${id})`} opacity="0.9" />
          <path d="M34 31 C 42 22, 51 17, 55 19" stroke="#072A63" strokeOpacity="0.35" strokeWidth="1" fill="none" />
          <circle cx="52" cy="20" r="2" fill="#072A63" fillOpacity="0.35" />
        </g>
        <ellipse cx="32" cy="34" rx="2.2" ry="11" fill="#072A63" />
        <path d="M31 24 C 29 18, 26 15, 23 13 M33 24 C 35 18, 38 15, 41 13" stroke="#072A63" strokeWidth="1.3" fill="none" strokeLinecap="round" />
      </svg>
    </span>
  );
}

/* A few butterflies scattered near the edges of a section. The section must be `relative`.
 * They fly for about 5 seconds after the page loads, then fade away (.th-butterflies-brief).
 * Positions keep to the sides so they never sit on top of text; on phones only the first
 * one or two show, so small screens stay calm. */
type Spot = { top: string; left?: string; right?: string; size: number; tone: Tone; rotate?: number; phone?: boolean };

type SetName = "hero" | "light" | "lightAlt" | "dark";

const SETS: Record<SetName, Spot[]> = {
  hero: [
    { top: "12%", left: "5%", size: 52, tone: "gold", rotate: -14, phone: true },
    { top: "22%", right: "6%", size: 46, tone: "light", rotate: 16, phone: true },
    { top: "6%", right: "30%", size: 30, tone: "gold", rotate: 8 },
    { top: "40%", left: "14%", size: 34, tone: "light", rotate: -6 },
    { top: "34%", right: "18%", size: 28, tone: "gold", rotate: 10 },
    { top: "5%", left: "30%", size: 24, tone: "light", rotate: -10 },
  ],
  light: [
    { top: "8%", right: "4%", size: 50, tone: "gold", rotate: 14, phone: true },
    { top: "58%", left: "2%", size: 40, tone: "blue", rotate: -12, phone: true },
    { top: "84%", right: "10%", size: 32, tone: "gold", rotate: 6 },
    { top: "20%", left: "8%", size: 28, tone: "gold", rotate: 8 },
  ],
  lightAlt: [
    { top: "6%", left: "4%", size: 48, tone: "blue", rotate: -10, phone: true },
    { top: "46%", right: "3%", size: 42, tone: "gold", rotate: 12, phone: true },
    { top: "86%", left: "12%", size: 30, tone: "gold", rotate: -4 },
    { top: "14%", right: "22%", size: 24, tone: "gold", rotate: 10 },
  ],
  dark: [
    { top: "10%", left: "5%", size: 50, tone: "gold", rotate: -12, phone: true },
    { top: "72%", right: "5%", size: 44, tone: "light", rotate: 14, phone: true },
    { top: "40%", right: "14%", size: 28, tone: "gold", rotate: 4 },
    { top: "86%", left: "20%", size: 30, tone: "light", rotate: -8 },
  ],
};

export function Butterflies({ set }: { set: SetName }) {
  return (
    <div aria-hidden className="th-butterflies-brief pointer-events-none absolute inset-0 -z-10 overflow-hidden">
      {SETS[set].map((s, i) => (
        <Butterfly
          key={i}
          tone={s.tone}
          size={s.size}
          rotate={s.rotate}
          duration={12 + i * 3}
          delay={-i * 2.5}
          className={`absolute opacity-90 ${s.phone ? "" : "hidden md:inline-block"}`}
          style={{ top: s.top, left: s.left, right: s.right }}
        />
      ))}
    </div>
  );
}
