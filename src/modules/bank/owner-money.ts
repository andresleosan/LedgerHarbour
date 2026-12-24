import type { OnboardingActor } from "../tenancy/business-service";
import type { BusinessId } from "../tenancy/types";
import { MONEY_ERROR_CODES, MOVEMENT_KINDS, MoneyError, type Movement, type MovementKind } from "../accounting/money-repository";
import { assertMovementDateOpen } from "../accounting/money-service";
import { CONTROL } from "../ledger/standard-chart";
import type { AccountKey } from "../ledger/contract";
import { emit } from "../registry/contract";
import { releaseControlLine } from "./control-lines";
import { BANK_ERROR_CODES, BankError, appendAudit, authorizeBank, guarded, mapBankError, movementsInRange, penceOf, type BankDependencies } from "./context";

/** Which way money must move for a kind: owner_in is money in, the other two are money out. */
const DIRECTION: Record<Exclude<MovementKind, "ordinary">, 1 | -1> = { owner_in: 1, owner_out: -1, loan_repayment: -1 };

/**
 * Marks a statement line as money the owner put in, money the owner took out, or a loan repayment (BNK-4, BNK-5).
 * Such a line needs no heading, so any heading or rule code it had is cleared. `ordinary` puts it back in the tray, as it does a
 * line settled as GST or as a loan received.
 */
export async function setMovementKind(businessId: BusinessId, movementId: string, kind: MovementKind, actor: OnboardingActor, dependencies: BankDependencies = {}): Promise<Movement> {
  const context = await authorizeBank(businessId, actor, dependencies, "edit_finance");
  let saved: Movement;
  try {
    saved = await context.money.transaction(() => context.bank.transaction(async () => {
      if (!MOVEMENT_KINDS.includes(kind)) throw new BankError(BANK_ERROR_CODES.INVALID_KIND);
      const current = typeof movementId === "string" ? await context.money.findMovement(movementId, context.businessId) : null;
      if (!current || current.deletedAt !== null) throw new BankError(BANK_ERROR_CODES.MOVEMENT_NOT_FOUND);
      if (current.origin !== "statement") throw new BankError(BANK_ERROR_CODES.MOVEMENT_NOT_STATEMENT);
      if (current.transferGroupId !== null) throw new MoneyError(MONEY_ERROR_CODES.MOVEMENT_ORIGIN_NOT_EDITABLE);
      if ((await context.money.findYear(current.financialYearId, context.businessId))?.status !== "open") throw new MoneyError(MONEY_ERROR_CODES.FINANCIAL_YEAR_CLOSED);
      await assertMovementDateOpen(context, current.movementDate);
      if (kind !== "ordinary" && Math.sign(penceOf(current)) !== DIRECTION[kind]) throw new BankError(BANK_ERROR_CODES.INVALID_KIND);
      if (kind !== "ordinary" && (await context.bank.listAllocationsForMovement(context.businessId, current.id)).length > 0) throw new BankError(BANK_ERROR_CODES.MOVEMENT_ALLOCATED);
      const next: Movement = { ...current, updatedAt: new Date().toISOString() };
      if (kind === "ordinary") { delete next.kind; await releaseControlLine(context, current.id); }
      else Object.assign(next, { kind, headingId: null, codedByRuleId: null });
      const updated = await context.money.updateMovement(next, context.businessId);
      await appendAudit(context, { type: "movement_kind_set", entityId: updated.id, metadata: { kind } });
      return updated;
    }));
  } catch (error) {
    throw mapBankError(error);
  }
  await emit({ kind: "movement_saved", businessId: context.businessId, movementId: saved.id }, context.actorId, { tenancy: context.tenancy });
  return saved;
}

export interface OwnerMoneyLine {
  movement: Movement;
  /** What the line is to the owner, in the words a screen uses. */
  label: "owner_put_in" | "owner_took_out";
  /** Always false: these lines are never waiting for a heading. */
  needsHeading: false;
  /** The ledger account the line moves for this legal form: capital or drawings for a sole trader or partner, the director's loan for a company. */
  account: AccountKey;
}

/** Money the owner put in or took out in a range, with the account each moves for this business's legal form (BNK-4). */
export async function listOwnerMoney(businessId: BusinessId, range: { from: string; to: string }, actor: OnboardingActor, dependencies: BankDependencies = {}): Promise<OwnerMoneyLine[]> {
  const context = await authorizeBank(businessId, actor, dependencies, "read_finance");
  return guarded(async () => {
    const { legalForm } = await context.profile.profileAt(context.businessId, range.to);
    const movements = (await movementsInRange(context, context.businessId, range)).filter((movement) => movement.kind === "owner_in" || movement.kind === "owner_out");
    return movements.map((movement) => ({
      movement,
      label: movement.kind === "owner_in" ? ("owner_put_in" as const) : ("owner_took_out" as const),
      needsHeading: false as const,
      account: legalForm === "company" ? CONTROL.directorLoan : movement.kind === "owner_in" ? CONTROL.ownerCapital : CONTROL.ownerDrawings,
    }));
  });
}
