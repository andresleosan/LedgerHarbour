import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";

import { createTestDatabase } from "../../../src/db/test-database";
import { createMovement, listMovements } from "../../../src/modules/accounting/money-service";
import { importStatement, listUncodedStatementMovements } from "../../../src/modules/accounting/statement-import-service";
import { createAllocationWriter } from "../../../src/modules/bank/allocations";
import { confirmSuggestions } from "../../../src/modules/bank/confirm";
import { createBankCloseChecks, createBankInboxSource } from "../../../src/modules/bank/checks";
import { countCash } from "../../../src/modules/bank/cash";
import { createLoan, createLoanSource, listLoans, loanSplitOf, recordLoanRepayment } from "../../../src/modules/bank/loans";
import { listOwnerMoney, setMovementKind } from "../../../src/modules/bank/owner-money";
import { createCodingRule, listRulePastEffects, setCodingRuleActive } from "../../../src/modules/bank/rules";
import { confirmAccountUnused, markStatementPeriodReconciled } from "../../../src/modules/bank/statement-periods";
import { suggestForMovement } from "../../../src/modules/bank/suggestions";
import { defaultProfile } from "../../../src/modules/profile/contract";
import { overrideEventHandlers } from "../../../src/modules/registry/contract";
import { createBankWorld, fakeSource, importLine, type BankMode } from "../../helpers/bank/world";

const csv = (...lines: Array<[string, string, string]>) => `Date,Description,Amount\n${lines.map((line) => line.join(",")).join("\n")}`;
const invoice = (id: string, outstandingPence: number, date = "2026-03-10") => ({ source: "purchase_invoice", id, account: "trade_creditors", contactName: "Harbour Timber Ltd", date, reference: `INV-${id}`, outstandingPence });

