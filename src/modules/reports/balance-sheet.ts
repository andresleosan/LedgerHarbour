import type { BusinessId } from "../tenancy/types";
import { assertIsoDate, dayBefore, shiftYears, yearStartFor } from "./dates";
import { AccountCatalog, defaultReportDeps, isProfitAndLoss, loadIndex, type ReportDeps } from "./ledger-read";
import type { Drill, Figure } from "./types";

export interface BalanceSheetFigures {
  current: Figure;
  comparative?: Figure;
}

export interface BalanceSheetLine extends BalanceSheetFigures {
  key: string;
  accounts: Array<BalanceSheetFigures & { key: string; name: string }>;
}

export interface BalanceSheetSection extends BalanceSheetFigures {
  key: "assets" | "liabilities" | "equity";
  lines: BalanceSheetLine[];
}

export interface BalanceSheet {
  at: string;
  comparativeAt: string | null;
  /** First day of the financial year `at` falls in: profit from here is "this year's profit". */
  yearStart: string;
  sections: BalanceSheetSection[];
  /** Assets less liabilities. */
  netAssets: BalanceSheetFigures;
  /** The check of REP-2: net assets equal equity, to the penny. */
  check: { balances: boolean; differencePence: number; comparativeBalances?: boolean; comparativeDifferencePence?: number };
}

const RETAINED = "equity.retained";
const YEAR_PROFIT = "equity.profit_year";
const LINE_ORDER = ["assets.fixed", "assets.bank", "assets.current", "liabilities.current", "liabilities.long_term", "equity.capital", "equity.reserves", "equity.drawings", RETAINED, YEAR_PROFIT];

/**
 * Balance sheet at a date (REP-2). Assets are debit balances, liabilities and equity credit balances,
 * all shown positive. Profit that has not been moved into equity is shown as profit brought forward and
 * profit of the year, so the sheet balances whatever the ledger holds.
 */
export async function balanceSheet(
  businessId: BusinessId,
  at: string,
  options: { comparative: boolean },
  deps: ReportDeps = defaultReportDeps(),
): Promise<BalanceSheet> {
  assertIsoDate(at, "at");
  const profile = await deps.profile.profileAt(businessId, at);
  const yearStart = yearStartFor(at, profile.yearEnd);
  const comparativeAt = options.comparative ? shiftYears(at, -1) : null;
  const comparativeStart = comparativeAt ? yearStartFor(comparativeAt, profile.yearEnd) : null;

  const catalog = await AccountCatalog.load(businessId, deps);
  const index = await loadIndex(businessId, deps, { to: at });
  const accounts = index.accounts();
  const profitAccounts = accounts.filter((key) => isProfitAndLoss(catalog.info(key).type));

  const both = (build: (when: { at: string; start: string }) => Figure): BalanceSheetFigures => ({
    current: build({ at, start: yearStart }),
    ...(comparativeAt && comparativeStart ? { comparative: build({ at: comparativeAt, start: comparativeStart }) } : {}),
  });
  const balance = (keys: string[], sign: 1 | -1) => both(({ at: to }) => index.figure({ accounts: keys, to, sign }));

  const lineAccounts = new Map<string, string[]>();
  for (const key of accounts) {
    const info = catalog.info(key);
    if (isProfitAndLoss(info.type)) continue;
    lineAccounts.set(info.reportLine, [...(lineAccounts.get(info.reportLine) ?? []), key]);
  }
  const section = (key: BalanceSheetSection["key"], sign: 1 | -1, lines: BalanceSheetLine[], extra: string[] = []): BalanceSheetSection => ({
    key,
    ...balance([...lines.flatMap((line) => line.accounts.map((account) => account.key)), ...extra], sign),
    lines,
  });
  const ledgerLines = (prefix: string, sign: 1 | -1): BalanceSheetLine[] =>
    [...lineAccounts]
      .filter(([line]) => line.startsWith(`${prefix}.`))
      .sort(([a], [b]) => rank(a) - rank(b) || a.localeCompare(b))
      .map(([line, keys]) => ({ key: line, ...balance(keys, sign), accounts: keys.sort().map((account) => ({ key: account, name: catalog.info(account).name, ...balance([account], sign) })) }));

  const profitLine = (key: string, build: (when: { at: string; start: string }) => Drill): BalanceSheetLine => ({
    key,
    ...both((when) => index.figure(build(when))),
    accounts: [],
  });
  const assets = ledgerLines("assets", 1);
  const liabilities = ledgerLines("liabilities", -1);
  const equityLines = [
    ...ledgerLines("equity", -1),
    profitLine(RETAINED, ({ start }) => ({ accounts: profitAccounts, to: dayBefore(start), sign: -1 })),
    profitLine(YEAR_PROFIT, ({ at: to, start }) => ({ accounts: profitAccounts, from: start, to, sign: -1 })),
  ].sort((a, b) => rank(a.key) - rank(b.key));

  const sections = [section("assets", 1, assets), section("liabilities", -1, liabilities), section("equity", -1, equityLines, profitAccounts)];
  const [assetsTotal, liabilitiesTotal, equityTotal] = sections;
  const difference = (kind: "current" | "comparative") =>
    (assetsTotal[kind]?.pence ?? 0) - (liabilitiesTotal[kind]?.pence ?? 0) - (equityTotal[kind]?.pence ?? 0);
  const netAccounts = [...assets, ...liabilities].flatMap((line) => line.accounts.map((account) => account.key));
  const netAssets = balance(netAccounts, 1);
  return {
    at,
    comparativeAt,
    yearStart,
    sections,
    netAssets,
    check: {
      balances: difference("current") === 0,
      differencePence: difference("current"),
      ...(comparativeAt ? { comparativeBalances: difference("comparative") === 0, comparativeDifferencePence: difference("comparative") } : {}),
    },
  };
}

const rank = (line: string) => {
  const found = LINE_ORDER.indexOf(line);
  return found === -1 ? LINE_ORDER.length : found;
};
