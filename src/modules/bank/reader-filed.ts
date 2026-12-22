import type { Movement } from "../accounting/money-repository";
import type { OnboardingRepository } from "../tenancy/business-service";
import type { BusinessId } from "../tenancy/types";
import { AUTO_ACCEPT_AUDIT } from "../worker/auto-accept";

/** LH-082 (AUT-4): a line the reader filed by itself, as its audit says: when, where, and the version it left the line in. */
export interface ReaderFiled {
  at: string;
  headingId: string;
  /** The line's updatedAt as the reader's filing left it; null in an audit from before it was noted. */
  lineUpdatedAt: string | null;
}

/** The lines the reader filed by itself, with when and where it did (its latest such filing per line). */
export async function readerFiled(tenancy: Pick<OnboardingRepository, "listAuditEvents">, businessId: BusinessId): Promise<Map<string, ReaderFiled>> {
  const filed = new Map<string, ReaderFiled>();
  for (const event of await tenancy.listAuditEvents(businessId)) {
    if (event.type !== "review_proposal_accepted" || event.metadata?.by !== AUTO_ACCEPT_AUDIT.by || typeof event.metadata?.headingId !== "string") continue;
    const before = filed.get(event.entityId);
    if (!before || event.createdAt > before.at) filed.set(event.entityId, {
      at: event.createdAt, headingId: event.metadata.headingId, lineUpdatedAt: typeof event.metadata.lineUpdatedAt === "string" ? event.metadata.lineUpdatedAt : null,
    });
  }
  return filed;
}

/**
 * Still where the reader filed it and not changed since (by a person, a rule or anything else): the line's version is the
 * one the filing wrote. The audit's own time comes from another clock (the database's), so it is only used without it.
 */
export function standsAsReaderLeft(movement: Movement, filed: ReaderFiled): boolean {
  return movement.deletedAt === null && movement.headingId === filed.headingId && !movement.codedByRuleId && movement.transferGroupId === null
    && (filed.lineUpdatedAt === null ? movement.updatedAt <= filed.at : movement.updatedAt === filed.lineUpdatedAt);
}

/** Whether nobody but the reader has decided a line's category. */
export type OnlyReaderDecided = (movement: Movement) => boolean;

/**
 * Tells the lines whose category only the reader decided. What the app suggests is learned from people: a line the reader
 * filed counts as history only once a person has filed it, so the reader's guesses never feed later suggestions.
 */
export async function onlyReaderDecided(tenancy: Pick<OnboardingRepository, "listAuditEvents">, businessId: BusinessId): Promise<OnlyReaderDecided> {
  const filed = await readerFiled(tenancy, businessId);
  return (movement) => {
    const by = filed.get(movement.id);
    return by !== undefined && standsAsReaderLeft(movement, by);
  };
}
