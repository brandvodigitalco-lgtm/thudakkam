import type { Config } from "tailwindcss";

import preset from "@thudakkam/shared/tailwind-preset";

export default {
  presets: [preset],
  content: ["./app/**/*.{ts,tsx}", "./components/**/*.{ts,tsx}", "../shared/components/**/*.{ts,tsx}"],
} satisfies Config;
