import type { OnboardingActor } from "../tenancy/business-service";
import type { BusinessId } from "../tenancy/types";
import { codeStatementMovement } from "../accounting/statement-import-service";
import { ALLOCATION_ERROR_CODES, AllocationError, createAllocationWriter } from "./allocations";
import { BANK_ERROR_CODES, BankError, authorizeBank, guarded, mapBankError, penceOf, type BankDependencies } from "./context";

/** What the owner accepted for one line: a heading, or an open item the line pays. */
export type Confirmation =
  | { movementId: string; heading: string }
  | { movementId: string; source: string; itemId: string };

export interface ConfirmationResult {
  movementId: string;
  ok: boolean;
  /** The error code of a line that was refused; the other lines still went through. */
  code?: string;
}

/**
 * Applies the suggestions the owner confirmed, one line at a time (BNK-3 bulk confirm).
 * A suggestion is never applied by anything else; a refused line does not stop the rest.
 */
export async function confirmSuggestions(businessId: BusinessId, confirmations: Confirmation[], actor: OnboardingActor, dependencies: BankDependencies = {}): Promise<ConfirmationResult[]> {
  const context = await authorizeBank(businessId, actor, dependencies, "edit_finance");
  if (!Array.isArray(confirmations)) throw new BankError(BANK_ERROR_CODES.MOVEMENT_NOT_FOUND);
  const writer = (movementId: string) => createAllocationWriter(context.bank, { money: context.money, ledger: context.ledger, tenancy: context.tenancy, sources: context.sources, stillWaits: dependencies.stillWaits ?? (async () => {
    // A suggestion is for a line with no place yet: one filed meanwhile keeps what it was given.
    if ((await context.money.findMovement(movementId, context.businessId))?.headingId) throw new BankError(BANK_ERROR_CODES.LINE_NOT_WAITING);
  }) });
  const results: ConfirmationResult[] = [];
  for (const confirmation of confirmations) {
    try {
      await guarded(async () => {
        if ("heading" in confirmation) {
          await codeStatementMovement(context.businessId, confirmation.movementId, confirmation.heading, actor, dependencies);
          return;
        }
        const movement = await context.money.findMovement(confirmation.movementId, context.businessId);
        if (!movement || movement.deletedAt !== null) throw new BankError(BANK_ERROR_CODES.MOVEMENT_NOT_FOUND);
        const sources = await (context.sources ? context.sources() : import("../registry").then((module) => module.registry.openItemSources));
        const item = (await sources.find((source) => source.source === confirmation.source)?.list(context.businessId))?.find((candidate) => candidate.id === confirmation.itemId);
        if (!item) throw new AllocationError(ALLOCATION_ERROR_CODES.ITEM_NOT_FOUND);
        // The line pays as much of the item as it can, beside what it pays already; a smaller line leaves the rest owing.
        const parts = await context.bank.listAllocationsForMovement(context.businessId, movement.id);
        const paid = (rows: typeof parts) => rows.reduce((total, part) => total + Math.abs(part.amountPence), 0);
        const here = parts.filter((part) => part.source === confirmation.source && part.itemId === confirmation.itemId);
        await writer(movement.id).allocate(context.businessId, movement.id, [{ source: confirmation.source, itemId: confirmation.itemId, amountPence: Math.min(Math.abs(penceOf(movement)) - (paid(parts) - paid(here)), Math.abs(item.outstandingPence) + paid(here)) }], context.actorId);
      });
      results.push({ movementId: confirmation.movementId, ok: true });
    } catch (error) {
      const mapped = mapBankError(error) as { code?: string };
      results.push({ movementId: confirmation.movementId, ok: false, code: mapped.code ?? "FAILED" });
    }
  }
  return results;
}
