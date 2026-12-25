import type { CheckFix, CloseCheck } from "../registry/contract";
import type { OnboardingRepository } from "../tenancy/business-service";
import type { BusinessId, UserId } from "../tenancy/types";
import { requireAccess } from "./access";

/** The checks of the monthly routine, in the order the owner meets them: statements in, tray empty, then anything unusual. */
export const MONTHLY_CHECK_KEYS = ["bank_covered", "tray_empty", "bank_reconciled", "loans_split", "suspense_nil", "ledger_in_step", "payroll_tied"] as const;
export type MonthlyCheckKey = (typeof MONTHLY_CHECK_KEYS)[number];

export interface MonthlyStep {
  key: MonthlyCheckKey;
  status: "done" | "open" | "not_applicable";
  /** The check's own sentence about this month. */
  detail: string;
  es: string;
  fix?: CheckFix;
  count?: number;
}

export interface MonthlyView {
  /** `YYYY-MM`. */
  month: string;
  range: { from: string; to: string };
  steps: MonthlyStep[];
  /** True when nothing is open: the month can be left alone until the year end. */
  allDone: boolean;
}

export interface MonthlyDependencies {
  tenancy: OnboardingRepository;
  closeChecks(): Promise<readonly CloseCheck[]>;
  repairBooks(businessId: BusinessId): Promise<void>;
  today(): string;
}

/** The month before the one that holds `today`: the last one that is over. */
export function previousMonth(today: string): string {
  const year = Number(today.slice(0, 4));
  const month = Number(today.slice(5, 7));
  return month === 1 ? `${year - 1}-12` : `${year}-${String(month - 1).padStart(2, "0")}`;
}

export function monthRange(month: string): { from: string; to: string } {
  const [year, number] = month.split("-").map(Number);
  return { from: `${month}-01`, to: new Date(Date.UTC(year, number, 0)).toISOString().slice(0, 10) };
}

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
export const isMonth = (value: unknown): value is string => typeof value === "string" && MONTH.test(value);

/** EXP-4: the short monthly check. Each step says what it found for that month, once what a cut left out of the books is in. */
export async function loadMonthly(businessId: BusinessId, actorId: UserId, month: string | null, deps: MonthlyDependencies): Promise<MonthlyView> {
  await requireAccess(businessId, actorId, deps.tenancy, "read_finance");
  await deps.repairBooks(businessId).catch(() => {});
  const chosen = month ?? previousMonth(deps.today());
  const range = monthRange(chosen);
  const registered = new Map((await deps.closeChecks()).map((check) => [check.key, check]));
  const steps = (await Promise.all(MONTHLY_CHECK_KEYS.map(async (key): Promise<MonthlyStep[]> => {
    const check = registered.get(key);
    if (!check) return [];
    try {
      return [{ key, ...(await check.run(businessId, range)) }];
    } catch {
      return [{ key, status: "open", detail: "This check could not run. Try again in a moment.", es: "Esta comprobación no se pudo hacer. Prueba otra vez en un momento." }];
    }
  }))).flat();
  return { month: chosen, range, steps, allDone: steps.every((step) => step.status !== "open") };
}
