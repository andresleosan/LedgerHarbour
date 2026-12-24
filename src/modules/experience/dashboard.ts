import { CONTROL } from "../ledger/standard-chart";
import { profitAndLoss } from "../reports";
import type { CheckFix } from "../registry/contract";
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
  /** `incomplete` says why the figure is known to be short: money the books hold outside every category. */
  profit: { from: string; to: string; pence: number; incomplete: { detail: string; es: string; fix?: CheckFix } | null };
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
  const today = deps.today();

  const bankKeys = new Set((await deps.money.listAccounts(businessId)).filter((account) => account.kind === "bank").map((account) => `bank:${account.id}`));
  const balances = await deps.ledger.balances(businessId, { to: today });
  const bankBalancePence = [...balances].filter(([key]) => bankKeys.has(key)).reduce((total, [, pence]) => total + pence, 0);

  const range = await profitRange(businessId, today, deps);
  const profit = (await profitAndLoss(businessId, range, { comparative: false, monthly: false }, deps.reports)).netProfit.current.pence;

  const sorted = (balances.get(CONTROL.suspense) ?? 0) === 0 ? undefined : await (await deps.closeChecks()).find((check) => check.key === "suspense_nil")?.run(businessId, range);
  const incomplete = sorted?.status === "open" ? { detail: sorted.detail, es: sorted.es, ...(sorted.fix ? { fix: sorted.fix } : {}) } : null;

  const { done, dates } = await getSetupState(businessId, actorId, deps.profileDependencies);
  const periods = done ? await listObligationPeriodsFor(businessId, actorId, { from: today, to: addDays(today, LOOK_AHEAD_DAYS) }, deps.profileDependencies) : [];
  const nextObligations = periods
    .filter((period) => !OPEN_STATUSES.has(period.status))
    .sort((left, right) => left.dueDate.localeCompare(right.dueDate) || left.kind.localeCompare(right.kind))
    .slice(0, NEXT_OBLIGATIONS)
    .map(({ kind, periodKey, dueDate, status }) => ({ kind, periodKey, dueDate, status }));

  const setAside = await estimateSetAside({ businessId, today, profile: await deps.profile.profileAt(businessId, today), profitPence: profit, ledger: deps.ledger });

  const [{ totals, unavailableSources, reading }, automatic] = await Promise.all([
    loadPending(businessId, actorId, deps),
    automaticThisMonth(businessId, deps),
  ]);
  return {
    today,
    bankBalancePence,
    profit: { ...range, pence: profit, incomplete },
    setup: { done, dates },
    nextObligations,
    setAside,
    pending: { totals, unavailableSources, reading },
    automatic,
  };
}
