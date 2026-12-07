import type { OnboardingActor } from "../../../../../../../modules/tenancy/business-service";
import type { BusinessId } from "../../../../../../../modules/tenancy/types";
import { authorizeBank, guarded, penceOf, type BankDependencies } from "../../../../../../../modules/bank/context";
import { LOAN_SOURCE, loanSplitOf } from "../../../../../../../modules/bank/loans";

export interface RepaymentLine {
  movementId: string;
  /** ISO calendar date. */
  date: string;
  /** The movement's narrative. */
  description: string;
  /** Positive: how much left the account. */
  amountPence: number;
  /** The money account's name, "" when it is not found. */
  accountName: string;
  state: "waiting" | "repayment" | "coded";
  /** Set when state is "repayment" and a split is stored. */
  current: { loanId: string; capitalPence: number; interestPence: number } | null;
}

/**
 * The statement lines `recordLoanRepayment` would accept: money that left an account in an open year, imported from a
 * statement, not owner money and not settled against an invoice (recording a repayment clears every allocation of the line).
 */
export async function listRepaymentLines(businessId: BusinessId, actor: OnboardingActor, dependencies: BankDependencies = {}): Promise<RepaymentLine[]> {
  const context = await authorizeBank(businessId, actor, dependencies, "read_finance");
  return guarded(async () => {
    const foreign = new Set((await context.bank.listAllocations(context.businessId)).filter((row) => row.source !== LOAN_SOURCE).map((row) => row.movementId));
    const accountNames = new Map((await context.money.listAccounts(context.businessId)).map((account) => [account.id, account.name]));
    const lines: RepaymentLine[] = [];
    for (const year of await context.money.listYears(context.businessId)) {
      if (year.status !== "open") continue;
      for (const movement of await context.money.listMovements(context.businessId, year.id)) {
        const kind = movement.kind ?? "ordinary";
        if (movement.origin !== "statement" || penceOf(movement) >= 0 || (kind !== "ordinary" && kind !== "loan_repayment") || foreign.has(movement.id)) continue;
        const state = kind === "loan_repayment" ? "repayment" : movement.headingId !== null ? "coded" : "waiting";
        lines.push({
          movementId: movement.id,
          date: movement.movementDate,
          description: movement.narrative,
          amountPence: Math.abs(penceOf(movement)),
          accountName: accountNames.get(movement.moneyAccountId) ?? "",
          state,
          current: state === "repayment" ? await loanSplitOf(context, context.businessId, movement.id) : null,
        });
      }
    }
    return lines.sort((left, right) => right.date.localeCompare(left.date) || left.movementId.localeCompare(right.movementId));
  });
}
