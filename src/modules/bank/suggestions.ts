import { groupedBy } from "../../db/read-once";
import type { BusinessId } from "../tenancy/types";
import type { Movement } from "../accounting/money-repository";
import { formatPence } from "../accounting/money";
import { resolveDefaultHeadingRepository } from "../accounting/heading-service";
import { liveAllocations } from "./allocations";
import { BANK_ERROR_CODES, BankError, daysBetween, movementsInRange, penceOf, resolveBankData, type BankDependencies } from "./context";
import type { OpenItem, OpenItemSource } from "../registry/contract";
import { defaultOnboardingRepository } from "../tenancy/business-service";
import { onlyReaderDecided, type OnlyReaderDecided } from "./reader-filed";
import { STATEMENT_DEFAULT_NARRATIVE } from "../accounting/statement-import-service";

/** How far an item's date may sit from the line: up to this many days before it, or after it. Open items are matched on amount, name and these dates. */
export const MATCH_DAYS_BEFORE = 90;
export const MATCH_DAYS_AFTER = 7;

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

  if (left !== 0 && (movement.kind ?? "ordinary") === "ordinary") {
    const open: Array<OpenItem & { from: string }> = [];
    for (const source of await sourcesOf(dependencies)) open.push(...(await source.list(businessId)).map((item) => ({ ...item, from: source.source })));
    const candidates = itemsPaidBy({ ...movement, amount: formatPence(left) }, open);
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
  }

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

    if (text !== normalise(STATEMENT_DEFAULT_NARRATIVE)) {
      const history = dependencies.history ?? historyByText(await movementsInRange(data, businessId, { from: "0000-01-01", to: "9999-12-31" }));
      const same = (history.get(text) ?? []).filter((other) => other.id !== movement.id)
        .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt));
      // LH-082: what the reader filed by itself teaches nothing either, until a person files it.
      const byReader = same.length === 0 ? null : dependencies.byReaderOnly ?? await onlyReaderDecided(dependencies.tenancyRepository ?? defaultOnboardingRepository, businessId);
      const earlier = same.find((other) => !byReader?.(other));
      const target = earlier?.headingId ? await usable(earlier.headingId) : null;
      if (target && target.id !== ruleHeading) found.push({ type: "category", reason: `The last line called "${movement.narrative}" was coded as ${target.displayName}`, confidence: 0.6, headingId: target.id });
    }
  }
  return found.sort((left, right) => right.confidence - left.confidence);
}
