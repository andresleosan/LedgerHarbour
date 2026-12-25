import { groupedBy } from "../../db/read-once";
import type { BusinessId } from "../tenancy/types";
import type { Movement } from "../accounting/money-repository";
import { formatPence } from "../accounting/money";
import { resolveDefaultHeadingRepository } from "../accounting/heading-service";
import { liveAllocations } from "./allocations";
import { BANK_ERROR_CODES, BankError, daysBetween, movementsInRange, penceOf, resolveBankData, type BankDependencies } from "./context";
import type { OpenItem, OpenItemSource } from "../registry/contract";
import { defaultOnboardingRepository } from "../tenancy/business-service";
import { goesFor, isInvoice, isPayroll, namesContact, payrollFits, payrollOfHeading } from "./open-item-doubt";
import { onlyReaderDecided, type OnlyReaderDecided } from "./reader-filed";
import { STATEMENT_DEFAULT_NARRATIVE } from "../accounting/statement-import-service";

/** How far an item's date may sit from the line: up to this many days before it, or after it. Open items are matched on amount, name and these dates. */
export const MATCH_DAYS_BEFORE = 90;
export const MATCH_DAYS_AFTER = 7;

/** How many unpaid invoices of somebody a line names are offered for it, the nearest in time; the rest are in the whole list. */
const NAMED_SHOWN = 2;

/** The confidence of wages of another amount than the pay run's: above a rule, which would add the same cost again. */
const LIKELY_PAY = 0.86;

export interface Suggestion {
  type: "match" | "rule" | "category";
  reason: string;
  /** 0 to 1. A match with several equal candidates is lower, and none is ever applied without the owner. */
  confidence: number;
  headingId?: string;
  ruleId?: string;
  source?: string;
  itemId?: string;
}

/**
 * Whether a description carries an invoice's number: whole, written with or without its dashes and spaces. A short one, or a
 * few digits alone, is in the description of anybody.
 */
function carriesReference(text: string, reference: string | null): boolean {
  const own = [...(reference ?? "").toLowerCase()].filter((letter) => /[a-z0-9]/.test(letter));
  if (own.length < 4 || !own.some((letter) => /\d/.test(letter)) || (own.length < 5 && own.every((letter) => /\d/.test(letter)))) return false;
  return new RegExp(`(^|[^a-z0-9])${own.join("[^a-z0-9]*")}($|[^a-z0-9])`).test(text);
}

/**
 * The open items a line may pay: its exact amount, near dates, and the contact's name or the invoice's number in the
 * description. When several fit and the description carries the number of just one, it is that one.
 */
export function itemsPaidBy<Item extends OpenItem>(movement: Pick<Movement, "amount" | "movementDate" | "narrative">, items: readonly Item[]): Item[] {
  const pence = penceOf(movement);
  const text = normalise(movement.narrative);
  const fit = items.filter((item) => {
    const name = item.contactName === null ? "" : normalise(item.contactName);
    const offset = daysBetween(item.date, movement.movementDate);
    return item.outstandingPence === pence && offset >= -MATCH_DAYS_AFTER && offset <= MATCH_DAYS_BEFORE && ((name !== "" && text.includes(name)) || carriesReference(text, item.reference));
  });
  const numbered = fit.length > 1 ? fit.filter((item) => carriesReference(text, item.reference)) : [];
  return numbered.length === 1 ? numbered : fit;
}

const normalise = (text: string) => text.trim().replace(/\s+/g, " ").toLowerCase();

/** What was filed before, by the words of the line. A side of a transfer teaches nothing: its category only labels the transfer, it is not where the money went. */
export function historyByText(movements: readonly Movement[]): Map<string, Movement[]> {
  return groupedBy(movements.filter((other) => other.headingId !== null && other.transferGroupId === null), (other) => normalise(other.narrative));
}

async function sourcesOf(dependencies: BankDependencies): Promise<readonly OpenItemSource[]> {
  return dependencies.sources ? dependencies.sources() : (await import("../registry")).registry.openItemSources;
}

/**
 * What the app proposes for one line (AUT-3, AUT-4, AUT-6): an open item it probably pays, a rule that matches,
 * or the heading a person or a rule last used for the same description. Nothing here changes anything.
 * `byReaderOnly` spares a caller that asks about many lines from looking up each time which ones only the reader decided,
 * and `history` (`historyByText`) from going through every movement each time.
 */
