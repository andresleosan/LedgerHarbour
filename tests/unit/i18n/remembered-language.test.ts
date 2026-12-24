import { NextRequest } from "next/server";
import { describe, expect, it } from "vitest";

import { middleware } from "../../../src/middleware";

const open = (path: string, headers: Record<string, string> = {}) =>
  middleware(new NextRequest(`https://app.example${path}`, { headers: { host: "app.example", "sec-fetch-dest": "document", cookie: "lh-language=es", ...headers } })).headers.get("location");

describe("the language somebody chose", () => {
  it("is kept by an address that names none, with the rest of it", () => {
    expect(open("/")).toBe("https://app.example/?locale=es");
    expect(open("/business/b1/invoices?status=unpaid")).toBe("https://app.example/business/b1/invoices?status=unpaid&locale=es");
  });

  it("sends the visitor to the address they used, not to the server behind the proxy", () => {
    expect(open("/login", { host: "10.0.0.7:8080", "x-forwarded-host": "app.public.example", "x-forwarded-proto": "https" })).toBe("https://app.public.example/login?locale=es");
  });

  it("never wins over the address, nor touches what a page asks for", () => {
    expect(open("/login?locale=en")).toBeNull();
    expect(open("/", { cookie: "lh-language=en" })).toBeNull();
    expect(open("/", { cookie: "" })).toBeNull();
    expect(open("/api/documents/d1/download")).toBeNull();
    expect(open("/business/b1", { "sec-fetch-dest": "empty" })).toBeNull();
  });
});
