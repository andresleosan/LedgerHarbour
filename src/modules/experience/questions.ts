import { STATEMENT_DEFAULT_NARRATIVE } from "../accounting/statement-import-service";
import type { HeadingGroup, HeadingRepository } from "../accounting/heading-service";
import { leftToPlace, linesToCode } from "../bank/checks";
import { movementsInRange, penceOf, type BankData, type BankDependencies } from "../bank/context";
import { isInvoice, openItemLabel } from "../bank/open-item-doubt";
import { onlyReaderDecided } from "../bank/reader-filed";
import { historyByText, suggestForMovement } from "../bank/suggestions";
import type { OpenItem, OpenItemSource } from "../registry/contract";
import type { OnboardingRepository } from "../tenancy/business-service";
import type { BusinessId } from "../tenancy/types";

/** One thing the owner can answer with a tap: a category, or an unpaid item the line pays. */
export type QuestionAnswer =
  | { kind: "heading"; label: string; headingId: string }
  | { kind: "item"; label: string; source: string; itemId: string };

export interface StatementQuestion {
  movementId: string;
  /** The account the line is in; «Por revisar» leaves it out of the accounts a transfer can go to. */
  accountId: string;
  date: string;
  direction: "in" | "out";
  /** Always positive; what is still to place, when part of the line is matched already. */
  amountPence: number;
  /** The whole line, when part of it is matched already. */
  ofPence?: number;
  /** What the bank printed for the line; empty when it printed nothing. */
  narrative: string;
  answers: QuestionAnswer[];
  /** The answer the app's own records point to for this very line, and why; null when nothing does (the most used categories say nothing of it). */
  suggested?: { basis: "invoice" | "rule" | "history"; answer: QuestionAnswer; /** The line is of that kind, and of another amount. */ unsure?: boolean } | null;
  /** The line's version, to tell whether an answer kept for it is still about it. */
  updatedAt?: string;
}

export interface QuestionDependencies {
  data: BankData;
  /** LH-082: its audit tells which lines the reader filed by itself; those are not the owner's habits. */
  tenancy: OnboardingRepository;
  headings: HeadingRepository;
  /** Which categories are wages; see BankDependencies. */
  chart?: BankDependencies["chart"];
  sources(): Promise<readonly OpenItemSource[]> | readonly OpenItemSource[];
}

/** Whether it is an unpaid invoice. Among the answers and not the one proposed, it leaves the line for the owner to say: that, or another purchase. */
export const paysInvoice = (answer: QuestionAnswer): boolean => answer.kind === "item" && isInvoice(answer.source);

export const MAX_ANSWERS = 4;
const OUT_GROUPS: readonly HeadingGroup[] = ["expenses", "cost_of_sales"];
const IN_GROUPS: readonly HeadingGroup[] = ["income"];
const WHOLE_HISTORY = { from: "0000-01-01", to: "9999-12-31" };

/**
 * EXP-2: the statement lines still waiting for a category, each with the likeliest answers.
 * The answers come from the bank's own suggestions, then from the categories the owner used most; nothing is applied.
 */
