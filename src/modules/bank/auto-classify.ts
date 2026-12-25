import { StatementAiUnavailableError } from "../ai/statement-ai-contract";
import type { WorkerStatementAi } from "../ai/worker-statement-ai";
import { resolveDefaultHeadingRepository, type HeadingGroup } from "../accounting/heading-service";
import { STATEMENT_DEFAULT_NARRATIVE } from "../accounting/statement-import-service";
import type { AccountType, ChartReader } from "../ledger/contract";
import type { ProfileRepository } from "../profile/repository";
import { createAutoClassifyRateLimiter, type RateLimiter } from "../security/rate-limit";
import type { OnboardingActor } from "../tenancy/business-service";
import type { BusinessId, UserId } from "../tenancy/types";
import { businessAutoAccepts } from "../worker/auto-accept";
import { AUTO_CLASSIFY_MAX_PENCE, AUTO_PROPOSAL_PREFIX, AUTO_PROPOSAL_TTL_MS, autoProposalPayload, autoProposalSubject, isAutoProposal, type AutoProposalPayload } from "../worker/auto-proposal";
import type { LineProposalInput, LineProposalOutput } from "../worker/contract";
import { WorkerJobConflictError, type WorkerJob, type WorkerJobOutcome } from "../worker/queue";
import { linesToCode } from "./checks";
import { authorizeBank, penceOf } from "./context";
import { plainlyControl } from "./control-lines";
import { mayPayOpenItem, openItemsOf, payrollOfHeading } from "./open-item-doubt";
import { applyReaderCategory, openItemSources, partlyPlaced, reviewTargets, waitingReviewLine, type ReaderFiling, type ReviewDependencies } from "./review";

/**
 * LH-082 (AUT-4), the third automatic path: every statement line left in «Por revisar» (no rule filed it) is put to the
 * local reader by itself, with no words from the owner. With the business's auto-accept on, when the reader is sure (see
 * `sure`) and its answer is an everyday category, the line is filed there as if the owner had accepted the proposal.
 * Anything else leaves the line waiting, with the answer kept and shown as the proposed one (review.ts).
 */

/** At most this many lines are put to the reader at once; the rest, when «Por revisar» is opened (askAboutWaitingLines). */
export const AUTO_CLASSIFY_PER_IMPORT = 100;

/** Over AUTO_CLASSIFY_MAX_PENCE, in or out. */
export const overAutoLimit = (amountPence: number): boolean => Math.abs(amountPence) > AUTO_CLASSIFY_MAX_PENCE;

/** The categories the reader may file under by itself: everyday income and costs. Assets, debts and the owner's own money are not. */
const EVERYDAY_GROUPS: readonly HeadingGroup[] = ["income", "cost_of_sales", "expenses"];
const EVERYDAY_TYPES: readonly AccountType[] = ["income", "cost_of_sales", "expense"];
/** Interest on loans: how much of a payment is interest and how much repays the loan is for the owner to say. */
const LOAN_INTEREST_LINE = "expenses.interest";

/**
 * Whether only the owner can judge that a line belongs under this category: anything but everyday income or costs, by the
 * category's own group and by the account of the books it goes to (a workbook may put drawings under its expenses).
 */
export async function ownerJudges(businessId: BusinessId, headingId: string, dependencies: Pick<AutoClassifyDependencies, "headings" | "chart">): Promise<boolean> {
  const heading = await (dependencies.headings ?? resolveDefaultHeadingRepository()).findById(headingId, businessId);
  if (!heading || !EVERYDAY_GROUPS.includes(heading.group)) return true;
  const key = await dependencies.chart?.accountForHeading(businessId, headingId);
  if (!key) return false;
  const account = (await dependencies.chart!.listAccounts(businessId)).find((candidate) => candidate.key === key);
  return !account || !EVERYDAY_TYPES.includes(account.type) || account.taxTreatment === "capital" || account.reportLine === LOAN_INTEREST_LINE;
}

