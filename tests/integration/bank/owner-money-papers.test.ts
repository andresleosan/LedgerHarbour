/** «Dinero que pusiste» counts the papers the owner paid with their own money, as the books do. */
import { afterAll, beforeAll, expect, it, vi } from "vitest";

vi.mock("../../../src/modules/auth/session", async (original) => ({ ...(await original<object>()), getCurrentIdentity: async () => ((globalThis as { __acceptance?: { identity?: unknown } }).__acceptance?.identity ?? null) }));
vi.mock("../../../src/modules/persistence/repository-factory", async (original) => {
  const actual = await original<typeof import("../../../src/modules/persistence/repository-factory")>();
  return { ...actual, getPersistenceContext: () => (globalThis as { __acceptance?: { persistence?: ReturnType<typeof actual.getPersistenceContext> } }).__acceptance?.persistence ?? actual.getPersistenceContext() };
});

import type { OwnerMoneyLine } from "../../../src/modules/bank/owner-money";
import { openBooks, type OpenBooks } from "../../acceptance/books";
import { createWorld, pinDate, type World } from "../../acceptance/harness";
import { approve, balancesOf, importLines, paper } from "../../helpers/whole-books";

let w: World;
let books: OpenBooks;
let restoreDate: () => void;
beforeAll(async () => { restoreDate = pinDate("2026-12-28T10:00:00.000Z"); w = await createWorld("postgres", "owner"); books = await openBooks(w, "S1"); }, 120_000);
afterAll(async () => { restoreDate(); await w.close(); });

it("lists them with what went through the bank, in order, and adds up to the owner's money in the books", async () => {
  const lines = await importLines(w, books, [["2026-12-03", "OWNER TOP UP", "200.00"]]);
  await w.ok("PATCH", `${w.base}/bank/movements/${lines["OWNER TOP UP"].id}/kind`, { kind: "owner_in" });
  const receipt = await paper(w, { supplier: "Harbour Tools", date: "2026-12-10", total: "63.00", headingId: books.headings.Phone, number: "HT-1" });
  expect((await approve(w, receipt.id, { status: "paid_privately" })).status).toBe(200);
  const list = () => w.ok<OwnerMoneyLine[]>("GET", `${w.base}/bank/owner-money?from=2026-01-01&to=2026-12-31`);
  const shown = await list();
  expect(shown.map((line) => [line.movement.movementDate, line.movement.narrative, line.movement.amount, line.label, line.invoiceId ?? null, line.account])).toEqual([
    ["2026-12-03", "OWNER TOP UP", "200.00", "owner_put_in", null, "owner_capital"],
    ["2026-12-10", "Harbour Tools HT-1", "63.00", "owner_paid_paper", receipt.id, "owner_capital"],
  ]);
  expect((await balancesOf(w)).owner_capital).toBe(-26300);
  expect(await w.ok("GET", `${w.base}/bank/owner-money?from=2026-01-01&to=2026-12-05`)).toHaveLength(1);
  await w.ok("POST", `/api/invoices/${receipt.id}/void`, {});
  expect(await list()).toHaveLength(1);
}, 120_000);
