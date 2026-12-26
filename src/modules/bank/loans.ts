import { randomUUID } from "node:crypto";

import type { OnboardingActor } from "../tenancy/business-service";
import type { BusinessId } from "../tenancy/types";
import { MONEY_ERROR_CODES, MoneyError, type Movement } from "../accounting/money-repository";
import { assertMovementDateOpen } from "../accounting/money-service";
import { CONTROL, SYSTEM } from "../ledger/standard-chart";
import { createOnce, idFromClientKey, isClientKey } from "../shared/client-key";
import { emit, type OpenItem, type OpenItemSource } from "../registry/contract";
import { liveAllocations } from "./allocations";
import { BANK_ERROR_CODES, BankError, appendAudit, authorizeBank, guarded, isIsoDate, mapBankError, penceOf, type BankData, type BankDependencies } from "./context";
import type { Loan } from "./repository";

export const LOAN_SOURCE = "loan";

export interface LoanInput {
  /** Makes the request safe to repeat: the loan's id is worked out from it. */
  clientKey?: string;
  lender: string;
  principalPence: number;
  drawnOn: string;
  /** Percent a year as typed, for example "6.5". */
  interestRate?: string | null;
  contactId?: string | null;
  documentId?: string | null;
}

export type LoanWithBalance = Loan & { outstandingPence: number };

export async function createLoan(businessId: BusinessId, input: LoanInput, actor: OnboardingActor, dependencies: BankDependencies = {}): Promise<Loan> {
  const context = await authorizeBank(businessId, actor, dependencies, "edit_finance");
  return guarded(async () => {
    const lender = typeof input?.lender === "string" ? input.lender.trim() : "";
    const rate = input?.interestRate ?? null;
    if (lender.length < 1 || lender.length > 200 || !Number.isSafeInteger(input.principalPence) || input.principalPence <= 0 || !isIsoDate(input.drawnOn)) throw new BankError(BANK_ERROR_CODES.INVALID_LOAN);
    if (rate !== null && !(/^\d{1,3}(\.\d{1,4})?$/.test(rate))) throw new BankError(BANK_ERROR_CODES.INVALID_LOAN);
    if (input.clientKey !== undefined && !isClientKey(input.clientKey)) throw new BankError(BANK_ERROR_CODES.INVALID_LOAN);
    const id = input.clientKey ? idFromClientKey(context.businessId, input.clientKey) : randomUUID();
    const findRepeated = () => context.bank.findLoan(context.businessId, id);
    const repeated = input.clientKey ? await findRepeated() : null;
    if (repeated) return repeated;
    const now = new Date().toISOString();
    const loan = await createOnce(findRepeated, () => context.bank.createLoan({
      id, businessId: context.businessId, lender, contactId: input.contactId ?? null, principalPence: input.principalPence, drawnOn: input.drawnOn,
      interestRate: rate, documentId: input.documentId ?? null, isActive: true, closedOn: null, createdAt: now, updatedAt: now,
    }));
    await appendAudit(context, { type: "loan_created", entityId: loan.id, metadata: { principalPence: loan.principalPence } });
    return loan;
  });
}

/** Capital repaid so far: the live allocations of repayments to the loan's own account. */
async function capitalRepaid(data: BankData, businessId: BusinessId, loanId: string): Promise<{ totalPence: number; lastDate: string }> {
  const rows = (await liveAllocations(data.money, businessId, await data.bank.listAllocationsForItem(businessId, LOAN_SOURCE, loanId))).filter((row) => row.account === CONTROL.loans);
  return {
    totalPence: Math.abs(rows.reduce((sum, row) => sum + row.amountPence, 0)),
    lastDate: rows.reduce((latest, row) => (row.date > latest ? row.date : latest), ""),
  };
}

export async function listLoans(businessId: BusinessId, actor: OnboardingActor, dependencies: BankDependencies = {}): Promise<LoanWithBalance[]> {
  const context = await authorizeBank(businessId, actor, dependencies, "read_finance");
  return guarded(async () => {
    const loans = await context.bank.listLoans(context.businessId);
    return Promise.all(loans.map(async (loan) => ({ ...loan, outstandingPence: loan.principalPence - (await capitalRepaid(context, context.businessId, loan.id)).totalPence })));
  });
}

/** Closes a loan whose capital is all repaid and reopens one whose repayment was taken back. */
async function syncLoan(data: BankData, businessId: BusinessId, loanId: string): Promise<void> {
  const loan = await data.bank.findLoan(businessId, loanId);
  if (!loan) return;
  const { totalPence, lastDate } = await capitalRepaid(data, businessId, loanId);
  const paidOff = totalPence >= loan.principalPence;
  if (paidOff === !loan.isActive) return;
  await data.bank.updateLoan({ ...loan, isActive: !paidOff, closedOn: paidOff ? (lastDate || loan.drawnOn) : null, updatedAt: new Date().toISOString() });
}

