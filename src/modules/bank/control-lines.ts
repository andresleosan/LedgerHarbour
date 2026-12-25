import { randomUUID } from "node:crypto";

import { MONEY_ERROR_CODES, MoneyError, type Movement } from "../accounting/money-repository";
import { assertMovementDateOpen } from "../accounting/money-service";
import { CONTROL } from "../ledger/standard-chart";
import type { AccountKey } from "../ledger/contract";
import type { ProfileReader } from "../profile/contract";
import { emit } from "../registry/contract";
import type { BusinessId } from "../tenancy/types";
import { liveAllocations } from "./allocations";
import { BANK_ERROR_CODES, BankError, addDays, appendAudit, daysBetween, mapBankError, penceOf, type BankContext, type BankData } from "./context";
import type { Loan } from "./repository";

/**
 * Bank lines that are neither income nor a cost, and that no category of the everyday list is right for: the GST settled with
 * Revenue Jersey, and the money a lender paid in. Each is an allocation of the whole line to its own account of the books.
 */
export const GST_SETTLEMENT = { source: "gst", itemId: "revenue_jersey" } as const;
export const LOAN_RECEIVED_SOURCE = "loan_received";

/** The last return is paid after the business leaves GST, so it is offered for half a year more. */
const AFTER_GST_DAYS = 184;
export async function settlesGst(profile: ProfileReader, businessId: BusinessId, date: string): Promise<boolean> {
  return (await profile.profileAt(businessId, date)).gst.registered || (await profile.profileAt(businessId, addDays(date, -AFTER_GST_DAYS))).gst.registered;
}

/** The loans whose money is not in the books yet and may be this line: the same amount, taken about then. */
const LOAN_DAYS = 60;
export async function loansToReceive(data: BankData, businessId: BusinessId): Promise<Loan[]> {
  const loans = await data.bank.listLoans(businessId);
  const received = await Promise.all(loans.map(async (loan) => (await liveAllocations(data.money, businessId, await data.bank.listAllocationsForItem(businessId, LOAN_RECEIVED_SOURCE, loan.id))).length > 0));
  return loans.filter((loan, index) => loan.isActive && !received[index]);
}
export const loanFits = (loan: Loan, line: { date: string; pence: number }): boolean => loan.principalPence === line.pence && Math.abs(daysBetween(loan.drawnOn, line.date)) <= LOAN_DAYS;

const folded = (text: string) => text.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase();
const COMPANY = /\b(ltd|limited|llp|plc|inc)\b/;
const GST = /\bgst\b/;
const GST_OFFICE = /\b(revenue|jersey|treasury|tax|taxes|gov|return|refund|repayment|quarter|qtr|q[1-4])\b/;
const LOAN = /\b(loan|prestamo)\b/;
/** GST on goods brought in is paid at customs and claimed in the return: it settles nothing. */
const CUSTOMS = /\b(customs|import|imports|aduanas?)\b/;
const NOT_THE_LOAN = /\b(refund|repay\w*|return\w*|interest|fee|fees|student|reversal|devol\w*|reembolso|interes\w*|cuota)\b/;

/** What a line plainly says it is, when that is one of these. Anything less than plain is null, and stays a question. */
export function plainlyControl(narrative: string, pence: number): "gst" | "loan_in" | null {
  const text = folded(narrative);
  if (GST.test(text) && !COMPANY.test(text) && !CUSTOMS.test(text) && (GST_OFFICE.test(text) || text.replace(/[^a-z]+/g, " ").trim().replace(/ ?(payment|pymt|pmt)$/, "") === "gst")) return "gst";
  if (pence > 0 && LOAN.test(text) && !NOT_THE_LOAN.test(text)) return "loan_in";
  return null;
}

