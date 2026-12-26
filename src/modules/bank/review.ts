import type { OnboardingActor } from "../tenancy/business-service";
import type { BusinessId } from "../tenancy/types";
import type { Movement } from "../accounting/money-repository";
import { formatPence } from "../accounting/money";
import { deleteTransfer, linkStatementTransfer, suggestTransferHeading, type Transfer } from "../accounting/money-service";
import { STATEMENT_DEFAULT_NARRATIVE, codeStatementMovement, normaliseDescription } from "../accounting/statement-import-service";
import { StatementAiUnavailableError, TOO_MANY_OPTIONS, type LineOption, type LineProposal, type StatementAi } from "../ai/statement-ai-contract";
import { MAX_ANSWERS, paysInvoice, statementQuestions, type StatementQuestion } from "../experience/questions";
import type { OpenItem, OpenItemSource } from "../registry/contract";
import { createReviewAiRateLimiter, type RateLimiter } from "../security/rate-limit";
import { leftToPlace, linesToCode } from "./checks";
import { confirmSuggestions } from "./confirm";
import { BANK_ERROR_CODES, BankError, appendAudit, authorizeBank, guarded, movementsInRange, penceOf, type BankContext, type BankData, type BankDependencies } from "./context";
import { listLoans, recordLoanRepayment } from "./loans";
import { loanFits, loansToReceive, plainlyControl, recordGstSettlement, recordLoanReceived, settlesGst } from "./control-lines";
import { isInvoice, isPayroll, mayPayOpenItem, openItemLabel, openItemsOf, payrollFits, payrollOfHeading, type PayrollSource } from "./open-item-doubt";
import { setMovementKind } from "./owner-money";
import type { CodingRule } from "./repository";
import { readerFiled, standsAsReaderLeft } from "./reader-filed";
import { createCodingRule, listCodingRules, setCodingRuleActive } from "./rules";
import { itemsPaidBy, suggestForMovement } from "./suggestions";
import { AUTO_ACCEPT_AUDIT } from "../worker/auto-accept";
import { AUTO_CLASSIFY_MAX_PENCE, linesBeingClassified, type KeptProposal } from "../worker/auto-proposal";
import type { WorkerQueue } from "../worker/queue";

export const OWNER_TEXT_MAX = 200;
export const RULE_TEXT_MIN_CHARACTERS = 5;
const WHOLE_HISTORY = { from: "0000-01-01", to: "9999-12-31" };
const RULE_LINES_SHOWN = 20;
/** How far apart the two legs of a transfer may be dated, as a statement import matches a line already recorded. */
const TRANSFER_MATCH_DAYS = 5;

/** What a waiting statement line can be filed as from «Por revisar». */
export type ReviewChoice =
  | { kind: "category"; headingId: string }
  | { kind: "invoice"; source: string; itemId: string }
  | { kind: "owner_in" }
  | { kind: "owner_out" }
  | { kind: "loan"; loanId: string; interestPence?: number }
  // GST paid to Revenue Jersey or refunded by it.
  | { kind: "gst" }
  // The money of a loan coming in: one already written down, or a new one from `lender`.
  | { kind: "loan_in"; loanId: string | null; lender?: string }
  // A transfer with another of the owner's accounts; the heading both legs take, null in a proposal when none is known yet.
  | { kind: "transfer"; accountId: string; headingId: string | null };

export interface ReviewProposal {
  choice: ReviewChoice;
  /** The category, contact or lender name; empty for owner money. */
  label: string;
  reason: string;
  /** Already checked against the line; null when the AI gave none that fits. */
  ruleText: string | null;
  /** LH-082: who answered, when the local reader did (its table, its model or an outside model). */
  source?: LineProposal["source"];
  /** LH-082: the local reader asked an outside model and that answer is still to come. */
  externalPending?: boolean;
}

export interface ReviewDependencies extends BankDependencies {
  /** The statement AI; null or missing means off. */
  ai?: StatementAi | null;
  /** Caps the AI questions per business; the default is the 200-a-day limiter. */
  aiLimiter?: RateLimiter;
  /** Whether the list offers «¿Qué es?»; defaults to whether `ai` is set. Lets the list route skip loading the AI client. */
  aiEnabled?: boolean;
  /** LH-082: the local reader's queue, for the list to say which lines are still being classified by themselves. */
  workerQueue?: WorkerQueue | null;
}

/** The answer already marked on a waiting line, which the owner confirms with a tap. Nothing of it is applied before. */
export interface LineProposalView {
  choice: ReviewChoice;
  /** The category, contact, lender or account name; empty for owner money. */
  label: string;
  /** Who proposes it: the reader, an unpaid item that fits, what the line itself plainly says, a rule of the owner's, or what was done with the same description before. */
  basis: "reader" | "invoice" | "text" | "rule" | "history";
  /** The reader's sentence and the language it is in; null for the others. */
  reason: string | null;
  locale: "en" | "es" | null;
  ruleText: string | null;
  source: LineProposal["source"] | null;
  /** False when nothing backs the reader's answer: the screen says so. */
  sure: boolean;
  /** May be confirmed together with others: an everyday amount that pays nothing open, or the payment of the only invoice it can be. */
  together: boolean;
}

export interface RuleCodedLine {
  movementId: string;
  date: string;
  narrative: string;
  /** Negative for money out. */
  amountPence: number;
  headingName: string;
  ruleId: string;
  ruleText: string;
}

/** LH-082 (AUT-4): a line the reader filed by itself, while it still stands as the reader left it. */
export interface ReaderCodedLine {
  movementId: string;
  date: string;
  narrative: string;
  /** Negative for money out. */
  amountPence: number;
  headingName: string;
}

