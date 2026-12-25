import type { FilingRepository } from "../filings/repository";
import type { ChartReader, LedgerStore } from "../ledger/contract";
import type { ProfileReader } from "../profile/contract";
import type { ProfileRepository } from "../profile/repository";
import type { AllocationReader } from "../registry/contract";
import type { SalesRepository } from "../sales/repository";
import type { OnboardingRepository } from "../tenancy/business-service";
import type { GstRepository } from "./repository";

export interface GstDependencies {
  ledger: LedgerStore;
  profiles: ProfileReader;
  /** Obligation periods, where a return is recorded as filed (FIL-13). */
  obligations: Pick<ProfileRepository, "listPeriods">;
  /** The returns as they were prepared and approved. */
  filings: Pick<FilingRepository, "listPackOutlines">;
  /** The answers of the profile, with the day each was given. */
  facts: Pick<ProfileRepository, "listFacts">;
  chart: Pick<ChartReader, "listAccounts">;
  allocations: AllocationReader;
  /** Which sale each credit note is of: only cash accounting asks. */
  sales: Pick<SalesRepository, "listInvoices">;
  repository: GstRepository;
  tenancy: OnboardingRepository;
}

/**
 * The pieces a caller leaves out come from the runtime persistence context; tests pass the pieces they
 * want to fake. Only the listed keys are read, so a computation never touches a repository it does not use.
 */
export async function resolveGstDependencies<K extends keyof GstDependencies>(
  overrides: Partial<GstDependencies>,
  keys: readonly K[],
): Promise<Pick<GstDependencies, K>> {
  const missing = keys.filter((key) => overrides[key] === undefined);
  const resolved: Partial<GstDependencies> = {};
  if (missing.length > 0) {
    // Loaded lazily: the persistence factory imports this module's repository.
    const { getPersistenceContext } = await import("../persistence/repository-factory");
    const context = getPersistenceContext();
    const runtime: GstDependencies = {
      ledger: context.ledgerStore,
      profiles: context.profileReader,
      obligations: context.profileRepository,
      filings: context.filingRepository,
      facts: context.profileRepository,
      chart: context.chartReader,
      allocations: context.allocationReader,
      sales: context.salesRepository,
      repository: context.gstRepository,
      tenancy: context.tenancyRepository,
    };
    for (const key of missing) (resolved as Record<string, unknown>)[key] = runtime[key];
  }
  for (const key of keys) if (overrides[key] !== undefined) (resolved as Record<string, unknown>)[key] = overrides[key];
  return resolved as Pick<GstDependencies, K>;
}
