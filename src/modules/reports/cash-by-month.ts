import type { BusinessId } from "../tenancy/types";
import { monthWindow, monthsOf } from "./dates";
import { AccountCatalog, defaultReportDeps, loadIndex, type ReportDeps } from "./ledger-read";
import { ReportError, type Figure } from "./types";

export interface CashMonth {
  /** `YYYY-MM`. */
  month: string;
  moneyIn: Figure;
  moneyOut: Figure;
  closing: Figure;
}

export interface CashAccount {
  /** The ledger account, `bank:<money account id>`. */
  key: string;
  name: string;
  opening: Figure;
  months: CashMonth[];
}

export interface CashByMonth {
  yearId: string;
  from: string;
  to: string;
  accounts: CashAccount[];
}

/**
 * Money in and out of each bank and cash account, month by month, for one financial year (REP-3).
 * In is what was paid into the account, out is what was paid from it; a move between two of the
 * business's own accounts shows as out of one and into the other. It is what the bank saw: the corrections the app writes
 * for itself, when a line is filed again, are neither.
 */
export async function cashByMonth(businessId: BusinessId, yearId: string, deps: ReportDeps = defaultReportDeps()): Promise<CashByMonth> {
  const year = await deps.year(businessId, yearId);
  if (!year) throw new ReportError("YEAR_NOT_FOUND", "That financial year does not exist.");
  const range = { from: year.startDate, to: year.endDate };
  const catalog = await AccountCatalog.load(businessId, deps);
  const index = await loadIndex(businessId, deps, { to: range.to });
  const keys = [...new Set([...index.accounts().filter((key) => catalog.info(key).isBank)])].sort((a, b) => catalog.info(a).name.localeCompare(catalog.info(b).name) || a.localeCompare(b));
  const months = monthsOf(range);

  const accounts = keys.map((key): CashAccount => ({
    key,
    name: catalog.info(key).name,
    opening: index.figure({ accounts: [key], to: range.from, sign: 1, opening: true }),
    months: months.map((month): CashMonth => {
      const window = monthWindow(month, range);
      return {
        month,
        moneyIn: index.figure({ accounts: [key], from: window.from, to: window.to, sign: 1, side: "debit" }),
        moneyOut: index.figure({ accounts: [key], from: window.from, to: window.to, sign: 1, side: "credit" }),
        closing: index.figure({ accounts: [key], to: window.to, sign: 1 }),
      };
    }),
  }));
  return { yearId, ...range, accounts };
}
