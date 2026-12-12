import type { Config } from "tailwindcss";

import preset from "@thudakkam/shared/tailwind-preset";

/* Public-site additions to the shared preset: a warm ivory canvas, a deeper gold for small gold
 * text (gold-600 is too light for body text on ivory), and a slightly softer navy ink. */
export default {
  presets: [preset],
  content: ["./app/**/*.{ts,tsx}", "./components/**/*.{ts,tsx}", "../shared/components/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        ivory: { DEFAULT: "rgb(250 247 241 / <alpha-value>)", deep: "rgb(243 237 226 / <alpha-value>)" },
        "gold-ink": "rgb(133 95 22 / <alpha-value>)",
        "navy-950": "rgb(4 24 58 / <alpha-value>)",
      },
      maxWidth: { site: "76rem", prose: "40rem" },
      transitionTimingFunction: { soft: "cubic-bezier(.22,.61,.36,1)" },
    },
  },
} satisfies Config;