export async function statementQuestions(businessId: BusinessId, deps: QuestionDependencies, limit: number): Promise<{ questions: StatementQuestion[]; total: number }> {
  const waiting = (await linesToCode(deps.data, businessId, WHOLE_HISTORY)).sort((left, right) => right.movementDate.localeCompare(left.movementDate) || left.id.localeCompare(right.id));
  const headings = new Map((await deps.headings.listByBusinessId(businessId)).map((heading) => [heading.id, heading]));
  // Each source is asked once for its open items, however many lines are described.
  const listed = new Map<string, Promise<OpenItem[]>>();
  const sources = (await deps.sources()).map((source): OpenItemSource => ({
    source: source.source,
    list: (id) => { if (!listed.has(source.source)) listed.set(source.source, source.list(id)); return listed.get(source.source)!; },
    settled: (...change) => source.settled(...change),
  }));
  const itemsBySource = new Map<string, OpenItem[]>();
  const itemOf = async (source: string, itemId: string): Promise<OpenItem | undefined> => {
    if (!itemsBySource.has(source)) itemsBySource.set(source, (await sources.find((candidate) => candidate.source === source)?.list(businessId)) ?? []);
    return itemsBySource.get(source)!.find((item) => item.id === itemId);
  };

  const byReaderOnly = await onlyReaderDecided(deps.tenancy, businessId);
  const used = new Map<string, number>();
  const everything = await movementsInRange(deps.data, businessId, WHOLE_HISTORY);
  const history = historyByText(everything);
  for (const movement of everything) {
    if (movement.headingId !== null && !byReaderOnly(movement)) used.set(movement.headingId, (used.get(movement.headingId) ?? 0) + 1);
  }
  const mostUsed = [...used].sort((left, right) => right[1] - left[1] || left[0].localeCompare(right[0])).map(([id]) => headings.get(id)).filter((heading) => heading !== undefined);

  const questions: StatementQuestion[] = [];
  for (const movement of waiting.slice(0, limit)) {
    const pence = penceOf(movement);
    const left = await leftToPlace(deps.data, businessId, movement);
    const part = left < Math.abs(pence);
    const direction = pence < 0 ? "out" : "in";
    const answers: QuestionAnswer[] = [];
    const taken = new Set<string>();
    let suggested: NonNullable<StatementQuestion["suggested"]> | null = null;
    const addHeading = (headingId: string) => {
      const heading = headings.get(headingId);
      if (!heading || !heading.isActive || heading.blockedReason !== null || taken.has(headingId) || answers.length >= MAX_ANSWERS) return;
      taken.add(headingId);
      answers.push({ kind: "heading", label: heading.displayName, headingId });
    };
    const suggestions = await suggestForMovement(businessId, movement.id, { money: deps.data.money, bank: deps.data.bank, headings: deps.headings, chart: deps.chart, sources: () => sources, tenancyRepository: deps.tenancy, byReaderOnly, history });
    // What it may pay comes before the categories: filed under one of them, the same cost would count twice.
    for (const suggestion of [...suggestions.filter(({ type }) => type === "match"), ...suggestions.filter(({ type }) => type !== "match")]) {
      if (suggestion.type === "match" && suggestion.source && suggestion.itemId && answers.length < MAX_ANSWERS) {
        const item = await itemOf(suggestion.source, suggestion.itemId);
        const answer: QuestionAnswer = { kind: "item", source: suggestion.source, itemId: suggestion.itemId, label: item ? openItemLabel(item) : suggestion.reason };
        answers.push(answer);
        // Several items that fit equally point to none of them.
        if (suggestion.confidence > 0.5) suggested ??= { basis: "invoice", answer, ...(suggestion.confidence < 0.9 ? { unsure: true } : {}) };
      } else if (suggestion.headingId) {
        addHeading(suggestion.headingId);
        const answer = answers.find((candidate) => candidate.kind === "heading" && candidate.headingId === suggestion.headingId);
        // A line somebody sent back was often filed by that very rule: it is not proposed again.
        // The category of whole lines says nothing of what is left of this one.
        if (answer && !part && !(suggestion.type === "rule" && movement.updatedAt !== movement.createdAt)) suggested ??= { basis: suggestion.type === "rule" ? "rule" : "history", answer };
      }
    }
    if (suggested?.basis !== "invoice" && answers.some(paysInvoice)) suggested = null;
    const groups = direction === "out" ? OUT_GROUPS : IN_GROUPS;
    for (const heading of mostUsed) if (groups.includes(heading.group)) addHeading(heading.id);
    questions.push({
      movementId: movement.id,
      accountId: movement.moneyAccountId,
      date: movement.movementDate,
      direction,
      amountPence: left,
      ...(part ? { ofPence: Math.abs(pence) } : {}),
      narrative: movement.narrative === STATEMENT_DEFAULT_NARRATIVE ? "" : movement.narrative,
      answers,
      suggested,
      updatedAt: movement.updatedAt,
    });
  }
  return { questions, total: waiting.length };
}
