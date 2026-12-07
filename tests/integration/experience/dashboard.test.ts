import { randomUUID } from "node:crypto";

import { describe, expect, it } from "vitest";

import { loadDashboard } from "../../../src/modules/experience/dashboard";
import { loadMonthly, MONTHLY_CHECK_KEYS, previousMonth } from "../../../src/modules/experience/monthly";
import { bankAccountKey } from "../../../src/modules/ledger/standard-chart";
import type { CloseCheck, InboxItem } from "../../../src/modules/registry/contract";
import { createExperienceWorld, type ExperienceMode } from "../../helpers/experience/world";

const inboxItem = (id: string, urgency: 1 | 2 | 3): InboxItem => ({ id, kind: "test", title: id, why: "why", ifSkipped: "skipped", href: "/x", urgency, dueDate: null });

function describeDashboard(mode: ExperienceMode) {
  describe(`dashboard and monthly check: ${mode}`, () => {
    it("renders every section for a business with no year, no account and no entry", async () => {
      const world = await createExperienceWorld(mode);
      try {
        const dashboard = await loadDashboard(world.businessId, world.ownerId, world.deps);
        expect(dashboard.bankBalancePence).toBe(0);
        expect(dashboard.profit).toEqual({ from: "2026-01-01", to: "2026-12-07", pence: 0 });
        expect(Array.isArray(dashboard.nextObligations)).toBe(true);
        expect(dashboard.nextObligations.length).toBeLessThanOrEqual(3);
        expect(dashboard.attention).toEqual({ total: 0, top: [], unavailableSources: 0 });
        // A sole trader with nothing in the books: Class 2 on no profit, and income tax named as left out.
        expect(dashboard.setAside.totalPence).toBe(0);
        expect(dashboard.setAside.assumptions.some((assumption) => assumption.excluded)).toBe(true);
      } finally {
        await world.close();
      }
    });

    it("shows the bank balance, the profit so far this year, the next three obligations and the set-aside estimate", async () => {
      const world = await createExperienceWorld(mode, "2026-12-07", { inbox: [{ list: async () => [inboxItem("a", 3), inboxItem("b", 2), inboxItem("c", 1), inboxItem("d", 1)] }] });
      try {
        const now = new Date().toISOString();
        const year = await world.persistence.moneyRepository.createYear({ id: randomUUID(), businessId: world.businessId, startDate: "2026-01-01", endDate: "2026-12-31", status: "open", createdAt: now, updatedAt: now });
        const account = await world.persistence.moneyRepository.createAccount({ id: randomUUID(), businessId: world.businessId, name: "Main bank", kind: "bank", sheetName: "Main", isActive: true, createdAt: now, updatedAt: now });
        const cash = await world.persistence.moneyRepository.createAccount({ id: randomUUID(), businessId: world.businessId, name: "Till", kind: "cash", sheetName: "Cash", isActive: true, createdAt: now, updatedAt: now });
        void year;
        const ledger = world.persistence.ledgerStore;
        // £5,000.00 of sales into the bank, £1,200.00 of fuel out of it, £80.00 in the till.
        await ledger.post({ businessId: world.businessId, sourceKind: "adjustment", sourceId: "s1", date: "2026-06-01", narrative: "Sales", lines: [{ account: bankAccountKey(account.id), debitPence: 500_000, creditPence: 0 }, { account: "income.sales", debitPence: 0, creditPence: 500_000 }] });
        await ledger.post({ businessId: world.businessId, sourceKind: "adjustment", sourceId: "s2", date: "2026-07-01", narrative: "Fuel", lines: [{ account: "expense.motor_fuel", debitPence: 120_000, creditPence: 0 }, { account: bankAccountKey(account.id), debitPence: 0, creditPence: 120_000 }] });
        await ledger.post({ businessId: world.businessId, sourceKind: "adjustment", sourceId: "s3", date: "2026-07-02", narrative: "Cash sale", lines: [{ account: bankAccountKey(cash.id), debitPence: 8_000, creditPence: 0 }, { account: "income.sales", debitPence: 0, creditPence: 8_000 }] });

        const dashboard = await loadDashboard(world.businessId, world.ownerId, world.deps);
        expect(dashboard.bankBalancePence).toBe(380_000);
        expect(dashboard.profit).toEqual({ from: "2026-01-01", to: "2026-12-07", pence: 388_000 });
        expect(dashboard.nextObligations.length).toBeLessThanOrEqual(3);
        expect(dashboard.nextObligations.map((entry) => entry.dueDate)).toEqual([...dashboard.nextObligations.map((entry) => entry.dueDate)].sort());
        // Class 2 at 12.5% of 3880.00.
        expect(dashboard.setAside.parts).toEqual([{ key: "class2", pence: 48_500 }]);
        expect(dashboard.attention).toMatchObject({ total: 4 });
        expect(dashboard.attention.top.map((item) => item.id)).toEqual(["a", "b", "c"]);
      } finally {
        await world.close();
      }
    });

    it("refuses a stranger", async () => {
      const world = await createExperienceWorld(mode);
      try {
        const stranger = await world.persistence.tenancyRepository.upsertUser({ providerUserId: `s-${randomUUID().slice(0, 6)}`, email: `s-${randomUUID().slice(0, 6)}@example.test`, displayName: "S", emailVerified: true });
        await expect(loadDashboard(world.businessId, stranger, world.deps)).rejects.toMatchObject({ code: "BUSINESS_ACCESS_DENIED" });
      } finally {
        await world.close();
      }
    });

    it("runs the monthly check on the month before today and reports each registered step", async () => {
      const checks: CloseCheck[] = [
        { key: "bank_covered", run: async (_business, range) => ({ status: "done", detail: `Covered ${range.from} to ${range.to}` }) },
        { key: "tray_empty", run: async () => ({ status: "open", detail: "2 lines waiting" }) },
        { key: "suspense_nil", run: async () => { throw new Error("boom"); } },
        { key: "stock_entered", run: async () => ({ status: "open", detail: "year-end only" }) },
      ];
      const world = await createExperienceWorld(mode, "2026-01-09", { checks });
      try {
        expect(previousMonth("2026-01-09")).toBe("2025-12");
        const view = await loadMonthly(world.businessId, world.ownerId, null, world.deps);
        expect(view.month).toBe("2025-12");
        expect(view.range).toEqual({ from: "2025-12-01", to: "2025-12-31" });
        expect(view.steps.map((step) => [step.key, step.status])).toEqual([["bank_covered", "done"], ["tray_empty", "open"], ["suspense_nil", "open"]]);
        expect(view.steps[0].detail).toBe("Covered 2025-12-01 to 2025-12-31");
        expect(view.allDone).toBe(false);
        expect(MONTHLY_CHECK_KEYS).not.toContain("stock_entered");
        expect((await loadMonthly(world.businessId, world.ownerId, "2026-02", world.deps)).range).toEqual({ from: "2026-02-01", to: "2026-02-28" });
      } finally {
        await world.close();
      }
    });
  });
}

describeDashboard("memory");
describeDashboard("postgres");
