import type { messages, SupportedLocale } from "@/i18n/config";
import { everydayOrder, foldText, headingMatches } from "@/modules/accounting/heading-search";
import type { AccountHeading, HeadingGroup } from "@/modules/accounting/heading-service";
import type { LineProposalView, OwedItem, ReviewChoice, ReviewProposal, ReviewQueue } from "@/modules/bank/review";
import type { StatementQuestion } from "@/modules/experience/questions";
import { formatMoney, formatMonth } from "@/ui/format";

import { fill } from "../movements-shared";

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

/** Whether it is something a pay run is owed: the staff, the tax or the contributions. */
export const paysStaff = (source: string, copy: Pick<ReviewCopy, "payroll">): source is keyof ReviewCopy["payroll"] => source in copy.payroll;

/** What the line would be, in words: the category by its name, what a pay run is owed by its month, anything else by its kind. */
export function choiceText(choice: ReviewChoice, label: string, copy: ReviewCopy, locale: SupportedLocale): string {
  if (choice.kind === "category") return label;
  if (choice.kind === "invoice" && paysStaff(choice.source, copy) && label) return fill(copy.payroll[choice.source], { month: formatMonth(label, locale) });
  return label ? `${copy.kinds[choice.kind]}: ${label}` : copy.kinds[choice.kind];
}

/** Whether a tap is not enough: a transfer whose category nobody knows yet. */
export const needsMore = (choice: ReviewChoice): boolean => choice.kind === "transfer" && choice.headingId === null;

/** Only these may be answered for several lines at once. */
export const forMany = (choice: ReviewChoice): boolean => choice.kind === "category" || choice.kind === "owner_in" || choice.kind === "owner_out";

/** What a tap filed and the API can really take back, with its own audit entry: all but the instalment of a loan and a transfer, which has its own way back. */
export const undoable = (choice: ReviewChoice): boolean => choice.kind !== "loan" && choice.kind !== "transfer";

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

const OUT: readonly HeadingGroup[] = ["cost_of_sales", "expenses", "assets", "liabilities", "equity", "income"];
const IN: readonly HeadingGroup[] = ["income", "liabilities", "equity", "assets", "cost_of_sales", "expenses"];

/** The categories whose name, group or everyday words have what was typed (all of them with nothing typed), the likely groups for money in or out first. */
export function matchingHeadings(headings: readonly AccountHeading[], text: string, direction: "in" | "out", groupLabels: Record<HeadingGroup, string>): AccountHeading[] {
  const usual = everydayOrder(headings);
  const order = direction === "out" ? OUT : IN;
  return order.flatMap((group) => usual.filter((heading) => heading.group === group && headingMatches(heading, text, groupLabels[group])));
}

const SALES_INVOICE = "sales_invoice";

/** How many invoices and payments of pay runs the list offers before something is typed: the ones nearest the line's day. */
const OWED_SHOWN = 6;
const day = (date: string) => Date.parse(date) / 86_400_000;

export interface PanelOption { key: string; label: string; choice: ReviewChoice }

/** An unpaid invoice or what a pay run is owed as something to tap: what it is, and what is left of it. */
export function owedOption({ source, itemId, label, leftPence }: OwedItem, copy: ReviewCopy, locale: SupportedLocale): PanelOption {
  const choice: ReviewChoice = { kind: "invoice", source, itemId };
  return { key: `${source}:${itemId}`, label: `${choiceText(choice, label, copy, locale)} · ${fill(copy.left, { amount: formatMoney(Math.abs(leftPence)) })}`, choice };
}

/** What the line may pay, or collect, that has what was typed: the nearest in time first. */
export function owedOptions(owed: readonly OwedItem[], line: Pick<StatementQuestion, "direction" | "date">, text: string, copy: ReviewCopy, locale: SupportedLocale): PanelOption[] {
  const found = owed.filter((item) => (item.leftPence < 0) === (line.direction === "out"))
    .sort((left, right) => Math.abs(day(left.date) - day(line.date)) - Math.abs(day(right.date) - day(line.date)))
    .map((item) => ({ option: owedOption(item, copy, locale), words: paysStaff(item.source, copy) ? copy.payrollWords[item.source] : "" }))
    .filter(({ option, words }) => matchesText(`${option.label} ${words}`, text));
  return (text.trim() ? found : found.slice(0, OWED_SHOWN)).map(({ option }) => option);
}

/** What a pay run is owed that one of the lines is, to the penny, or its month's tax and contributions together: filed under a category its cost would be in the books twice. Nobody pays it before its month begins. */
export function payAtRisk(owed: readonly OwedItem[], lines: readonly Pick<StatementQuestion, "direction" | "amountPence" | "date">[], copy: Pick<ReviewCopy, "payroll">): OwedItem[] {
  const pay = owed.filter((item) => paysStaff(item.source, copy));
  const both = pay.filter((item) => item.source === "itis_payment").flatMap((tax) => pay.filter((item) => item.source === "contributions_payment" && item.label === tax.label).map((item) => [tax, item]));
  return [...pay.map((item) => [item]), ...both].find((items) => lines.some((line) => signedPence(line) === items.reduce((sum, item) => sum + item.leftPence, 0) && line.date >= `${items[0].label}-01`)) ?? [];
}

/** The unpaid sales invoice one of the lines collects to the penny: filed under a category the sale would be in the books twice. */
export function saleAtRisk(owed: readonly OwedItem[], lines: readonly Pick<StatementQuestion, "direction" | "amountPence">[]): OwedItem | undefined {
  return owed.find((item) => item.source === SALES_INVOICE && lines.some((line) => line.direction === "in" && signedPence(line) === item.leftPence));
}

/** How many answers a closed row offers beside it on a wide screen. */
const ROW_ANSWERS = 3;

/** The categories to file a row under without opening it: none when an invoice may be behind it, which has to be looked at first. */
export function rowAnswers(group: Pick<LineGroup, "lines">, owed: readonly OwedItem[]): { headingId: string; label: string }[] {
  const [{ answers }] = group.lines;
  if (saleAtRisk(owed, group.lines)) return [];
  const headings = answers.flatMap((answer) => (answer.kind === "heading" ? [{ headingId: answer.headingId, label: answer.label }] : []));
  return headings.length < answers.length ? [] : headings.slice(0, ROW_ANSWERS);
}

/** Whether something that is not a category has what was typed, or belongs in the whole list. */
export const matchesText = (label: string, text: string): boolean => foldText(label).includes(foldText(text.trim()));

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
