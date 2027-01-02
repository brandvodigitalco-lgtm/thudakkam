import type { Config } from "tailwindcss";

import preset from "@thudakkam/shared/tailwind-preset";

/* Public-site additions to the shared preset: the blush of the footer, and a deeper gold for small
 * gold text (gold-600 is too light for body text). */
export default {
  presets: [preset],
  content: ["./app/**/*.{ts,tsx}", "./components/**/*.{ts,tsx}", "../shared/components/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        blush: { DEFAULT: "rgb(253 244 245 / <alpha-value>)", deep: "rgb(243 223 219 / <alpha-value>)" },
        "gold-ink": "rgb(133 95 22 / <alpha-value>)",
        "maroon-950": "rgb(42 6 18 / <alpha-value>)",
      },
      maxWidth: { site: "76rem", prose: "40rem" },
      transitionTimingFunction: { soft: "cubic-bezier(.22,.61,.36,1)" },
    },
  },
} satisfies Config;
