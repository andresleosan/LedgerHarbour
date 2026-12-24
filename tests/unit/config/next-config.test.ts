import { describe, expect, it } from "vitest";

import { createNextConfig } from "../../../next.config";

describe("Next environment configuration", () => {
  it.each(["development", "test"])("allows only the Playwright origin in %s", (nodeEnv) => {
    const config = createNextConfig(nodeEnv);

    expect(config.allowedDevOrigins).toEqual(["127.0.0.1"]);
  });

  it("omits development origins from production", () => {
    const config = createNextConfig("production");

    expect(config).not.toHaveProperty("allowedDevOrigins");
  });

  it("sends the general security headers everywhere but Firebase's pages and the downloads, which carry their own", async () => {
    const [opener, general, api] = (await createNextConfig("production").headers?.())!;
    expect(opener.source).toBe("/(.*)");
    expect(Object.fromEntries(general.headers.map(({ key, value }) => [key, value]))).toEqual({
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "strict-origin-when-cross-origin",
      "Permissions-Policy": "camera=(self), microphone=(), geolocation=()",
      "Content-Security-Policy": "frame-ancestors 'self'; base-uri 'self'",
      "Strict-Transport-Security": "max-age=31536000",
    });
    expect(api).toEqual({ source: "/api/:path*", headers: [{ key: "Cache-Control", value: "private, no-store" }] });
    const covers = new RegExp(`^${general.source}$`);
    for (const path of ["/", "/login", "/business/b1/upload", "/api/documents/d1"]) expect(covers.test(path), path).toBe(true);
    for (const path of ["/__/auth/handler", "/__/firebase/init.json", "/api/documents/d1/download"]) expect(covers.test(path), path).toBe(false);
  });

  it("preserves both Firebase rewrites in production", async () => {
    const config = createNextConfig("production");

    await expect(config.rewrites?.()).resolves.toEqual([
      {
        source: "/__/auth/:path*",
        destination: "https://ledgerharbour.firebaseapp.com/__/auth/:path*",
      },
      {
        source: "/__/firebase/:path*",
        destination: "https://ledgerharbour.firebaseapp.com/__/firebase/:path*",
      },
    ]);
  });
});
