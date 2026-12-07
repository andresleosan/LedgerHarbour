/** Development and tests may use plain http on these hosts only. */
const LOCAL_HTTP_HOSTS = new Set(["localhost", "127.0.0.1"]);
const DEVELOPMENT_DEFAULT = "http://localhost:3000";

let cache: { key: string; origin: string | null } | null = null;

function parse(raw: string): string | null {
  try {
    const url = new URL(raw);
    if (url.protocol === "https:") return url.origin;
    if (url.protocol === "http:" && LOCAL_HTTP_HOSTS.has(url.hostname)) return url.origin;
    return null;
  } catch {
    return null;
  }
}

/**
 * The address links in emails are built from: `LH_APP_BASE_URL`, checked once. It must be https, except plain http on
 * localhost or 127.0.0.1. It is never taken from the request: a forged Host header would otherwise decide where an invitation points.
 * Missing or unusable, it is `null` in production (no link is sent) and the local development address elsewhere.
 */
export function appBaseUrl(env: Record<string, string | undefined> = process.env): string | null {
  const raw = env.LH_APP_BASE_URL?.trim() || undefined;
  const key = `${env.NODE_ENV ?? ""}|${raw ?? ""}`;
  if (env === process.env && cache !== null && cache.key === key) return cache.origin;
  const origin = raw !== undefined ? parse(raw) : env.NODE_ENV === "production" ? null : DEVELOPMENT_DEFAULT;
  if (env === process.env) cache = { key, origin };
  return origin;
}
