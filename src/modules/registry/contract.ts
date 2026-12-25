import type { AccountKey } from "../ledger/contract";
import type { ProfileAt } from "../profile/contract";
import type { OnboardingRepository } from "../tenancy/business-service";
import type { BusinessId, UserId } from "../tenancy/types";

export type DomainEvent =
  | { kind: "invoice_approved" | "invoice_payment_changed" | "invoice_voided" | "invoice_approval_undone"; businessId: BusinessId; invoiceId: string }
  | { kind: "movement_saved" | "movement_deleted"; businessId: BusinessId; movementId: string }
  | { kind: "movement_allocated"; businessId: BusinessId; movementId: string }
  | { kind: "statement_imported"; businessId: BusinessId; accountId: string; statementPeriodId: string }
  /** What a money account began with was said or changed. */
  | { kind: "opening_balance_set"; businessId: BusinessId; accountId: string }
  // LH-081: a transfer was undone and none of its legs may still carry its group, so the ledger is told the group itself.
  | { kind: "transfer_unlinked"; businessId: BusinessId; transferGroupId: string; financialYearId: string };

export type EventHandler = (event: DomainEvent, actorId: UserId) => Promise<void>;

/** Money in is positive outstanding, money out is negative. */
export interface OpenItem {
  source: string;
  id: string;
  account: AccountKey;
  contactName: string | null;
  /** The contact the item belongs to; the ageing and the creditors/debtors lines read it. */
  contactId?: string | null;
  date: string;
  reference: string | null;
  outstandingPence: number; // + expects money in, - money out
  /** What each of its payments may be on its own, above zero: what every person of a pay run takes home. Staff data: it leaves the server in no answer. */
  partsPence?: readonly number[];
  /** What it says it owes is in another currency: only its payment, said on the invoice, tells how much in pounds. */
  abroad?: true;
}
export interface OpenItemSource {
  source: string;
  list(businessId: BusinessId): Promise<OpenItem[]>;
  /** What was open at the end of a past day, with what has been settled since. Without it, the caller adds later payments to what is open now. */
  listAt?(businessId: BusinessId, date: string): Promise<OpenItem[]>;
  /** Called by the bank after an allocation changes. */
  settled(businessId: BusinessId, itemId: string, allocatedPence: number, date: string): Promise<void>;
}
export interface Allocation {
  id: string;
  movementId: string;
  source: string;
  itemId: string;
  account: AccountKey;
  /** The contact of the item at the time of the allocation. */
  contactId?: string | null;
  amountPence: number;
  date: string;
}
export interface AllocationReader {
  forItem(businessId: BusinessId, source: string, itemId: string): Promise<Allocation[]>;
  forMovement(businessId: BusinessId, movementId: string): Promise<Allocation[]>;
}
export interface AllocationWriter {
  /** Stores the parts, calls each source's `settled()`, emits `movement_allocated`. */
  allocate(
    businessId: BusinessId,
    movementId: string,
    parts: Array<{ source: string; itemId: string; amountPence: number }>,
    actorId: UserId,
  ): Promise<Allocation[]>;
}

/** A year or a GST period. */
/** The lines of the accountant's workbook have to be linked to a category, or the books brought up to date after linking them. */
export type CheckFix = "link_headings" | "books_behind" | "mark_reviewed" | "add_balances";

export interface CloseCheck {
  key: string;
  run(
    businessId: BusinessId,
    range: { from: string; to: string },
  ): Promise<{ status: "done" | "open" | "not_applicable"; detail: string; /** The same sentence in Spanish. */ es: string; /** What solves it, when it is not what the key says. */ fix?: CheckFix; /** How many things there are to solve that way. */ count?: number }>;
}
export interface InboxItem {
  id: string;
  kind: string;
  title: string;
  why: string;
  ifSkipped: string;
  /** The same three sentences in Spanish. Dates stay as 2026-12-31 in both: the screen writes them for its reader. */
  es: { title: string; why: string; ifSkipped: string };
  href: string;
  urgency: 1 | 2 | 3;
  dueDate: string | null;
}
export interface InboxSource {
  list(businessId: BusinessId, actorId: UserId): Promise<InboxItem[]>;
}
export interface NavItem {
  key: string;
  /** Path after `/business/<id>`, for example `/calendar`. */
  href: string;
  /** A dotted key into the messages, for example `profile.nav.calendar`; both locales must define it. */
  labelKey: string;
  /** A known shell icon name, or SVG path data (the `d` of a 24 by 24 icon). */
  icon: string;
  order: number;
  visible(profile: ProfileAt): boolean;
}

export interface Registration {
  eventHandlers: EventHandler[];
  openItemSources: OpenItemSource[];
  closeChecks: CloseCheck[];
  inboxSources: InboxSource[];
  navItems: NavItem[];
}

export function emptyRegistration(): Registration {
  return { eventHandlers: [], openItemSources: [], closeChecks: [], inboxSources: [], navItems: [] };
}

let handlerOverride: EventHandler[] | null = null;

/** Replaces the composed handlers (tests); `null` restores the registry. */
export function overrideEventHandlers(handlers: EventHandler[] | null): void {
  handlerOverride = handlers;
}

async function composedHandlers(): Promise<EventHandler[]> {
  if (handlerOverride) return handlerOverride;
  // Loaded lazily: the registry imports every module's registration, and those import services that call emit().
  const { registry } = await import("./index");
  return registry.eventHandlers;
}

/**
 * Awaits every handler in registration order, after the caller's save. A handler that throws
 * does not undo the save: a `domain_event_failed` audit event is stored and the next handler runs.
 * `deps.tenancy` is the repository that stores that audit event; the default is the runtime one.
 */
export async function emit(
  event: DomainEvent,
  actorId: UserId,
  deps: { tenancy?: OnboardingRepository } = {},
): Promise<void> {
  for (const handler of await composedHandlers()) {
    try {
      await handler(event, actorId);
    } catch (error) {
      await recordFailure(event, actorId, error, deps.tenancy);
    }
  }
}

async function recordFailure(event: DomainEvent, actorId: UserId, error: unknown, tenancy: OnboardingRepository | undefined): Promise<void> {
  try {
    const repository = tenancy ?? (await import("../persistence/repository-factory")).getPersistenceContext().tenancyRepository;
    await repository.appendAuditEvent({
      businessId: event.businessId,
      actorId,
      type: "domain_event_failed",
      entityId: entityOf(event),
      metadata: { event: event.kind, message: error instanceof Error ? error.message.slice(0, 200) : "unknown" },
    });
  } catch {
    // The save already happened; a failed audit write must not turn it into an error.
  }
}

function entityOf(event: DomainEvent): string {
  switch (event.kind) {
    case "invoice_approved":
    case "invoice_payment_changed":
    case "invoice_voided":
    case "invoice_approval_undone":
      return event.invoiceId;
    case "movement_saved":
    case "movement_deleted":
    case "movement_allocated":
      return event.movementId;
    case "statement_imported":
      return event.statementPeriodId || event.accountId;
    case "opening_balance_set":
      return event.accountId;
    case "transfer_unlinked":
      return event.transferGroupId;
  }
}
