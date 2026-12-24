import { linesToCode } from "../bank/checks";
import { movementsInRange } from "../bank/context";
import { readerFiled, standsAsReaderLeft } from "../bank/reader-filed";
import { can } from "../permissions/authorize";
import type { InboxItem } from "../registry/contract";
import type { BusinessId, UserId } from "../tenancy/types";
import { AUTO_ACCEPT_AUDIT } from "../worker/auto-accept";
import { requireAccess } from "./access";
import { loadInbox } from "./inbox";
import type { ExperienceDependencies } from "./runtime";
import { paperReadings, type UnreadPaper } from "./unread-papers";

/** What waits for the owner, counted as the rows of «Por revisar» show it. */
export interface PendingTotals {
  /** Papers that could not be read and have no invoice yet. */
  unread: number;
  invoices: number;
  lines: number;
  alerts: number;
  total: number;
}

/** One row of «Fechas y avisos»: a single notice, or several of the same kind that are all late. */
export interface PendingAlert {
  id: string;
  item: InboxItem;
  /** More than 1 when the row stands for several notices of the same kind. */
  count: number;
  /** The obligation behind a deadline, so the screen can name it in words. */
  deadline: { kind: string; periodKey: string } | null;
  overdue: boolean;
  href: string;
}

export interface Pending {
  totals: PendingTotals;
  alerts: PendingAlert[];
  unreadPapers: UnreadPaper[];
  /** Whether the viewer can fill in, read again or set aside a paper. */
  canEdit: boolean;
  /** Papers being read, or waiting their turn: told, not counted. */
  reading: number;
  /** Sources that did not answer: with any, the totals may be short and the screen must say so. */
  unavailableSources: number;
}

/** What the app entered by itself since the first of the month. */
export interface AutomaticWork {
  papers: number;
  lines: number;
}

type PendingDependencies = Pick<ExperienceDependencies, "tenancy" | "bank" | "inboxSources" | "today" | "documents" | "invoices" | "jobs">;

const INVOICE_KIND = "purchase_document_to_confirm";
const BANK_LINES_KIND = "bank_lines_to_code";
/** A date further away than this is not work yet: it is in Impuestos › Fechas. */
const SOON_DAYS = 14;
const WHOLE_HISTORY = { from: "0000-01-01", to: "9999-12-31" };

const addDays = (date: string, days: number) => new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

function deadlineOf(item: InboxItem): PendingAlert["deadline"] {
  if (item.kind !== "deadline") return null;
  const [, kind, ...period] = item.id.split(":");
  return kind ? { kind, periodKey: period.join(":") } : null;
}

/** The obligation a notice of another area is about: the plain deadline with the same date says nothing new beside it. */
const COVERS: Record<string, string> = { gst_return: "gst_return", gst_interim_payment: "gst_interim_payment", payroll_run_due: "employer_return" };

/** Where several late notices of one kind are dealt with together. */
const GROUP_PAGE: Record<string, string> = { gst_return: "/gst", employer_return: "/filings", sales_invoice_overdue: "/sales" };

/** The notices that need something now, late ones first, with the ones that repeat joined in one row. */
export function pendingAlerts(items: readonly InboxItem[], businessId: string, today: string): PendingAlert[] {
  const limit = addDays(today, SOON_DAYS);
  const covered = new Set(items.flatMap((item) => (COVERS[item.kind] && item.dueDate ? [`${COVERS[item.kind]}:${item.dueDate}`] : [])));
  const groups = new Map<string, PendingAlert>();
  for (const item of items) {
    if (item.kind === INVOICE_KIND || item.kind === BANK_LINES_KIND) continue;
    if (item.dueDate !== null && item.dueDate > limit) continue;
    const deadline = deadlineOf(item);
    if (deadline && covered.has(`${deadline.kind}:${item.dueDate}`)) continue;
    const overdue = item.dueDate !== null && item.dueDate < today;
    const repeats = overdue ? deadline?.kind ?? (GROUP_PAGE[item.kind] ? item.kind : null) : null;
    const key = repeats ?? item.id;
    const group = groups.get(key);
    if (!group) groups.set(key, { id: item.id, item, count: 1, deadline, overdue, href: item.href });
    else {
      group.count += 1;
      group.id = `group:${key}`;
      group.href = GROUP_PAGE[key] ? `/business/${businessId}${GROUP_PAGE[key]}` : group.href;
      // The row carries the date that has waited longest.
      if (item.dueDate! < group.item.dueDate!) group.item = item;
    }
  }
  // The items come in the inbox's order; late rows only move ahead of the rest.
  return [...groups.values()].sort((left, right) => Number(right.overdue) - Number(left.overdue));
}

