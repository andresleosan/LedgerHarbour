import type { messages } from "@/i18n/config";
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

/** The lines a «Confirmar las N» takes, summed by where they go. */
export function togetherSummary(groups: readonly LineGroup[], copy: ReviewCopy): { rows: { label: string; count: number; pence: number }[]; unsure: number } {
  const rows = new Map<string, { label: string; count: number; pence: number }>();
  let unsure = 0;
  for (const { lines, proposal } of groups) {
    if (!proposal) continue;
    const label = choiceText(proposal.choice, proposal.label, copy);
    const row = rows.get(label) ?? { label, count: 0, pence: 0 };
    row.count += lines.length;
    row.pence += lines.reduce((sum, line) => sum + signedPence(line), 0);
    rows.set(label, row);
    if (!proposal.sure) unsure += lines.length;
  }
  return { rows: [...rows.values()].sort((left, right) => right.count - left.count || left.label.localeCompare(right.label)), unsure };
}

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
  heading: string;
  /** A transfer by hand: the other account, and the category both sides take when the app knows none yet. */
  account: string;
  transferHeading: string;
  error: string | null;
  /** The error is the reader's delay, so asking again may help. */
  late?: boolean;
}
export const blankState = (): LineState => ({ text: "", proposal: null, interest: "", heading: "", account: "", transferHeading: "", error: null });
