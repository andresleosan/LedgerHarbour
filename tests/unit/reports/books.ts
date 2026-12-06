import { createMemoryLedgerStore } from "../../../src/modules/ledger/memory-ledger-store";
import { createStandardChartReader } from "../../../src/modules/ledger/standard-chart";
import type { JournalLineInput, LedgerStore, SourceKind } from "../../../src/modules/ledger/contract";
import { createDefaultProfileReader } from "../../../src/modules/profile/contract";
import type { ReportDeps } from "../../../src/modules/reports/ledger-read";
import type { BusinessId } from "../../../src/modules/tenancy/types";

export const BUSINESS = "business-reports-1" as BusinessId;
export const BANK = "bank:bank-1";
export const CASH = "bank:cash-1";

export function reportDeps(ledger: LedgerStore = createMemoryLedgerStore(), overrides: Partial<ReportDeps> = {}): ReportDeps {
  return {
    ledger,
    chart: createStandardChartReader(),
    profile: createDefaultProfileReader(),
    moneyAccounts: async () => [{ id: "bank-1", name: "Main bank" }, { id: "cash-1", name: "Till cash" }],
    year: async (_business, yearId) => (yearId === "year-2026" ? { startDate: "2026-01-01", endDate: "2026-12-31" } : null),
    ...overrides,
  };
}

export const debit = (account: string, pence: number, extra: Partial<JournalLineInput> = {}): JournalLineInput => ({ account, debitPence: pence, creditPence: 0, ...extra });
export const credit = (account: string, pence: number, extra: Partial<JournalLineInput> = {}): JournalLineInput => ({ account, debitPence: 0, creditPence: pence, ...extra });

let counter = 0;
export async function post(
  ledger: LedgerStore,
  date: string,
  lines: JournalLineInput[],
  options: { sourceKind?: SourceKind; sourceId?: string; documentId?: string; narrative?: string; businessId?: BusinessId } = {},
) {
  counter += 1;
  const entries = await ledger.post({
    businessId: options.businessId ?? BUSINESS,
    sourceKind: options.sourceKind ?? "adjustment",
    sourceId: options.sourceId ?? `source-${counter}`,
    date,
    narrative: options.narrative ?? `Entry ${counter}`,
    documentId: options.documentId,
    lines,
  });
  return entries[entries.length - 1];
}
