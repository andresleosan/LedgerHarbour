import { describe, expect, it } from "vitest";

import { createPersistenceContext } from "../../../src/modules/persistence/repository-factory";
import { ProfileError } from "../../../src/modules/profile/errors";
import { saveProfileAnswers } from "../../../src/modules/profile/service";
import { salesLookupsFrom } from "../../../src/modules/sales/context";
import { profileDepsFor } from "../../helpers/synthetic/profile";
import { syntheticBusiness } from "../../helpers/synthetic-books";

// Synthetic books only: invented numbers, names and amounts.
describe("Gate B wiring of the profile (memory mode)", () => {
  it("refuses cash and annual accounting above the limit of the last 12 months of taxable sales, and still allows the invoice basis", async () => {
    const persistence = createPersistenceContext({ mode: "memory" });
    const books = await syntheticBusiness("S2", persistence);
    const deps = profileDepsFor(persistence);
    await persistence.ledgerStore.post({
      businessId: books.businessId, sourceKind: "takings", sourceId: "big-year", date: "2026-03-01", narrative: "A very large year",
      lines: [
        { account: "card_clearing", debitPence: 130_000_000, creditPence: 0 },
        { account: "income.sales", debitPence: 0, creditPence: 130_000_000, gstTreatment: "standard", gstSide: "sale" },
      ],
    });
    const attempt = (scheme: string) => saveProfileAnswers(books.businessId, { answers: [{ key: "gst_scheme", value: scheme, effectiveFrom: "2026-07-01" }] }, books.ownerId, deps);
    for (const scheme of ["cash", "annual"]) {
      const error = await attempt(scheme).then(() => null, (reason: unknown) => reason);
      expect(error).toBeInstanceOf(ProfileError);
      expect((error as ProfileError).code).toBe("GST_SCHEME_NOT_ALLOWED");
    }
    expect(await persistence.profileRepository.listFacts(books.businessId)).toEqual([]);
    await expect(attempt("invoice")).resolves.toBeDefined();
  });

  it("gives the sales invoices the business's own GST number and one contact per customer", async () => {
    const persistence = createPersistenceContext({ mode: "memory" });
    const books = await syntheticBusiness("S2", persistence);
    await saveProfileAnswers(books.businessId, { identifiers: { gstNumber: "GST-SYNTH-01" } }, books.ownerId, profileDepsFor(persistence));
    const lookups = salesLookupsFrom(persistence);
    expect(await lookups.supplierGstNumber!(books.businessId)).toBe("GST-SYNTH-01");
    expect(await lookups.supplierGstNumber!((await syntheticBusiness("S1", persistence)).businessId)).toBeNull();

    const first = await lookups.customerContactId!(books.businessId, "  Quayside Cafe ");
    expect(first).toBeTruthy();
    expect(await lookups.customerContactId!(books.businessId, "quayside   cafe")).toBe(first);
    expect(await persistence.purchasesRepository.findContactByName(books.businessId, "Quayside Cafe")).toMatchObject({ id: first, kind: "customer" });
  });
});