async function settleWhole(context: BankContext, movementId: string, target: (line: Movement, pence: number, now: string) => Promise<{ source: string; itemId: string; account: AccountKey }>, audit: string): Promise<Movement> {
  let line: Movement;
  try {
    line = await context.money.transaction(() => context.bank.settling(context.businessId, async () => {
      const current = await context.money.lockMovement(movementId, context.businessId);
      if (!current || current.deletedAt !== null) throw new BankError(BANK_ERROR_CODES.MOVEMENT_NOT_FOUND);
      const allocated = await context.bank.listAllocationsForMovement(context.businessId, current.id);
      if (current.origin !== "statement" || current.headingId !== null || (current.kind ?? "ordinary") !== "ordinary" || current.transferGroupId !== null || allocated.length > 0) throw new BankError(BANK_ERROR_CODES.LINE_NOT_WAITING);
      if ((await context.money.findYear(current.financialYearId, context.businessId))?.status !== "open") throw new MoneyError(MONEY_ERROR_CODES.FINANCIAL_YEAR_CLOSED);
      await assertMovementDateOpen(context, current.movementDate);
      const pence = penceOf(current);
      const now = new Date().toISOString();
      const to = await target(current, pence, now);
      await context.bank.saveAllocation({ id: randomUUID(), businessId: context.businessId, movementId: current.id, ...to, amountPence: pence, date: current.movementDate, createdAt: now });
      await appendAudit(context, { type: audit, entityId: current.id, metadata: { itemId: to.itemId } });
      return current;
    }));
  } catch (error) {
    throw mapBankError(error);
  }
  await emit({ kind: "movement_allocated", businessId: context.businessId, movementId: line.id }, context.actorId, { tenancy: context.tenancy });
  return line;
}

/** A payment to Revenue Jersey, or a refund from it: it settles the GST the business owes, with no cost, no income and no GST of its own. */
export async function recordGstSettlement(context: BankContext, movementId: string): Promise<void> {
  await settleWhole(context, movementId, async (line) => {
    if (!(await settlesGst(context.profile, context.businessId, line.movementDate))) throw new BankError(BANK_ERROR_CODES.INVALID_CHOICE);
    return { ...GST_SETTLEMENT, account: CONTROL.gst };
  }, "gst_settlement_recorded");
}

/** The money of a loan: joined to the loan already written down, or to a new one of this amount and day from `lender`. */
export async function recordLoanReceived(context: BankContext, movementId: string, loan: { loanId: string | null; lender?: string }): Promise<void> {
  await settleWhole(context, movementId, async (line, pence, now) => {
    if (pence <= 0) throw new BankError(BANK_ERROR_CODES.INVALID_CHOICE);
    if (loan.loanId !== null) {
      const known = (await loansToReceive(context, context.businessId)).find((candidate) => candidate.id === loan.loanId);
      if (!known || known.principalPence !== pence) throw new BankError(BANK_ERROR_CODES.INVALID_CHOICE);
      return { source: LOAN_RECEIVED_SOURCE, itemId: known.id, account: CONTROL.loans };
    }
    const lender = loan.lender?.trim() ?? "";
    if (!lender || lender.length > 200) throw new BankError(BANK_ERROR_CODES.INVALID_LOAN);
    // The same moment as its allocation: that is how taking it back knows the loan was only written down for this line.
    const created = await context.bank.createLoan({
      id: randomUUID(), businessId: context.businessId, lender, contactId: null, principalPence: pence, drawnOn: line.movementDate,
      interestRate: null, documentId: null, isActive: true, closedOn: null, createdAt: now, updatedAt: now,
    });
    await appendAudit(context, { type: "loan_created", entityId: created.id, metadata: { principalPence: pence } });
    return { source: LOAN_RECEIVED_SOURCE, itemId: created.id, account: CONTROL.loans };
  }, "loan_received_recorded");
}

/**
 * Inside the transaction that puts a line back to wait: takes away what the two above wrote. A loan written down only for this
 * line, with nothing repaid, is closed; one the owner had written down waits for its money again.
 */
export async function releaseControlLine(context: Pick<BankContext, "bank" | "businessId">, movementId: string): Promise<void> {
  for (const row of await context.bank.listAllocationsForMovement(context.businessId, movementId)) {
    if (row.source !== GST_SETTLEMENT.source && row.source !== LOAN_RECEIVED_SOURCE) continue;
    await context.bank.deleteAllocation(context.businessId, row.id);
    if (row.source !== LOAN_RECEIVED_SOURCE) continue;
    const loan = await context.bank.findLoan(context.businessId, row.itemId);
    if (loan && loan.createdAt === row.createdAt && (await context.bank.listAllocationsForItem(context.businessId, "loan", loan.id)).length === 0) {
      await context.bank.updateLoan({ ...loan, isActive: false, closedOn: loan.drawnOn, updatedAt: new Date().toISOString() });
    }
  }
}
