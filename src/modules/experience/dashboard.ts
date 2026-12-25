import { profitGap, type ProfitGap } from "../ledger/profit-gap";
import { CONTROL } from "../ledger/standard-chart";
import { profitAndLoss } from "../reports";
import type { ObligationPeriodView, SetupState } from "../profile/service";
import { getSetupState, listObligationPeriodsFor } from "../profile/service";
import type { BusinessId, UserId } from "../tenancy/types";
import { requireAccess } from "./access";
import { automaticThisMonth, loadPending, type AutomaticWork, type Pending } from "./pending";
import type { ExperienceDependencies } from "./runtime";
import { estimateSetAside, type SetAside } from "./set-aside";

export interface Dashboard {
  today: string;
  /** What the bank accounts hold today, from the books. */
  bankBalancePence: number;
  /** Whether it has any bank or cash account yet. */
  hasAccounts: boolean;
  /** `incomplete` says why the figure is known to be short: money the books hold outside every category. */
  profit: { from: string; to: string; pence: number; /** This month so far; null while the year began this month, which is the same figure. */ monthPence: number | null; incomplete: ProfitGap | null };
  /** Not done until the owner says what kind of business it is; no deadline is listed on an assumption. */
  setup: Pick<SetupState, "done" | "dates">;
  nextObligations: Array<Pick<ObligationPeriodView, "kind" | "periodKey" | "dueDate" | "status">>;
  setAside: SetAside;
  pending: Pick<Pending, "totals" | "unavailableSources" | "reading">;
  /** What the app entered by itself this month. */
  automatic: AutomaticWork;
}

const NEXT_OBLIGATIONS = 3;
const LOOK_AHEAD_DAYS = 400;
const OPEN_STATUSES = new Set(["filed", "paid"]);

const addDays = (date: string, days: number) => new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

/** The financial year that holds today, else the calendar year so far: a business with no year still has a dashboard. */
async function profitRange(businessId: BusinessId, today: string, deps: ExperienceDependencies): Promise<{ from: string; to: string }> {
  const year = (await deps.money.listYears(businessId)).find((candidate) => candidate.startDate <= today && today <= candidate.endDate);
  return year ? { from: year.startDate, to: today } : { from: `${today.slice(0, 4)}-01-01`, to: today };
}

/** REP-7: money in the bank, profit so far, the next three deadlines, an estimate to set aside, and how much waits for the owner. */
export async function loadDashboard(businessId: BusinessId, actorId: UserId, deps: ExperienceDependencies): Promise<Dashboard> {
  await requireAccess(businessId, actorId, deps.tenancy, "read_finance");
  // Before the figures, so none is shown without what a cut left out. It asks what they ask, so it costs them little.
  await deps.repairBooks(businessId).catch(() => {});
  const today = deps.today();

  // What does not depend on anything else travels together.
  const [accounts, balances, range, { done, dates }, profileToday, { totals, unavailableSources, reading }, automatic] = await Promise.all([
    deps.money.listAccounts(businessId),
    deps.ledger.balances(businessId, { to: today }),
    profitRange(businessId, today, deps),
    getSetupState(businessId, actorId, deps.profileDependencies),
    deps.profile.profileAt(businessId, today),
    loadPending(businessId, actorId, deps),
    automaticThisMonth(businessId, deps),
  ]);
  const bankKeys = new Set(accounts.filter((account) => account.kind === "bank").map((account) => `bank:${account.id}`));
  const bankBalancePence = [...balances].filter(([key]) => bankKeys.has(key)).reduce((total, [, pence]) => total + pence, 0);

  const monthStart = `${today.slice(0, 8)}01`;
  const [report, month, incomplete, periods] = await Promise.all([
    profitAndLoss(businessId, range, { comparative: false, monthly: false }, deps.reports),
    range.from >= monthStart ? null : profitAndLoss(businessId, { from: monthStart, to: today }, { comparative: false, monthly: false }, deps.reports),
    (balances.get(CONTROL.suspense) ?? 0) === 0 ? null : deps.closeChecks().then((checks) => profitGap(checks, businessId, range)),
    done ? listObligationPeriodsFor(businessId, actorId, { from: today, to: addDays(today, LOOK_AHEAD_DAYS) }, deps.profileDependencies) : [],
  ]);
  const profit = report.netProfit.current.pence;
  const nextObligations = periods
    .filter((period) => !OPEN_STATUSES.has(period.status))
    .sort((left, right) => left.dueDate.localeCompare(right.dueDate) || left.kind.localeCompare(right.kind))
    .slice(0, NEXT_OBLIGATIONS)
    .map(({ kind, periodKey, dueDate, status }) => ({ kind, periodKey, dueDate, status }));

  const setAside = await estimateSetAside({ businessId, today, profile: profileToday, profitPence: profit, ledger: deps.ledger });

  return {
    today,
    bankBalancePence,
    hasAccounts: accounts.length > 0,
    profit: { ...range, pence: profit, monthPence: month?.netProfit.current.pence ?? null, incomplete },
    setup: { done, dates },
    nextObligations,
    setAside,
    pending: { totals, unavailableSources, reading },
    automatic,
  };
}