/** Everything «Por revisar» holds: the totals and the rows of notices. */
export async function loadPending(businessId: BusinessId, actorId: UserId, deps: PendingDependencies): Promise<Pending> {
  const membership = await requireAccess(businessId, actorId, deps.tenancy, "read_finance");
  const [inbox, waiting, papers] = await Promise.all([
    loadInbox(businessId, actorId, { sources: deps.inboxSources }),
    linesToCode(deps.bank, businessId, WHOLE_HISTORY).then((lines) => lines.length, () => null),
    paperReadings(businessId, deps).catch(() => null),
  ]);
  const invoices = inbox.items.filter((item) => item.kind === INVOICE_KIND).length;
  const lines = waiting ?? 0;
  const alerts = pendingAlerts(inbox.items, businessId, deps.today());
  const unreadPapers = papers?.unread ?? [];
  const unread = unreadPapers.length;
  return {
    totals: { unread, invoices, lines, alerts: alerts.length, total: unread + invoices + lines + alerts.length },
    alerts,
    unreadPapers,
    canEdit: can(membership.role, "edit_finance"),
    reading: papers?.reading ?? 0,
    unavailableSources: inbox.unavailableSources + (waiting === null && inbox.unavailableSources === 0 ? 1 : 0) + (papers === null ? 1 : 0),
  };
}

/** The number beside «Por revisar» in the menu, and what it is made of. */
export async function pendingTotals(businessId: BusinessId, actorId: UserId, dependencies?: PendingDependencies): Promise<PendingTotals> {
  const deps = dependencies ?? await (await import("./runtime")).runtimeExperienceDependencies();
  return (await loadPending(businessId, actorId, deps)).totals;
}

const PAPER_EVENTS: ReadonlySet<string> = new Set(["invoice_approved", "statement_reading_confirmed"]);
// One for them all: making it costs more than using it, and it is used once for each line.
const jerseyMonths = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/London", year: "numeric", month: "2-digit" });
const jerseyMonth = (iso: string) => jerseyMonths.format(new Date(iso)).slice(0, 7);

/** Papers the reader entered and bank lines the reader or a saved rule filed this month. A line sent back does not count. */
export async function automaticThisMonth(businessId: BusinessId, deps: PendingDependencies): Promise<AutomaticWork> {
  const month = deps.today().slice(0, 7);
  const [events, filed, movements] = await Promise.all([
    deps.tenancy.listAuditEvents(businessId),
    readerFiled(deps.tenancy, businessId),
    movementsInRange(deps.bank, businessId, WHOLE_HISTORY),
  ]);
  // One whose approval was undone, or taken back to correct, counts as a line sent back.
  const undone = new Set(events.filter((event) => event.type === "invoice_approval_undone" || event.type === "invoice_reopened").map((event) => event.entityId));
  const papers = new Set(events
    .filter((event) => PAPER_EVENTS.has(event.type) && event.metadata?.by === AUTO_ACCEPT_AUDIT.by && !undone.has(event.entityId) && jerseyMonth(event.createdAt) === month)
    .map((event) => event.entityId));
  const lines = movements.filter((movement) => {
    if (movement.origin !== "statement" || movement.deletedAt !== null || movement.headingId === null) return false;
    if (movement.codedByRuleId) return jerseyMonth(movement.createdAt) === month;
    const by = filed.get(movement.id);
    return by !== undefined && jerseyMonth(by.at) === month && standsAsReaderLeft(movement, by);
  });
  return { papers: papers.size, lines: lines.length };
}