export interface ReviewQueue {
  lines: StatementQuestion[];
  total: number;
  /** The latest lines a rule filed, in open years, each of which can be undone. */
  byRule: RuleCodedLine[];
  /** LH-082: the latest lines the reader filed by itself, in open years, each of which can be sent back here. */
  byReader?: ReaderCodedLine[];
  /** LH-082: the shown lines the reader is still classifying by itself (an automatic proposal is queued for them). */
  classifying?: string[];
  /** LH-082: the shown lines that are confirmed one by one for their amount. */
  tooBig?: string[];
  /** LH-082: the shown lines that are confirmed one by one because they may pay something still open. */
  mayPay?: string[];
  /** The answer proposed for each shown line that has one, by movement. */
  proposals?: Record<string, LineProposalView>;
  /** Shown lines with the same key say the same and are proposed the same: one row for all of them. */
  alike?: Record<string, string>;
  /** Whether the business settles GST with Revenue Jersey, so the list of choices has it. */
  gst?: boolean;
  /** What a line may be given to pay or collect by hand: the unpaid invoices, and what pay runs in the books are owed (the staff, the tax, the contributions). */
  owed?: OwedItem[];
  aiEnabled: boolean;
  /** Whether this person may file lines. */
  canEdit?: boolean;
  /** LH-082: whether the local reader is on now, so what it is still to classify will not take long. */
  readerOnline?: boolean;
}

export interface OwedItem {
  source: string;
  itemId: string;
  /** The month of a pay run, as 2026-12, or whose invoice it is and its number. */
  label: string;
  /** The day of the invoice, or the one the staff was to be paid. */
  date: string;
  /** What is left of it: negative when money out pays it. */
  leftPence: number;
}

export interface KeptRule {
  id: string;
  descriptionContains: string;
  headingId: string;
}

/** A rule text the server accepts: found in the line's description the way rules compare text, with at least 5 letters or digits. */
export function acceptedRuleText(text: unknown, description: string): string | null {
  if (typeof text !== "string") return null;
  const clean = text.trim().replace(/\s+/g, " ");
  if (clean.length > 200 || clean.replace(/[^\p{L}\p{N}]/gu, "").length < RULE_TEXT_MIN_CHARACTERS) return null;
  return normaliseDescription(description).includes(normaliseDescription(clean)) ? clean : null;
}

/** The runtime registry's sources unless the caller gives its own. */
export const openItemSources = (context: Pick<BankContext, "sources">): Promise<readonly OpenItemSource[]> =>
  Promise.resolve(context.sources ? context.sources() : import("../registry").then((module) => module.registry.openItemSources));

/** The same lines the tray and the close checks count: statement lines with no category and no kind, and something of them not matched. */
async function waitingLine(context: BankContext, movementId: unknown): Promise<Movement> {
  const line = typeof movementId === "string" ? await context.money.findMovement(movementId, context.businessId) : null;
  if (!line || line.deletedAt !== null) throw new BankError(BANK_ERROR_CODES.MOVEMENT_NOT_FOUND);
  const allocated = (await leftToPlace(context, context.businessId, line)) === 0;
  if (line.origin !== "statement" || line.headingId !== null || (line.kind ?? "ordinary") !== "ordinary" || allocated) throw new BankError(BANK_ERROR_CODES.LINE_NOT_WAITING);
  return line;
}

/** What the AI is told each payment of a pay run is; the owner reads it in their own language. */
const PAYROLL_OPTION: Record<PayrollSource, (month: string) => string> = {
  net_pay: (month) => `Payment of the staff's wages of ${month}, in the books as a pay run already`,
  itis_payment: (month) => `Income tax (ITIS) taken off the staff's wages of ${month}, paid to Revenue Jersey`,
  contributions_payment: (month) => `Social security contributions of the staff for ${month}, paid to the authority`,
};

export interface ReviewTarget {
  option: LineOption;
  choice: ReviewChoice;
  label: string;
}
type Target = ReviewTarget;

/** Whether part of the line is matched already: only a category or another item can take the rest without undoing that. */
export const partlyPlaced = async (context: BankContext, line: Movement): Promise<boolean> => (await leftToPlace(context, context.businessId, line)) < Math.abs(penceOf(line));
const TAKES_THE_REST: readonly ReviewChoice["kind"][] = ["category", "invoice"];

/** The payment of a pay run that a line is when it would be filed under this category and the run is still owed; null for anything else. */
async function payrollPaidAs(context: Pick<BankContext, "businessId">, line: Pick<Movement, "movementDate" | "amount" | "narrative">, headingId: string, items: readonly OpenItem[], dependencies: Pick<BankDependencies, "chart">): Promise<{ choice: ReviewChoice; label: string; exact: boolean } | null> {
  const fit = payrollFits(line, items, await payrollOfHeading(context.businessId, headingId, dependencies.chart)).find(({ kind }) => kind);
  return fit ? { choice: { kind: "invoice", source: fit.item.source, itemId: fit.item.id }, label: openItemLabel(fit.item), exact: fit.exact } : null;
}

/** A line still waiting in «Por revisar», or a refusal (LINE_NOT_WAITING, MOVEMENT_NOT_FOUND). */
export async function waitingReviewLine(context: BankContext, movementId: string): Promise<Movement> {
  return guarded(() => waitingLine(context, movementId));
}

/** The closed list for one line, as «¿Qué es?» asks it; also for the automatic classification of imported lines. */
export async function reviewTargets(context: BankContext, line: Movement, actor: OnboardingActor, dependencies: ReviewDependencies): Promise<ReviewTarget[]> {
  return targetsFor(context, line, actor, dependencies);
}

