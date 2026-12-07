import type { InboxItem, InboxSource } from "../registry/contract";
import type { BusinessId, UserId } from "../tenancy/types";
import type { StatementQuestion } from "./questions";

/** The owner's order, ruled at Gate C: 3 is the most urgent item and 1 the least. One comparator holds it. */
export const MOST_URGENT = 3;

/** Most urgent first, then the earliest due date (an item with no date after the dated ones), then the id so the order is stable. */
export function compareInboxItems(left: InboxItem, right: InboxItem): number {
  if (left.urgency !== right.urgency) return right.urgency - left.urgency;
  if (left.dueDate !== right.dueDate) {
    if (left.dueDate === null) return 1;
    if (right.dueDate === null) return -1;
    return left.dueDate < right.dueDate ? -1 : 1;
  }
  return left.id < right.id ? -1 : left.id > right.id ? 1 : 0;
}

export interface InboxView {
  items: InboxItem[];
  /** Statement lines the owner can answer in a sentence, the first few of them. */
  questions: StatementQuestion[];
  /** How many more lines wait after the questions shown. */
  moreQuestions: number;
  /** Sources that failed to answer: their items are missing and the screen says so rather than hiding it. */
  unavailableSources: number;
}

export interface InboxDependencies {
  sources(): Promise<readonly InboxSource[]> | readonly InboxSource[];
  questions?(businessId: BusinessId): Promise<{ questions: StatementQuestion[]; total: number }>;
}

/** The kind the bank gives to its one "lines need a category" item: the questions replace it. */
const BANK_LINES_KIND = "bank_lines_to_code";

/** EXP-1: everything every registered source asks of the owner, in one list, most urgent first. */
export async function loadInbox(businessId: BusinessId, actorId: UserId, deps: InboxDependencies): Promise<InboxView> {
  const collected = new Map<string, InboxItem>();
  let unavailableSources = 0;
  for (const source of await deps.sources()) {
    try {
      for (const item of await source.list(businessId, actorId)) if (!collected.has(item.id)) collected.set(item.id, item);
    } catch {
      unavailableSources += 1;
    }
  }
  let questions: StatementQuestion[] = [];
  let moreQuestions = 0;
  if (deps.questions) {
    try {
      const found = await deps.questions(businessId);
      questions = found.questions;
      moreQuestions = Math.max(0, found.total - found.questions.length);
    } catch {
      unavailableSources += 1;
    }
  }
  const items = [...collected.values()].filter((item) => !(questions.length > 0 && item.kind === BANK_LINES_KIND)).sort(compareInboxItems);
  return { items, questions, moreQuestions, unavailableSources };
}
