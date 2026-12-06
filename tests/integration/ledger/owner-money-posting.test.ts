import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { listMovements } from "../../../src/modules/accounting/money-service";
import { importStatement } from "../../../src/modules/accounting/statement-import-service";
import { setMovementKind } from "../../../src/modules/bank/owner-money";
import { bankAccountKey } from "../../../src/modules/ledger/standard-chart";
import { closeSharedTestDatabase, ledgerHarness, sharedTestDatabase, type LedgerMode } from "../../helpers/synthetic/ledger";

beforeAll(async () => { await sharedTestDatabase(); }, 90_000);
afterAll(async () => { await closeSharedTestDatabase(); });

describe.each<LedgerMode>(["memory", "postgres"])("owner money posting (%s)", (mode) => {
  it("keeps the kind of a statement line in the database and posts an owner_out line to the owner's drawings", async () => {
    const h = await ledgerHarness(mode);
    try {
      const bankDeps = { ...h.moneyDeps, bank: h.context.bankRepository, documents: h.context.documentRepository, profile: h.context.profileReader };
      await importStatement(h.businessId, { accountId: h.bankAccountId, csv: "Date,Description,Amount\n2026-03-05,Cash for the owner,-250.00" }, h.ownerId, bankDeps);
      const [line] = await listMovements(h.businessId, { yearId: h.yearId, accountId: h.bankAccountId }, h.ownerId, h.moneyDeps);

      const marked = await setMovementKind(h.businessId, line.id, "owner_out", h.ownerId, bankDeps);
      expect(marked).toMatchObject({ kind: "owner_out", headingId: null });
      expect(await h.context.moneyRepository.findMovement(line.id, h.businessId)).toMatchObject({ kind: "owner_out" });

      const balances = await h.deps.ledger.balances(h.businessId, { to: "2026-12-31" });
      expect(balances.get("owner_drawings")).toBe(25000);
      expect(balances.get(bankAccountKey(h.bankAccountId))).toBe(-25000);
      expect(await h.domainEventFailures()).toBe(0);
    } finally {
      await h.close();
    }
  }, 120_000);
});
