import { describe, expect, it } from "vitest";

import { appBaseUrl } from "../../../src/modules/experience/base-url";

describe("the address invitation links are built from", () => {
  it("accepts https, and http only on localhost and 127.0.0.1, and keeps just the origin", () => {
    expect(appBaseUrl({ LH_APP_BASE_URL: "https://books.example.test/some/path?x=1" })).toBe("https://books.example.test");
    expect(appBaseUrl({ LH_APP_BASE_URL: "http://localhost:3000" })).toBe("http://localhost:3000");
    expect(appBaseUrl({ LH_APP_BASE_URL: "http://127.0.0.1:9000/" })).toBe("http://127.0.0.1:9000");
  });

  it("refuses everything else, and a refused value gives no address", () => {
    for (const value of ["http://books.example.test", "ftp://books.example.test", "javascript:alert(1)", "//books.example.test", "books.example.test", "http://localhost.evil.example", "http://127.0.0.1.evil.example"]) {
      expect(appBaseUrl({ LH_APP_BASE_URL: value, NODE_ENV: "development" }), value).toBeNull();
    }
  });

  it("gives no address in production when none is configured, and the local one elsewhere", () => {
    expect(appBaseUrl({ NODE_ENV: "production" })).toBeNull();
    expect(appBaseUrl({ NODE_ENV: "production", LH_APP_BASE_URL: "   " })).toBeNull();
    expect(appBaseUrl({ NODE_ENV: "development" })).toBe("http://localhost:3000");
    expect(appBaseUrl({})).toBe("http://localhost:3000");
  });
});
