/** Shared Tailwind preset. Colours resolve to CSS variables from styles/tokens.css (generated). */
const v = (name) => `rgb(var(--th-${name}) / <alpha-value>)`;

/** @type {import('tailwindcss').Config} */
module.exports = {
  // Dark mode follows the OS setting (like tokens.css) unless a page pins data-theme="light",
  // and is forced by data-theme="dark".
  darkMode: [
    "variant",
    [
      '@media (prefers-color-scheme: dark) { &:not(:where([data-theme="light"], [data-theme="light"] *)) }',
      '&:where([data-theme="dark"], [data-theme="dark"] *)',
    ],
  ],
  theme: {
    extend: {
      colors: {
        navy: { 900: v("navy-900") },
        blue: { 50: v("blue-50"), 100: v("blue-100"), 500: v("blue-500"), 700: v("blue-700") },
        gold: { 50: v("gold-50"), 200: v("gold-200"), 400: v("gold-400"), 600: v("gold-600") },
        bg: v("bg"),
        surface: v("surface"),
        fg: v("text"),
        muted: v("text-muted"),
        line: v("border"),
        primary: { DEFAULT: v("primary"), hover: v("primary-hover"), fg: v("on-primary") },
        accent: { DEFAULT: v("accent"), soft: v("accent-soft") },
        link: v("link"),
        focus: v("focus"),
        header: { DEFAULT: v("header"), fg: v("on-header") },
        success: { DEFAULT: v("success"), bg: v("success-bg") },
        warning: { DEFAULT: v("warning"), bg: v("warning-bg") },
        danger: { DEFAULT: v("danger"), bg: v("danger-bg") },
      },
      fontFamily: {
        sans: ["var(--th-font-sans)"],
        display: ["var(--th-font-display)"],
      },
      borderRadius: {
        sm: "var(--th-radius-sm)",
        md: "var(--th-radius-md)",
        lg: "var(--th-radius-lg)",
      },
      minHeight: { touch: "var(--th-touch-target)" },
      minWidth: { touch: "var(--th-touch-target)" },
      fontSize: { base: ["1rem", { lineHeight: "1.6" }] },
    },
  },
};
