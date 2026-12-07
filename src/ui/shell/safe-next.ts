/**
 * A `next` value is only ever a path inside this app. Anything else (an address, a protocol-relative `//host`,
 * a backslash trick, a control character) is refused, so the login redirect cannot be turned into an open redirect.
 */
export function safeNextPath(value: string | null | undefined): string | null {
  if (!value || value.length > 2048) return null;
  if (!value.startsWith("/") || value.startsWith("//") || value.includes("\\")) return null;
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/.test(value)) return null;
  if (/^\/(login|register)(\/|\?|$)/.test(value)) return null;
  try {
    const parsed = new URL(value, "http://lh.invalid");
    if (parsed.origin !== "http://lh.invalid") return null;
  } catch {
    return null;
  }
  return value;
}

/** Where a signed-out visitor goes: the login page, remembering the page they asked for when it is safe to. */
export function loginRedirectTarget(requestedPath: string | null | undefined): string {
  const next = safeNextPath(requestedPath);
  return next ? `/login?next=${encodeURIComponent(next)}` : "/login";
}
