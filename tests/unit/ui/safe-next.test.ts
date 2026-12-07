import { NextRequest } from "next/server";
import { describe, expect, it } from "vitest";

import { middleware } from "@/middleware";
import { loginRedirectTarget, safeNextPath } from "@/ui/shell/safe-next";

describe("safeNextPath", () => {
  it("keeps a path with its query, so an invitation keeps its token", () => {
    expect(safeNextPath("/invitations/accept?token=abc123&locale=es")).toBe("/invitations/accept?token=abc123&locale=es");
    expect(safeNextPath("/business/b1/gst")).toBe("/business/b1/gst");
  });

  it.each([
    "https://evil.example/", "//evil.example/path", "/\\evil.example", "\\\\evil.example", "javascript:alert(1)", "evil.example", "",
    "/ok\nSet-Cookie: x=1", "/login", "/login?next=/portfolio", "/register",
  ])("refuses %j", (value) => {
    expect(safeNextPath(value)).toBeNull();
  });

  it("refuses null, undefined and very long values", () => {
    expect(safeNextPath(null)).toBeNull();
    expect(safeNextPath(undefined)).toBeNull();
    expect(safeNextPath(`/${"a".repeat(3000)}`)).toBeNull();
  });
});

describe("loginRedirectTarget", () => {
  it("sends the visitor to login with the page they asked for encoded in next", () => {
    expect(loginRedirectTarget("/invitations/accept?token=abc")).toBe("/login?next=%2Finvitations%2Faccept%3Ftoken%3Dabc");
  });

  it("falls back to a plain login for anything unsafe or missing", () => {
    expect(loginRedirectTarget("//evil.example")).toBe("/login");
    expect(loginRedirectTarget(null)).toBe("/login");
  });
});

describe("middleware", () => {
  it("passes the path with its query and the language to the layouts as request headers, overwriting what the client sent", () => {
    const request = new NextRequest("http://localhost:3000/invitations/accept?token=abc&locale=es", { headers: { "x-lh-path": "//evil.example", "x-lh-locale": "en" } });
    const response = middleware(request);
    expect(response.headers.get("x-middleware-request-x-lh-path")).toBe("/invitations/accept?token=abc&locale=es");
    expect(response.headers.get("x-middleware-request-x-lh-locale")).toBe("es");
  });

  it("defaults the language to English", () => {
    const response = middleware(new NextRequest("http://localhost:3000/login"));
    expect(response.headers.get("x-middleware-request-x-lh-locale")).toBe("en");
    expect(response.headers.get("x-middleware-request-x-lh-path")).toBe("/login");
  });
});
