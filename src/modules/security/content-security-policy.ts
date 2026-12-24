/**
 * The policy the pages should live under, sent as `Content-Security-Policy-Report-Only`: the browser writes in its console what
 * it would have stopped, and stops nothing. Signing in with Google loads Google's own scripts, and that can only be tried on the
 * real address; once a real sign-in there leaves the console clean, the header's name loses `-Report-Only`. What is already
 * enforced (`frame-ancestors`, `base-uri`) is in next.config.ts.
 *
 * Next puts the nonce on its own scripts when it finds it in the request's header. `strict-dynamic` lets those load others.
 */
export const CSP_HEADER = "Content-Security-Policy-Report-Only";

export function contentSecurityPolicy(nonce: string, env: Readonly<Record<string, string | undefined>> = process.env): string {
  // Written out in full: the compiler puts here what the bundle was built for, which is what decides if React uses eval.
  const development = process.env.NODE_ENV === "development";
  const authDomain = env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN?.trim();
  const authFrame = authDomain && /^[a-z0-9.-]+$/i.test(authDomain) ? ` https://${authDomain}` : "";
  return [
    "default-src 'self'",
    // Development rebuilds error traces with eval; the build that is served never needs it.
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${development ? " 'unsafe-eval'" : ""}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' blob: data:",
    "font-src 'self'",
    "connect-src 'self' https://identitytoolkit.googleapis.com https://securetoken.googleapis.com",
    // A paper is shown from a blob: address; Firebase opens a hidden frame of its own to end the sign-in.
    `frame-src 'self' blob:${authFrame}`,
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
  ].join("; ");
}
