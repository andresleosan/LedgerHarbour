import type { AccountType } from "../ledger/contract";
import type { BusinessId } from "../tenancy/types";
import { assertIsoDate, monthWindow, monthsOf, shiftYears } from "./dates";
import { AccountCatalog, defaultReportDeps, isProfitAndLoss, loadIndex, type ReportDeps } from "./ledger-read";
import { ReportError, type DateRange, type Drill, type FigureSet } from "./types";

export interface ProfitAndLossLine extends FigureSet {
  /** The `reportLine` of the accounts, for example `expenses.motor`. */
  key: string;
  accounts: Array<FigureSet & { key: string; name: string }>;
}

export interface ProfitAndLossSection extends FigureSet {
  key: "income" | "cost_of_sales" | "expenses";
  lines: ProfitAndLossLine[];
}

export interface ProfitAndLoss {
  range: DateRange;
  comparativeRange: DateRange | null;
  /** `YYYY-MM` of each monthly column, or null. */
  months: string[] | null;
  sections: ProfitAndLossSection[];
  grossProfit: FigureSet;
  netProfit: FigureSet;
}

const SECTIONS: Array<{ key: ProfitAndLossSection["key"]; type: AccountType; sign: 1 | -1 }> = [
  { key: "income", type: "income", sign: -1 },
  { key: "cost_of_sales", type: "cost_of_sales", sign: 1 },
  { key: "expenses", type: "expense", sign: 1 },
];

/**
 * Profit and loss for a period (REP-1). Income is shown positive, costs positive, and profit is income
 * less costs. `comparative` adds the same dates one year earlier; `monthly` adds one column per month.
 */
export async function profitAndLoss(
  businessId: BusinessId,
  range: DateRange,
  options: { comparative: boolean; monthly: boolean },
  deps: ReportDeps = defaultReportDeps(),
): Promise<ProfitAndLoss> {
  assertIsoDate(range.from, "from");
  assertIsoDate(range.to, "to");
  if (range.from > range.to) throw new ReportError("INVALID_REQUEST", "from must not be after to.");
  const comparativeRange = options.comparative ? { from: shiftYears(range.from, -1), to: shiftYears(range.to, -1) } : null;
  const months = options.monthly ? monthsOf(range) : null;

  const catalog = await AccountCatalog.load(businessId, deps);
  const index = await loadIndex(businessId, deps, { from: comparativeRange?.from ?? range.from, to: range.to });

  const set = (accounts: string[], sign: 1 | -1): FigureSet => {
    const drill = (window: { from?: string; to: string }): Drill => ({ accounts, from: window.from, to: window.to, sign });
    return {
      current: index.figure(drill(range)),
      ...(comparativeRange ? { comparative: index.figure(drill(comparativeRange)) } : {}),
      ...(months ? { months: months.map((month) => index.figure(drill(monthWindow(month, range)))) } : {}),
    };
  };

  const profitAccounts = index.accounts().filter((key) => isProfitAndLoss(catalog.info(key).type));
  const sections = SECTIONS.map(({ key, type, sign }): ProfitAndLossSection => {
    const keys = index.accounts().filter((account) => catalog.info(account).type === type);
    const byLine = new Map<string, string[]>();
    for (const account of keys) byLine.set(catalog.info(account).reportLine, [...(byLine.get(catalog.info(account).reportLine) ?? []), account]);
    const lines = [...byLine].sort(([a], [b]) => a.localeCompare(b)).map(([line, accounts]): ProfitAndLossLine => ({
      key: line,
      ...set(accounts, sign),
      accounts: accounts.sort().map((account) => ({ key: account, name: catalog.info(account).name, ...set([account], sign) })),
    }));
    return { key, ...set(keys, sign), lines };
  });
  const operating = (types: AccountType[]) => profitAccounts.filter((key) => types.includes(catalog.info(key).type));
  return {
    range,
    comparativeRange,
    months,
    sections,
    grossProfit: set(operating(["income", "cost_of_sales"]), -1),
    netProfit: set(operating(["income", "cost_of_sales", "expense"]), -1),
  };
}