/** The closed list for one line. The AI sees opaque ids and names only; the ids map back here and nowhere else. */
async function targetsFor(context: BankContext, line: Movement, actor: OnboardingActor, dependencies: ReviewDependencies): Promise<Target[]> {
  const pence = penceOf(line);
  const left = await leftToPlace(context, context.businessId, line);
  const targets: Target[] = [];
  const headings = (await context.headings.listByBusinessId(context.businessId)).filter((heading) => heading.isActive && heading.blockedReason === null);
  headings.forEach((heading, index) => targets.push({ option: { id: `c${index + 1}`, kind: "category", label: `${heading.displayName} (${heading.group})` }, choice: { kind: "category", headingId: heading.id }, label: heading.displayName }));

  // Only the unpaid items the app already suggests for this line; their contact name is in the line's description already.
  const sources = await openItemSources(context);
  let invoices = 0;
  for (const suggestion of await suggestForMovement(context.businessId, line.id, dependencies)) {
    if (suggestion.type !== "match" || !suggestion.source || !suggestion.itemId) continue;
    const item = (await sources.find((source) => source.source === suggestion.source)?.list(context.businessId))?.find((candidate) => candidate.id === suggestion.itemId);
    const payroll = item && isPayroll(item.source) ? PAYROLL_OPTION[item.source] : null;
    const name = item && payroll ? openItemLabel(item) : item?.contactName ?? "";
    invoices += 1;
    targets.push({ option: { id: `i${invoices}`, kind: "invoice", label: payroll?.(name) ?? `Unpaid item from ${name} for £${formatPence(left)}` }, choice: { kind: "invoice", source: suggestion.source, itemId: suggestion.itemId }, label: name });
  }

  if (left < Math.abs(pence)) return targets;

  targets.push(pence > 0
    ? { option: { id: "owner", kind: "owner_in", label: "Money the owner put into the business" }, choice: { kind: "owner_in" }, label: "" }
    : { option: { id: "owner", kind: "owner_out", label: "Money the owner took out for themselves" }, choice: { kind: "owner_out" }, label: "" });
  if (pence < 0) {
    (await listLoans(context.businessId, actor, dependencies)).filter((loan) => loan.isActive && loan.outstandingPence > 0).forEach((loan, index) => {
      targets.push({ option: { id: `l${index + 1}`, kind: "loan", label: `Repayment of the loan from ${loan.lender}` }, choice: { kind: "loan", loanId: loan.id }, label: loan.lender });
    });
  }
  // Installed readers know no kind for these two: to them they are categories, and only the id says which.
  if (await settlesGst(context.profile, context.businessId, line.movementDate)) targets.push({ option: { id: "gst", kind: "category", label: pence < 0 ? "GST return paid to Revenue Jersey, the tax office (liabilities)" : "GST refund from Revenue Jersey, the tax office (liabilities)" }, choice: { kind: "gst" }, label: "" });
  const received = await loanReceived(context, line);
  if (pence > 0) targets.push({ option: { id: "loan_in", kind: "category", label: "Loan received: the money a lender or bank lends the business (liabilities)" }, choice: received.choice, label: received.label });
  const { headingId } = await suggestTransferHeading(context.businessId, actor, dependencies);
  (await context.money.listAccounts(context.businessId)).filter((account) => account.isActive && account.id !== line.moneyAccountId).forEach((account, index) => {
    targets.push({ option: { id: `t${index + 1}`, kind: "transfer", label: `${pence < 0 ? "Transfer to" : "Transfer from"} the owner's own account ${account.name}` }, choice: { kind: "transfer", accountId: account.id, headingId }, label: account.name });
  });
  return targets;
}

/** «Préstamo recibido» for a line: the loan written down for this amount, or a new one called as the bank calls the line. */
async function loanReceived(context: BankContext, line: Pick<Movement, "movementDate" | "amount" | "narrative">, known?: Awaited<ReturnType<typeof loansToReceive>>): Promise<{ choice: ReviewChoice; label: string; written: boolean }> {
  const fits = (known ?? await loansToReceive(context, context.businessId)).filter((loan) => loanFits(loan, { date: line.movementDate, pence: penceOf(line) }));
  if (fits.length === 1) return { choice: { kind: "loan_in", loanId: fits[0].id }, label: fits[0].lender, written: true };
  const lender = line.narrative === STATEMENT_DEFAULT_NARRATIVE ? "" : line.narrative;
  return { choice: { kind: "loan_in", loanId: null, lender }, label: lender, written: false };
}

/**
 * The other leg of a transfer, when the other account already has it: a waiting statement line there with the
 * opposite amount on the same day (the ledger posts a transfer on one date), the oldest first. Null when that account
 * has no movement of the opposite amount within 5 days, in any year, and no statement for the day, so a new movement
 * can stand for it. Anything in between is refused rather than guessed: the owner files those lines by hand.
 */
async function transferCounterpart(context: BankContext, line: Movement, accountId: string): Promise<Movement | null> {
  const pence = penceOf(line);
  const day = (date: string) => Date.parse(`${date}T00:00:00Z`) / 86_400_000;
  const shift = (days: number) => new Date((day(line.movementDate) + days) * 86_400_000).toISOString().slice(0, 10);
  const opposite = (await movementsInRange(context, context.businessId, { from: shift(-TRANSFER_MATCH_DAYS), to: shift(TRANSFER_MATCH_DAYS) }, accountId))
    .filter((movement) => penceOf(movement) === -pence);
  const waiting = new Set<string>();
  for (const movement of await linesToCode(context, context.businessId, { from: line.movementDate, to: line.movementDate })) if (!(await partlyPlaced(context, movement))) waiting.add(movement.id);
  const sameDay = opposite
    .filter((movement) => waiting.has(movement.id) && movement.transferGroupId === null && movement.movementDate === line.movementDate && movement.financialYearId === line.financialYearId)
    .sort((left, right) => left.createdAt.localeCompare(right.createdAt));
  if (sameDay[0]) return sameDay[0];
  if (opposite.length > 0) throw new BankError(BANK_ERROR_CODES.TRANSFER_NO_MATCH);
  const covered = (await context.bank.listStatementPeriods(context.businessId, accountId)).some((period) => period.periodStart <= line.movementDate && line.movementDate <= period.periodEnd);
  if (covered) throw new BankError(BANK_ERROR_CODES.TRANSFER_NO_MATCH);
  return null;
}

/**
 * Undoes a transfer (the transfers route), refusing when it would lose a bank line: once the other account's statement
 * covers the day of a movement the app added, its import took that movement for the bank's own line and stored nothing.
 */
