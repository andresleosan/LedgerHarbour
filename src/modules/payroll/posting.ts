import type { JournalLineInput, PostingInput } from "../ledger/contract";
import { CONTROL, SYSTEM } from "../ledger/standard-chart";
import type { BusinessId } from "../tenancy/types";

export interface PayRunTotals {
  grossPence: number;
  itisPence: number;
  primaryPence: number;
  secondaryPence: number;
  netPence: number;
}

/**
 * The one entry both a calculated and an imported run post: wages and the employer's cost on one side,
 * net pay, ITIS and contributions owed on the other. A zero amount is left out (a line needs one non-zero side).
 */
export function buildPayRunPosting(input: { businessId: BusinessId; payRunId: string; period: string; date: string; totals: PayRunTotals }): PostingInput {
  const { totals } = input;
  const candidates: JournalLineInput[] = [
    { account: SYSTEM.wages, debitPence: totals.grossPence, creditPence: 0 },
    { account: SYSTEM.employerContributions, debitPence: totals.secondaryPence, creditPence: 0 },
    { account: CONTROL.wagesPayable, debitPence: 0, creditPence: totals.netPence },
    { account: CONTROL.itisPayable, debitPence: 0, creditPence: totals.itisPence },
    { account: CONTROL.socialSecurityPayable, debitPence: 0, creditPence: totals.primaryPence + totals.secondaryPence },
  ];
  return {
    businessId: input.businessId,
    sourceKind: "pay_run",
    sourceId: input.payRunId,
    date: input.date,
    narrative: `Pay run ${input.period}`,
    lines: candidates.filter((line) => line.debitPence !== 0 || line.creditPence !== 0),
  };
}
