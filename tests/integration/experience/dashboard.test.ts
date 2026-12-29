import { randomUUID } from "node:crypto";

import { afterEach, describe, expect, it } from "vitest";

import { loadDashboard } from "../../../src/modules/experience/dashboard";
import { loadPending } from "../../../src/modules/experience/pending";
import type { DocumentId } from "../../../src/modules/invoices/ocr-provider";
import { loadMonthly, MONTHLY_CHECK_KEYS, previousMonth } from "../../../src/modules/experience/monthly";
import { RULES_SEED, setRuleSource, type Rule } from "../../../src/modules/rules";
import { saveProfileAnswers } from "../../../src/modules/profile/service";
import { bankAccountKey } from "../../../src/modules/ledger/standard-chart";
import type { CloseCheck, InboxItem } from "../../../src/modules/registry/contract";
import { filingDepsFor } from "../../../src/modules/filings/deps";
import { loadTaxDates } from "../../../src/modules/filings/load-tax-dates";
import { createExperienceWorld, type ExperienceMode, type ExperienceWorld } from "../../helpers/experience/world";

const seedWithout = (name: string) => ({ rows: (rule: string) => RULES_SEED.filter((row) => row.name === rule && row.name !== name) });
const personalRate: Rule = { name: "tax.personal_standard_rate", value: "20/100", validFrom: "2026-01-01", startVerified: true, sourceUrl: "https://example.test/personal-rate", readOn: "2026-12-07" };

const inboxItem = (id: string, urgency: 1 | 2 | 3): InboxItem => ({ id, kind: "test", title: id, why: "why", ifSkipped: "skipped", es: { title: id, why: "motivo", ifSkipped: "si no" }, href: "/x", urgency, dueDate: null });

/** The one reading of the tax dates, which Home shows beside the dashboard. */
const taxDates = (world: ExperienceWorld, today = "2026-12-07") => loadTaxDates(world.businessId, world.ownerId, filingDepsFor(world.persistence, { today: () => today }));

