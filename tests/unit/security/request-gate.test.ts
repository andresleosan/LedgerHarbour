import { NextRequest } from "next/server";
import { describe, expect, it } from "vitest";

import { middleware } from "../../../src/middleware";
import { MAX_JSON_REQUEST_BYTES } from "../../../src/modules/security/request-gate";

const site = "https://ledgerharbour.pages.dev";
const ask = (method: string, path: string, headers: Record<string, string> = {}) =>
  middleware(new NextRequest(`http://ledgerharbour.pages.dev${path}`, { method, headers: { host: "ledgerharbour.pages.dev", "x-forwarded-host": "ledgerharbour.pages.dev", ...headers } }));
const passes = (response: Response) => response.headers.get("x-middleware-next") === "1";
const write = "/api/businesses/b1/movements";

describe("writes that another site asks for", () => {
  it.each([
    ["another site", { "sec-fetch-site": "cross-site", origin: "https://evil.example" }],
    ["another address of the same provider", { "sec-fetch-site": "same-site", origin: "https://other.pages.dev" }],
    ["another site, in a browser without Sec-Fetch-Site", { origin: "https://evil.example" }],
    ["a page that hides where it comes from", { origin: "null" }],
  ])("are refused before the route runs: %s", async (_name, headers) => {
    for (const method of ["POST", "PUT", "PATCH", "DELETE"]) {
      const response = ask(method, write, headers);
      expect(response.status, method).toBe(403);
      expect(await response.json()).toMatchObject({ error: { code: "CROSS_SITE_REQUEST" } });
    }
  });

  it.each([
    ["our own page", { "sec-fetch-site": "same-origin", origin: site }],
    ["our own page, in a browser without Sec-Fetch-Site", { origin: site }],
    ["something that is not a browser", {}],
  ])("pass: %s", (_name, headers) => {
    expect(passes(ask("POST", write, headers))).toBe(true);
  });

  it("leaves alone reading, Firebase's own pages and Next's actions, which check this themselves", () => {
    const foreign = { "sec-fetch-site": "cross-site", origin: "https://evil.example" };
    expect(passes(ask("GET", "/api/businesses/b1/inbox", foreign))).toBe(true);
    expect(passes(ask("POST", "/__/auth/handler", foreign))).toBe(true);
    expect(passes(ask("POST", "/login", foreign))).toBe(true);
  });
});

it("a null character in the address goes no further", () => {
  for (const path of ["/api/businesses/a%00b/inbox", "/api/businesses/b1/ledger/entries?account=a%00b"]) expect(ask("GET", path).status, path).toBe(400);
});

describe("the size of what is sent", () => {
  const sized = (path: string, bytes: number) => ask("POST", path, { "content-length": String(bytes) });

  it("stops a request larger than anything a page sends, before it is read", async () => {
    const response = sized(write, MAX_JSON_REQUEST_BYTES + 1);
    expect(response.status).toBe(413);
    expect(await response.json()).toMatchObject({ error: { code: "REQUEST_TOO_LARGE" } });
    expect(passes(sized("/api/businesses/b1/statement-imports", 1024 * 1024 + 64 * 1024))).toBe(true);
  });

  it("leaves files and the reader's answers to the routes that measure them", () => {
    for (const path of ["/api/businesses/b1/documents", "/api/businesses/b1/statement-readings", "/api/businesses/b1/template", "/api/worker/v1/jobs/j1/result"]) {
      expect(passes(sized(path, 10 * 1024 * 1024)), path).toBe(true);
    }
    expect(sized("/api/businesses/b1/documents/check", 10 * 1024 * 1024).status).toBe(413);
  });
});

describe("the policy of the pages", () => {
  const header = "content-security-policy-report-only";

  it("goes with each page, with a nonce of its own that Next also receives, and reports without stopping anything", () => {
    const [first, second] = [ask("GET", "/login"), ask("GET", "/login")];
    const policy = first.headers.get(header)!;
    expect(policy).toMatch(/script-src 'self' 'nonce-[A-Za-z0-9+/=]{20,}' 'strict-dynamic';/);
    expect(first.headers.get(`x-middleware-request-${header}`)).toBe(policy);
    expect(second.headers.get(header)).not.toBe(policy);
    expect(first.headers.get("content-security-policy")).toBeNull();
  });

  it("does not go with the API's answers nor with Firebase's own pages", () => {
    for (const path of ["/api/businesses/b1/inbox", "/__/auth/handler"]) expect(ask("GET", path).headers.get(header), path).toBeNull();
  });
});