export async function undoTransfer(businessId: BusinessId, transferGroupId: string, actor: OnboardingActor, dependencies: ReviewDependencies = {}): Promise<Transfer> {
  const context = await authorizeBank(businessId, actor, dependencies, "edit_finance");
  const legs = typeof transferGroupId === "string" && transferGroupId
    ? (await movementsInRange(context, context.businessId, WHOLE_HISTORY)).filter((movement) => movement.transferGroupId === transferGroupId)
    : [];
  if (legs.some((leg) => leg.origin === "statement")) {
    for (const leg of legs.filter((candidate) => candidate.origin === "manual")) {
      const periods = await context.bank.listStatementPeriods(context.businessId, leg.moneyAccountId);
      if (periods.some((period) => period.periodStart <= leg.movementDate && leg.movementDate <= period.periodEnd)) throw new BankError(BANK_ERROR_CODES.TRANSFER_UNDO_COVERED);
    }
  }
  return deleteTransfer(businessId, transferGroupId, actor, dependencies);
}

/** AUT-4: the AI proposes where a line goes from what the owner says it is. Nothing is applied here. */
export async function proposeForLine(businessId: BusinessId, movementId: string, ownerText: unknown, locale: "en" | "es", actor: OnboardingActor, dependencies: ReviewDependencies = {}): Promise<ReviewProposal> {
  const context = await authorizeBank(businessId, actor, dependencies, "edit_finance");
  const text = typeof ownerText === "string" ? ownerText.trim().replace(/\s+/g, " ") : "";
  if (text.length < 1 || text.length > OWNER_TEXT_MAX) throw new BankError(BANK_ERROR_CODES.INVALID_TEXT);
  const ai = dependencies.ai ?? null;
  if (!ai) throw new BankError(BANK_ERROR_CODES.AI_OFF);
  const line = await guarded(() => waitingLine(context, movementId));
  const targets = await targetsFor(context, line, actor, dependencies);
  if (!(await (dependencies.aiLimiter ?? createReviewAiRateLimiter()).limit(context.businessId)).success) throw new BankError(BANK_ERROR_CODES.AI_LIMIT);

  let answer;
  try {
    answer = await ai.proposeForLine({
      line: { date: line.movementDate, description: line.narrative === STATEMENT_DEFAULT_NARRATIVE ? "" : line.narrative, amountPence: penceOf(line) },
      ownerText: text,
      options: targets.map((target) => target.option),
      locale,
    }, { businessId: context.businessId });
  } catch (error) {
    if (!(error instanceof StatementAiUnavailableError)) throw error;
    // Only the reason (a stop reason or an HTTP status), never the line or the owner's words.
    console.warn("statement AI gave no usable answer", error.reason);
    // LH-082: the local reader took longer than the wait: the page says so and offers to ask again.
    if (error.reason === TOO_MANY_OPTIONS) throw new BankError(BANK_ERROR_CODES.AI_TOO_MANY_OPTIONS);
    throw new BankError(error.reason === "expired" ? BANK_ERROR_CODES.AI_TIMEOUT : BANK_ERROR_CODES.AI_UNAVAILABLE);
  }
  let target = targets.find((candidate) => candidate.option.id === answer.optionId);
  if (!target) throw new BankError(BANK_ERROR_CODES.AI_UNAVAILABLE);
  const pay = target.choice.kind === "category" && !(await partlyPlaced(context, line)) ? await payrollPaidAs(context, { ...line, narrative: `${line.narrative} ${text}` }, target.choice.headingId, await openItemsOf(context.businessId, await openItemSources(context)), dependencies) : null;
  if (pay) target = { ...target, ...pay };
  const ruleText = target.choice.kind === "category" && line.narrative !== STATEMENT_DEFAULT_NARRATIVE ? acceptedRuleText(answer.ruleText, line.narrative) : null;
  return {
    choice: target.choice, label: target.label, reason: answer.reason, ruleText,
    ...(answer.source === undefined ? {} : { source: answer.source }),
    ...(answer.externalPending === undefined ? {} : { externalPending: answer.externalPending }),
  };
}

const keptRule = (rule: CodingRule): KeptRule => ({ id: rule.id, descriptionContains: rule.descriptionContains, headingId: rule.headingId! });

/**
 * One active rule per text, direction and account, and the owner's latest choice wins: an older rule with the same text for
 * another category is switched off, and the new rule outranks any other active rule that would also file this line.
 */
async function keepRule(context: BankContext, line: Movement, headingId: string, text: string, actor: OnboardingActor, dependencies: ReviewDependencies): Promise<KeptRule> {
  const direction = penceOf(line) < 0 ? "out" : "in";
  const active = (await listCodingRules(context.businessId, actor, dependencies)).filter((rule) => rule.isActive);
  const same = active.filter((rule) => rule.direction === direction && rule.moneyAccountId === line.moneyAccountId && normaliseDescription(rule.descriptionContains) === normaliseDescription(text));
  const existing = same.find((rule) => rule.headingId === headingId);
  if (existing) return keptRule(existing);
  for (const rule of same) await setCodingRuleActive(context.businessId, rule.id, false, actor, dependencies);
  const description = normaliseDescription(line.narrative);
  const rivals = active.filter((rule) => !same.includes(rule) && rule.headingId !== null && description.includes(normaliseDescription(rule.descriptionContains))
    && (rule.direction === "any" || rule.direction === direction) && (rule.moneyAccountId === null || rule.moneyAccountId === line.moneyAccountId));
  const priority = rivals.length === 0 ? 0 : Math.max(...rivals.map((rule) => rule.priority)) + 1;
  return keptRule(await createCodingRule(context.businessId, { descriptionContains: text, direction, moneyAccountId: line.moneyAccountId, headingId, priority }, actor, dependencies));
}

export interface ReviewApplication {
  choice: ReviewChoice;
  /** For a category: the rule text to keep; missing or null keeps the whole description. */
  ruleText?: string | null;
  /** Whether the owner took the AI's proposal or chose something else; recorded without content. */
  proposal?: "accepted" | "changed" | null;
  /** False files the line without keeping a rule. */
  keepRule?: boolean;
}

