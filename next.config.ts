import type { NextConfig } from "next";

const PLAYWRIGHT_DEV_ORIGIN = "127.0.0.1";

export function createNextConfig(nodeEnv: string | undefined = process.env.NODE_ENV): NextConfig {
  return {
    ...(nodeEnv === "development" || nodeEnv === "test"
      ? { allowedDevOrigins: [PLAYWRIGHT_DEV_ORIGIN] }
      : {}),
    ...(process.env.LEDGERHARBOUR_STANDALONE === "1" && { output: "standalone" }),
    // pdfkit reads its font files from disk at load time, so it must not be bundled.
    serverExternalPackages: ["pdfkit"],
    experimental: {
      middlewareClientMaxBodySize: 12 * 1024 * 1024,
    },
    async headers() {
      return [
        {
          source: "/(.*)",
          headers: [{ key: "Cross-Origin-Opener-Policy", value: "same-origin-allow-popups" }],
        },
        {
          // Not Firebase's sign-in pages under /__/, which are theirs, nor a downloaded document, which carries its own.
          source: "/((?!__/|api/documents/[^/]+/download).*)",
          headers: [
            { key: "X-Content-Type-Options", value: "nosniff" },
            { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
            { key: "Permissions-Policy", value: "camera=(self), microphone=(), geolocation=()" },
            { key: "Content-Security-Policy", value: "frame-ancestors 'self'; base-uri 'self'" },
          ],
        },
      ];
    },
    async rewrites() {
      return [
        {
          source: "/__/auth/:path*",
          destination: "https://ledgerharbour.firebaseapp.com/__/auth/:path*",
        },
        {
          source: "/__/firebase/:path*",
          destination: "https://ledgerharbour.firebaseapp.com/__/firebase/:path*",
        },
      ];
    },
  };
}

export default createNextConfig();
