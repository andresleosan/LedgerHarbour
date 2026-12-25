import type { SupportedLocale } from "../../i18n/config";
import { can } from "../permissions/authorize";
import type { Capability } from "../permissions/capabilities";
import type { OnboardingRepository } from "../tenancy/business-service";
import type { BusinessId, UserId } from "../tenancy/types";
import { formatPence } from "../accounting/money";
import type { MoneyRepository } from "../accounting/money-repository";
import type { InvoiceRepository } from "../invoices/invoice-service";
import { formatSerial } from "../sales/invoices";
import type { SalesRepository } from "../sales/repository";
import { requireAccess } from "./access";
import { t } from "./text";

import { ACTIVITY_CATEGORIES, type ActivityCategory } from "./activity-categories";

export { ACTIVITY_CATEGORIES, type ActivityCategory };

/** Lock and unlock first: `period_unlocked` also ends in "locked". The first matching row wins. */
const CATEGORY_PATTERNS: ReadonlyArray<[ActivityCategory, RegExp]> = [
  ["unlock", /unlocked|reopened/],
  ["lock", /locked/],
  ["approval", /approved|_closed$/],
  ["export", /exported|downloaded/],
  ["rule", /^rule_|rules?_register/],
  ["profile", /^profile_|^identifier_|^obligation_/],
  ["posting", /^(invoice_|sales_|takings_|settlement_|statement_|movement_|transfer_|ledger_|loan_|gst_correction|pay_run|payroll_|cash_counted|money_account|contact_)/],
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

/** The invoice or bank line an entry is about: whose it is, for how much, and where it opens inside the business. */
export interface ActivitySubject {
  name: string;
  total: string | null;
  currencyReference: string | null;
  path: string;
}

export interface ActivityEntry {
  id: string;
  at: string;
  /** The email, for someone who manages members; otherwise "You" or the person's role. */
  actor: string;
  category: ActivityCategory;
  /** A sentence for the owner; the stored type is never shown. */
  label: string;
  subject?: ActivitySubject;
  /** LH-082 (AUT-4): entered by the reader by itself, in the name of whoever uploaded the paper. */
  automatic?: boolean;
}

export interface ActivityFilter {
  category?: ActivityCategory;
}

/** What the reader does that enters nothing in the books: it is the reader's, but not an automatic entry. */
const READER_ENTERS_NOTHING: ReadonlySet<string> = new Set(["statement_read"]);

const PAGE_SIZE = 200;

export interface ActivityPapers {
  invoices: Pick<InvoiceRepository, "listByBusinessId">;
  sales: Pick<SalesRepository, "listInvoices">;
  money: Pick<MoneyRepository, "listYears" | "listMovements">;
}

/** Every invoice and bank line by the ids an event may carry: its own, or its document's. */
async function subjectsOf(businessId: BusinessId, papers: ActivityPapers): Promise<Map<string, ActivitySubject>> {
  const [years, purchases, sales] = await Promise.all([papers.money.listYears(businessId), papers.invoices.listByBusinessId(businessId), papers.sales.listInvoices(businessId)]);
  const subjects = new Map<string, ActivitySubject>();
  for (const movement of (await Promise.all(years.map((year) => papers.money.listMovements(businessId, year.id)))).flat()) {
    subjects.set(movement.id, { name: movement.narrative, total: movement.amount, currencyReference: null, path: "/movements" });
  }
  for (const invoice of purchases) {
    if (!invoice.supplier) continue;
    const subject = { name: invoice.supplier, total: invoice.total ?? null, currencyReference: invoice.currencyReference ?? null, path: `/invoices/${invoice.id}` };
    subjects.set(invoice.id, subject).set(invoice.documentId, subject);
  }
  for (const invoice of sales) subjects.set(invoice.id, { name: `${invoice.customerName}, ${formatSerial(invoice)}`, total: formatPence(invoice.grossPence), currencyReference: null, path: `/sales/invoices/${invoice.id}` });
  return subjects;
}

/** The business's audit events, newest first, with who and when. Types the messages know get their own sentence; the rest get their category's. */
export async function loadActivity(
  businessId: BusinessId,
  actorId: UserId,
  tenancy: OnboardingRepository,
  locale: SupportedLocale,
  filter: ActivityFilter = {},
  papers?: ActivityPapers,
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
  const subjects = papers ? await subjectsOf(businessId, papers) : null;
  const entries: ActivityEntry[] = [];
  const accepted = new Map<string, number>();
  for (const event of events) {
    // Accepting a proposal also files the line, and leaves both events: one tap is one row.
    if (event.type === "review_proposal_accepted") accepted.set(event.entityId, Date.parse(event.createdAt));
    else if (event.type === "statement_movement_coded" && Math.abs((accepted.get(event.entityId) ?? 0) - Date.parse(event.createdAt)) < 5000) continue;
    const needed = capabilityForEvent(event.type);
    if (needed && !can(reader.role, needed)) continue;
    const category = activityCategory(event.type);
    if (filter.category && filter.category !== category) continue;
    const specific = t(locale, `activity.types.${event.type}`);
    const byReader = event.metadata?.by === "reader";
    const actor = await nameOf(event.actorId);
    const subject = event.entityId ? subjects?.get(event.entityId) : undefined;
    entries.push({
      id: event.id,
      at: event.createdAt,
      actor: !byReader ? actor : event.actorId === actorId ? t(locale, "activity.byReaderYou") : t(locale, "activity.byReader", { name: actor }),
      category,
      label: specific === `activity.types.${event.type}` ? t(locale, `activity.categories.${category}`) : specific,
      ...(subject ? { subject } : {}),
      ...(byReader && !READER_ENTERS_NOTHING.has(event.type) ? { automatic: true } : {}),
    });
    if (entries.length >= PAGE_SIZE) break;
  }
  return entries;
}