/** Applies what the owner tapped, through the same paths as the rest of the app. A category also keeps a rule (AUT-3). */
export async function applyReviewChoice(businessId: BusinessId, movementId: string, application: ReviewApplication, actor: OnboardingActor, given: ReviewDependencies = {}): Promise<{ movementId: string; rule: KeptRule | null; transferGroupId: string | null }> {
  const context = await authorizeBank(businessId, actor, given, "edit_finance");
  const line = await guarded(() => waitingLine(context, movementId));
  const choice = application?.choice;
  const left = await leftToPlace(context, context.businessId, line);
  const part = left < Math.abs(penceOf(line));
  // Asked again where it is written, once whoever was filing the same line has finished: one of the two gets it.
  const dependencies: ReviewDependencies = { ...given, stillWaits: async () => {
    if ((await leftToPlace(context, context.businessId, await waitingLine(context, line.id))) !== left) throw new BankError(BANK_ERROR_CODES.LINE_NOT_WAITING);
  } };
  if (part && choice && !TAKES_THE_REST.includes(choice.kind)) throw new BankError(BANK_ERROR_CODES.INVALID_CHOICE);
  let rule: KeptRule | null = null;
  let transferGroupId: string | null = null;
  switch (choice?.kind) {
    case "category": {
      // A line the bank gave no description keeps no rule: there is nothing in it to recognise the next one by.
      // Nor does the rest of a line: the next one is not to be filed whole where only the rest of this one went.
      const describable = !part && line.narrative !== STATEMENT_DEFAULT_NARRATIVE;
      const wanted = describable ? application.ruleText ?? null : null;
      const text = describable ? acceptedRuleText(wanted ?? line.narrative, line.narrative) : null;
      if (wanted !== null && text === null) throw new BankError(BANK_ERROR_CODES.INVALID_RULE);
      await codeStatementMovement(context.businessId, line.id, choice.headingId, actor, dependencies);
      if (text && application.keepRule !== false) rule = await keepRule(context, line, choice.headingId, text, actor, dependencies);
      break;
    }
    case "invoice": {
      // Any unpaid invoice or pay run may be chosen by hand; whether the line can pay it, and how much, is seen when it is matched.
      const suggested = isInvoice(choice.source) || isPayroll(choice.source) || (await suggestForMovement(context.businessId, line.id, dependencies)).some((suggestion) => suggestion.type === "match" && suggestion.source === choice.source && suggestion.itemId === choice.itemId);
      if (!suggested) throw new BankError(BANK_ERROR_CODES.INVALID_CHOICE);
      const [result] = await confirmSuggestions(context.businessId, [{ movementId: line.id, source: choice.source, itemId: choice.itemId }], actor, dependencies);
      if (!result?.ok) throw new BankError(result?.code === BANK_ERROR_CODES.LINE_NOT_WAITING ? BANK_ERROR_CODES.LINE_NOT_WAITING : BANK_ERROR_CODES.INVALID_CHOICE);
      break;
    }
    case "owner_in":
    case "owner_out":
      await setMovementKind(context.businessId, line.id, choice.kind, actor, dependencies);
      break;
    case "loan": {
      const total = Math.abs(penceOf(line));
      let interestPence = choice.interestPence;
      if (interestPence === undefined) {
        // As on the loans page: what is still owed goes to the loan, and the rest of the payment is interest.
        const loan = (await listLoans(context.businessId, actor, dependencies)).find((candidate) => candidate.id === choice.loanId);
        if (!loan) throw new BankError(BANK_ERROR_CODES.LOAN_NOT_FOUND);
        interestPence = Math.max(0, total - loan.outstandingPence);
      }
      if (!Number.isSafeInteger(interestPence) || interestPence < 0 || interestPence > total) throw new BankError(BANK_ERROR_CODES.INVALID_CHOICE);
      await recordLoanRepayment(context.businessId, line.id, { loanId: choice.loanId, capitalPence: total - interestPence, interestPence }, actor, dependencies);
      break;
    }
    case "gst":
      await recordGstSettlement(context, line.id);
      break;
    case "loan_in":
      await recordLoanReceived(context, line.id, choice);
      break;
    case "transfer": {
      if (typeof choice.accountId !== "string" || typeof choice.headingId !== "string" || choice.accountId === line.moneyAccountId) throw new BankError(BANK_ERROR_CODES.INVALID_CHOICE);
      const account = await context.money.findAccount(choice.accountId, context.businessId);
      if (!account?.isActive) throw new BankError(BANK_ERROR_CODES.INVALID_CHOICE);
      const counterpart = await guarded(() => transferCounterpart(context, line, account.id));
      const transfer = await linkStatementTransfer(context.businessId, { movementId: line.id, accountId: account.id, headingId: choice.headingId, counterpartId: counterpart?.id ?? null }, actor, dependencies);
      transferGroupId = transfer.transferGroupId;
      break;
    }
    default:
      throw new BankError(BANK_ERROR_CODES.INVALID_CHOICE);
  }
  if (application.proposal === "accepted" || application.proposal === "changed") {
    await appendAudit(context, { type: application.proposal === "accepted" ? "review_proposal_accepted" : "review_proposal_changed", entityId: line.id, metadata: { kind: choice.kind } });
  }
  return { movementId: line.id, rule, transferGroupId };
}

export interface TogetherResult {
  movementId: string;
  ok: boolean;
  /** Why this line was left waiting; the others still went through. */
  code?: string;
}

/**
 * «Confirmar las N»: files several lines as proposed, one by one through the same path as a single tap. What must be looked
 * at on its own is refused here too, whatever the screen sent: a big amount, a line that may pay something open (unless it is
 * confirmed as the payment of the only thing it can pay), or a choice that needs more than a tap. It keeps no rules: a mistake in a batch must not file later lines by itself.
 */
