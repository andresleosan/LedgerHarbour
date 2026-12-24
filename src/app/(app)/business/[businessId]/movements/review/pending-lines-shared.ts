import type { messages } from "@/i18n/config";
import type { AccountHeading, HeadingGroup } from "@/modules/accounting/heading-service";
import type { LineProposalView, ReviewChoice, ReviewProposal, ReviewQueue } from "@/modules/bank/review";
import type { StatementQuestion } from "@/modules/experience/questions";

export type ReviewCopy = (typeof messages)["en"]["review"];

/** One row: a line, or several that say the same and are answered the same. */
export interface LineGroup {
  /** The first line's id. */
  id: string;
  lines: StatementQuestion[];
  proposal: LineProposalView | null;
}

/** The lines in order, those alike gathered at the first one's place unless the owner asked to see them one by one. */
export function groupLines(queue: Pick<ReviewQueue, "lines" | "proposals" | "alike">, apart: ReadonlySet<string>): LineGroup[] {
  const groups = new Map<string, LineGroup>();
  for (const line of queue.lines) {
    const alike = queue.alike?.[line.movementId];
    const key = alike === undefined || apart.has(alike) ? line.movementId : alike;
    const group = groups.get(key);
    if (group) group.lines.push(line);
    else groups.set(key, { id: line.movementId, lines: [line], proposal: queue.proposals?.[line.movementId] ?? null });
  }
  return [...groups.values()];
}

export const signedPence = (line: Pick<StatementQuestion, "direction" | "amountPence">) => (line.direction === "out" ? -line.amountPence : line.amountPence);

/** What the line would be, in words: the category by its name, anything else by its kind. */
export function choiceText(choice: ReviewChoice, label: string, copy: ReviewCopy): string {
  if (choice.kind === "category") return label;
  return label ? `${copy.kinds[choice.kind]}: ${label}` : copy.kinds[choice.kind];
}

/** Whether a tap is not enough: a transfer whose category nobody knows yet. */
export const needsMore = (choice: ReviewChoice): boolean => choice.kind === "transfer" && choice.headingId === null;

/** Only these may be answered for several lines at once. */
export const forMany = (choice: ReviewChoice): boolean => choice.kind === "category" || choice.kind === "owner_in" || choice.kind === "owner_out";

/** What a tap filed and the API can really take back, with its own audit entry: a category, money of the owner's, GST or a loan received. */
export const undoable = (choice: ReviewChoice): boolean => choice.kind === "category" || choice.kind === "owner_in" || choice.kind === "owner_out" || choice.kind === "gst" || choice.kind === "loan_in";

/** A line filed on this visit, still shown where it was: `before` is the row that came after it. */
export interface FiledGroup { group: LineGroup; before: string | null; place: string; choice: ReviewChoice; movementIds: string[]; ruleId: string | null; rulesBefore: ReadonlySet<string> | null }

/** The waiting rows with the ones just filed at the place each had. */
export function withFiled(groups: readonly LineGroup[], filed: readonly FiledGroup[]): (LineGroup | FiledGroup)[] {
  const rows: (LineGroup | FiledGroup)[] = [...groups];
  const idOf = (row: LineGroup | FiledGroup) => ("group" in row ? row.group.id : row.id);
  // The latest first: the row that came after an older one may have been filed since.
  for (const item of [...filed].reverse()) {
    const at = rows.findIndex((row) => idOf(row) === item.before);
    rows.splice(at < 0 ? rows.length : at, 0, item);
  }
  return rows;
}

/** What «Confirmar N seguras» takes: the everyday answers something backs. The doubtful ones are confirmed one by one. */
export const sureTogether = (groups: readonly LineGroup[]): LineGroup[] => groups.filter(({ proposal }) => proposal !== null && proposal.together && proposal.sure);

/** Folds case and accents, so "cafe" finds "Café". */
const fold = (text: string) => text.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();
const OUT: readonly HeadingGroup[] = ["expenses", "cost_of_sales", "assets", "liabilities", "equity", "income"];
const IN: readonly HeadingGroup[] = ["income", "liabilities", "equity", "assets", "cost_of_sales", "expenses"];

/** The categories whose name or group has what was typed (all of them with nothing typed), the likely groups for money in or out first. */
export function matchingHeadings(headings: readonly AccountHeading[], text: string, direction: "in" | "out", groupLabels: Record<HeadingGroup, string>): AccountHeading[] {
  const wanted = fold(text.trim());
  const order = direction === "out" ? OUT : IN;
  return order.flatMap((group) => headings.filter((heading) => heading.group === group && (fold(heading.displayName).includes(wanted) || fold(groupLabels[group]).includes(wanted))));
}

/** Whether something that is not a category has what was typed, or belongs in the whole list. */
export const matchesText = (label: string, text: string): boolean => fold(label).includes(fold(text.trim()));

export function reviewErrorText(code: string | undefined, copy: ReviewCopy): string {
  switch (code) {
    case "AI_LIMIT": return copy.errors.aiLimit;
    case "AI_TIMEOUT": return copy.errors.aiTimeout;
    case "AI_TOO_MANY_OPTIONS": return copy.errors.aiTooManyOptions;
    case "AI_UNAVAILABLE": case "AI_OFF": return copy.errors.aiUnavailable;
    case "INVALID_TEXT": return copy.errors.text;
    case "INVALID_RULE": return copy.errors.ruleText;
    case "LINE_NOT_WAITING": case "MOVEMENT_NOT_FOUND": return copy.errors.notWaiting;
    case "PERIOD_LOCKED": case "FINANCIAL_YEAR_CLOSED": return copy.errors.locked;
    case "SPLIT_MISMATCH": return copy.errors.loanSplit;
    case "TRANSFER_NO_MATCH": return copy.errors.transferNoMatch;
    case "TRANSFER_UNDO_COVERED": return copy.errors.transferUndoCovered;
    case "INVALID_CHOICE": case "HEADING_NOT_FOUND": case "HEADING_NOT_USABLE": case "LOAN_NOT_FOUND": return copy.errors.goneChoice;
    default: return copy.errors.generic;
  }
}

/** A proposal asked for with the owner's words. */
export interface LineState {
  text: string;
  proposal: ReviewProposal | null;
  interest: string;
  /** A transfer by hand: the other account, and the category both sides take when the app knows none yet. */
  account: string;
  transferHeading: string;
  error: string | null;
  /** The error is the reader's delay, so asking again may help. */
  late?: boolean;
}
export const blankState = (): LineState => ({ text: "", proposal: null, interest: "", account: "", transferHeading: "", error: null });
