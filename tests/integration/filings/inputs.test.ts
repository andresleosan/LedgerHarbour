import { describe, expect, it } from "vitest";

import { listFilingInputs, saveFilingInput } from "../../../src/modules/filings/inputs";
import { decryptIdentifier } from "../../../src/modules/security/identifier-crypto";
import { filingHarness, MODES } from "../../helpers/synthetic/filings";

const SSN = "SS-7654321";
const owner = (ssn: string) => [{ name: "Owner One", socialSecurityNumber: ssn, residentialStatus: "Entitled", over25Hours: true }];

for (const [name, create] of MODES) {
  describe(`filing inputs: ${name}`, () => {
    it("stores an identifier as ciphertext, shows it masked to anyone but the identifier holder, and audits the plain read", async () => {
      const mode = await create();
      try {
        const h = await filingHarness("S1", mode);
        await saveFilingInput(h.businessId, h.yearId, "manpower_owners", owner(SSN), h.ownerId, h.deps);

        const row = await h.persistence.yearEndRepository.getAnswer(h.businessId, h.yearId, "filing:manpower_owners");
        const stored = JSON.stringify(row?.answer);
        expect(stored).not.toContain(SSN);
        expect(decryptIdentifier((row!.answer as Array<{ socialSecurityNumber: string }>)[0].socialSecurityNumber)).toBe(SSN);

        const viewer = await h.addMember("viewer");
        const bookkeeper = await h.addMember("general_admin");
        const accountant = await h.addMember("accountant");
        for (const reader of [viewer, bookkeeper, accountant]) {
          const seen = await listFilingInputs(h.businessId, h.yearId, reader, h.deps);
          expect(JSON.stringify(seen)).not.toContain(SSN);
          expect((seen.manpower_owners as Array<{ socialSecurityNumber: string }>)[0].socialSecurityNumber).toBe("*******321");
        }
        const before = (await h.persistence.tenancyRepository.listAuditEvents(h.businessId)).filter((event) => event.type === "filing_input_identifier_read").length;
        const plain = await listFilingInputs(h.businessId, h.yearId, h.ownerId, h.deps);
        expect((plain.manpower_owners as Array<{ socialSecurityNumber: string }>)[0].socialSecurityNumber).toBe(SSN);
        const events = (await h.persistence.tenancyRepository.listAuditEvents(h.businessId)).filter((event) => event.type === "filing_input_identifier_read");
        expect(events).toHaveLength(before + 1);
        expect(JSON.stringify(await h.persistence.tenancyRepository.listAuditEvents(h.businessId))).not.toContain(SSN);

        // Sending the masked number back keeps the stored one; saving the same number twice is idempotent in meaning.
        await saveFilingInput(h.businessId, h.yearId, "manpower_owners", owner("*******321"), h.ownerId, h.deps);
        const again = await listFilingInputs(h.businessId, h.yearId, h.ownerId, h.deps);
        expect((again.manpower_owners as Array<{ socialSecurityNumber: string }>)[0].socialSecurityNumber).toBe(SSN);
        // Two owners shown with the same mask cannot be told apart, so a masked save for them is refused rather than guessed.
        await saveFilingInput(h.businessId, h.yearId, "manpower_owners", [...owner(SSN), { ...owner("SS-0000321")[0], name: "Owner Two" }], h.ownerId, h.deps);
        await expect(saveFilingInput(h.businessId, h.yearId, "manpower_owners", [...owner("*******321"), { ...owner("*******321")[0], name: "Owner Two" }], h.ownerId, h.deps)).rejects.toMatchObject({ code: "INVALID_REQUEST" });
        await expect(saveFilingInput(h.businessId, h.yearId, "manpower_owners", owner("*******999").concat(owner("*******888")), h.ownerId, h.deps)).rejects.toMatchObject({ code: "INVALID_REQUEST" });
      } finally {
        await mode.close();
      }
    }, 90_000);

    it("refuses a shape that is not the strict one of its key", async () => {
      const mode = await create();
      try {
        const h = await filingHarness("S1", mode);
        const save = (key: string, value: unknown) => saveFilingInput(h.businessId, h.yearId, key, value, h.ownerId, h.deps);
        await expect(save("not_a_key", {})).rejects.toMatchObject({ code: "INVALID_REQUEST" });
        await expect(save("assessment", { firstPaymentPence: "250" })).rejects.toMatchObject({ code: "INVALID_REQUEST" });
        await expect(save("assessment", { firstPaymentPence: 250, tin: "TIN-1" })).rejects.toMatchObject({ code: "INVALID_REQUEST" });
        await expect(save("benefits_in_kind", [{ employeeId: "e1", kind: "boat", valuePence: 1 }])).rejects.toMatchObject({ code: "INVALID_REQUEST" });
        await expect(save("annual_confirmation", { directors: "A" })).rejects.toMatchObject({ code: "INVALID_REQUEST" });
        await expect(save("manpower_owners", [{ name: "A", socialSecurityNumber: SSN, residentialStatus: "x", over25Hours: "yes" }])).rejects.toMatchObject({ code: "INVALID_REQUEST" });
        const viewer = await h.addMember("viewer");
        await expect(saveFilingInput(h.businessId, h.yearId, "assessment", { firstPaymentPence: 1 }, viewer, h.deps)).rejects.toMatchObject({ code: "INSUFFICIENT_CAPABILITY" });
        await save("assessment", { firstPaymentPence: 250 });
        expect((await listFilingInputs(h.businessId, h.yearId, h.ownerId, h.deps)).assessment).toEqual({ firstPaymentPence: 250 });
      } finally {
        await mode.close();
      }
    }, 90_000);
  });
}
