import type { SupportedLocale } from "../../i18n/config";
import { can } from "../permissions/authorize";
import type { Capability } from "../permissions/capabilities";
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

/**
 * What a reader needs to see an event: pay and identifier events name people's pay and tax numbers,
 * so they are for those who may manage pay or read the numbers. Everything else needs only `read_finance`.
 */
export function capabilityForEvent(type: string): Capability | null {
  if (type.startsWith("identifier_") || type === "payroll_identifiers_revealed") return "read_payroll_identifiers";
  if (type.startsWith("payroll_")) return "manage_payroll";
  return null;
}

export interface ActivityEntry {
  id: string;
  at: string;
  /** The email, for someone who manages members; otherwise "You" or the person's role. */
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
  const reader = await requireAccess(businessId, actorId, tenancy, "read_finance");
  const events = (await tenancy.listAuditEvents(businessId)).slice().sort((left, right) => right.createdAt.localeCompare(left.createdAt) || right.id.localeCompare(left.id));
  const showEmails = can(reader.role, "manage_general_admin");
  const roles = new Map((await tenancy.listMemberships(businessId)).map((membership) => [membership.userId as string, membership.role]));
  const names = new Map<string, string>();
  const nameOf = async (id: UserId): Promise<string> => {
    if (id === actorId) return t(locale, "activity.you");
    if (!names.has(id)) {
      const email = showEmails ? (await tenancy.findUserById?.(id))?.email : undefined;
      const role = roles.get(id);
      names.set(id, email ?? (role ? t(locale, `members.roles.${role}`) : t(locale, "activity.someone")));
    }
    return names.get(id)!;
  };
  const entries: ActivityEntry[] = [];
  for (const event of events) {
    const needed = capabilityForEvent(event.type);
    if (needed && !can(reader.role, needed)) continue;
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
