import { beforeEach, describe, expect, it, vi } from "vitest";

const limit = vi.hoisted(() => vi.fn());
const aggregateLimit = vi.hoisted(() => vi.fn());
const createAuthenticatedRateLimiter = vi.hoisted(() => vi.fn(() => ({ limit })));
const createAggregatedRateLimiter = vi.hoisted(() => vi.fn(() => ({ limit: aggregateLimit })));

vi.mock("../../src/modules/security/rate-limit", () => ({ createAuthenticatedRateLimiter, createAggregatedRateLimiter }));

import { authenticatedRateLimitResponse, enforceAuthenticatedRateLimit } from "../../src/modules/security/authenticated-rate-limit";
import { AuthenticatedRateLimitError, AuthenticatedRateLimitUnavailableError } from "../../src/modules/security/rate-limit-errors";
import type { AuthIdentity } from "../../src/modules/auth/auth-provider";

const identity: AuthIdentity = {
  provider: "firebase",
  providerUserId: "rate-limit-response-user",
  email: "rate-limit-response@example.com",
  displayName: "Rate Limit Response User",
  emailVerified: true,
};

describe("authenticated endpoint rate limit", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    limit.mockReset();
    aggregateLimit.mockReset();
    limit.mockResolvedValue({ success: true, remaining: 1, resetAt: 1234 });
    aggregateLimit.mockResolvedValue({ success: true, remaining: 1, resetAt: 1234 });
  });

  it("keeps identity and address buckets independent", async () => {
    await expect(enforceAuthenticatedRateLimit("upload", "firebase-user-1", new Headers({
      "x-vercel-forwarded-for": "203.0.113.10",
      "x-forwarded-for": "198.51.100.10",
    }))).resolves.toBeUndefined();

    expect(createAuthenticatedRateLimiter).toHaveBeenCalledWith("upload");
    expect(limit).toHaveBeenCalledWith("authenticated:upload:identity:firebase-user-1");
    expect(createAggregatedRateLimiter).toHaveBeenCalledWith("upload");
    expect(aggregateLimit).toHaveBeenCalledWith("authenticated:upload:address:203.0.113.10");
    expect(aggregateLimit.mock.calls[0]?.[0]).not.toContain("firebase-user-1");
  });

  it("does not change an identity bucket when the address changes", async () => {
    await enforceAuthenticatedRateLimit("upload", "firebase-user-1", new Headers({ "x-forwarded-for": "198.51.100.1" }));
    await enforceAuthenticatedRateLimit("upload", "firebase-user-1", new Headers({ "x-forwarded-for": "198.51.100.2" }));

    expect(limit.mock.calls.map(([key]) => key)).toEqual([
      "authenticated:upload:identity:firebase-user-1",
      "authenticated:upload:identity:firebase-user-1",
    ]);
  });

  it("keeps identities in the same aggregate address bucket", async () => {
    await enforceAuthenticatedRateLimit("upload", "firebase-user-1", new Headers({ "x-forwarded-for": "198.51.100.3" }));
    await enforceAuthenticatedRateLimit("upload", "firebase-user-2", new Headers({ "x-forwarded-for": "198.51.100.3" }));

    expect(aggregateLimit.mock.calls.map(([key]) => key)).toEqual([
      "authenticated:upload:address:198.51.100.3",
      "authenticated:upload:address:198.51.100.3",
    ]);
  });

  it("keeps OCR process limits in a separate scope", async () => {
    await enforceAuthenticatedRateLimit("ocr-process", "firebase-user-1", new Headers({ "x-forwarded-for": "198.51.100.20, 198.51.100.21" }));

    expect(createAuthenticatedRateLimiter).toHaveBeenCalledWith("ocr-process");
    expect(limit).toHaveBeenCalledWith("authenticated:ocr-process:identity:firebase-user-1");
    expect(createAggregatedRateLimiter).toHaveBeenCalledWith("ocr-process");
    expect(aggregateLimit).toHaveBeenCalledWith("authenticated:ocr-process:address:198.51.100.20");
  });

  it("uses x-real-ip as the final address fallback", async () => {
    await enforceAuthenticatedRateLimit("upload", "firebase-user-1", new Headers({ "x-real-ip": "192.0.2.10" }));

    expect(limit).toHaveBeenCalledWith("authenticated:upload:identity:firebase-user-1");
  });

  it("separates abuse 429 from unavailable limiter 503 errors", async () => {
    limit.mockResolvedValueOnce({ success: false, remaining: 0, resetAt: 1234 });
    await expect(enforceAuthenticatedRateLimit("upload", "firebase-user-1", new Headers()))
      .rejects.toBeInstanceOf(AuthenticatedRateLimitError);

    limit.mockRejectedValueOnce(new Error("upstream token and input@example.com"));
    await expect(enforceAuthenticatedRateLimit("ocr-process", "firebase-user-1", new Headers()))
      .rejects.toBeInstanceOf(AuthenticatedRateLimitUnavailableError);
  });

  it("rejects when the aggregate address bucket is exhausted", async () => {
    aggregateLimit.mockResolvedValueOnce({ success: false, remaining: 0, resetAt: 1234 });

    await expect(enforceAuthenticatedRateLimit("upload", "firebase-user-2", new Headers({
      "x-vercel-forwarded-for": "203.0.113.11",
    }))).rejects.toBeInstanceOf(AuthenticatedRateLimitError);
  });

  it("maps rate-limit failures to generic HTTP responses", async () => {
    const resetAt = Date.now() + 42_000;
    limit.mockResolvedValueOnce({ success: false, remaining: 0, resetAt });
    const limited = await authenticatedRateLimitResponse("upload", new Request("http://localhost"), identity);
    expect(limited?.status).toBe(429);
    await expect(limited?.json()).resolves.toEqual({ error: { code: "RATE_LIMITED", message: "Too many requests.", retryAfterSeconds: 42, resetAt: new Date(resetAt).toISOString() } });
    expect(limited?.headers.get("retry-after")).toBe("42");

    limit.mockRejectedValueOnce(new Error("upstream secret"));
    const unavailable = await authenticatedRateLimitResponse("ocr-process", new Request("http://localhost"), identity);
    expect(unavailable?.status).toBe(503);
    await expect(unavailable?.json()).resolves.toEqual({ error: { code: "RATE_LIMIT_UNAVAILABLE", message: "Platform protection is temporarily unavailable." } });
  });

  it("uses the verified Pages address and ignores public forwarding headers", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("LEDGERHARBOUR_TRUSTED_PROXY", "cloudflare-pages");
    try {
      const headers = new Headers({
        "x-ledgerharbour-client-ip": "192.0.2.30",
        "x-vercel-forwarded-for": "203.0.113.30",
        "x-forwarded-for": "198.51.100.30",
      });
      await enforceAuthenticatedRateLimit("upload", "firebase-user-3", headers);
      expect(aggregateLimit).toHaveBeenLastCalledWith("authenticated:upload:address:192.0.2.30");
      headers.delete("x-ledgerharbour-client-ip");
      await enforceAuthenticatedRateLimit("upload", "firebase-user-3", headers);
      expect(aggregateLimit).toHaveBeenLastCalledWith("authenticated:upload:address:edge-unknown");
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("uses edge-unknown in production instead of client-controlled fallback headers", async () => {
    vi.stubEnv("NODE_ENV", "production");

    try {
      await enforceAuthenticatedRateLimit("upload", "firebase-user-3", new Headers({
        "x-forwarded-for": "198.51.100.30",
        "x-real-ip": "192.0.2.30",
      }));

      expect(limit).toHaveBeenCalledWith("authenticated:upload:identity:firebase-user-3");
      expect(aggregateLimit).toHaveBeenCalledWith("authenticated:upload:address:edge-unknown");
    } finally {
      vi.unstubAllEnvs();
    }
  });
});
