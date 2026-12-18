import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { createTestDatabase } from "../../../src/db/test-database";
import { codeStatementMovement, deleteStatementMovement, importStatement } from "../../../src/modules/accounting/statement-import-service";
import { listMovements } from "../../../src/modules/accounting/money-service";
import {
  accountCoverage, attachStatementEvidence, confirmAccountUnused, getAccountCoverage, getReconciliation, listStatementPeriods,
  markStatementPeriodReconciled, setStatementBalances,
} from "../../../src/modules/bank/statement-periods";
import { createBankWorld, type BankMode, type BankWorld } from "../../helpers/bank/world";

// Synthetic statements: invented payees, dates and amounts.
const csv = (...lines: Array<[string, string, string]>) => `Date,Description,Amount\n${lines.map((line) => line.join(",")).join("\n")}`;

describe.each<BankMode>(["memory", "postgres"])("statement periods (%s)", (mode) => {
  let database: Awaited<ReturnType<typeof createTestDatabase>> | undefined;
  beforeAll(async () => {
    if (mode === "postgres") database = await createTestDatabase();
  }, 60_000);
  afterAll(async () => {
    await database?.close();
  });

  const world = (): Promise<BankWorld> => createBankWorld(mode, database);

  it("reconciles when opening plus movements equals the closing balance, and refuses to mark a period that is out by 1000", async () => {
    const w = await world();
    const lines = csv(["2026-01-10", "Card takings", "500.00"], ["2026-01-20", "Wholesale", "-200.00"]);
    const good = await importStatement(w.businessId, { accountId: w.bankId, csv: lines, period: { start: "2026-01-01", end: "2026-01-31", openingPence: 100000, closingPence: 130000 } }, w.identity, w.dependencies);
    const tied = await getReconciliation(w.businessId, good.statementPeriodId, w.identity, w.dependencies);
    expect(tied).toMatchObject({ movementsPence: 30000, expectedClosingPence: 130000, differencePence: 0, ties: true });
    const done = await markStatementPeriodReconciled(w.businessId, good.statementPeriodId, w.identity, w.dependencies);
    expect(done.period.status).toBe("reconciled");

    const other = await world();
    const bad = await importStatement(other.businessId, { accountId: other.bankId, csv: lines, period: { start: "2026-01-01", end: "2026-01-31", openingPence: 100000, closingPence: 131000 } }, other.identity, other.dependencies);
    expect(await getReconciliation(other.businessId, bad.statementPeriodId, other.identity, other.dependencies)).toMatchObject({ differencePence: 1000, ties: false });
    await expect(markStatementPeriodReconciled(other.businessId, bad.statementPeriodId, other.identity, other.dependencies)).rejects.toMatchObject({ code: "PERIOD_DOES_NOT_TIE" });
    expect((await listStatementPeriods(other.businessId, other.bankId, other.identity, other.dependencies))[0].period.status).toBe("open");
  });

  it("imports the lines read from a statement pdf with its balances, the same way as a csv (LH-080)", async () => {
    const w = await world();
    const rows = [
      { date: "2026-03-02", description: "Card takings", amountPence: 50000 },
      { date: "2026-03-09", description: "  Wholesale   order ", amountPence: -20000 },
      { date: "2026-03-10", description: "Balance carried forward", amountPence: 0 },
    ];
    const period = { start: "2026-03-01", end: "2026-03-31", openingPence: 100000, closingPence: 130000, fileName: "march.pdf" };
    const first = await importStatement(w.businessId, { accountId: w.bankId, rows, period }, w.identity, w.dependencies);
    expect(first).toMatchObject({ imported: 2, counts: { total: 3, toImport: 2, skipped: { zero: 1 } } });
    expect(await getReconciliation(w.businessId, first.statementPeriodId, w.identity, w.dependencies)).toMatchObject({ movementsPence: 30000, differencePence: 0, ties: true });
    const again = await importStatement(w.businessId, { accountId: w.bankId, rows, period }, w.identity, w.dependencies);
    expect(again).toMatchObject({ imported: 0, fileAlreadyImported: true, statementPeriodId: first.statementPeriodId });
    const unreadable = [{ date: "2026-02-30", description: "Bad date", amountPence: 100 }, { date: "2026-03-05", description: "Half a penny", amountPence: 1.5 }];
    await expect(importStatement(w.businessId, { accountId: w.bankId, rows: unreadable, period }, w.identity, w.dependencies))
      .rejects.toMatchObject({ code: "STATEMENT_HAS_ERRORS", errors: [{ line: 1, reason: "INVALID_DATE" }, { line: 2, reason: "INVALID_AMOUNT" }] });
  });

  it("refuses to reconcile a period whose statement gave no balances until they are entered", async () => {
    const w = await world();
    const { statementPeriodId } = await importStatement(w.businessId, { accountId: w.bankId, csv: csv(["2026-02-03", "Card fee", "-4.50"]) }, w.identity, w.dependencies);
    await expect(markStatementPeriodReconciled(w.businessId, statementPeriodId, w.identity, w.dependencies)).rejects.toMatchObject({ code: "BALANCES_MISSING" });
    const entered = await setStatementBalances(w.businessId, statementPeriodId, { openingPence: 1000, closingPence: 550 }, w.identity, w.dependencies);
    expect(entered.ties).toBe(true);
    await expect(markStatementPeriodReconciled(w.businessId, statementPeriodId, w.identity, w.dependencies)).resolves.toMatchObject({ period: { status: "reconciled" } });
  });

  it("imports January to March and then February to April without counting the shared lines twice (Review Focus 1)", async () => {
    const w = await world();
    const first = await importStatement(w.businessId, {
      accountId: w.bankId,
      csv: csv(["2026-01-10", "Card takings", "100.00"], ["2026-02-10", "Wholesale", "-20.00"], ["2026-03-10", "Fuel stop", "-30.00"]),
      period: { start: "2026-01-01", end: "2026-03-31", openingPence: 0, closingPence: 5000 },
    }, w.identity, w.dependencies);
    expect(first.imported).toBe(3);
    const second = await importStatement(w.businessId, {
      accountId: w.bankId,
      csv: csv(["2026-02-10", "Wholesale", "-20.00"], ["2026-03-10", "Fuel stop", "-30.00"], ["2026-04-10", "Card takings", "10.00"]),
      period: { start: "2026-02-01", end: "2026-04-30", openingPence: 10000, closingPence: 6000 },
    }, w.identity, w.dependencies);
    expect(second).toMatchObject({ imported: 1, counts: { alreadyImported: 2, toImport: 1 }, fileAlreadyImported: false });
    expect(second.statementPeriodId).not.toBe(first.statementPeriodId);

    const movements = await listMovements(w.businessId, { yearId: w.yearId, accountId: w.bankId }, w.identity, w.dependencies);
    expect(movements.map((movement) => movement.amount)).toEqual(["100.00", "-20.00", "-30.00", "10.00"]);
    const periods = await listStatementPeriods(w.businessId, w.bankId, w.identity, w.dependencies);
    expect(periods.map((entry) => [entry.period.periodStart, entry.ties])).toEqual([["2026-01-01", true], ["2026-02-01", true]]);
  });

  it("treats importing the same file twice as a no-op and says so", async () => {
    const w = await world();
    const input = { accountId: w.bankId, csv: csv(["2026-05-02", "Card fee", "-1.00"]), period: { start: "2026-05-01", end: "2026-05-31", openingPence: 500, closingPence: 400 } };
    await importStatement(w.businessId, input, w.identity, w.dependencies);
    const again = await importStatement(w.businessId, input, w.identity, w.dependencies);
    expect(again).toMatchObject({ imported: 0, fileAlreadyImported: true });
    expect(await listStatementPeriods(w.businessId, w.bankId, w.identity, w.dependencies)).toHaveLength(1);
  });

  it("shows February as uncovered when only January and March were imported, and counts a confirmed unused range as covered", async () => {
    const w = await world();
    await importStatement(w.businessId, { accountId: w.bankId, csv: csv(["2026-01-15", "Card takings", "10.00"]), period: { start: "2026-01-01", end: "2026-01-31", openingPence: 0, closingPence: 1000 } }, w.identity, w.dependencies);
    await importStatement(w.businessId, { accountId: w.bankId, csv: csv(["2026-03-15", "Card takings", "10.00"]), period: { start: "2026-03-01", end: "2026-03-31", openingPence: 1000, closingPence: 2000 } }, w.identity, w.dependencies);
    expect((await getAccountCoverage(w.businessId, w.bankId, undefined, w.identity, w.dependencies)).gaps).toEqual([{ from: "2026-02-01", to: "2026-02-28" }]);
    await expect(confirmAccountUnused(w.businessId, w.bankId, { from: "2026-01-01", to: "2026-01-31" }, w.identity, w.dependencies)).rejects.toMatchObject({ code: "ACCOUNT_NOT_UNUSED" });
    await confirmAccountUnused(w.businessId, w.bankId, { from: "2026-02-01", to: "2026-02-28" }, w.identity, w.dependencies);
    expect((await accountCoverage({ money: w.dependencies.money!, bank: w.bank }, w.businessId, w.bankId, { from: "2026-01-01", to: "2026-03-31" })).gaps).toEqual([]);
  });

  it("imports the open lines of a file and lists the lines in a locked period as rejected; locked statement lines cannot be edited or deleted", async () => {
    const w = await world();
    const early = await importStatement(w.businessId, { accountId: w.bankId, csv: csv(["2026-01-10", "Fuel stop", "-9.99"]) }, w.identity, w.dependencies);
    expect(early.imported).toBe(1);
    await w.ledger.lock(w.businessId, { from: "2026-01-01", to: "2026-01-31", kind: "month", reason: "January filed" }, w.actorId);

    const result = await importStatement(w.businessId, { accountId: w.bankId, csv: csv(["2026-01-12", "Card fee", "-1.00"], ["2026-02-10", "Card fee", "-1.00"]) }, w.identity, w.dependencies);
    expect(result).toMatchObject({ imported: 1, rejected: [{ line: 2, reason: "PERIOD_LOCKED" }] });

    const january = (await listMovements(w.businessId, { yearId: w.yearId }, w.identity, w.dependencies)).find((movement) => movement.movementDate === "2026-01-10")!;
    await expect(codeStatementMovement(w.businessId, january.id, w.fuelId, w.identity, w.dependencies)).rejects.toMatchObject({ code: "PERIOD_LOCKED" });
    await expect(deleteStatementMovement(w.businessId, january.id, w.identity, w.dependencies)).rejects.toMatchObject({ code: "PERIOD_LOCKED" });
  });

  it("keeps a PDF statement as evidence of a period and creates no movements", async () => {
    const w = await world();
    const { statementPeriodId } = await importStatement(w.businessId, { accountId: w.bankId, csv: csv(["2026-06-02", "Card fee", "-1.00"]) }, w.identity, w.dependencies);
    const before = await listMovements(w.businessId, { yearId: w.yearId }, w.identity, w.dependencies);
    const document = await w.documents.create({ id: `statement-${statementPeriodId}`, businessId: w.businessId, uploaderId: w.actorId, privateObjectKey: `private/${statementPeriodId}`, originalFileName: "statement.pdf", originalMimeType: "application/pdf", originalSizeBytes: 4, checksum: `sum-${statementPeriodId}`, status: "uploaded", createdAt: new Date().toISOString() });
    const saved = await attachStatementEvidence(w.businessId, statementPeriodId, document.id, w.identity, w.dependencies);
    expect(saved.documentId).toBe(document.id);
    expect(await listMovements(w.businessId, { yearId: w.yearId }, w.identity, w.dependencies)).toEqual(before);
    const picture = await w.documents.create({ id: `picture-${statementPeriodId}`, businessId: w.businessId, uploaderId: w.actorId, privateObjectKey: `private/p-${statementPeriodId}`, originalFileName: "scan.png", originalMimeType: "image/png", originalSizeBytes: 4, checksum: `pic-${statementPeriodId}`, status: "uploaded", createdAt: new Date().toISOString() });
    await expect(attachStatementEvidence(w.businessId, statementPeriodId, picture.id, w.identity, w.dependencies)).rejects.toMatchObject({ code: "DOCUMENT_NOT_PDF" });
  });
});
