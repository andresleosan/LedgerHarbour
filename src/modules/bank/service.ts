import type { OnboardingActor } from "../tenancy/business-service";
import type { BusinessId } from "../tenancy/types";
import type { Allocation, OpenItem } from "../registry/contract";
import { createAllocationReader, createAllocationWriter } from "./allocations";
import { BankError, BANK_ERROR_CODES, authorizeBank, guarded, type BankDependencies } from "./context";
import { suggestForMovement, type Suggestion } from "./suggestions";

/** Allocations of one line, for a signed-in reader of the business. */
export async function listMovementAllocations(businessId: BusinessId, movementId: string, actor: OnboardingActor, dependencies: BankDependencies = {}): Promise<Allocation[]> {
  const context = await authorizeBank(businessId, actor, dependencies, "read_finance");
  return guarded(async () => {
    if (!(typeof movementId === "string" && (await context.money.findMovement(movementId, context.businessId)))) throw new BankError(BANK_ERROR_CODES.MOVEMENT_NOT_FOUND);
    return createAllocationReader(context.bank, context.money).forMovement(context.businessId, movementId);
  });
}

/** Splits one line across open items (invoices, takings, loans...). Sign follows the line; amounts here are magnitudes or signed pence. */
export async function allocateMovement(businessId: BusinessId, movementId: string, parts: Array<{ source: string; itemId: string; amountPence: number }>, actor: OnboardingActor, dependencies: BankDependencies = {}): Promise<Allocation[]> {
  const context = await authorizeBank(businessId, actor, dependencies, "edit_finance");
  return guarded(() => createAllocationWriter(context.bank, { money: context.money, ledger: context.ledger, tenancy: context.tenancy, sources: context.sources }).allocate(context.businessId, movementId, parts, context.actorId));
}

/** Everything still owing or expected, from every registered source, so a line can be matched by hand. */
export async function listOpenItems(businessId: BusinessId, actor: OnboardingActor, dependencies: BankDependencies = {}): Promise<OpenItem[]> {
  const context = await authorizeBank(businessId, actor, dependencies, "read_finance");
  return guarded(async () => {
    const sources = await (context.sources ? context.sources() : import("../registry").then((module) => module.registry.openItemSources));
    // One source after another: several readers of one connection, or one transaction, can see each other's half-read rows.
    const items: OpenItem[] = [];
    for (const source of sources) for (const item of await source.list(context.businessId)) {
      const shown = { ...item };
      delete shown.partsPence;
      items.push(shown);
    }
    return items;
  });
}

/** What the app proposes for one line (AUT-3, AUT-4, AUT-6). Nothing is applied. */
export async function suggestionsFor(businessId: BusinessId, movementId: string, actor: OnboardingActor, dependencies: BankDependencies = {}): Promise<Suggestion[]> {
  const context = await authorizeBank(businessId, actor, dependencies, "read_finance");
  return guarded(async () => {
    const movement = typeof movementId === "string" ? await context.money.findMovement(movementId, context.businessId) : null;
    if (!movement) throw new BankError(BANK_ERROR_CODES.MOVEMENT_NOT_FOUND);
    return suggestForMovement(context.businessId, movementId, { ...dependencies, money: context.money, bank: context.bank, headings: context.headings, sources: context.sources });
  });
}
