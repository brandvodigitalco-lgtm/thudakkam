/* Decorative butterfly, echoing the one in the Thudakkam logo. Always aria-hidden. The wings
 * flap inside the image (public/images/butterfly-*.svg) and the butterfly drifts (CSS in
 * shared/styles/globals.css); motion stops when the visitor prefers reduced motion. The drawing
 * is an image file, not inline SVG, so two dozen of them do not swell the page. */

import type { CSSProperties } from "react";

type Tone = "gold" | "rose" | "light";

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
  const style = { ...extraStyle, "--th-drift-duration": `${duration}s`, "--th-drift-delay": `${delay}s` } as CSSProperties;
  return (
    <span aria-hidden className={`pointer-events-none inline-block ${drift ? "th-drift" : ""} ${className}`} style={style}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={`/images/butterfly-${tone}.svg`}
        alt=""
        width={size}
        height={size}
        decoding="async"
        style={{ transform: `rotate(${rotate}deg)` }}
        className="drop-shadow-[0_6px_10px_rgba(42,6,18,0.35)]"
      />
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
    { top: "58%", left: "2%", size: 40, tone: "rose", rotate: -12, phone: true },
    { top: "84%", right: "10%", size: 32, tone: "gold", rotate: 6 },
    { top: "20%", left: "8%", size: 28, tone: "gold", rotate: 8 },
  ],
  lightAlt: [
    { top: "6%", left: "4%", size: 48, tone: "rose", rotate: -10, phone: true },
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