function describeDashboard(mode: ExperienceMode) {
  // Each one starts a database of its own: 4.5 s of the usual five on a quiet runner, more on a slow one (CI run 52547888095).
  describe(`dashboard and monthly check: ${mode}`, { timeout: 30_000 }, () => {
    afterEach(() => setRuleSource(null));

    it("renders every section for a business with no year, no account and no entry", async () => {
      const world = await createExperienceWorld(mode);
      try {
        const dashboard = await loadDashboard(world.businessId, world.ownerId, world.deps);
        expect(dashboard.bankBalancePence).toBe(0);
        expect(dashboard.profit).toEqual({ from: "2026-01-01", to: "2026-12-07", pence: 0, monthPence: 0, incomplete: null });
        // Nobody has said what kind of business it is: no deadline is guessed.
        expect(dashboard.setup.done).toBe(false);
        expect(await taxDates(world)).toMatchObject({ setup: { done: false }, overdue: [], before: [] });
        expect(dashboard).toMatchObject({ hasAccounts: false, hasBank: false });
        expect(dashboard.pending).toEqual({ totals: { unread: 0, invoices: 0, lines: 0, alerts: 0, total: 0 }, alerts: [], unavailableSources: 0, reading: 0 });
        expect(dashboard.automatic).toEqual({ papers: 0, lines: 0 });
        // A sole trader with nothing in the books: Class 2 on no profit, and income tax named as left out.
        expect(dashboard.setAside.totalPence).toBe(0);
        expect(dashboard.setAside.assumptions.some((assumption) => assumption.excluded)).toBe(true);
      } finally {
        await world.close();
      }
    });

    for (const withPersonalRate of [false, true]) it(`shows the bank balance, the profit so far this year, the next three obligations and the set-aside estimate ${withPersonalRate ? "with" : "without"} a personal rate in the register`, async () => {
      setRuleSource(withPersonalRate ? { rows: (name) => [...RULES_SEED.filter((row) => row.name === name), ...(name === personalRate.name ? [personalRate] : [])] } : seedWithout(personalRate.name));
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

        await saveProfileAnswers(world.businessId, { answers: [{ key: "legal_form", value: "sole_trader", effectiveFrom: "2026-01-01" }] }, world.ownerId, world.deps.profileDependencies);
        const dashboard = await loadDashboard(world.businessId, world.ownerId, world.deps);
        expect(dashboard.setup).toEqual({ done: true, dates: "known" });
        expect(dashboard.bankBalancePence).toBe(380_000);
        expect(dashboard.profit).toEqual({ from: "2026-01-01", to: "2026-12-07", pence: 388_000, monthPence: 0, incomplete: null });
        expect(dashboard).toMatchObject({ hasAccounts: true, hasBank: true });
        // A sole trader has deadlines in the coming year, soonest first: Home shows the first three.
        const { next } = await taxDates(world);
        expect(next.length).toBeGreaterThanOrEqual(3);
        expect(next.map((entry) => entry.dueDate)).toEqual([...next.map((entry) => entry.dueDate)].sort());
        expect(next.every((entry) => entry.dueDate >= "2026-12-07")).toBe(true);
        // Class 2 at 12.5% of 3880.00, and income tax at the register's rate only when the register has one.
        expect(dashboard.setAside.parts).toEqual(withPersonalRate ? [{ key: "class2", pence: 48_500 }, { key: "income_tax", pence: 77_600 }] : [{ key: "class2", pence: 48_500 }]);
        expect(dashboard.setAside.assumptions.some((assumption) => assumption.key === "income_tax_not_included")).toBe(!withPersonalRate);
        expect(dashboard.pending.totals).toEqual({ unread: 0, invoices: 0, lines: 0, alerts: 4, total: 4 });
        expect(dashboard.pending.alerts).toHaveLength(4);
      } finally {
        await world.close();
      }
    });

    it("drops a deadline once it is filed", async () => {
      const world = await createExperienceWorld(mode);
      try {
        await saveProfileAnswers(world.businessId, { answers: [{ key: "legal_form", value: "sole_trader", effectiveFrom: "2026-01-01" }] }, world.ownerId, world.deps.profileDependencies);
        const { changeObligationStatus } = await import("../../../src/modules/profile/service");
        const before = await taxDates(world);
        const first = before.next.find((entry) => entry.kind === "manpower_return")!;
        await changeObligationStatus(world.businessId, first.kind, first.periodKey, "ready_to_review", { actorId: world.ownerId }, world.deps.profileDependencies);
        await changeObligationStatus(world.businessId, first.kind, first.periodKey, "approved", { actorId: world.ownerId }, world.deps.profileDependencies);
        expect((await taxDates(world)).next.map((entry) => entry.id)).toContain(first.id);
        await changeObligationStatus(world.businessId, first.kind, first.periodKey, "filed", { actorId: world.ownerId, filedOn: "2026-12-07" }, world.deps.profileDependencies);
        const after = await taxDates(world);
        expect(after.next.map((entry) => entry.id)).toEqual(before.next.map((entry) => entry.id).filter((id) => id !== first.id));
        expect(after.done.map((entry) => entry.id)).toContain(first.id);
      } finally {
        await world.close();
      }
    });

    it("counts the papers nobody could read, tells the ones being read, and asks nothing about a discarded one", async () => {
      const world = await createExperienceWorld(mode);
      try {
        const now = new Date().toISOString();
        const paper = async (name: string, status: "failed" | "processing" | "needs_review", mimeType: string, summary: string | null, retryCount = 0) => {
          const id = randomUUID();
          await world.persistence.documentRepository.create({ id, businessId: world.businessId, uploaderId: world.ownerId, privateObjectKey: `private/${id}`, originalFileName: name, originalMimeType: mimeType, originalSizeBytes: 4, checksum: `checksum-${id}`, status, createdAt: now });
          if (summary) await world.persistence.jobRepository.create({ id: randomUUID(), businessId: world.businessId, documentId: id as DocumentId, jobType: "ocr", status: "failed", retryCount, errorSummary: summary, requestedBy: world.ownerId, createdAt: now, updatedAt: now });
          return id;
        };
        const photo = await paper("IMG_1.jpg", "failed", "image/jpeg", "reader:unreadable", 3);
        await paper("stopped.jpg", "failed", "image/jpeg", "reader:cancelled");
        await paper("waiting.pdf", "processing", "application/pdf", null);
        const spy = { documents: 0, invoices: 0, jobs: 0 };
        const counted = <Repository extends object>(name: keyof typeof spy, repository: Repository): Repository => new Proxy(repository, { get: (target, key) => { const member = Reflect.get(target, key, target) as unknown; return typeof member === "function" ? (...given: unknown[]) => { spy[name] += 1; return member.apply(target, given); } : member; } });
        const pending = await loadPending(world.businessId, world.ownerId, { ...world.deps, documents: counted("documents", world.deps.documents), invoices: counted("invoices", world.deps.invoices), jobs: counted("jobs", world.deps.jobs) });
        expect(pending.unreadPapers).toEqual([{ documentId: photo, fileName: "IMG_1.jpg", isPhoto: true, createdAt: expect.any(String), failure: "unreadable", canRetry: false }]);
        expect(pending.totals).toMatchObject({ unread: 1, total: 1 });
        expect(pending.reading).toBe(1);
        expect(pending.canEdit).toBe(true);
        // One question each, whatever the number of papers.
        expect(spy).toEqual({ documents: 1, invoices: 1, jobs: 1 });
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
        { key: "bank_covered", run: async (_business, range) => ({ status: "done", detail: `Covered ${range.from} to ${range.to}`, es: `Del ${range.from} al ${range.to}` }) },
        { key: "tray_empty", run: async () => ({ status: "open", detail: "2 lines waiting", es: "2 lines waiting" }) },
        { key: "suspense_nil", run: async () => { throw new Error("boom"); } },
        { key: "stock_entered", run: async () => ({ status: "open", detail: "year-end only", es: "year-end only" }) },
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
