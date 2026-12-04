/** Cross-app links (runtime env, read on the server and passed to client components). */
export const siteUrls = () => ({
  publicSite: process.env.PUBLIC_SITE_URL ?? "http://localhost:3000",
  portal: process.env.PORTAL_URL ?? "http://localhost:3001",
  broker: process.env.BROKER_URL ?? "http://localhost:3002",
});
