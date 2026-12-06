import { randomUUID } from "node:crypto";

import type { PersistenceContext } from "../../src/modules/persistence/repository-factory";
import { resolveOnboardingActor } from "../../src/modules/tenancy/business-service";
import type { BusinessId, UserId } from "../../src/modules/tenancy/types";
import { createApprovedBusiness } from "./business-fixtures";

export type SyntheticKind = "S1" | "S2" | "C1" | "E";

const NAMES: Record<SyntheticKind, string> = {
  S1: "Harbour Bakes (sole trader, no GST)",
  S2: "Harbour Bakes (sole trader, GST)",
  C1: "Harbour Bakes Ltd (company)",
  E: "Harbour Bakes with staff",
};

/**
 * An invented business with year 2026-01-01 to 2026-12-31, one bank and one cash account.
 * Each workstream adds its own records in `tests/helpers/synthetic/<slug>.ts`.
 * Profile answers for the kind (legal form, GST from 2026-07-01, employer) are written by the profile workstream.
 */
export async function syntheticBusiness(
  kind: SyntheticKind,
  persistence: PersistenceContext,
): Promise<{ businessId: BusinessId; ownerId: UserId; yearId: string; bankAccountId: string; cashAccountId: string }> {
  const suffix = randomUUID().slice(0, 8);
  const identity = { providerUserId: `synthetic-${kind.toLowerCase()}-${suffix}`, email: `synthetic-${kind.toLowerCase()}-${suffix}@example.test`, displayName: `Synthetic owner ${kind}`, emailVerified: true };
  const business = await createApprovedBusiness(persistence.tenancyRepository, `${NAMES[kind]} ${suffix}`, identity);
  const ownerId = await resolveOnboardingActor(persistence.tenancyRepository, identity);
  const now = new Date().toISOString();
  const year = await persistence.moneyRepository.createYear({ id: randomUUID(), businessId: business.id, startDate: "2026-01-01", endDate: "2026-12-31", status: "open", createdAt: now, updatedAt: now });
  const bank = await persistence.moneyRepository.createAccount({ id: randomUUID(), businessId: business.id, name: "Main bank", kind: "bank", sheetName: "Main Bank", isActive: true, createdAt: now, updatedAt: now });
  const cash = await persistence.moneyRepository.createAccount({ id: randomUUID(), businessId: business.id, name: "Till cash", kind: "cash", sheetName: "Cash", isActive: true, createdAt: now, updatedAt: now });
  return { businessId: business.id, ownerId, yearId: year.id, bankAccountId: bank.id, cashAccountId: cash.id };
}