export interface AutoClassifyDependencies extends ReviewDependencies {
  /** The local reader; null or missing means nothing is classified by itself. */
  classifier?: WorkerStatementAi | null;
  /** The profile facts that hold the business's auto-accept choice; without them nothing is classified by itself. */
  readerSettings?: Pick<ProfileRepository, "listFacts"> | null;
  /** Caps automatic proposals per business; the default is AUTO_CLASSIFY_RATE_LIMIT (its own, not the person's 200 a day). */
  autoLimiter?: RateLimiter;
  /** The books' accounts behind the categories; without it only the category's own group is looked at. */
  chart?: Pick<ChartReader, "listAccounts" | "accountForHeading">;
  /** The language the reader's reason is written in. */
  locale?: LineProposalInput["locale"];
}

/** Only the code of what went wrong: never a line. */
function codeOf(error: unknown): string {
  const coded = error as { code?: unknown; name?: unknown } | null;
  if (error instanceof StatementAiUnavailableError) return error.reason;
  return typeof coded?.code === "string" ? coded.code : typeof coded?.name === "string" ? coded.name : "error";
}

/**
 * Queues an automatic proposal for each of `movementIds` that still waits in «Por revisar», when the local reader is
 * configured. Whatever the setting and the amount: whether the answer may be filed is decided when it arrives. Never
 * throws: an import never fails because of it. Returns how many jobs were queued.
 */
export async function queueAutoClassification(businessId: BusinessId, movementIds: readonly string[], actor: OnboardingActor, dependencies: AutoClassifyDependencies = {}): Promise<number> {
  try {
    const classifier = dependencies.classifier ?? null;
    if (!classifier || movementIds.length === 0) return 0;
    const context = await authorizeBank(businessId, actor, dependencies, "edit_finance");
    const limiter = dependencies.autoLimiter ?? createAutoClassifyRateLimiter();
    let queued = 0;
    for (const movementId of movementIds.slice(0, AUTO_CLASSIFY_PER_IMPORT)) {
      try {
        const line = await waitingReviewLine(context, movementId);
        // The rest of a line that was paid too much is the person's to say.
        if (await partlyPlaced(context, line)) continue;
        const targets = await reviewTargets(context, line, actor, dependencies);
        // A business's first account comes before its categories: with none to choose, the question waits for askAboutWaitingLines.
        if (!targets.some((target) => target.choice.kind === "category")) continue;
        const input = await classifier.inputFor({
          line: { date: line.movementDate, description: line.narrative === STATEMENT_DEFAULT_NARRATIVE ? "" : line.narrative, amountPence: penceOf(line) },
          ownerText: "",
          options: targets.map((target) => target.option),
          locale: dependencies.locale ?? "es",
        }, { businessId: context.businessId });
        // The day's bound for this business: once reached, the remaining lines simply wait for the person. Spent only on a
        // question that can be asked (inputFor refuses a list of options that does not fit).
        if (!(await limiter.limit(context.businessId)).success) break;
        const categories: Record<string, string> = {};
        for (const target of targets) if (target.choice.kind === "category") categories[target.option.id] = target.choice.headingId;
        // A line somebody filed and sent back, with an invoice it seems to pay, or that says it is GST or a loan, is the person's to decide.
        const onlyPropose = line.updatedAt !== line.createdAt || plainlyControl(line.narrative, penceOf(line)) !== null || targets.some((target) => target.choice.kind === "invoice");
        const payload: AutoProposalPayload = { input, auto: {
          movementId: line.id, actorId: context.actorId, updatedAt: line.updatedAt, categories,
          choices: Object.fromEntries(targets.map((target) => [target.option.id, target.choice])), ...(onlyPropose ? { onlyPropose } : {}),
        } };
        await classifier.queue.enqueue({ businessId: context.businessId, kind: "line_proposal", subjectId: autoProposalSubject(line.id), payload, ttlMs: AUTO_PROPOSAL_TTL_MS });
        queued += 1;
      } catch (error) {
        // Already queued for this line, or the line no longer waits: nothing to do for it.
        if (!(error instanceof WorkerJobConflictError)) console.warn("imported line left for the owner", codeOf(error));
      }
    }
    return queued;
  } catch (error) {
    console.warn("imported lines left for the owner", codeOf(error));
    return 0;
  }
}

