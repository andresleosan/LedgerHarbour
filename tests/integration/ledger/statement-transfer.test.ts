import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { Movement } from "../../../src/modules/accounting/money-repository";
import { liveEntries } from "../../../src/modules/ledger/live-entries";
import { handleLedgerEvent, repairLedger } from "../../../src/modules/ledger/ledger-posting";
import { bankAccountKey } from "../../../src/modules/ledger/standard-chart";
import { closeSharedTestDatabase, ledgerHarness, sharedTestDatabase, type LedgerHarness, type LedgerMode } from "../../helpers/synthetic/ledger";

// LH-081: a statement line that becomes one leg of a transfer. Synthetic books only.
beforeAll(async () => { await sharedTestDatabase(); }, 90_000);
afterAll(async () => { await closeSharedTestDatabase(); });

const NOW = "2026-04-01T00:00:00.000Z";

async function balance(h: LedgerHarness, account: string): Promise<number> {
  return (await h.deps.ledger.balances(h.businessId, { to: "2026-12-31" })).get(account) ?? 0;
}

async function live(h: LedgerHarness, sourceKind: "movement" | "transfer"): Promise<number> {
  return liveEntries(await h.deps.ledger.listEntries(h.businessId, { sourceKind })).length;
}

function leg(h: LedgerHarness, accountId: string, amount: string, origin: "statement" | "manual", transferGroupId: string | null, headingId: string | null): Promise<Movement> {
  const id = crypto.randomUUID();
  return h.context.moneyRepository.createMovement({
    id, businessId: h.businessId, financialYearId: h.yearId, moneyAccountId: accountId, movementDate: "2026-04-01", narrative: "TRANSFER TO TILL", headingId,
    amount, origin, sourceInvoiceId: null, sourceRef: origin === "statement" ? `ref-${id}` : null, transferGroupId, deletedAt: null, createdBy: h.ownerId, createdAt: NOW, updatedAt: NOW,
  });
}

