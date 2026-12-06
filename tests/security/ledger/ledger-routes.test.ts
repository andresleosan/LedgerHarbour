import { afterEach, describe, expect, it, vi } from "vitest";

import type { AuthIdentity } from "../../../src/modules/auth/auth-provider";
import { getCurrentIdentity } from "../../../src/modules/auth/session";
import { resetPersistenceContextForTests } from "../../../src/modules/persistence/repository-factory";
import { ledgerHarness, type LedgerHarness } from "../../helpers/synthetic/ledger";

vi.mock("../../../src/modules/auth/session", () => ({ getCurrentIdentity: vi.fn() }));

import { POST as adjustmentRoute } from "../../../src/app/api/businesses/[businessId]/ledger/adjustments/route";
import { GET as accountsRoute, POST as addAccountRoute } from "../../../src/app/api/businesses/[businessId]/ledger/accounts/route";
import { PATCH as renameRoute } from "../../../src/app/api/businesses/[businessId]/ledger/accounts/[key]/route";
import { PUT as mapHeadingRoute } from "../../../src/app/api/businesses/[businessId]/ledger/headings/[headingId]/route";
import { GET as entriesRoute } from "../../../src/app/api/businesses/[businessId]/ledger/entries/route";
import { GET as journalRoute } from "../../../src/app/api/businesses/[businessId]/ledger/journal/route";
import { POST as lockRoute } from "../../../src/app/api/businesses/[businessId]/ledger/locks/route";
import { POST as unlockRoute } from "../../../src/app/api/businesses/[businessId]/ledger/locks/unlock/route";
import { GET as trialBalanceRoute } from "../../../src/app/api/businesses/[businessId]/ledger/trial-balance/route";

const signIn = (identity: AuthIdentity | null) => vi.mocked(getCurrentIdentity).mockResolvedValue(identity);
const ctx = <E extends Record<string, string> = Record<never, never>>(h: LedgerHarness, extra?: E) => ({ params: Promise.resolve({ businessId: h.businessId as string, ...(extra ?? {}) } as { businessId: string } & E) });
const post = (body: unknown) => new Request("http://localhost/api", { method: "POST", body: JSON.stringify(body) });
const get = (query = "") => new Request(`http://localhost/api${query}`);

afterEach(async () => { await resetPersistenceContextForTests(); });

describe("ledger routes", () => {
  it("answer 401 with no sign-in and refuse a person with no access to the business", async () => {
    const h = await ledgerHarness("memory");
    try {
      signIn(null);
      expect((await trialBalanceRoute(get("?to=2026-12-31"), ctx(h))).status).toBe(401);
      expect((await journalRoute(get(), ctx(h))).status).toBe(401);

      const stranger = await h.addPerson(null);
      signIn(stranger.identity);
      const statuses = [
        (await trialBalanceRoute(get("?to=2026-12-31"), ctx(h))).status,
        (await entriesRoute(get("?account=suspense"), ctx(h))).status,
        (await journalRoute(get(), ctx(h))).status,
        (await accountsRoute(get(), ctx(h))).status,
        (await addAccountRoute(post({ name: "X", parentKey: "expense.other" }), ctx(h))).status,
        (await renameRoute(post({ name: "X" }), ctx(h, { key: "expense.other" }))).status,
        (await mapHeadingRoute(post({ accountKey: null }), ctx(h, { headingId: h.headings.fuel.id }))).status,
        (await adjustmentRoute(post({ kind: "move", date: "2026-03-01", fromAccount: "a", toAccount: "b", amountPence: 1, explanation: "x" }), ctx(h))).status,
        (await lockRoute(post({ from: "2026-01-01", to: "2026-01-31", kind: "month", reason: "x" }), ctx(h))).status,
        (await unlockRoute(post({ from: "2026-01-01", to: "2026-01-31", reason: "x" }), ctx(h))).status,
      ];
      expect(statuses.every((status) => status === 404)).toBe(true);
    } finally {
      await h.close();
    }
  }, 60_000);

  it("answers 403 on the raw journal for a role without raw_journal and 200 for the accountant; only the owner unlocks", async () => {
    const h = await ledgerHarness("memory");
    try {
      const viewer = await h.addPerson("viewer");
      const bookkeeper = await h.addPerson("administrator");
      const accountant = await h.addPerson("accountant");

      for (const person of [viewer, bookkeeper]) {
        signIn(person.identity);
        expect((await journalRoute(get(), ctx(h))).status).toBe(403);
      }
      signIn(accountant.identity);
      expect((await journalRoute(get(), ctx(h))).status).toBe(200);
      expect((await trialBalanceRoute(get("?from=2026-01-01&to=2026-12-31"), ctx(h))).status).toBe(200);
      expect((await adjustmentRoute(post({ kind: "move", date: "2026-03-01", fromAccount: "expense.travel", toAccount: "expense.other", amountPence: 100, explanation: "x" }), ctx(h))).status).toBe(403);

      signIn(bookkeeper.identity);
      expect((await lockRoute(post({ from: "2026-01-01", to: "2026-03-31", kind: "gst_period", reason: "Filed" }), ctx(h))).status).toBe(201);
      expect((await unlockRoute(post({ from: "2026-01-01", to: "2026-03-31", reason: "Fix" }), ctx(h))).status).toBe(403);
    } finally {
      await h.close();
    }
  }, 60_000);

  it("rejects malformed bodies and dates with 400", async () => {
    const h = await ledgerHarness("memory");
    try {
      const bookkeeper = await h.addPerson("administrator");
      signIn(bookkeeper.identity);
      expect((await adjustmentRoute(post({ kind: "move" }), ctx(h))).status).toBe(400);
      expect((await adjustmentRoute(new Request("http://localhost/api", { method: "POST", body: "not json" }), ctx(h))).status).toBe(400);
      expect((await trialBalanceRoute(get("?from=2026-12-31&to=2026-01-01"), ctx(h))).status).toBe(400);
      expect((await trialBalanceRoute(get(), ctx(h))).status).toBe(400);
      expect((await journalRoute(get("?sourceKind=bogus"), ctx(h))).status).toBe(403);
      signIn((await h.addPerson("accountant")).identity);
      expect((await journalRoute(get("?sourceKind=bogus"), ctx(h))).status).toBe(400);
    } finally {
      await h.close();
    }
  }, 60_000);
});
