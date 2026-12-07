/* Backwaters at dusk: coconut palms, a kettuvallam (houseboat) and a gold moon over still water.
 * Drawn in the brand blues and golds so the hero needs no stock photography of real people.
 * Purely decorative (aria-hidden); the hero text carries the meaning. */

function Palm({ x, y, scale = 1, flip = false }: { x: number; y: number; scale?: number; flip?: boolean }) {
  const s = flip ? -scale : scale;
  return (
    <g transform={`translate(${x} ${y}) scale(${s} ${scale})`} fill="none" stroke="#041A3F" strokeLinecap="round">
      <path d="M0 0 C 10 -90, 30 -180, 70 -260" strokeWidth={9} />
      <g strokeWidth={6}>
        <path d="M70 -260 C 30 -270, -10 -255, -40 -215" />
        <path d="M70 -260 C 40 -300, 0 -305, -30 -290" />
        <path d="M70 -260 C 90 -305, 130 -320, 165 -305" />
        <path d="M70 -260 C 120 -270, 160 -250, 185 -210" />
        <path d="M70 -260 C 95 -240, 110 -205, 112 -170" />
        <path d="M70 -260 C 45 -240, 20 -215, 5 -180" />
      </g>
      <g fill="#041A3F" stroke="none">
        <circle cx="64" cy="-250" r="6" />
        <circle cx="76" cy="-248" r="6" />
        <circle cx="70" cy="-240" r="6" />
      </g>
    </g>
  );
}

export function HeroArt({ className }: { className?: string }) {
  return (
    <svg aria-hidden viewBox="0 0 1440 720" preserveAspectRatio="xMidYMid slice" className={className}>
      <defs>
        <linearGradient id="th-sky" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#051F4A" />
          <stop offset="0.55" stopColor="#124E8B" />
          <stop offset="0.78" stopColor="#3876A9" />
          <stop offset="0.9" stopColor="#C9A65A" stopOpacity="0.55" />
        </linearGradient>
        <linearGradient id="th-water" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#2A5F93" />
          <stop offset="1" stopColor="#051F4A" />
        </linearGradient>
        <radialGradient id="th-glow" cx="0.5" cy="0.5" r="0.5">
          <stop offset="0" stopColor="#EED790" stopOpacity="0.55" />
          <stop offset="1" stopColor="#EED790" stopOpacity="0" />
        </radialGradient>
      </defs>
      <rect width="1440" height="720" fill="url(#th-sky)" />
      <circle cx="1080" cy="250" r="190" fill="url(#th-glow)" />
      <circle cx="1080" cy="250" r="62" fill="#EED790" />
      <circle cx="1080" cy="250" r="62" fill="none" stroke="#D4A853" strokeWidth="3" />
      {/* distant tree line */}
      <path d="M0 470 C 120 440, 200 455, 300 445 S 520 430, 640 448 S 880 425, 1010 444 S 1260 430, 1440 450 V 500 H 0 Z" fill="#0A2D5E" />
      <path d="M0 488 C 160 470, 330 482, 480 474 S 820 470, 980 480 S 1300 468, 1440 478 V 505 H 0 Z" fill="#072A63" />
      {/* water */}
      <rect y="500" width="1440" height="220" fill="url(#th-water)" />
      <g stroke="#EED790" strokeLinecap="round" opacity="0.7">
        <path d="M1030 528 H 1130" strokeWidth="4" />
        <path d="M1000 552 H 1160" strokeWidth="3" />
        <path d="M1045 578 H 1115" strokeWidth="3" />
        <path d="M985 606 H 1175" strokeWidth="2" opacity="0.6" />
        <path d="M1050 634 H 1110" strokeWidth="2" opacity="0.5" />
      </g>
      <g stroke="#3876A9" strokeLinecap="round" opacity="0.5" strokeWidth="2">
        <path d="M120 560 H 260" />
        <path d="M380 600 H 470" />
        <path d="M640 545 H 760" />
        <path d="M720 650 H 860" />
        <path d="M1250 590 H 1360" />
      </g>
      {/* kettuvallam */}
      <g transform="translate(560 512)">
        <path d="M0 18 C 40 34, 200 34, 250 14 L 240 26 C 190 46, 50 46, 8 28 Z" fill="#041A3F" />
        <path d="M45 18 C 60 -22, 175 -26, 200 16 Z" fill="#041A3F" />
        <path d="M70 12 C 85 -10, 160 -12, 178 12" fill="none" stroke="#D4A853" strokeWidth="2" opacity="0.8" />
        <path d="M250 14 L 262 2" stroke="#041A3F" strokeWidth="4" strokeLinecap="round" />
      </g>
      <path d="M560 548 C 640 560, 760 560, 810 546" stroke="#EED790" strokeWidth="1.5" opacity="0.35" fill="none" />
      {/* palms and banks */}
      <path d="M0 520 C 80 500, 200 505, 300 530 L 320 720 H 0 Z" fill="#041A3F" />
      <path d="M1200 540 C 1280 515, 1380 510, 1440 520 V 720 H 1180 Z" fill="#041A3F" />
      <Palm x={90} y={530} scale={1.15} />
      <Palm x={210} y={530} scale={0.85} flip />
      <Palm x={1330} y={525} scale={1.05} flip />
      <Palm x={1250} y={540} scale={0.75} />
    </svg>
  );
}

/** Gold double rule with a centre diamond, after the kasavu border of a Kerala sari. */
export function KasavuRule({ className = "" }: { className?: string }) {
  return (
    <div aria-hidden className={`flex items-center justify-center gap-3 ${className}`}>
      <span className="h-px w-16 bg-gradient-to-r from-transparent to-gold-400 sm:w-24" />
      <span className="h-2 w-2 rotate-45 bg-gold-400" />
      <span className="h-px w-16 bg-gradient-to-l from-transparent to-gold-400 sm:w-24" />
    </div>
  );
}
