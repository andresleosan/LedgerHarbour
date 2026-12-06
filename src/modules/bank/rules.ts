import { randomUUID } from "node:crypto";

import type { OnboardingActor } from "../tenancy/business-service";
import type { BusinessId } from "../tenancy/types";
import { MONEY_ERROR_CODES, MoneyError, type Movement } from "../accounting/money-repository";
import type { GstTreatment } from "../gst/contract";
import { BANK_ERROR_CODES, BankError, appendAudit, authorizeBank, guarded, movementsInRange, penceOf, type BankContext, type BankDependencies } from "./context";
import type { CodingRule, RuleDirection } from "./repository";

export interface CodingRuleInput {
  /** Matches when a line's description contains this text, ignoring case and extra spaces. */
  descriptionContains: string;
  direction?: RuleDirection;
  moneyAccountId?: string | null;
  contactId?: string | null;
  headingId: string;
  gstTreatment?: GstTreatment | null;
  priority?: number;
}

const GST_TREATMENTS: readonly GstTreatment[] = ["standard", "zero_rated", "exempt", "outside_scope", "import_goods", "reverse_charge_services", "ise_supply", "unregistered_supplier"];
const DIRECTIONS: readonly RuleDirection[] = ["in", "out", "any"];

async function usableHeading(context: BankContext, headingId: unknown): Promise<string> {
  const heading = typeof headingId === "string" && headingId ? await context.headings.findById(headingId, context.businessId) : null;
  if (!heading) throw new MoneyError(MONEY_ERROR_CODES.HEADING_NOT_FOUND);
  if (!heading.isActive || heading.blockedReason !== null) throw new MoneyError(MONEY_ERROR_CODES.HEADING_NOT_USABLE);
  return heading.id;
}

/** Saves a rule: description contains text, money in or out, then this heading (AUT-3). It applies to later imports. */
export async function createCodingRule(businessId: BusinessId, input: CodingRuleInput, actor: OnboardingActor, dependencies: BankDependencies = {}): Promise<CodingRule> {
  const context = await authorizeBank(businessId, actor, dependencies, "edit_finance");
  return guarded(async () => {
    const text = typeof input?.descriptionContains === "string" ? input.descriptionContains.trim().replace(/\s+/g, " ") : "";
    const direction = input?.direction ?? "any";
    const priority = input?.priority ?? 0;
    const gstTreatment = input?.gstTreatment ?? null;
    if (text.length < 1 || text.length > 200 || !DIRECTIONS.includes(direction) || !Number.isSafeInteger(priority)) throw new BankError(BANK_ERROR_CODES.INVALID_RULE);
    if (gstTreatment !== null && !GST_TREATMENTS.includes(gstTreatment)) throw new BankError(BANK_ERROR_CODES.INVALID_RULE);
    const headingId = await usableHeading(context, input.headingId);
    const moneyAccountId = input.moneyAccountId ?? null;
    if (moneyAccountId !== null && !(await context.money.findAccount(moneyAccountId, context.businessId))) throw new BankError(BANK_ERROR_CODES.ACCOUNT_NOT_FOUND);
    const now = new Date().toISOString();
    const rule = await context.bank.createRule({
      id: randomUUID(), businessId: context.businessId, descriptionContains: text, direction, moneyAccountId, contactId: input.contactId ?? null,
      headingId, accountId: null, gstTreatment, priority, isActive: true, deactivatedAt: null, createdBy: context.actorId, createdAt: now, updatedAt: now,
    });
    await appendAudit(context, { type: "coding_rule_created", entityId: rule.id, metadata: { direction, headingId } });
    return rule;
  });
}

/** The owner has just coded a statement line and keeps the choice as a rule for the next ones. */
export async function createRuleFromMovement(businessId: BusinessId, movementId: string, options: { descriptionContains?: string; gstTreatment?: GstTreatment | null }, actor: OnboardingActor, dependencies: BankDependencies = {}): Promise<CodingRule> {
  const context = await authorizeBank(businessId, actor, dependencies, "edit_finance");
  const movement = await guarded(async () => {
    const found = typeof movementId === "string" ? await context.money.findMovement(movementId, context.businessId) : null;
    if (!found || found.deletedAt !== null) throw new BankError(BANK_ERROR_CODES.MOVEMENT_NOT_FOUND);
    if (found.headingId === null) throw new BankError(BANK_ERROR_CODES.INVALID_RULE);
    return found;
  });
  return createCodingRule(businessId, {
    descriptionContains: options?.descriptionContains ?? movement.narrative,
    direction: penceOf(movement) < 0 ? "out" : "in",
    moneyAccountId: movement.moneyAccountId,
    headingId: movement.headingId!,
    gstTreatment: options?.gstTreatment ?? null,
  }, actor, dependencies);
}

export async function listCodingRules(businessId: BusinessId, actor: OnboardingActor, dependencies: BankDependencies = {}): Promise<CodingRule[]> {
  const context = await authorizeBank(businessId, actor, dependencies, "read_finance");
  return guarded(() => context.bank.listRules(context.businessId));
}

async function pastEffects(context: BankContext, ruleId: string): Promise<Movement[]> {
  const everything = await movementsInRange(context, context.businessId, { from: "0000-01-01", to: "9999-12-31" });
  return everything.filter((movement) => movement.codedByRuleId === ruleId);
}

/** Movements a rule coded, as they stand now. */
export async function listRulePastEffects(businessId: BusinessId, ruleId: string, actor: OnboardingActor, dependencies: BankDependencies = {}): Promise<Movement[]> {
  const context = await authorizeBank(businessId, actor, dependencies, "read_finance");
  return guarded(async () => {
    if (!(await context.bank.findRule(context.businessId, ruleId))) throw new BankError(BANK_ERROR_CODES.RULE_NOT_FOUND);
    return pastEffects(context, ruleId);
  });
}

/**
 * Switches a rule on or off. Off stops it coding later lines and lists what it already coded;
 * those movements are not changed.
 */
export async function setCodingRuleActive(businessId: BusinessId, ruleId: string, isActive: boolean, actor: OnboardingActor, dependencies: BankDependencies = {}): Promise<{ rule: CodingRule; pastEffects: Movement[] }> {
  const context = await authorizeBank(businessId, actor, dependencies, "edit_finance");
  return guarded(async () => {
    const rule = typeof ruleId === "string" ? await context.bank.findRule(context.businessId, ruleId) : null;
    if (!rule) throw new BankError(BANK_ERROR_CODES.RULE_NOT_FOUND);
    const now = new Date().toISOString();
    const saved = rule.isActive === isActive ? rule : await context.bank.updateRule({ ...rule, isActive, deactivatedAt: isActive ? null : now, updatedAt: now });
    if (rule.isActive !== isActive) await appendAudit(context, { type: isActive ? "coding_rule_activated" : "coding_rule_deactivated", entityId: rule.id });
    return { rule: saved, pastEffects: isActive ? [] : await pastEffects(context, rule.id) };
  });
}
