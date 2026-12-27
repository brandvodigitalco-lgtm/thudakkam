// Shared Next.js configuration: security headers and workspace transpilation.
import { readFileSync } from "node:fs";

const isDev = process.env.NODE_ENV !== "production";

const csp = [
  "default-src 'self'",
  // Next.js injects inline bootstrap scripts; a nonce-based policy is a Phase 7 hardening item.
  `script-src 'self' 'unsafe-inline'${isDev ? " 'unsafe-eval'" : ""}`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  `connect-src 'self'${isDev ? " ws:" : ""}`,
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "object-src 'none'",
].join("; ");

// Leave the text of switched-off languages out of the browser bundles (ml.json is ~260 KB).
const enabledLocales = JSON.parse(readFileSync(new URL("./i18n/enabled.json", import.meta.url), "utf8"));

// Files in public/ keep their names between releases, so browsers may reuse them for a week
// without asking and then refresh them in the background.
const REUSE = { key: "Cache-Control", value: "public, max-age=604800, stale-while-revalidate=2592000" };

export function createNextConfig(overrides = {}) {
  return {
    reactStrictMode: true,
    poweredByHeader: false,
    transpilePackages: ["@thudakkam/shared"],
    async headers() {
      return [
        {
          source: "/:path*",
          headers: [
            { key: "Content-Security-Policy", value: csp },
            { key: "X-Content-Type-Options", value: "nosniff" },
            { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
            { key: "X-Frame-Options", value: "DENY" },
            { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=()" },
            { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
          ],
        },
        { source: "/api/:path*", headers: [{ key: "Cache-Control", value: "no-store" }] },
        { source: "/brand/:path*", headers: [REUSE] },
        { source: "/images/:path*", headers: [REUSE] },
      ];
    },
    webpack(config, { webpack }) {
      if (!enabledLocales.includes("ml")) {
        config.plugins.push(new webpack.NormalModuleReplacementPlugin(/[\\/]ml\.json$/, "./en.json"));
      }
      return config;
    },
    ...overrides,
  };
}
