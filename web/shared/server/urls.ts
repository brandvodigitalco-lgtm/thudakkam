/** Cross-app links (runtime env, read on the server and passed to client components). */
import { requiredUrl } from "./config";

export const siteUrls = () => ({
  publicSite: requiredUrl("PUBLIC_SITE_URL", "http://localhost:3000"),
  portal: requiredUrl("PORTAL_URL", "http://localhost:3001"),
  broker: requiredUrl("BROKER_URL", "http://localhost:3002"),
});