describe.each<BankMode>(["memory", "postgres"])("bank features (%s)", (mode) => {
  let database: Awaited<ReturnType<typeof createTestDatabase>> | undefined;
  beforeAll(async () => {
    if (mode === "postgres") database = await createTestDatabase();
    overrideEventHandlers([]);
  }, 60_000);
  afterAll(async () => {
    overrideEventHandlers(null);
    await database?.close();
  });
  afterEach(() => undefined);
  const world = () => createBankWorld(mode, database);

  describe("coding rules", () => {
    it("codes a matching line of a later import, stores the rule id, and lists the movement as a past effect when switched off", async () => {
      const w = await world();
      const rule = await createCodingRule(w.businessId, { descriptionContains: "FUEL", direction: "out", headingId: w.fuelId }, w.identity, w.dependencies);
      const first = await importStatement(w.businessId, { accountId: w.bankId, csv: csv(["2026-02-03", "Island Fuel stop", "-40.00"], ["2026-02-04", "Fuel refund", "5.00"], ["2026-02-05", "Card fee", "-1.00"]) }, w.identity, w.dependencies);
      expect(first.codedByRules).toBe(1);
      const movements = await listMovements(w.businessId, { yearId: w.yearId }, w.identity, w.dependencies);
      const coded = movements.find((movement) => movement.narrative === "Island Fuel stop")!;
      expect(coded).toMatchObject({ headingId: w.fuelId, codedByRuleId: rule.id });
      expect(movements.filter((movement) => movement.headingId === null).map((movement) => movement.narrative).sort()).toEqual(["Card fee", "Fuel refund"]);

      const off = await setCodingRuleActive(w.businessId, rule.id, false, w.identity, w.dependencies);
      expect(off.rule.isActive).toBe(false);
      expect(off.pastEffects.map((movement) => movement.id)).toEqual([coded.id]);
      const after = (await listMovements(w.businessId, { yearId: w.yearId }, w.identity, w.dependencies)).find((movement) => movement.id === coded.id)!;
      expect(after).toMatchObject({ headingId: w.fuelId, codedByRuleId: rule.id });
      expect((await listRulePastEffects(w.businessId, rule.id, w.identity, w.dependencies)).map((movement) => movement.id)).toEqual([coded.id]);

      const later = await importStatement(w.businessId, { accountId: w.bankId, csv: csv(["2026-02-10", "Island Fuel stop", "-41.00"]) }, w.identity, w.dependencies);
      expect(later.codedByRules).toBe(0);
    });
  });

  describe("suggestions", () => {
    it("offers a single matching unpaid invoice without applying it, and offers both when two equal invoices fit", async () => {
      const w = await world();
      const line = await importLine(w, "2026-03-15", "Harbour Timber Ltd card payment", "-105.00");
      const one = fakeSource("purchase_invoice", [invoice("a", -10500), invoice("far", -10500, "2025-01-01"), invoice("small", -9000)]);
      const suggestions = await suggestForMovement(w.businessId, line.id, { ...w.dependencies, sources: () => [one] });
      expect(suggestions).toHaveLength(1);
      expect(suggestions[0]).toMatchObject({ type: "match", source: "purchase_invoice", itemId: "a", confidence: 0.9 });
      expect(suggestions[0].reason).toContain("Harbour Timber Ltd");
      expect(await w.bank.listAllocationsForMovement(w.businessId, line.id)).toEqual([]);

      const two = fakeSource("purchase_invoice", [invoice("a", -10500), invoice("b", -10500)]);
      const both = await suggestForMovement(w.businessId, line.id, { ...w.dependencies, sources: () => [two] });
      expect(both.map((entry) => entry.itemId).sort()).toEqual(["a", "b"]);
      expect(both.every((entry) => entry.type === "match" && entry.confidence < 0.9)).toBe(true);
      expect(await w.bank.listAllocations(w.businessId)).toEqual([]);
    });

    it("applies only what the owner confirms: a heading for one line, an invoice for another, and a refusal does not stop the rest", async () => {
      const w = await world();
      const fuel = await importLine(w, "2026-03-02", "Island Fuel stop", "-40.00");
      const timber = await importLine(w, "2026-03-15", "Harbour Timber Ltd card payment", "-105.00");
      const source = fakeSource("purchase_invoice", [invoice("a", -10500)]);
      const results = await confirmSuggestions(w.businessId, [
        { movementId: fuel.id, heading: w.fuelId },
        { movementId: timber.id, source: "purchase_invoice", itemId: "a" },
        { movementId: timber.id, source: "purchase_invoice", itemId: "missing" },
      ], w.identity, { ...w.dependencies, sources: () => [source] });
      expect(results.map((entry) => [entry.ok, entry.code])).toEqual([[true, undefined], [true, undefined], [false, "ITEM_NOT_FOUND"]]);
      expect(source.settledCalls).toEqual([{ itemId: "a", allocatedPence: 10500, date: "2026-03-15" }]);
      const stored = (await listMovements(w.businessId, { yearId: w.yearId }, w.identity, w.dependencies)).find((movement) => movement.id === fuel.id)!;
      expect(stored.headingId).toBe(w.fuelId);
    });

    it("suggests a rule's heading and the heading last used for the same description", async () => {
      const w = await world();
      await createMovement(w.businessId, { accountId: w.bankId, date: "2026-02-01", narrative: "Condor ferry", headingId: w.fuelId, amount: "-9.00" }, w.identity, w.dependencies);
      const line = await importLine(w, "2026-03-01", "Condor ferry", "-9.00");
      await createCodingRule(w.businessId, { descriptionContains: "ferry", headingId: w.chargesId }, w.identity, w.dependencies);
      const found = await suggestForMovement(w.businessId, line.id, { ...w.dependencies, sources: () => [] });
      expect(found.map((entry) => [entry.type, entry.headingId])).toEqual([["rule", w.chargesId], ["category", w.fuelId]]);
    });
  });

  describe("owner's money, loans and cash", () => {
    it("lists a line of kind owner_in as money the owner put in; it needs no heading and leaves the tray", async () => {
      const w = await world();
      const line = await importLine(w, "2026-02-02", "Owner top-up", "500.00");
      expect(await listUncodedStatementMovements(w.businessId, w.yearId, w.identity, w.dependencies)).toHaveLength(1);
      await expect(setMovementKind(w.businessId, line.id, "owner_out", w.identity, w.dependencies)).rejects.toMatchObject({ code: "INVALID_KIND" });
      await setMovementKind(w.businessId, line.id, "owner_in", w.identity, w.dependencies);
      expect(await listUncodedStatementMovements(w.businessId, w.yearId, w.identity, w.dependencies)).toEqual([]);
      const [entry] = await listOwnerMoney(w.businessId, { from: "2026-01-01", to: "2026-12-31" }, w.identity, w.dependencies);
      expect(entry).toMatchObject({ label: "owner_put_in", needsHeading: false, account: "owner_capital" });
      expect(entry.movement).toMatchObject({ id: line.id, kind: "owner_in", headingId: null });

      const company = { ...w.dependencies, profile: { profileAt: async () => ({ ...defaultProfile(), legalForm: "company" as const }) } };
      expect((await listOwnerMoney(w.businessId, { from: "2026-01-01", to: "2026-12-31" }, w.identity, company))[0].account).toBe("director_loan");
    });

    it("makes one loan of the same request sent twice", async () => {
      const w = await world();
      const keyed = { clientKey: "loan-key-1", lender: "Second Lender", principalPence: 5000, drawnOn: "2026-01-06" };
      const once = await createLoan(w.businessId, keyed, w.identity, w.dependencies);
      expect((await createLoan(w.businessId, keyed, w.identity, w.dependencies)).id, "the same request twice is one loan").toBe(once.id);
      expect((await listLoans(w.businessId, w.identity, w.dependencies)).filter((row) => row.lender === "Second Lender")).toHaveLength(1);
    });

    it("stores a repayment of 50000 split 42000 capital and 8000 interest, and the loan owes the rest", async () => {
      const w = await world();
      const loan = await createLoan(w.businessId, { lender: "Island Credit Ltd", principalPence: 1000000, drawnOn: "2026-01-05", interestRate: "6.5" }, w.identity, w.dependencies);
      const line = await importLine(w, "2026-02-05", "Island Credit repayment", "-500.00");
      await expect(recordLoanRepayment(w.businessId, line.id, { loanId: loan.id, capitalPence: 40000, interestPence: 8000 }, w.identity, w.dependencies)).rejects.toMatchObject({ code: "SPLIT_MISMATCH" });
      const done = await recordLoanRepayment(w.businessId, line.id, { loanId: loan.id, capitalPence: 42000, interestPence: 8000 }, w.identity, w.dependencies);
      expect(done.movement).toMatchObject({ kind: "loan_repayment", headingId: null });
      expect(await loanSplitOf({ money: w.dependencies.money!, bank: w.bank }, w.businessId, line.id)).toEqual({ loanId: loan.id, capitalPence: 42000, interestPence: 8000 });
      expect((await listLoans(w.businessId, w.identity, w.dependencies))[0].outstandingPence).toBe(958000);
      const source = createLoanSource(() => ({ money: w.dependencies.money!, bank: w.bank }));
      expect(await source.list(w.businessId)).toMatchObject([{ id: loan.id, account: "loans", outstandingPence: -958000 }]);
      // the generic writer can also settle a loan's capital
      const next = await importLine(w, "2026-03-05", "Island Credit repayment two", "-100.00");
      const writer = createAllocationWriter(w.bank, { money: w.dependencies.money!, ledger: w.ledger, tenancy: w.tenancy, sources: () => [source] });
      await writer.allocate(w.businessId, next.id, [{ source: "loan", itemId: loan.id, amountPence: 10000 }], w.actorId);
      expect((await listLoans(w.businessId, w.identity, w.dependencies))[0].outstandingPence).toBe(948000);
    });

    it("shows a cash count of 12000 against books of 12500 as a difference of -500", async () => {
      const w = await world();
      await createMovement(w.businessId, { accountId: w.cashId, date: "2026-03-01", narrative: "Till takings", headingId: w.salesId, amount: "125.00" }, w.identity, w.dependencies);
      const count = await countCash(w.businessId, w.cashId, { date: "2026-03-02", countedPence: 12000 }, w.identity, w.dependencies);
      expect(count).toMatchObject({ bookPence: 12500, countedPence: 12000, differencePence: -500 });
      await expect(countCash(w.businessId, w.bankId, { date: "2026-03-02", countedPence: 1 }, w.identity, w.dependencies)).rejects.toMatchObject({ code: "ACCOUNT_NOT_CASH" });
    });
  });

  describe("close checks and inbox", () => {
    it("reports reconciliation, coverage, the tray and loan splits", async () => {
      const w = await world();
      const data = () => ({ money: w.dependencies.money!, bank: w.bank });
      const run = async (key: string, range = { from: "2026-01-01", to: "2026-03-31" }) => createBankCloseChecks(data).find((check) => check.key === key)!.run(w.businessId, range);
      expect((await run("bank_covered")).status).toBe("open");
      expect((await run("bank_reconciled")).status).toBe("not_applicable");

      const jan = await importStatement(w.businessId, { accountId: w.bankId, csv: csv(["2026-01-10", "Card takings", "10.00"]), period: { start: "2026-01-01", end: "2026-01-31", openingPence: 0, closingPence: 1000 } }, w.identity, w.dependencies);
      await importStatement(w.businessId, { accountId: w.bankId, csv: csv(["2026-03-10", "Card takings", "10.00"]), period: { start: "2026-03-01", end: "2026-03-31", openingPence: 1000, closingPence: 2500 } }, w.identity, w.dependencies);
      expect((await run("bank_covered")).status).toBe("open");
      await confirmAccountUnused(w.businessId, w.bankId, { from: "2026-02-01", to: "2026-02-28" }, w.identity, w.dependencies);
      expect((await run("bank_covered")).status).toBe("done");

      expect((await run("bank_reconciled")).status).toBe("open");
      expect((await run("tray_empty")).status).toBe("open");
      const inbox = await createBankInboxSource(data).list(w.businessId, w.actorId);
      expect(inbox.map((entry) => entry.kind)).toEqual(["bank_lines_to_code", "bank_period_not_tied"]);

      await markStatementPeriodReconciled(w.businessId, jan.statementPeriodId, w.identity, w.dependencies);
      const lines = await listUncodedStatementMovements(w.businessId, w.yearId, w.identity, w.dependencies);
      for (const line of lines) await setMovementKind(w.businessId, line.id, "owner_in", w.identity, w.dependencies);
      expect((await run("tray_empty")).status).toBe("done");

      expect((await run("loans_split")).status).toBe("not_applicable");
      const repayment = await importLine(w, "2026-02-15", "Island Credit repayment", "-50.00");
      await setMovementKind(w.businessId, repayment.id, "loan_repayment", w.identity, w.dependencies);
      expect((await run("loans_split")).status).toBe("open");
      const loan = await createLoan(w.businessId, { lender: "Island Credit Ltd", principalPence: 10000, drawnOn: "2026-01-01" }, w.identity, w.dependencies);
      await recordLoanRepayment(w.businessId, repayment.id, { loanId: loan.id, capitalPence: 4000, interestPence: 1000 }, w.identity, w.dependencies);
      expect((await run("loans_split")).status).toBe("done");
    });
  });
});
