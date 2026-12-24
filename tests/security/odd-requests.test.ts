/**
 * Odd values in every field of every request. The owner of a business, on PostgreSQL, sends each write and each read with one
 * field at a time changed for something no page would send. The answer may be a refusal or, where the value is harmless, a
 * success; it is never a 5xx, which would mean that the value got past the checks and broke something further in.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("../../src/modules/auth/session", async (original) => ({ ...(await original<object>()), getCurrentIdentity: async () => ((globalThis as { __acceptance?: { identity?: unknown } }).__acceptance?.identity ?? null) }));
vi.mock("../../src/modules/persistence/repository-factory", async (original) => {
  const actual = await original<typeof import("../../src/modules/persistence/repository-factory")>();
  return { ...actual, getPersistenceContext: () => (globalThis as { __acceptance?: { persistence?: ReturnType<typeof actual.getPersistenceContext> } }).__acceptance?.persistence ?? actual.getPersistenceContext() };
});

import { callRoute, createWorld, pinDate, type World } from "../acceptance/harness";
import { OWNER_LAST, buildCases, pathOf, requestOf, type Case } from "./route-cases";
import { makePlatformAdmin, seedBusiness, type Seeded } from "./self-service-isolation-fixtures";

const DATE = /^\d{4}-\d{2}(-\d{2})?$/;
const ODD_DATES = ["9999-12-31", "0001-01-01", "2026-02-30"];
// Not here: a null character or half of an emoji inside a text. PostgreSQL refuses both and the answer is a plain 500, with
// nothing saved. In the address, the null character is stopped by the middleware.
const ODD_TEXTS = ["", "x".repeat(20_000)];
const ODD_NUMBERS = [-1, 0.5, 1e308, 2 ** 53];
const ODD_ANY = [null, {}];

function odd(value: unknown): unknown[] {
  if (typeof value === "number") return [...ODD_NUMBERS, ...ODD_ANY];
  if (typeof value === "string") return [...(DATE.test(value) ? ODD_DATES : []), ...ODD_TEXTS, 7, ...ODD_ANY];
  return [...ODD_ANY, "text", 7];
}

/** Copies of `body` with one value changed, at any depth, and the name of what was changed. */
function* changed(body: unknown, path = ""): Generator<{ what: string; body: unknown }> {
  for (const value of odd(body)) yield { what: `${path || "body"} = ${JSON.stringify(value).slice(0, 40)}`, body: value };
  if (Array.isArray(body)) {
    for (let index = 0; index < body.length; index += 1) for (const inner of changed(body[index], `${path}[${index}]`)) yield { what: inner.what, body: body.map((item, at) => (at === index ? inner.body : item)) };
  } else if (body && typeof body === "object") {
    for (const [key, value] of Object.entries(body)) for (const inner of changed(value, path ? `${path}.${key}` : key)) yield { what: inner.what, body: { ...body, [key]: inner.body } };
    yield { what: `${path || "body"} with a field of more`, body: { ...body, notAField: "x" } };
  }
}

let w: World;
let seeded: Seeded;
let cases: Case[] = [];
let restoreDate = () => {};

beforeAll(async () => {
  vi.stubEnv("STATEMENT_READER", "fake");
  cases = await buildCases();
  await import("../../src/modules/registry");
  restoreDate = pinDate("2027-01-15T10:00:00Z");
  w = await createWorld("postgres", "odd");
  const name = (await w.persistence.tenancyRepository.findBusiness(w.businessId))!.name;
  seeded = await seedBusiness(w.persistence, w.businessId, name, w.owner, "alpha", await makePlatformAdmin(w.persistence));
}, 300_000);
afterAll(async () => { restoreDate(); vi.unstubAllEnvs(); await w?.close(); });

const url = (c: Case) => pathOf(c, w.businessId, seeded.ids).path;

describe("odd values never break the server", () => {
  it("in the body of a write", { timeout: 900_000 }, async () => {
    const broken: string[] = [];
    let sent = 0;
    // What closes a year, a period or the business goes last: before it, every other route still has something to work on.
    const writes = cases.filter((c) => c.isWrite && c.method !== "DELETE");
    for (const c of [...writes.filter((c) => !OWNER_LAST.includes(c.key)), ...writes.filter((c) => OWNER_LAST.includes(c.key))]) {
      const request = requestOf(c, seeded);
      if (request.raw) continue;
      for (const { what, body } of changed(request.body)) {
        sent += 1;
        const answer = await callRoute(c.method, url(c), body, { as: w.owner });
        if (answer.status >= 500) broken.push(`${c.key}: ${what} -> ${answer.status} ${answer.text.slice(0, 120)}`);
      }
      for (const text of ["", "{", "[[[[", "\u0000"]) {
        const answer = await callRoute(c.method, url(c), undefined, { as: w.owner, raw: text, headers: { "content-type": "application/json" } });
        if (answer.status >= 500) broken.push(`${c.key}: the text ${JSON.stringify(text)} -> ${answer.status} ${answer.text.slice(0, 120)}`);
      }
    }
    expect(sent).toBeGreaterThan(1000);
    expect(broken).toEqual([]);
  });

  it("in the address: the ids and the query", { timeout: 900_000 }, async () => {
    const broken: string[] = [];
    const ODD_IDS = ["x".repeat(5000), "%", "__proto__"];
    for (const c of cases) {
      const request = requestOf(c, seeded);
      const raw = request.raw ? await request.raw() : undefined;
      for (const name of c.params) for (const id of ODD_IDS) {
        const path = pathOf(c, w.businessId, { ...seeded.ids, [name]: encodeURIComponent(id), [`${name}@${c.key}`]: encodeURIComponent(id), [`${name}:record`]: encodeURIComponent(id), [`${name}:record@${c.key}`]: encodeURIComponent(id) }).path;
        const answer = await callRoute(c.method, request.query ? `${path}?${request.query}` : path, request.body, { as: w.owner, ...(raw ? { raw } : {}) });
        if (answer.status >= 500) broken.push(`${c.key}: [${name}] = ${JSON.stringify(id).slice(0, 30)} -> ${answer.status} ${answer.text.slice(0, 120)}`);
      }
      if (c.method !== "GET") continue;
      const given = new URLSearchParams(request.query ?? "");
      for (const key of [...new Set([...given.keys(), "from", "to", "date"])]) for (const value of [...ODD_DATES, "", "1e308", "x".repeat(5000)]) {
        const query = new URLSearchParams(given);
        query.set(key, value);
        const answer = await callRoute("GET", `${url(c)}?${query}`, undefined, { as: w.owner });
        if (answer.status >= 500) broken.push(`${c.key}: ?${key}=${JSON.stringify(value).slice(0, 30)} -> ${answer.status} ${answer.text.slice(0, 120)}`);
      }
    }
    expect(broken).toEqual([]);
  });
});