export async function confirmTogether(businessId: BusinessId, lines: readonly { movementId: string; choice: ReviewChoice }[], actor: OnboardingActor, dependencies: ReviewDependencies = {}): Promise<TogetherResult[]> {
  const context = await authorizeBank(businessId, actor, dependencies, "edit_finance");
  const openItems = await openItemsOf(context.businessId, await openItemSources(context));
  const waiting = lines.some(({ choice }) => choice.kind === "invoice") ? await waitingRests(context, context.businessId) : [];
  const results: TogetherResult[] = [];
  for (const { movementId, choice } of lines) {
    try {
      const line = await guarded(() => waitingLine(context, movementId));
      if (await partlyPlaced(context, line)) throw new BankError(BANK_ERROR_CODES.INVALID_CHOICE);
      if (choice.kind === "invoice") {
        const item = onlyItemPaidBy(line, openItems, waiting);
        if (item?.id !== choice.itemId || item.source !== choice.source) throw new BankError(BANK_ERROR_CODES.INVALID_CHOICE);
      } else if (!TOGETHER_KINDS.includes(choice.kind) || Math.abs(penceOf(line)) > AUTO_CLASSIFY_MAX_PENCE
        || mayPayOpenItem(line, openItems, choice.kind === "category" ? await payrollOfHeading(context.businessId, choice.headingId, dependencies.chart) : null)) throw new BankError(BANK_ERROR_CODES.INVALID_CHOICE);
      await applyReviewChoice(context.businessId, movementId, { choice, proposal: "accepted", keepRule: false }, actor, dependencies);
      results.push({ movementId, ok: true });
    } catch (error) {
      const code = (error as { code?: unknown } | null)?.code;
      results.push({ movementId, ok: false, code: typeof code === "string" ? code : "FAILED" });
    }
  }
  return results;
}

/** What an automatic classification records beside the choice: who decided and what agreed with the proposal. */
export interface ReaderFiling {
  /** The line's updatedAt when its proposal was asked for: a line changed since is left alone. */
  updatedAt: string;
  agreement: "table" | "external";
  /**
   * Asked again at the moment of the write, with the business's books held: whether the business still lets lines be filed
   * by themselves, and this one still pays nothing open.
   */
  stillAllowed: (line: Movement) => Promise<boolean>;
}

/**
 * LH-082 (AUT-4): files a waiting line under the category the reader proposed by itself, through the same coding as a
 * person's choice (the category is usable, the year is open, the period is not locked), in the name of whoever imported
 * it. Whether the line still waits, unchanged since the reader was asked, is decided inside the transaction that writes it,
 * and its audit is written there too: a person's choice always stands, and no line is filed without the reader's mark.
 * It keeps no rule: rules are only learned from a person's decision. A refusal is thrown; the caller decides what it means.
 */
export async function applyReaderCategory(businessId: BusinessId, movementId: string, headingId: string, filing: ReaderFiling, actor: OnboardingActor, dependencies: ReviewDependencies = {}): Promise<{ movementId: string }> {
  const { id } = await codeStatementMovement(businessId, movementId, headingId, actor, dependencies, {
    updatedAt: filing.updatedAt,
    stillAllowed: filing.stillAllowed,
    audit: (saved) => ({
      type: "review_proposal_accepted",
      metadata: { kind: "category", ...AUTO_ACCEPT_AUDIT, agreement: filing.agreement, headingId, lineUpdatedAt: saved.updatedAt },
    }),
  });
  return { movementId: id };
}

/** Changes the text of a rule kept from «Por revisar», under the same checks, against the line it came from. */
export async function changeReviewRuleText(businessId: BusinessId, ruleId: string, movementId: string, text: unknown, actor: OnboardingActor, dependencies: ReviewDependencies = {}): Promise<KeptRule> {
  const context = await authorizeBank(businessId, actor, dependencies, "edit_finance");
  return guarded(async () => {
    const rule = typeof ruleId === "string" ? await context.bank.findRule(context.businessId, ruleId) : null;
    if (!rule || rule.headingId === null) throw new BankError(BANK_ERROR_CODES.RULE_NOT_FOUND);
    const line = typeof movementId === "string" ? await context.money.findMovement(movementId, context.businessId) : null;
    if (!line || line.deletedAt !== null) throw new BankError(BANK_ERROR_CODES.MOVEMENT_NOT_FOUND);
    const accepted = acceptedRuleText(text, line.narrative);
    if (!accepted) throw new BankError(BANK_ERROR_CODES.INVALID_RULE);
    const saved = await context.bank.updateRule({ ...rule, descriptionContains: accepted, updatedAt: new Date().toISOString() });
    await appendAudit(context, { type: "coding_rule_changed", entityId: saved.id, metadata: { headingId: saved.headingId } });
    return keptRule(saved);
  });
}

/**
 * «Deshacer»: a line a rule filed, or the reader filed by itself (LH-082), goes back to «Por revisar». The rule stays;
 * importing the same file again does not file it again, and the reader does not classify a line it was sent back from.
 */
export async function undoRuleCoding(businessId: BusinessId, movementId: string, actor: OnboardingActor, dependencies: ReviewDependencies = {}): Promise<Movement> {
  const context = await authorizeBank(businessId, actor, dependencies, "edit_finance");
  const line = await guarded(async () => {
    const found = typeof movementId === "string" ? await context.money.findMovement(movementId, context.businessId) : null;
    if (!found || found.deletedAt !== null) throw new BankError(BANK_ERROR_CODES.MOVEMENT_NOT_FOUND);
    if (found.origin !== "statement") throw new BankError(BANK_ERROR_CODES.INVALID_CHOICE);
    if (found.codedByRuleId) return found;
    const filed = (await readerFiled(context.tenancy, context.businessId)).get(found.id);
    if (!filed || !standsAsReaderLeft(found, filed)) throw new BankError(BANK_ERROR_CODES.INVALID_CHOICE);
    return found;
  });
  return codeStatementMovement(context.businessId, line.id, null, actor, dependencies);
}

/** The waiting lines, each for what is left of it: the rest of one matched in part may pay an item too. */
async function waitingRests(data: BankData, businessId: BusinessId): Promise<Movement[]> {
  return Promise.all((await linesToCode(data, businessId, WHOLE_HISTORY)).map(async (line) => ({ ...line, amount: formatPence(Math.sign(penceOf(line)) * await leftToPlace(data, businessId, line)) })));
}

/**
 * The one open item a line pays beyond doubt: no other fits it, and no other waiting line fits that item. The amount is the
 * item's to the penny and the description names it, so it needs no look of its own, however big.
 */
function onlyItemPaidBy(line: Movement, items: readonly OpenItem[], waiting: readonly Movement[]): OpenItem | null {
  const [item, another] = itemsPaidBy(line, items);
  if (!item || another) return null;
  return waiting.some((other) => other.id !== line.id && itemsPaidBy(other, [item]).length > 0) ? null : item;
}

