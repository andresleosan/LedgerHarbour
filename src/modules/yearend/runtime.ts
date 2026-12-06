import { and, eq, ne } from "drizzle-orm";

import { filingPacks } from "../../db/schema";
import { getPersistenceContext, type PersistenceContext } from "../persistence/repository-factory";
import type { YearEndDeps } from "./deps";

/** Marks the filing packs of a year invalid in PostgreSQL; in memory mode the filing records are Task 10's and the snapshot's invalid stamp is what they read. */
function invalidatePacksFor(persistence: PersistenceContext): YearEndDeps["invalidatePacks"] {
  const database = persistence.database;
  if (!database) return undefined;
  return async (businessId, yearId, reason) => {
    await database.update(filingPacks)
      .set({ status: "invalid", invalidatedAt: new Date(), invalidReason: `Year reopened: ${reason}`.slice(0, 500) })
      .where(and(eq(filingPacks.businessId, businessId), eq(filingPacks.financialYearId, yearId), ne(filingPacks.status, "invalid")));
  };
}

export function yearEndDepsFor(persistence: PersistenceContext): YearEndDeps {
  return {
    repository: persistence.yearEndRepository,
    ledger: persistence.ledgerStore,
    chart: persistence.chartReader,
    profile: persistence.profileReader,
    money: persistence.moneyRepository,
    tenancy: persistence.tenancyRepository,
    allocations: persistence.allocationReader,
    // Loaded lazily: the registry imports this module's registration.
    openItemSources: async () => (await import("../registry")).registry.openItemSources,
    closeChecks: async () => (await import("../registry")).registry.closeChecks,
    invalidatePacks: invalidatePacksFor(persistence),
  };
}

export const runtimeYearEndDeps = (): YearEndDeps => yearEndDepsFor(getPersistenceContext());