export async function suggestForMovement(businessId: BusinessId, movementId: string, dependencies: BankDependencies & { byReaderOnly?: OnlyReaderDecided; history?: ReadonlyMap<string, Movement[]> } = {}): Promise<Suggestion[]> {
  const data = resolveBankData(dependencies);
  const movement = typeof movementId === "string" ? await data.money.findMovement(movementId, businessId) : null;
  if (!movement || movement.deletedAt !== null) throw new BankError(BANK_ERROR_CODES.MOVEMENT_NOT_FOUND);
  const pence = penceOf(movement);
  const text = normalise(movement.narrative);
  const found: Suggestion[] = [];
  // What is matched already is not looked for again: an item has to be for the rest.
  const matched = (await liveAllocations(data.money, businessId, await data.bank.listAllocationsForMovement(businessId, movement.id))).reduce((total, part) => total + Math.abs(part.amountPence), 0);
  const left = Math.sign(pence) * Math.max(0, Math.abs(pence) - matched);

  const open: Array<OpenItem & { from: string }> = [];
  let candidates: typeof open = [];
  if (left !== 0 && (movement.kind ?? "ordinary") === "ordinary") {
    for (const source of await sourcesOf(dependencies)) open.push(...(await source.list(businessId)).map((item) => ({ ...item, from: source.source })));
    candidates = itemsPaidBy({ ...movement, amount: formatPence(left) }, open);
    for (const { from: source, ...item } of candidates) {
      const alone = candidates.length === 1;
      found.push({
        type: "match",
        reason: `${alone ? "Looks like" : "Could be"} the payment of ${item.reference ?? "an unpaid item"} from ${item.contactName} for £${formatPence(Math.abs(left))}${alone ? "" : "; more than one item fits"}`,
        confidence: alone ? 0.9 : 0.5,
        source,
        itemId: item.id,
      });
    }
    // Paid in parts, or several at once, no amount tells. It may be another purchase of theirs too: offered, never proposed.
    const named = candidates.length > 0 ? [] : open.filter((item) => isInvoice(item.source) && goesFor(item, left) && namesContact(movement.narrative, item.contactName))
      .sort((one, other) => Math.abs(daysBetween(one.date, movement.movementDate)) - Math.abs(daysBetween(other.date, movement.movementDate))).slice(0, NAMED_SHOWN);
    for (const item of named) {
      found.push({
        type: "match",
        reason: `Could be a payment of ${item.reference ?? "an unpaid item"} from ${item.contactName}, with £${formatPence(Math.abs(item.outstandingPence))} left to pay`,
        confidence: 0.5,
        source: item.from,
        itemId: item.id,
      });
    }
  }

  /** The category a rule or the last line of the same name would give it. */
  let known: string | null = null;
  if (movement.headingId === null && (movement.kind ?? "ordinary") === "ordinary") {
    const heading = async (id: string) => (await (dependencies.headings ?? resolveDefaultHeadingRepository()).findById(id, businessId));
    const usable = async (id: string) => {
      const found = await heading(id);
      return found?.isActive === true && found.blockedReason === null ? found : null;
    };
    let ruleHeading: string | null = null;
    for (const rule of await data.bank.listRules(businessId)) {
      if (!rule.isActive || rule.headingId === null || !text.includes(normalise(rule.descriptionContains))) continue;
      if ((rule.direction === "in" && pence <= 0) || (rule.direction === "out" && pence >= 0)) continue;
      if (rule.moneyAccountId !== null && rule.moneyAccountId !== movement.moneyAccountId) continue;
      const target = await usable(rule.headingId);
      if (!target) continue;
      ruleHeading ??= target.id;
      found.push({ type: "rule", reason: `Your rule "${rule.descriptionContains}" codes this as ${target.displayName}`, confidence: 0.85, headingId: target.id, ruleId: rule.id });
    }
    known = ruleHeading;

    if (text !== normalise(STATEMENT_DEFAULT_NARRATIVE)) {
      const history = dependencies.history ?? historyByText(await movementsInRange(data, businessId, { from: "0000-01-01", to: "9999-12-31" }));
      const same = (history.get(text) ?? []).filter((other) => other.id !== movement.id)
        .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt));
      // LH-082: what the reader filed by itself teaches nothing either, until a person files it.
      const byReader = same.length === 0 ? null : dependencies.byReaderOnly ?? await onlyReaderDecided(dependencies.tenancyRepository ?? defaultOnboardingRepository, businessId);
      const earlier = same.find((other) => !byReader?.(other));
      const target = earlier?.headingId ? await usable(earlier.headingId) : null;
      if (target && target.id !== ruleHeading) found.push({ type: "category", reason: `The last line called "${movement.narrative}" was coded as ${target.displayName}`, confidence: 0.6, headingId: target.id });
      known ??= target?.id ?? null;
    }
  }

  // The pay of a run in the books, which names nobody. The words and the category are of the whole line, not of what is left of it.
  const filedAs = matched === 0 && open.some((item) => isPayroll(item.source)) ? await payrollOfHeading(businessId, known, dependencies.chart) : null;
  const fits = payrollFits({ ...movement, amount: formatPence(left), narrative: matched === 0 ? movement.narrative : "" }, open, filedAs).filter(({ item }) => !candidates.includes(item));
  for (const [index, { item, exact, kind }] of fits.slice(0, 2).entries()) {
    const likely = index === 0 && candidates.length === 0 && (kind || filedAs !== "other");
    found.push({
      type: "match",
      reason: `${likely && exact ? "Looks like" : "Could be"} the payment of ${item.reference} for £${formatPence(Math.min(Math.abs(left), Math.abs(item.outstandingPence)))}`,
      confidence: !likely ? 0.5 : exact ? 0.9 : LIKELY_PAY,
      source: item.from,
      itemId: item.id,
    });
  }
  return found.sort((left, right) => right.confidence - left.confidence);
}
