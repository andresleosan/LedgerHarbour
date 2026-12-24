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
  // Asked for together, and taken in the order the sources are registered: the first to name an item keeps it.
  const [answers, asked] = await Promise.all([
    Promise.allSettled((await deps.sources()).map(async (source) => source.list(businessId, actorId))),
    Promise.allSettled(deps.questions ? [(async () => deps.questions!(businessId))()] : []),
  ]);
  for (const answer of answers) {
    if (answer.status === "rejected") { unavailableSources += 1; continue; }
    for (const item of answer.value) if (!collected.has(item.id)) collected.set(item.id, item);
  }
  let questions: StatementQuestion[] = [];
  let moreQuestions = 0;
  for (const found of asked) {
    if (found.status === "rejected") { unavailableSources += 1; continue; }
    questions = found.value.questions;
    moreQuestions = Math.max(0, found.value.total - found.value.questions.length);
  }
  const items = [...collected.values()].filter((item) => !(questions.length > 0 && item.kind === BANK_LINES_KIND)).sort(compareInboxItems);
  return { items, questions, moreQuestions, unavailableSources };
}