/**
 * «Por revisar» was opened: puts to the reader the waiting lines it was never asked about (they were there before it, or
 * past a day's bound), each one once, and drops the kept answers of lines that no longer wait. A question the reader never
 * took because it was off is asked again. Never throws. Returns how many were queued.
 */
export async function askAboutWaitingLines(businessId: BusinessId, actor: OnboardingActor, dependencies: AutoClassifyDependencies = {}): Promise<number> {
  const context = await authorizeBank(businessId, actor, dependencies, "edit_finance");
  const queue = dependencies.classifier?.queue;
  if (!queue) return 0;
  try {
    const waiting = (await linesToCode({ money: context.money, bank: context.bank }, context.businessId, { from: "0000-01-01", to: "9999-12-31" }))
      .sort((left, right) => right.movementDate.localeCompare(left.movementDate) || left.id.localeCompare(right.id));
    const subjects = new Set(waiting.map((line) => autoProposalSubject(line.id)));
    const jobs = await queue.autoProposals(context.businessId);
    await queue.forgetAutoProposals(context.businessId, jobs.filter((job) => job.result != null && !subjects.has(job.subjectId)).map((job) => job.subjectId));
    const asked = new Set(jobs.filter((job) => job.status !== "failed" || job.attempts > 0).map((job) => job.subjectId.slice(AUTO_PROPOSAL_PREFIX.length)));
    return await queueAutoClassification(context.businessId, waiting.filter((line) => !asked.has(line.id)).map((line) => line.id), actor, dependencies);
  } catch (error) {
    console.warn("waiting lines left for the owner", codeOf(error));
    return 0;
  }
}

/**
 * Sure enough to file a line without the person: the reader's table, or an outside model that chose the same. The same model
 * agreeing with itself (`two_pass`) is not.
 */
export function sure(output: Pick<LineProposalOutput, "agreement">): output is { agreement: ReaderFiling["agreement"] } {
  return output.agreement === "table" || output.agreement === "external";
}

/**
 * What the end of an automatic proposal does, before the queue closes its job. Files the line when every condition holds
 * (the setting is still on, the reader is sure, the answer is a category, and `applyReaderCategory` accepts it: the line
 * still waits, unchanged, may pay nothing that is still open, its category usable and its period open). Never throws: a refusal, or anything else, leaves
 * the line waiting and the job ends as it would have. Returns whether the line was filed.
 */
export async function settleAutoProposal(job: WorkerJob, outcome: WorkerJobOutcome, dependencies: AutoClassifyDependencies = {}): Promise<boolean> {
  try {
    if (!isAutoProposal(job) || !outcome.ok) return false;
    const payload = autoProposalPayload(job.payload);
    if (!payload || payload.auto.onlyPropose || !(await businessAutoAccepts(job.businessId, dependencies.readerSettings))) return false;
    const output = outcome.output as LineProposalOutput;
    if (!sure(output) || overAutoLimit(payload.input.line.amountPence)) return false;
    const headingId = Object.hasOwn(payload.auto.categories, output.optionId) ? payload.auto.categories[output.optionId] : undefined;
    if (!headingId || await ownerJudges(job.businessId as BusinessId, headingId, dependencies)) return false;
    const businessId = job.businessId as BusinessId;
    const filedAs = await payrollOfHeading(businessId, headingId, dependencies.chart);
    await applyReaderCategory(businessId, payload.auto.movementId, headingId, {
      updatedAt: payload.auto.updatedAt, agreement: output.agreement,
      // The open items too: an invoice may have been approved, or a pay run entered, while the job waited.
      stillAllowed: async (line) => (await businessAutoAccepts(businessId, dependencies.readerSettings))
        && !mayPayOpenItem(line, await openItemsOf(businessId, await openItemSources(dependencies)), filedAs),
    }, payload.auto.actorId as UserId, dependencies);
    return true;
  } catch (error) {
    // Only the refusal's code: the line stays in «Por revisar» for the person.
    console.warn("imported line left for the owner", codeOf(error));
    return false;
  }
}