/** Loans need their interest and transfers their other side: neither is a tap among many. */
const TOGETHER_KINDS: readonly ReviewChoice["kind"][] = ["category", "owner_in", "owner_out"];

/** The answers the reader gave by itself for lines still as they were when it was asked, by movement. */
async function keptProposals(queue: WorkerQueue | null | undefined, businessId: BusinessId): Promise<Map<string, KeptProposal>> {
  const kept = new Map<string, KeptProposal>();
  for (const job of (queue ? await queue.autoProposals(businessId).catch(() => []) : [])) {
    const value = job.result as KeptProposal | null | undefined;
    if (value && typeof value.movementId === "string" && value.choice && !kept.has(value.movementId)) kept.set(value.movementId, value);
  }
  return kept;
}

const lineOf = (question: StatementQuestion): Pick<Movement, "movementDate" | "amount" | "narrative"> => ({ movementDate: question.date, amount: formatPence(question.direction === "out" ? -question.amountPence : question.amountPence), narrative: question.narrative });

/**
 * The proposed answer of each line, checked again now: a category still usable, a loan still owed, an item that still fits.
 * An unpaid item with this very name and amount, or the pay of a run, comes first (filed as a cost, it would count twice), then what the line
 * plainly says (GST, a loan), then the reader's answer, then the owner's rules and history. A line none of them knows has no proposal.
 */
async function proposalsFor(context: BankContext, questions: readonly StatementQuestion[], openItems: readonly OpenItem[], alone: ReadonlySet<string>, paysOne: ReadonlySet<string>, actor: OnboardingActor, dependencies: ReviewDependencies): Promise<Record<string, LineProposalView>> {
  const kept = await keptProposals(dependencies.workerQueue, context.businessId);
  const headings = new Map((await context.headings.listByBusinessId(context.businessId)).filter((heading) => heading.isActive && heading.blockedReason === null).map((heading) => [heading.id, heading.displayName]));
  const kinds = new Set([...kept.values()].map((value) => value.choice.kind));
  const loans = kinds.has("loan") ? new Map((await listLoans(context.businessId, actor, dependencies)).filter((loan) => loan.isActive && loan.outstandingPence > 0).map((loan) => [loan.id, loan.lender])) : new Map<string, string>();
  const accounts = kinds.has("transfer") ? new Map((await context.money.listAccounts(context.businessId)).filter((account) => account.isActive).map((account) => [account.id, account.name])) : new Map<string, string>();
  const toReceive = questions.some((question) => question.direction === "in") ? await loansToReceive(context, context.businessId) : [];
  /** GST or a loan coming in, when the line says so itself or a loan written down is waiting for this amount. */
  const plain = async (question: StatementQuestion): Promise<Pick<LineProposalView, "choice" | "label"> | null> => {
    const says = plainlyControl(question.narrative, question.direction === "out" ? -question.amountPence : question.amountPence);
    if (says === "gst" && await settlesGst(context.profile, context.businessId, question.date)) return { choice: { kind: "gst" }, label: "" };
    if (question.direction === "out" || says === "gst") return null;
    const { choice, label, written } = await loanReceived(context, { movementDate: question.date, amount: formatPence(question.amountPence), narrative: question.narrative }, toReceive);
    return says === "loan_in" || written ? { choice, label } : null;
  };
  const labelOf = (choice: ReviewChoice, question: StatementQuestion): string | null => {
    switch (choice.kind) {
      case "category": return headings.get(choice.headingId) ?? null;
      case "invoice": return question.answers.find((answer) => answer.kind === "item" && answer.source === choice.source && answer.itemId === choice.itemId)?.label ?? null;
      case "owner_in": return question.direction === "in" ? "" : null;
      case "owner_out": return question.direction === "out" ? "" : null;
      case "loan": return question.direction === "out" ? loans.get(choice.loanId) ?? null : null;
      case "gst": return "";
      case "loan_in": return question.direction === "in" ? choice.lender ?? toReceive.find((loan) => loan.id === choice.loanId)?.lender ?? null : null;
      case "transfer": return choice.accountId === question.accountId ? null : accounts.get(choice.accountId) ?? null;
      default: return null;
    }
  };
  const proposals: Record<string, LineProposalView> = {};
  for (const question of questions) {
    const together = (choice: ReviewChoice) => choice.kind === "invoice" ? paysOne.has(question.movementId) : TOGETHER_KINDS.includes(choice.kind) && !alone.has(question.movementId);
    // The reader was asked about the whole line, and so is what the line says of itself.
    const part = question.ofPence !== undefined;
    const fromReader = part ? undefined : kept.get(question.movementId);
    const says = part || question.suggested?.basis === "invoice" ? null : await plain(question);
    if (says) {
      proposals[question.movementId] = { ...says, basis: "text", reason: null, locale: null, ruleText: null, source: null, sure: true, together: false };
      continue;
    }
    const label = fromReader && fromReader.updatedAt === question.updatedAt ? labelOf(fromReader.choice, question) : null;
    // The invoice of somebody the line names is still to pay: that or the category the reader says, the owner chooses.
    const asks = label !== null && question.suggested?.basis !== "invoice" && question.answers.some(paysInvoice);
    const pay = fromReader?.choice.kind === "category" && label !== null && question.suggested?.basis !== "invoice" ? await payrollPaidAs(context, lineOf(question), fromReader.choice.headingId, openItems, dependencies) : null;
    if (pay) {
      proposals[question.movementId] = { choice: pay.choice, label: pay.label, basis: "invoice", reason: null, locale: null, ruleText: null, source: null, sure: pay.exact, together: false };
    } else if (asks && (fromReader?.choice.kind === "category" || fromReader?.choice.kind === "invoice")) {
      const { choice } = fromReader;
      if (choice.kind === "category") {
        const others = question.answers.filter((answer) => answer.kind === "heading" && answer.headingId !== choice.headingId);
        question.answers = [...question.answers.filter((answer) => answer.kind === "item"), { kind: "heading" as const, label: label!, headingId: choice.headingId }, ...others].slice(0, MAX_ANSWERS);
      }
    } else if (fromReader && label !== null && question.suggested?.basis !== "invoice") {
      // The transfer category may have been learned since the reader was asked.
      const choice: ReviewChoice = fromReader.choice.kind === "transfer" && !headings.has(fromReader.choice.headingId ?? "") ? { ...fromReader.choice, headingId: null } : fromReader.choice;
      proposals[question.movementId] = {
        choice, label, basis: "reader", reason: fromReader.reason, locale: fromReader.locale,
        ruleText: choice.kind === "category" ? acceptedRuleText(fromReader.ruleText, question.narrative) : null,
        source: fromReader.source, sure: fromReader.agreement !== "none", together: together(choice),
      };
    } else if (question.suggested) {
      const { basis, answer, unsure } = question.suggested;
      const choice: ReviewChoice = answer.kind === "heading" ? { kind: "category", headingId: answer.headingId } : { kind: "invoice", source: answer.source, itemId: answer.itemId };
      proposals[question.movementId] = { choice, label: answer.label, basis, reason: null, locale: null, ruleText: null, source: null, sure: !unsure, together: together(choice) };
    }
  }
  return proposals;
}

