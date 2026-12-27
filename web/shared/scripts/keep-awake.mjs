// Hostinger puts a Node app to sleep when nobody has used it for a while, and the next visitor
// then waits 3 to 4 seconds for it to start. While any of our apps is awake, it visits all of
// them every few minutes so none falls asleep. Only runs on Hostinger (THUDAKKAM_APP is set).

/** Answered by serve.mjs itself: no page is rendered and nothing is logged about a visitor. */
export const UP_PATH = "/_up";
const EVERY_MS = 4 * 60 * 1000;

export function awakeTargets(env) {
  if (!env.THUDAKKAM_APP) return [];
  const urls = [env.PUBLIC_SITE_URL, env.PORTAL_URL, env.BROKER_URL].filter(Boolean).map((u) => new URL(UP_PATH, u).href);
  if (env.BACKEND_URL) urls.push(new URL("/api/v1/auth/config/", env.BACKEND_URL).href);
  return urls.filter((u) => u.startsWith("https://"));
}

export function keepAwake(env = process.env) {
  const targets = awakeTargets(env);
  if (!targets.length) return;
  const visit = () => {
    for (const url of targets) {
      fetch(url, { signal: AbortSignal.timeout(20_000) })
        .then((r) => r.arrayBuffer())
        .catch(() => undefined); // The app may be restarting; the next round tries again.
    }
  };
  setInterval(visit, EVERY_MS).unref();
}
