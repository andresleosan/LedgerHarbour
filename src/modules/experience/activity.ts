import type { SupportedLocale } from "../../i18n/config";
import type { OnboardingRepository } from "../tenancy/business-service";
import type { BusinessId, UserId } from "../tenancy/types";
import { requireAccess } from "./access";
import { t } from "./text";

export const ACTIVITY_CATEGORIES = ["posting", "approval", "lock", "unlock", "rule", "profile", "export", "other"] as const;
export type ActivityCategory = (typeof ACTIVITY_CATEGORIES)[number];

/** Lock and unlock first: `period_unlocked` also ends in "locked". The first matching row wins. */
const CATEGORY_PATTERNS: ReadonlyArray<[ActivityCategory, RegExp]> = [
  ["unlock", /unlocked|reopened/],
  ["lock", /locked/],
  ["approval", /approved|_closed$/],
  ["export", /exported|downloaded/],
  ["rule", /^rule_|rules?_register/],
  ["profile", /^profile_|^identifier_|^obligation_/],
  ["posting", /^(invoice_|sales_|takings_|settlement_|statement_|movement_|transfer_|ledger_|loan_|gst_correction|pay_run|payroll_|cash_counted|money_account|contact_merged)/],
];

/** CTL-2: which kind of event an audit type is. A type nobody listed is "other", never dropped. */
export function activityCategory(type: string): ActivityCategory {
  for (const [category, pattern] of CATEGORY_PATTERNS) if (pattern.test(type)) return category;
  return "other";
}

export interface ActivityEntry {
  id: string;
  at: string;
  /** The person's email, or a plain word when the repository cannot name them. */
  actor: string;
  category: ActivityCategory;
  /** A sentence for the owner; the stored type is never shown. */
  label: string;
}

export interface ActivityFilter {
  category?: ActivityCategory;
}

const PAGE_SIZE = 200;

/** The business's audit events, newest first, with who and when. Types the messages know get their own sentence; the rest get their category's. */
export async function loadActivity(
  businessId: BusinessId,
  actorId: UserId,
  tenancy: OnboardingRepository,
  locale: SupportedLocale,
  filter: ActivityFilter = {},
): Promise<ActivityEntry[]> {
  await requireAccess(businessId, actorId, tenancy, "read_finance");
  const events = (await tenancy.listAuditEvents(businessId)).slice().sort((left, right) => right.createdAt.localeCompare(left.createdAt) || right.id.localeCompare(left.id));
  const names = new Map<string, string>();
  const nameOf = async (id: UserId): Promise<string> => {
    if (!names.has(id)) names.set(id, (await tenancy.findUserById?.(id))?.email ?? t(locale, "activity.someone"));
    return names.get(id)!;
  };
  const entries: ActivityEntry[] = [];
  for (const event of events) {
    const category = activityCategory(event.type);
    if (filter.category && filter.category !== category) continue;
    const specific = t(locale, `activity.types.${event.type}`);
    entries.push({
      id: event.id,
      at: event.createdAt,
      actor: await nameOf(event.actorId),
      category,
      label: specific === `activity.types.${event.type}` ? t(locale, `activity.categories.${category}`) : specific,
    });
    if (entries.length >= PAGE_SIZE) break;
  }
  return entries;
}