/** «Por revisar»: the waiting lines with their proposed and one-tap answers, and the latest lines a rule or the reader filed. */
export async function reviewQueue(businessId: BusinessId, limit: number, actor: OnboardingActor, dependencies: ReviewDependencies = {}): Promise<ReviewQueue> {
  const context = await authorizeBank(businessId, actor, dependencies, "read_finance");
  const data = { money: context.money, bank: context.bank };
  const { questions, total } = await statementQuestions(context.businessId, { data, tenancy: context.tenancy, headings: context.headings, chart: dependencies.chart, sources: () => openItemSources(context) }, limit);
  const open = new Set((await context.money.listYears(context.businessId)).filter((year) => year.status === "open").map((year) => year.id));
  const rules = new Map((await context.bank.listRules(context.businessId)).map((rule) => [rule.id, rule]));
  const headings = new Map((await context.headings.listByBusinessId(context.businessId)).map((heading) => [heading.id, heading]));
  const byRule = (await movementsInRange(data, context.businessId, WHOLE_HISTORY))
    .filter((movement) => movement.origin === "statement" && movement.codedByRuleId && movement.headingId && open.has(movement.financialYearId))
    .sort((left, right) => right.movementDate.localeCompare(left.movementDate) || left.id.localeCompare(right.id))
    .slice(0, RULE_LINES_SHOWN)
    .map((movement) => ({
      movementId: movement.id,
      date: movement.movementDate,
      narrative: movement.narrative,
      amountPence: penceOf(movement),
      headingName: headings.get(movement.headingId!)?.displayName ?? "",
      ruleId: movement.codedByRuleId!,
      ruleText: rules.get(movement.codedByRuleId!)?.descriptionContains ?? "",
    }));
  const filed = await readerFiled(context.tenancy, context.businessId);
  const byReader: ReaderCodedLine[] = [];
  if (filed.size > 0) {
    for (const movement of await movementsInRange(data, context.businessId, WHOLE_HISTORY)) {
      const by = filed.get(movement.id);
      if (!by || movement.origin !== "statement" || !open.has(movement.financialYearId) || !standsAsReaderLeft(movement, by)) continue;
      byReader.push({ movementId: movement.id, date: movement.movementDate, narrative: movement.narrative, amountPence: penceOf(movement), headingName: headings.get(movement.headingId!)?.displayName ?? "" });
    }
    byReader.sort((left, right) => right.date.localeCompare(left.date) || left.movementId.localeCompare(right.movementId));
  }
  const withReader = await linesBeingClassified(dependencies.workerQueue, context.businessId);
  const classifying = questions.map((question) => question.movementId).filter((id) => withReader.has(id));
  const openItems = questions.length > 0 ? await openItemsOf(context.businessId, await openItemSources(context)) : [];
  const waiting = openItems.length > 0 ? await waitingRests(data, context.businessId) : [];
  const shown = new Set(questions.filter((question) => question.suggested?.basis === "invoice" && question.ofPence === undefined).map((question) => question.movementId));
  const paysOne = new Set(waiting.filter((line) => shown.has(line.id) && onlyItemPaidBy(line, openItems, waiting)).map((line) => line.id));
  const tooBig = questions.filter((question) => question.amountPence > AUTO_CLASSIFY_MAX_PENCE && !paysOne.has(question.movementId)).map((question) => question.movementId);
  const mayPay = questions
    .filter((question) => mayPayOpenItem(lineOf(question), openItems))
    .map((question) => question.movementId);
  const alone = new Set([...tooBig, ...mayPay, ...questions.filter((question) => question.ofPence !== undefined).map((question) => question.movementId)]);
  const proposals = await proposalsFor(context, questions, openItems, alone, paysOne, actor, dependencies);
  const alike: Record<string, string> = {};
  for (const question of questions) {
    // What is looked at one by one, or says nothing, stands on its own.
    const proposal = proposals[question.movementId];
    if (!question.narrative || alone.has(question.movementId) || (proposal && !proposal.together)) continue;
    alike[question.movementId] = JSON.stringify([normaliseDescription(question.narrative), question.direction, question.accountId, proposal?.choice ?? null]);
  }
  return { lines: questions, total, proposals, alike, byRule, byReader: byReader.slice(0, RULE_LINES_SHOWN), classifying, tooBig, mayPay,
    gst: await settlesGst(context.profile, context.businessId, new Date().toISOString().slice(0, 10)),
    owed: openItems.filter((item) => (isInvoice(item.source) || isPayroll(item.source)) && !item.abroad).map((item) => ({ source: item.source, itemId: item.id, label: openItemLabel(item), date: item.date, leftPence: item.outstandingPence })),
    aiEnabled: dependencies.aiEnabled ?? Boolean(dependencies.ai),
    canEdit: await authorizeBank(businessId, actor, dependencies, "edit_finance").then(() => true, () => false),
    readerOnline: classifying.length > 0 && await dependencies.workerQueue!.online(),
  };
}