/** The loan open item source: each loan with capital left expects money out. */
export function createLoanSource(data: () => Promise<BankData> | BankData): OpenItemSource {
  return {
    source: LOAN_SOURCE,
    async list(businessId): Promise<OpenItem[]> {
      const resolved = await data();
      const items: OpenItem[] = [];
      for (const loan of await resolved.bank.listLoans(businessId)) {
        if (!loan.isActive) continue;
        const outstanding = loan.principalPence - (await capitalRepaid(resolved, businessId, loan.id)).totalPence;
        if (outstanding > 0) items.push({ source: LOAN_SOURCE, id: loan.id, account: CONTROL.loans, contactName: loan.lender, date: loan.drawnOn, reference: null, outstandingPence: -outstanding });
      }
      return items;
    },
    async settled(businessId, itemId) {
      await syncLoan(await data(), businessId, itemId);
    },
  };
}

export interface LoanRepayment {
  loanId: string;
  capitalPence: number;
  interestPence: number;
}

/**
 * Splits a repayment line into the loan's capital and its interest (BNK-5). The two parts must add up to the line.
 * Doing it again for the same line replaces the earlier split. A line that already pays something else is refused.
 */
export async function recordLoanRepayment(businessId: BusinessId, movementId: string, split: LoanRepayment, actor: OnboardingActor, dependencies: BankDependencies = {}): Promise<{ movement: Movement; capitalPence: number; interestPence: number }> {
  const context = await authorizeBank(businessId, actor, dependencies, "edit_finance");
  let movement: Movement;
  try {
    movement = await context.money.transaction(() => context.bank.settling(context.businessId, async () => {
      await dependencies.stillWaits?.();
      const current = typeof movementId === "string" ? await context.money.findMovement(movementId, context.businessId) : null;
      if (!current || current.deletedAt !== null) throw new BankError(BANK_ERROR_CODES.MOVEMENT_NOT_FOUND);
      if (current.origin !== "statement") throw new BankError(BANK_ERROR_CODES.MOVEMENT_NOT_STATEMENT);
      if (current.transferGroupId !== null) throw new MoneyError(MONEY_ERROR_CODES.MOVEMENT_ORIGIN_NOT_EDITABLE);
      if ((await context.money.findYear(current.financialYearId, context.businessId))?.status !== "open") throw new MoneyError(MONEY_ERROR_CODES.FINANCIAL_YEAR_CLOSED);
      await assertMovementDateOpen(context, current.movementDate);
      const pence = penceOf(current);
      const { capitalPence, interestPence } = split ?? ({} as LoanRepayment);
      if (pence >= 0 || !Number.isSafeInteger(capitalPence) || !Number.isSafeInteger(interestPence) || capitalPence < 0 || interestPence < 0 || capitalPence + interestPence === 0) throw new BankError(BANK_ERROR_CODES.INVALID_KIND);
      if (capitalPence + interestPence !== Math.abs(pence)) throw new BankError(BANK_ERROR_CODES.SPLIT_MISMATCH);
      const loan = typeof split.loanId === "string" ? await context.bank.findLoan(context.businessId, split.loanId) : null;
      if (!loan) throw new BankError(BANK_ERROR_CODES.LOAN_NOT_FOUND);

      const before = await context.bank.listAllocationsForMovement(context.businessId, current.id);
      if (before.some((row) => row.source !== LOAN_SOURCE)) throw new BankError(BANK_ERROR_CODES.MOVEMENT_ALLOCATED);
      for (const row of before) await context.bank.deleteAllocation(context.businessId, row.id);
      const repaid = (await capitalRepaid(context, context.businessId, loan.id)).totalPence;
      if (capitalPence > loan.principalPence - repaid) throw new BankError(BANK_ERROR_CODES.SPLIT_MISMATCH);

      const now = new Date().toISOString();
      const part = (account: string, amountPence: number) => context.bank.saveAllocation({
        id: randomUUID(), businessId: context.businessId, movementId: current.id, source: LOAN_SOURCE, itemId: loan.id, account, amountPence: -amountPence, date: current.movementDate, createdAt: now,
      });
      if (capitalPence > 0) await part(CONTROL.loans, capitalPence);
      if (interestPence > 0) await part(SYSTEM.loanInterest, interestPence);
      const updated = await context.money.updateMovement({ ...current, kind: "loan_repayment", headingId: null, codedByRuleId: null, updatedAt: now }, context.businessId);
      await syncLoan(context, context.businessId, loan.id);
      await appendAudit(context, { type: "loan_repayment_split", entityId: updated.id, metadata: { loanId: loan.id, capitalPence, interestPence } });
      return updated;
    }));
  } catch (error) {
    throw mapBankError(error);
  }
  await emit({ kind: "movement_allocated", businessId: context.businessId, movementId: movement.id }, context.actorId, { tenancy: context.tenancy });
  return { movement, capitalPence: split.capitalPence, interestPence: split.interestPence };
}

/** The stored split of a repayment line, or null when it has none. */
export async function loanSplitOf(data: BankData, businessId: BusinessId, movementId: string): Promise<{ loanId: string; capitalPence: number; interestPence: number } | null> {
  const rows = (await data.bank.listAllocationsForMovement(businessId, movementId)).filter((row) => row.source === LOAN_SOURCE);
  if (rows.length === 0) return null;
  const sum = (account: string) => Math.abs(rows.filter((row) => row.account === account).reduce((total, row) => total + row.amountPence, 0));
  return { loanId: rows[0].itemId, capitalPence: sum(CONTROL.loans), interestPence: sum(SYSTEM.loanInterest) };
}
