import { createFakeEmailSender, type FakeEmailSender } from "../../../src/modules/email/sender";
import type { PersistenceContext } from "../../../src/modules/persistence/repository-factory";
import type { ProfileDependencies } from "../../../src/modules/profile/dependencies";
import { saveProfileAnswers } from "../../../src/modules/profile/service";
import type { BusinessId, UserId } from "../../../src/modules/tenancy/types";
import type { SyntheticKind } from "../synthetic-books";

/** The profile services wired to a test persistence context, with a fake email sender and a fixed clock. */
export function profileDepsFor(persistence: PersistenceContext, today = "2026-12-06"): ProfileDependencies & { email: FakeEmailSender } {
  return { repository: persistence.profileRepository, tenancy: persistence.tenancyRepository, ledger: persistence.ledgerStore, chart: persistence.chartReader, email: createFakeEmailSender(), today: () => today };
}

const ANSWERS: Record<SyntheticKind, Array<{ key: string; value: string; effectiveFrom: string }>> = {
  S1: [{ key: "legal_form", value: "sole_trader", effectiveFrom: "2026-01-01" }],
  S2: [
    { key: "legal_form", value: "sole_trader", effectiveFrom: "2026-01-01" },
    { key: "gst_registered", value: "true", effectiveFrom: "2026-07-01" },
    { key: "gst_scheme", value: "invoice", effectiveFrom: "2026-07-01" },
    { key: "gst_frequency", value: "quarterly", effectiveFrom: "2026-07-01" },
  ],
  C1: [
    { key: "legal_form", value: "company", effectiveFrom: "2026-01-01" },
    { key: "company_activity", value: "none", effectiveFrom: "2026-01-01" },
    { key: "jersey_resident", value: "true", effectiveFrom: "2026-01-01" },
  ],
  E: [
    { key: "legal_form", value: "sole_trader", effectiveFrom: "2026-01-01" },
    { key: "employer", value: "true", effectiveFrom: "2026-01-01" },
  ],
};

/** Writes the profile answers of a synthetic kind (GST from 2026-07-01 for S2, employer for E). */
export async function writeSyntheticProfile(kind: SyntheticKind, persistence: PersistenceContext, books: { businessId: BusinessId; ownerId: UserId }, deps = profileDepsFor(persistence)): Promise<void> {
  await saveProfileAnswers(books.businessId, { answers: ANSWERS[kind] }, books.ownerId, deps);
}
