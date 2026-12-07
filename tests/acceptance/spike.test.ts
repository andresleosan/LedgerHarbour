import { appendFileSync } from "node:fs";
const dbg = (...a: unknown[]) => appendFileSync("/tmp/claude-0/-root/f7f006ee-425f-4f5e-abba-6bd869c593e3/scratchpad/spike.log", a.map((x) => typeof x === "string" ? x : JSON.stringify(x)).join(" ") + "\n");
import { afterAll, describe, expect, it, vi } from "vitest";

vi.mock("../../src/modules/auth/session", async (original) => ({ ...(await original<object>()), getCurrentIdentity: async () => ((globalThis as { __acceptance?: { identity?: unknown } }).__acceptance?.identity ?? null) }));
vi.mock("../../src/modules/persistence/repository-factory", async (original) => {
  const actual = await original<typeof import("../../src/modules/persistence/repository-factory")>();
  return { ...actual, getPersistenceContext: () => (globalThis as { __acceptance?: { persistence?: ReturnType<typeof actual.getPersistenceContext> } }).__acceptance?.persistence ?? actual.getPersistenceContext() };
});

import { buildSyntheticTemplate } from "../fixtures/workbook/synthetic-template";
import { createWorld, pinDate } from "./harness";
import { openBooks } from "./books";

describe.each(["memory", "postgres"] as const)("spike %s", (mode) => {
  it("runs a thin S1", async () => {
    const restore = pinDate("2027-01-15T10:00:00Z");
    const w = await createWorld(mode, "spike");
    try {
      const year = { id: "" };
            const books = await openBooks(w, "S1"); const bank = { id: books.bankAccountId };
      const csv = "Date,Description,Amount\n2026-03-01,Till takings,1000.00\n2026-03-02,Rent,-250.00\n";
      const imp = await w.call("POST", `${w.base}/statement-imports`, { accountId: bank.id, csv });
      dbg("import", imp.status, imp.text.slice(0, 600));
      const tray = await w.call("GET", `${w.base}/statement-imports/tray?yearId=${books.yearId}`);
      dbg("tray", tray.status, tray.text.slice(0, 600));
      const rows = JSON.parse(tray.text) as Array<{ id: string; narrative: string }>;
      for (const row of rows) { const r = await w.call("PATCH", `${w.base}/statement-imports/tray/${row.id}`, { headingId: row.narrative.startsWith("Till") ? books.headings["Sales"] : books.headings["Premises"] }); dbg("code", r.status, r.text.slice(0,200)); }
      const tb = await w.call("GET", `${w.base}/ledger/trial-balance?from=2026-01-01&to=2026-12-31`); dbg("tb", tb.status, tb.text.slice(0, 900));
      const ye = await w.call("GET", `${w.base}/year-end/${books.yearId}`); dbg("ye", ye.status, ye.text.slice(0, 1500));
      const pk = await w.call("POST", `${w.base}/filings/packs`, { kind: "self_employment", periodKey: "2026" }); dbg("pack", pk.status, pk.text.slice(0, 1500));
      dbg("fails", await w.domainEventFailures());
      expect(imp.status).toBeLessThan(300);
    } finally { await w.close(); restore(); }
  }, 120_000);
});
afterAll(() => {});
