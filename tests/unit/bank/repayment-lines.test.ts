import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { listRepaymentLines } from "../../../src/app/api/businesses/[businessId]/bank/loans/repayment-lines/repayment-lines";
import { createTestDatabase } from "../../../src/db/test-database";
import { closeFinancialYear, createMovement } from "../../../src/modules/accounting/money-service";
import { codeStatementMovement } from "../../../src/modules/accounting/statement-import-service";
import { createAllocationWriter } from "../../../src/modules/bank/allocations";
import { createLoan, loanSplitOf, recordLoanRepayment } from "../../../src/modules/bank/loans";
import { setMovementKind } from "../../../src/modules/bank/owner-money";
import { overrideEventHandlers } from "../../../src/modules/registry/contract";
import { createBankWorld, fakeSource, importLine, type BankMode } from "../../helpers/bank/world";

describe.each<BankMode>(["memory", "postgres"])("loan repayment lines (%s)", (mode) => {
  let database: Awaited<ReturnType<typeof createTestDatabase>> | undefined;
  beforeAll(async () => {
    if (mode === "postgres") database = await createTestDatabase();
    overrideEventHandlers([]);
  }, 60_000);
  afterAll(async () => {
    overrideEventHandlers(null);
    await database?.close();
  });
  const world = () => createBankWorld(mode, database);

  it("returns a statement outflow as waiting with a positive amount, and no money-in line or manual movement", async () => {
    const w = await world();
    const out = await importLine(w, "2026-02-05", "Island Credit repayment", "-500.00");
    await importLine(w, "2026-02-06", "Card takings", "80.00");
    await createMovement(w.businessId, { accountId: w.bankId, date: "2026-02-07", narrative: "Typed by hand", headingId: w.fuelId, amount: "-9.00" }, w.identity, w.dependencies);
    const lines = await listRepaymentLines(w.businessId, w.identity, w.dependencies);
    expect(lines).toEqual([{ movementId: out.id, date: "2026-02-05", description: "Island Credit repayment", amountPence: 50000, accountName: "Main bank", state: "waiting", current: null }]);
  });

  it("shows a recorded repayment as repayment with the stored split", async () => {
    const w = await world();
    const loan = await createLoan(w.businessId, { lender: "Island Credit Ltd", principalPence: 1000000, drawnOn: "2026-01-05" }, w.identity, w.dependencies);
    const line = await importLine(w, "2026-02-05", "Island Credit repayment", "-500.00");
    await recordLoanRepayment(w.businessId, line.id, { loanId: loan.id, capitalPence: 42000, interestPence: 8000 }, w.identity, w.dependencies);
    const [found] = await listRepaymentLines(w.businessId, w.identity, w.dependencies);
    expect(found).toMatchObject({ movementId: line.id, state: "repayment", amountPence: 50000 });
    expect(found.current).toEqual(await loanSplitOf({ money: w.dependencies.money!, bank: w.bank }, w.businessId, line.id));
    expect(found.current).toEqual({ loanId: loan.id, capitalPence: 42000, interestPence: 8000 });
  });

  it("shows a line that already has a category as coded", async () => {
    const w = await world();
    const line = await importLine(w, "2026-02-05", "Island Fuel stop", "-40.00");
    await codeStatementMovement(w.businessId, line.id, w.fuelId, w.identity, w.dependencies);
    const [found] = await listRepaymentLines(w.businessId, w.identity, w.dependencies);
    expect(found).toMatchObject({ movementId: line.id, state: "coded", current: null });
  });

  it("leaves out owner_out lines and lines allocated to something that is not a loan", async () => {
    const w = await world();
    const owner = await importLine(w, "2026-02-02", "Owner drawings", "-100.00");
    await setMovementKind(w.businessId, owner.id, "owner_out", w.identity, w.dependencies);
    const paid = await importLine(w, "2026-02-03", "Harbour Timber Ltd card payment", "-105.00");
    const free = await importLine(w, "2026-02-04", "Island Credit repayment", "-50.00");
    const source = fakeSource("purchase_invoice", [{ source: "purchase_invoice", id: "inv-1", account: "trade_creditors", contactName: "Harbour Timber Ltd", date: "2026-02-01", reference: "INV-1", outstandingPence: -10500 }]);
    const writer = createAllocationWriter(w.bank, { money: w.dependencies.money!, ledger: w.ledger, tenancy: w.tenancy, sources: () => [source] });
    await writer.allocate(w.businessId, paid.id, [{ source: "purchase_invoice", itemId: "inv-1", amountPence: 10500 }], w.actorId);
    const lines = await listRepaymentLines(w.businessId, w.identity, w.dependencies);
    expect(lines.map((entry) => entry.movementId)).toEqual([free.id]);
  });

  it("leaves out a line in a closed year", async () => {
    const w = await world();
    await importLine(w, "2026-02-05", "Island Credit repayment", "-500.00");
    expect(await listRepaymentLines(w.businessId, w.identity, w.dependencies)).toHaveLength(1);
    await closeFinancialYear(w.businessId, w.yearId, w.identity, w.dependencies);
    expect(await listRepaymentLines(w.businessId, w.identity, w.dependencies)).toEqual([]);
  });

  it("lists the newest first", async () => {
    const w = await world();
    const early = await importLine(w, "2026-02-01", "Early payment", "-10.00");
    const late = await importLine(w, "2026-04-01", "Late payment", "-20.00");
    const middle = await importLine(w, "2026-03-01", "Middle payment", "-30.00");
    expect((await listRepaymentLines(w.businessId, w.identity, w.dependencies)).map((entry) => entry.movementId)).toEqual([late.id, middle.id, early.id]);
  });

  it("refuses an actor without access", async () => {
    const w = await world();
    const stranger = { providerUserId: "stranger", email: "stranger@example.test", displayName: "Stranger", emailVerified: true };
    await expect(listRepaymentLines(w.businessId, stranger, w.dependencies)).rejects.toMatchObject({ code: expect.stringMatching(/^(BUSINESS_ACCESS_DENIED|INSUFFICIENT_CAPABILITY)$/) });
  });
});
