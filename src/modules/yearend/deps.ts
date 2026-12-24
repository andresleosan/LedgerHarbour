import type { MoneyRepository, FinancialYear } from "../accounting/money-repository";
import type { Account, AccountKey, ChartReader, LedgerStore } from "../ledger/contract";
import type { ProfileReader } from "../profile/contract";
import type { AllocationReader, CloseCheck, OpenItemSource } from "../registry/contract";
import type { OnboardingRepository } from "../tenancy/business-service";
import type { BusinessId } from "../tenancy/types";
import type { YearEndRepository } from "./repository";
import { YearEndError } from "./types";

/** Everything the year-end services read and write, so tests and the runtime wire the same code. */
export interface YearEndDeps {
  repository: YearEndRepository;
  ledger: LedgerStore;
  chart: ChartReader;
  profile: ProfileReader;
  money: Pick<MoneyRepository, "findYear" | "listYears" | "setOpening">;
  tenancy: OnboardingRepository;
  allocations: AllocationReader;
  openItemSources: () => Promise<OpenItemSource[]> | OpenItemSource[];
  closeChecks: () => Promise<CloseCheck[]> | CloseCheck[];
  /** Marks the filing packs built on a year invalid when it is reopened. Task 10 supplies the real one. */
  invalidatePacks?: (businessId: BusinessId, yearId: string, reason: string) => Promise<void>;
  now?: () => Date;
}

export const nowIso = (deps: YearEndDeps): string => (deps.now ? deps.now() : new Date()).toISOString();

export async function loadYear(deps: YearEndDeps, businessId: BusinessId, yearId: string): Promise<FinancialYear> {
  const year = typeof yearId === "string" && yearId ? await deps.money.findYear(yearId, businessId) : null;
  if (!year) throw new YearEndError("YEAR_NOT_FOUND");
  return year;
}

/** A year whose last day is locked can no longer take year-end entries. */
export async function assertYearOpen(deps: YearEndDeps, businessId: BusinessId, year: FinancialYear): Promise<void> {
  if (await deps.ledger.isLocked(businessId, year.endDate)) throw new YearEndError("YEAR_LOCKED");
}

/** The financial year whose dates are exactly `range`, or null (a GST period, say). */
export async function yearForRange(deps: YearEndDeps, businessId: BusinessId, range: { from: string; to: string }): Promise<FinancialYear | null> {
  return (await deps.money.listYears(businessId)).find((year) => year.startDate === range.from && year.endDate === range.to) ?? null;
}

export async function previousYear(deps: YearEndDeps, businessId: BusinessId, year: FinancialYear): Promise<FinancialYear | null> {
  const years = (await deps.money.listYears(businessId)).filter((item) => item.endDate < year.startDate);
  return years.length ? years[years.length - 1] : null;
}

export type AccountTypes = (key: AccountKey) => Account["type"] | null;

/** The chart's type of an account; `bank:<id>` is an asset, and other keys fall back to the prefix of the key. */
export async function accountTypes(deps: YearEndDeps, businessId: BusinessId): Promise<{ type: AccountTypes; account: (key: AccountKey) => Account | undefined }> {
  const accounts = new Map((await deps.chart.listAccounts(businessId)).map((account) => [account.key, account]));
  const type: AccountTypes = (key) => {
    const known = accounts.get(key);
    if (known) return known.type;
    if (key.startsWith("bank:")) return "asset";
    if (key.startsWith("income.")) return "income";
    if (key.startsWith("cos.")) return "cost_of_sales";
    if (key.startsWith("expense.")) return "expense";
    return null;
  };
  return { type, account: (key) => accounts.get(key) };
}

export const isProfitAndLoss = (type: Account["type"] | null): boolean => type === "income" || type === "cost_of_sales" || type === "expense";
