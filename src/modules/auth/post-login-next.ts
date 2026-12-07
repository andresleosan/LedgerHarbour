/** The one page a `next` parameter may send a signed-in visitor to. Everything else is ignored. */
const allowedPath = "/invitations/accept";
const controlCharacter = /[\u0000-\u001f\u007f]/;

/**
 * Returns a same-site path (with its query) only when `raw` is a single string whose pathname is exactly
 * `/invitations/accept`; otherwise null. No other destination is allowed, so this can never become an open redirect.
 */
export function resolveNextPath(raw: string | string[] | undefined): string | null {
  if (typeof raw !== "string") return null;
  if (!raw.startsWith("/") || raw.startsWith("//") || raw.includes("\\") || controlCharacter.test(raw)) return null;
  let url: URL;
  try {
    url = new URL(raw, "http://local");
  } catch {
    return null;
  }
  if (url.origin !== "http://local" || url.pathname !== allowedPath) return null;
  return `${url.pathname}${url.search}`;
}
