/** What one person may ask for in five minutes where the answer costs the server a lot, or tells something about other businesses. */
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";

vi.mock("../../src/modules/auth/session", async (original) => ({ ...(await original<object>()), getCurrentIdentity: async () => ((globalThis as { __acceptance?: { identity?: unknown } }).__acceptance?.identity ?? null) }));
vi.mock("../../src/modules/persistence/repository-factory", async (original) => {
  const actual = await original<typeof import("../../src/modules/persistence/repository-factory")>();
  return { ...actual, getPersistenceContext: () => (globalThis as { __acceptance?: { persistence?: ReturnType<typeof actual.getPersistenceContext> } }).__acceptance?.persistence ?? actual.getPersistenceContext() };
});

import { GET as archive } from "../../src/app/api/businesses/[businessId]/archive/route";
import { GET as handoff } from "../../src/app/api/businesses/[businessId]/filings/handoff/route";
import { POST as joinBusiness } from "../../src/app/api/businesses/[businessId]/join-requests/route";
import { GET as search } from "../../src/app/api/businesses/search/route";
import { POST as requestBusiness } from "../../src/app/api/businesses/route";
import { resetRateLimitersForTests } from "../../src/modules/security/rate-limit";
import { createWorld, type World } from "../acceptance/harness";

let w: World;
beforeAll(async () => { w = await createWorld("memory", "limits"); });
beforeEach(() => resetRateLimitersForTests());
afterAll(async () => { await w.close(); });

const context = () => ({ params: Promise.resolve({ businessId: w.businessId as string }) });
const write = (body: unknown) => new Request("http://localhost/api", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

/** How many calls got through before the first 429, which says when to come back. */
async function until429(call: (turn: number) => Promise<Response>): Promise<number> {
  for (let turn = 0; turn < 200; turn += 1) {
    const response = await call(turn);
    if (response.status !== 429) continue;
    expect(Number(response.headers.get("retry-after"))).toBeGreaterThan(0);
    return turn;
  }
  return Infinity;
}

it("the whole business in a ZIP: six in five minutes, the archive and the accountant's together", async () => {
  expect(await until429((turn) => (turn % 2 ? archive(new Request("http://localhost/api"), context()) : handoff(new Request("http://localhost/api?yearId=none"), context())))).toBe(6);
});

it("looking for businesses by name: thirty in five minutes", async () => {
  expect(await until429(() => search(new Request("http://localhost/api/businesses/search?q=harbour")))).toBe(30);
});

it("asking for a business, or to join one: twenty in five minutes", async () => {
  expect(await until429((turn) => (turn % 2 ? requestBusiness(write({ name: `Asked ${turn}` })) : joinBusiness(write({ requestedRole: "administrator" }), context())))).toBe(20);
});
