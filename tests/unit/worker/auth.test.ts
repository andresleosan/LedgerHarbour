import { createHash, randomBytes } from "node:crypto";

import { describe, expect, it } from "vitest";

import { workerConfigured } from "../../../src/modules/config/production-gate";
import { workerAccess, workerGate } from "../../../src/modules/worker/auth";

// LH-082: an invented token and an example host; nothing here is a real secret.
const token = randomBytes(32).toString("base64url");
const host = "reader.example.ts.net:9480";
const env = { WORKER_TOKEN_SHA256: createHash("sha256").update(token).digest("hex"), WORKER_HOST: host };

const request = (headers: Record<string, string>) => new Request(`http://${host}/api/worker/v1/ping`, { headers });

describe("workerAccess", () => {
  it("off without the two values", () => {
    const headers = { host, authorization: `Bearer ${token}` };
    expect(workerAccess(request(headers), {})).toBe("off");
    expect(workerAccess(request(headers), { WORKER_TOKEN_SHA256: env.WORKER_TOKEN_SHA256 })).toBe("off");
    expect(workerAccess(request(headers), { WORKER_HOST: host })).toBe("off");
    expect(workerConfigured({})).toBe(false);
  });

  it("off with a malformed hash or host", () => {
    const headers = { host, authorization: `Bearer ${token}` };
    expect(workerAccess(request(headers), { ...env, WORKER_TOKEN_SHA256: "abc" })).toBe("off");
    expect(workerAccess(request(headers), { ...env, WORKER_HOST: "https://reader.example.ts.net/" })).toBe("off");
  });

  it("off when the host differs", () => {
    expect(workerAccess(request({ host: "ledgerharbour.example.com", authorization: `Bearer ${token}` }), env)).toBe("off");
    expect(workerAccess(request({ authorization: `Bearer ${token}` }), env)).toBe("off");
    // A forwarded host is whatever the caller wrote: it never stands in for the Host header.
    expect(workerAccess(request({ host: "ledgerharbour.example.com", "x-forwarded-host": host, authorization: `Bearer ${token}` }), env)).toBe("off");
  });

  it("denied without a bearer", () => {
    expect(workerAccess(request({ host }), env)).toBe("denied");
    expect(workerAccess(request({ host, authorization: token }), env)).toBe("denied");
    expect(workerAccess(request({ host, authorization: `Basic ${token}` }), env)).toBe("denied");
  });

  it("denied with another token", () => {
    expect(workerAccess(request({ host, authorization: `Bearer ${randomBytes(32).toString("base64url")}` }), env)).toBe("denied");
    // The stored hash itself is not a token.
    expect(workerAccess(request({ host, authorization: `Bearer ${env.WORKER_TOKEN_SHA256}` }), env)).toBe("denied");
    expect(workerAccess(request({ host, authorization: `Bearer ${"a".repeat(5000)}` }), env)).toBe("denied");
  });

  it("ok with the token and the host", () => {
    expect(workerAccess(request({ host, authorization: `Bearer ${token}` }), env)).toBe("ok");
    expect(workerAccess(request({ host: host.toUpperCase(), authorization: `Bearer ${token}` }), env)).toBe("ok");
    // One check for the routes and the production gate: an uppercase hash is malformed for both.
    expect(workerAccess(request({ host, authorization: `Bearer ${token}` }), { ...env, WORKER_TOKEN_SHA256: env.WORKER_TOKEN_SHA256!.toUpperCase() })).toBe("off");
    expect(workerConfigured(env)).toBe(true);
  });

  it("takes the old and the new token while it is being changed, and nothing else (LH-082)", () => {
    const next = randomBytes(32).toString("base64url");
    const both = { ...env, WORKER_TOKEN_SHA256_NEXT: createHash("sha256").update(next).digest("hex") };
    const access = (given: string, by: Record<string, string> = both) => workerAccess(request({ host, authorization: `Bearer ${given}` }), by);
    expect([access(token), access(next), access(randomBytes(32).toString("base64url"))]).toEqual(["ok", "ok", "denied"]);
    expect(workerConfigured(both)).toBe(true);
    expect(access(next, env)).toBe("denied");
    // A version of the app that knows only the first variable still starts, because it holds one hash and nothing else.
    expect(both.WORKER_TOKEN_SHA256).toMatch(/^[0-9a-f]{64}$/);
    for (const wrong of [{ ...both, WORKER_TOKEN_SHA256_NEXT: "abc" }, { ...env, WORKER_TOKEN_SHA256: `${env.WORKER_TOKEN_SHA256},${"a".repeat(64)}` }]) expect(access(token, wrong)).toBe("off");
  });

  it("answers 404 when off and 401 when denied, never cached and without the token", async () => {
    const off = workerGate(request({ host, authorization: `Bearer ${token}` }), {})!;
    expect(off.status).toBe(404);
    expect(off.headers.get("cache-control")).toBe("no-store");
    const denied = workerGate(request({ host, authorization: "Bearer wrong-token-wrong-token-wrong-token-0000" }), env)!;
    expect(denied.status).toBe(401);
    expect(await denied.text()).not.toContain(token);
    expect(workerGate(request({ host, authorization: `Bearer ${token}` }), env)).toBeNull();
  });
});
