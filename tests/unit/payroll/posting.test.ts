import { describe, expect, it } from "vitest";

import { createMemoryLedgerStore } from "../../../src/modules/ledger/memory-ledger-store";
import { LedgerError } from "../../../src/modules/ledger/contract";
import { buildPayRunPosting } from "../../../src/modules/payroll/posting";
import type { BusinessId } from "../../../src/modules/tenancy/types";

const businessId = "business-1" as BusinessId;
const make = (totals: { grossPence: number; itisPence: number; primaryPence: number; secondaryPence: number; netPence: number }) =>
  buildPayRunPosting({ businessId, payRunId: "run-1", period: "2026-06", date: "2026-06-30", totals });

describe("buildPayRunPosting", () => {
  it("debits wages and the employer's cost and credits net pay, ITIS and contributions", () => {
    const entry = make({ grossPence: 300000, itisPence: 66000, primaryPence: 18000, secondaryPence: 19500, netPence: 216000 });
    expect(entry.sourceKind).toBe("pay_run");
    expect(entry.lines).toEqual([
      { account: "expense.wages", debitPence: 300000, creditPence: 0 },
      { account: "expense.employer_contributions", debitPence: 19500, creditPence: 0 },
      { account: "wages_payable", debitPence: 0, creditPence: 216000 },
      { account: "itis_payable", debitPence: 0, creditPence: 66000 },
      { account: "social_security_payable", debitPence: 0, creditPence: 37500 },
    ]);
  });

  it("balances and leaves out zero amounts (a director has no contributions)", async () => {
    const entry = make({ grossPence: 300000, itisPence: 66000, primaryPence: 0, secondaryPence: 0, netPence: 234000 });
    expect(entry.lines.map((line) => line.account)).toEqual(["expense.wages", "wages_payable", "itis_payable"]);
    const store = createMemoryLedgerStore();
    await expect(store.post(entry)).resolves.toHaveLength(1);
    await expect(store.post({ ...entry, lines: [...entry.lines, { account: "wages_payable", debitPence: 0, creditPence: 1 }] })).rejects.toBeInstanceOf(LedgerError);
  });
});
