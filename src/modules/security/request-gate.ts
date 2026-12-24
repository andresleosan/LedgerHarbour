/**
 * What the middleware refuses before a route of `/api` runs. The session cookie is SameSite=Lax, which already keeps it out of
 * the requests that other sites make; this is the second barrier, and it does not depend on that setting of the cookie.
 */
const READS = new Set(["GET", "HEAD", "OPTIONS"]);
/** The routes that take a file: each one checks its own size, and Next holds back anything over 12 MB. */
const TAKES_FILES = /^\/api\/businesses\/[^/]+\/(documents|statement-readings|template)$/;
/** The local reader's answers are up to 4 MB and its routes measure them as they arrive. */
const READER = /^\/api\/worker\//;
/** The largest JSON a page sends is a bank statement in CSV of 1 MB, which quotes and accents make longer. */
export const MAX_JSON_REQUEST_BYTES = 2.5 * 1024 * 1024;

export type Refusal = { code: "CROSS_SITE_REQUEST"; status: 403 } | { code: "REQUEST_TOO_LARGE"; status: 413 } | { code: "INVALID_REQUEST"; status: 400 };

type Asked = { method: string; path: string; query?: string; headers: Pick<Headers, "get"> };

/**
 * True when a browser says that the page asking is not one of ours. `Sec-Fetch-Site` cannot be written by a page. A browser
 * without it sends `Origin` with every write, which is compared with the host the visitor used, as Next does for its own
 * actions. With neither, it is not a browser, so there is no cookie of a visitor to misuse.
 */
function fromAnotherSite(headers: Pick<Headers, "get">): boolean {
  const site = headers.get("sec-fetch-site");
  if (site) return site !== "same-origin" && site !== "none";
  const origin = headers.get("origin");
  if (origin === null) return false;
  const host = (headers.get("x-forwarded-host") ?? headers.get("host"))?.split(",", 1)[0].trim().toLowerCase();
  try {
    return new URL(origin).host !== host;
  } catch {
    return true;
  }
}

export function refuseRequest({ method, path, query = "", headers }: Asked): Refusal | null {
  if (!path.startsWith("/api/")) return null;
  // The null character is in no address that a page asks for, and PostgreSQL stops at it.
  if (/%00|\0/.test(path + query)) return { code: "INVALID_REQUEST", status: 400 };
  if (READS.has(method)) return null;
  if (fromAnotherSite(headers)) return { code: "CROSS_SITE_REQUEST", status: 403 };
  if (!TAKES_FILES.test(path) && !READER.test(path) && Number(headers.get("content-length") ?? 0) > MAX_JSON_REQUEST_BYTES) return { code: "REQUEST_TOO_LARGE", status: 413 };
  return null;
}
