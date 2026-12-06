import type { BusinessId } from "../tenancy/types";
import { daysBetween, addDays } from "./dates";
import type { ProfileDependencies } from "./dependencies";
import { answersFromState, loadProfileState } from "./reader";
import { listObligationPeriods } from "./service";

/** Lead times in days when the owner has not set `reminder_lead_days`. A reminder preference, not a tax rule. */
export const DEFAULT_LEAD_DAYS = [30, 7] as const;

const REMINDER_ROLES = new Set(["owner_admin", "general_admin", "administrator"]);

export function leadDaysFrom(value: string | undefined): number[] {
  const parsed = (value ?? "").split(",").map((part) => part.trim()).filter((part) => /^\d{1,3}$/.test(part)).map(Number).filter((days) => days <= 365);
  return [...new Set(parsed.length > 0 ? parsed : DEFAULT_LEAD_DAYS)].sort((left, right) => right - left);
}

async function recipientsOf(businessId: BusinessId, tenancy: ProfileDependencies["tenancy"]): Promise<string[]> {
  const emails = new Set<string>();
  for (const membership of await tenancy.listMemberships(businessId)) {
    if (!membership.isActive || membership.status !== "active" || !REMINDER_ROLES.has(membership.role)) continue;
    const user = await tenancy.findUserById?.(membership.userId);
    if (user?.email) emails.add(user.email);
  }
  return [...emails];
}

/**
 * PRO-4: emails each unfinished obligation at the tightest lead time that has been reached, once per period and lead time.
 * `filed` and `paid` periods are done. Returns how many periods were reminded.
 */
export async function sendDueReminders(businessId: BusinessId, deps: ProfileDependencies, today = deps.today ? deps.today() : new Date().toISOString().slice(0, 10)): Promise<number> {
  const state = await loadProfileState(deps.repository, businessId);
  const leads = leadDaysFrom(answersFromState(state, today).reminder_lead_days);
  const widest = Math.max(...leads);
  const periods = await listObligationPeriods(businessId, { from: today, to: addDays(today, widest) }, deps);
  const recipients = await recipientsOf(businessId, deps.tenancy);
  if (recipients.length === 0) return 0;
  let reminded = 0;
  for (const period of periods) {
    if (period.status === "filed" || period.status === "paid") continue;
    const remaining = daysBetween(today, period.dueDate);
    const reached = leads.filter((lead) => remaining <= lead);
    if (reached.length === 0) continue;
    const lead = Math.min(...reached);
    if (!(await deps.repository.recordReminder(businessId, period.id, lead, "email"))) continue;
    for (const to of recipients) {
      await deps.email.send({
        to,
        subject: `Due ${period.dueDate}: ${period.kind.replace(/_/g, " ")}`,
        text: `Your ${period.kind.replace(/_/g, " ")} (${period.periodKey}) is due on ${period.dueDate}, in ${remaining} day${remaining === 1 ? "" : "s"}. Open the calendar in LedgerHarbour to see where it stands.`,
      });
    }
    reminded += 1;
  }
  return reminded;
}