describe.each<LedgerMode>(["memory", "postgres"])("a statement line as one leg of a transfer (%s)", (mode) => {
  const saved = (h: LedgerHarness, movementId: string) => handleLedgerEvent(h.deps, { kind: "movement_saved", businessId: h.businessId, movementId });

  it("leaves suspense once linked to a new leg in the other account, and undoing brings it back", async () => {
    const h = await ledgerHarness(mode);
    try {
      const line = await leg(h, h.bankAccountId, "-50.00", "statement", null, null);
      await saved(h, line.id);
      expect(await balance(h, "suspense")).toBe(5000);

      const group = crypto.randomUUID();
      const linked = await h.context.moneyRepository.updateMovement({ ...line, headingId: h.headings.fuel.id, transferGroupId: group }, h.businessId);
      const till = await leg(h, h.cashAccountId, "50.00", "manual", group, h.headings.fuel.id);
      await saved(h, linked.id);
      await saved(h, till.id);
      expect(await balance(h, "suspense")).toBe(0);
      expect(await balance(h, bankAccountKey(h.bankAccountId))).toBe(-5000);
      expect(await balance(h, bankAccountKey(h.cashAccountId))).toBe(5000);
      expect(await live(h, "movement")).toBe(0);
      expect(await live(h, "transfer")).toBe(1);

      await h.context.moneyRepository.updateMovement({ ...linked, headingId: null, transferGroupId: null }, h.businessId);
      await h.context.moneyRepository.updateMovement({ ...till, deletedAt: NOW }, h.businessId);
      await handleLedgerEvent(h.deps, { kind: "transfer_unlinked", businessId: h.businessId, transferGroupId: group, financialYearId: h.yearId });
      await saved(h, line.id);
      await handleLedgerEvent(h.deps, { kind: "movement_deleted", businessId: h.businessId, movementId: till.id });
      expect(await balance(h, "suspense")).toBe(5000);
      expect(await balance(h, bankAccountKey(h.cashAccountId))).toBe(0);
      expect(await live(h, "transfer")).toBe(0);
      expect(await h.domainEventFailures()).toBe(0);
    } finally {
      await h.close();
    }
  }, 120_000);

  it("links two statement lines, one in each account, and undoing both leaves no transfer entry behind", async () => {
    const h = await ledgerHarness(mode);
    try {
      const out = await leg(h, h.bankAccountId, "-50.00", "statement", null, null);
      const into = await leg(h, h.cashAccountId, "50.00", "statement", null, null);
      await saved(h, out.id);
      await saved(h, into.id);
      expect(await balance(h, "suspense")).toBe(0);
      expect(await live(h, "movement")).toBe(2);

      const group = crypto.randomUUID();
      const linkedOut = await h.context.moneyRepository.updateMovement({ ...out, headingId: h.headings.fuel.id, transferGroupId: group }, h.businessId);
      const linkedInto = await h.context.moneyRepository.updateMovement({ ...into, headingId: h.headings.fuel.id, transferGroupId: group }, h.businessId);
      await saved(h, out.id);
      await saved(h, into.id);
      expect(await live(h, "movement")).toBe(0);
      expect(await live(h, "transfer")).toBe(1);
      expect(await balance(h, bankAccountKey(h.bankAccountId))).toBe(-5000);
      expect(await balance(h, bankAccountKey(h.cashAccountId))).toBe(5000);

      await h.context.moneyRepository.updateMovement({ ...linkedOut, headingId: null, transferGroupId: null }, h.businessId);
      await h.context.moneyRepository.updateMovement({ ...linkedInto, headingId: null, transferGroupId: null }, h.businessId);
      await handleLedgerEvent(h.deps, { kind: "transfer_unlinked", businessId: h.businessId, transferGroupId: group, financialYearId: h.yearId });
      await saved(h, out.id);
      await saved(h, into.id);
      expect(await live(h, "transfer")).toBe(0);
      expect(await live(h, "movement")).toBe(2);
      expect(await balance(h, bankAccountKey(h.bankAccountId))).toBe(-5000);
      expect(await balance(h, bankAccountKey(h.cashAccountId))).toBe(5000);
      expect(await h.domainEventFailures()).toBe(0);
    } finally {
      await h.close();
    }
  }, 120_000);

  // LH-090: the event of undoing or linking was lost, so only the books' own check can put them right.
  it("the check of the books takes back a transfer undone without a word, and the line's own entry once it is linked", async () => {
    const h = await ledgerHarness(mode);
    try {
      const out = await leg(h, h.bankAccountId, "-50.00", "statement", null, null);
      const into = await leg(h, h.cashAccountId, "50.00", "statement", null, null);
      await saved(h, out.id);
      await saved(h, into.id);
      const group = crypto.randomUUID();
      const money = h.context.moneyRepository;
      const linked = [await money.updateMovement({ ...out, headingId: h.headings.fuel.id, transferGroupId: group }, h.businessId), await money.updateMovement({ ...into, headingId: h.headings.fuel.id, transferGroupId: group }, h.businessId)];
      await repairLedger(h.businessId, h.deps);
      expect([await live(h, "movement"), await live(h, "transfer")]).toEqual([0, 1]);

      for (const side of linked) await money.updateMovement({ ...side, headingId: null, transferGroupId: null }, h.businessId);
      await repairLedger(h.businessId, h.deps);
      expect([await live(h, "movement"), await live(h, "transfer")]).toEqual([2, 0]);
      expect(await balance(h, bankAccountKey(h.bankAccountId))).toBe(-5000);
      expect(await balance(h, bankAccountKey(h.cashAccountId))).toBe(5000);
      expect(await balance(h, "suspense")).toBe(0);
      const before = (await h.deps.ledger.listEntries(h.businessId, {})).length;
      await repairLedger(h.businessId, h.deps);
      expect(await h.deps.ledger.listEntries(h.businessId, {})).toHaveLength(before);
    } finally {
      await h.close();
    }
  }, 120_000);
});
