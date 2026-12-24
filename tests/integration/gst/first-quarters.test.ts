/** What the GST screen and «Preparar» say of a business registered since 2025, whose rules the app only has from 2026. */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("../../../src/modules/auth/session", async (original) => ({ ...(await original<object>()), getCurrentIdentity: async () => ((globalThis as { __acceptance?: { identity?: unknown } }).__acceptance?.identity ?? null) }));
vi.mock("../../../src/modules/persistence/repository-factory", async (original) => {
  const actual = await original<typeof import("../../../src/modules/persistence/repository-factory")>();
  return { ...actual, getPersistenceContext: () => (globalThis as { __acceptance?: { persistence?: ReturnType<typeof actual.getPersistenceContext> } }).__acceptance?.persistence ?? actual.getPersistenceContext() };
});

import type { GstReturnView } from "../../../src/modules/gst/gst-service";
import { openBooks, type OpenBooks } from "../../acceptance/books";
import { createWorld, pinDate, type AcceptanceMode, type World } from "../../acceptance/harness";
import { approve, paper } from "../../helpers/whole-books";

describe.each(["memory", "postgres"] as AcceptanceMode[])("the first quarters of GST (%s)", (mode) => {
  let w: World;
  let books: OpenBooks;
  let restoreDate: () => void;
  const quarter = (from: string, to: string) => w.call<GstReturnView>("GET", `${w.base}/gst/returns?from=${from}&to=${to}`);

  beforeAll(async () => {
    restoreDate = pinDate("2026-12-28T10:00:00.000Z");
    w = await createWorld(mode, "gst-first");
    books = await openBooks(w, "S1");
    await w.ok("PUT", `${w.base}/profile`, { answers: [
      { key: "gst_registered", value: "true", effectiveFrom: "2025-01-01" }, { key: "gst_scheme", value: "invoice", effectiveFrom: "2025-01-01" }, { key: "gst_frequency", value: "quarterly", effectiveFrom: "2025-01-01" },
    ] });
  }, 120_000);
  afterAll(async () => { restoreDate(); await w.close(); });

  it("opens and prepares January to March 2026 without the comparison it has no rules for", async () => {
    const first = await quarter("2026-01-01", "2026-03-31");
    expect(first.status, first.text).toBe(200);
    expect(first.body.checks.previousBoxes).toBeNull();
    // The next one still has something to stand beside.
    expect((await quarter("2026-04-01", "2026-06-30")).body.checks.previousBoxes).not.toBeNull();
    const prepared = await w.call("POST", `${w.base}/filings/packs`, { kind: "gst_return", periodKey: "2026-Q1" });
    expect(prepared.status, prepared.text).toBeLessThan(300);
  }, 120_000);

  it("says that a quarter of 2025 has no rates here, instead of an error or of blaming what was typed", async () => {
    const before = await quarter("2025-10-01", "2025-12-31");
    expect(before.status).toBe(422);
    expect(before.body).toMatchObject({ error: { code: "RULE_MISSING" } });
    const prepared = await w.call("POST", `${w.base}/filings/packs`, { kind: "gst_return", periodKey: "2025-Q4" });
    expect(prepared.status).toBe(422);
    expect(prepared.body).toMatchObject({ error: { code: "RULE_MISSING" } });
  }, 120_000);

  it("says where the GST comes from when it is given back for a purchase nobody paid in six months", async () => {
    const invoice = await paper(w, { supplier: "Meadow Lane", date: "2026-03-10", total: "168.00", tax: "8.00", treatment: "standard", headingId: books.headings["Stock bought"] });
    expect((await approve(w, invoice.id, { status: "unpaid" })).status).toBe(200);
    const third = (await quarter("2026-07-01", "2026-09-30")).body;
    expect(third.settlement).toEqual({ kind: "payable", amountPence: 800 });
    expect(third.return.unpaidReversalPence).toBe(800);
    expect((await quarter("2026-04-01", "2026-06-30")).body.return.unpaidReversalPence).toBe(0);
  }, 120_000);
});
