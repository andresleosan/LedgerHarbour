import { describe, expect, it } from "vitest";

import { saveFilingInput } from "../../../src/modules/filings/inputs";
import { manpowerReturnBuilder, MANPOWER_OWNERS_INPUT, type ManpowerOwnersInput } from "../../../src/modules/filings/kinds/manpower-return";
import { buildPack } from "../../../src/modules/filings/pack";
import { extractPdfText } from "../../../src/modules/pdf/extract-text";
import { saveProfileAnswers } from "../../../src/modules/profile/service";
import { encryptIdentifier } from "../../../src/modules/security/identifier-crypto";
import { filingHarness, MODES, type FilingHarness } from "../../helpers/synthetic/filings";
import { profileDepsFor } from "../../helpers/synthetic/profile";

const REFERENCE = "REF-778899";
const SSN_ONE = "SSN-OWN-001";
const SSN_TWO = "SSN-OWN-002";

const owners = (): ManpowerOwnersInput => [
  { name: "Robin Placeholder", socialSecurityNumber: encryptIdentifier(SSN_ONE), residentialStatus: "Entitled", over25Hours: true },
  { name: "Sam Invented", socialSecurityNumber: encryptIdentifier(SSN_TWO), residentialStatus: "Registered", over25Hours: false },
];
const withBuilder = (h: FilingHarness) => ({ ...h.deps, builders: { manpower_return: manpowerReturnBuilder } });
const build = (h: FilingHarness, key: string, actor = h.ownerId) => buildPack(h.businessId, "manpower_return", key, actor, withBuilder(h));
const value = (pack: Awaited<ReturnType<typeof build>>, key: string) => pack.figures.find((figure) => figure.key === key)?.value;

async function ready(h: FilingHarness) {
  await saveProfileAnswers(h.businessId, { identifiers: { employerReference: REFERENCE } }, h.ownerId, profileDepsFor(h.persistence));
  await saveFilingInput(h.businessId, h.yearId, MANPOWER_OWNERS_INPUT, owners(), h.ownerId, h.deps);
}

for (const [name, create] of MODES) {
  describe(`manpower return pack: ${name}`, () => {
    it("takes the due and position dates of both halves from the rule row and prints the owners", async () => {
      const mode = await create();
      try {
        const h = await filingHarness("S1", mode);
        await ready(h);

        const january = await build(h, "2027-1");
        expect(value(january, "due_date")).toBe("2027-01-31");
        expect(value(january, "position_date")).toBe("2026-12-31");
        expect(january.ruleRows.map((rule) => rule.name)).toEqual(["manpower.no_employees_return_dates"]);
        expect(january.figures.find((figure) => figure.key === "blockers")).toBeUndefined();
        expect(value(january, "identifiers")).toBe("shown");
        const pdf = extractPdfText(january.pdf!);
        for (const text of [REFERENCE, "Robin Placeholder", "Sam Invented", SSN_ONE, SSN_TWO, "Entitled", "Registered", "31 January 2027", "31 December 2026"]) expect(pdf).toContain(text);
        expect(pdf).toContain("Yes");
        expect(pdf).toContain("No");
        expect(january.csv).toContain(SSN_ONE);
        expect(january.officialUrl).toContain("gov.je");

        const july = await build(h, "2026-2");
        expect(value(july, "due_date")).toBe("2026-07-31");
        expect(value(july, "position_date")).toBe("2026-06-30");

        const stored = JSON.stringify(january.figures);
        for (const text of [SSN_ONE, SSN_TWO, REFERENCE]) expect(stored).not.toContain(text);
        expect(value(january, "owner_1_ssn")).toBe("********001");
        expect(JSON.stringify(await h.persistence.tenancyRepository.listAuditEvents(h.businessId))).not.toContain(SSN_ONE);
        const lower = pdf.toLowerCase();
        for (const word of ["debit", "credit", "journal", "nominal"]) expect(lower, word).not.toContain(word);
        await expect(build(h, "2027-3")).rejects.toMatchObject({ code: "INVALID_REQUEST" });
        await expect(build(h, "2027-Q1")).rejects.toMatchObject({ code: "INVALID_REQUEST" });
      } finally {
        await mode.close();
      }
    }, 120_000);

    it("masks the Social Security numbers and the reference for a bookkeeper", async () => {
      const mode = await create();
      try {
        const h = await filingHarness("S1", mode);
        await ready(h);
        const bookkeeper = await h.addMember("general_admin");
        const pack = await build(h, "2027-1", bookkeeper);
        expect(value(pack, "identifiers")).toBe("masked");
        const pdf = extractPdfText(pack.pdf!);
        expect(pdf).not.toContain(SSN_ONE);
        expect(pdf).not.toContain(REFERENCE);
        expect(pdf).toContain("********001");
        expect(pack.csv).not.toContain(SSN_TWO);
      } finally {
        await mode.close();
      }
    }, 120_000);

    it("blocks for a missing reference, missing owners, and a business with employees", async () => {
      const mode = await create();
      try {
        const none = await filingHarness("S1", mode);
        const empty = await build(none, "2027-1");
        const emptyBlockers = String(value(empty, "blockers"));
        expect(emptyBlockers).toContain("business reference is not recorded");
        expect(emptyBlockers).toContain("owners have not been entered");
        expect(emptyBlockers).not.toContain("no employees");
        expect(extractPdfText(empty.pdf!)).toContain("(not recorded)");
        // No financial year holds 30 June 2027.
        expect(String(value(await build(none, "2027-2"), "blockers"))).toContain("No financial year covers 2027-06-30");

        const employer = await filingHarness("E", mode);
        await ready(employer);
        const pack = await build(employer, "2027-1");
        expect(String(value(pack, "blockers"))).toContain("This return is for a business with no employees");
      } finally {
        await mode.close();
      }
    }, 120_000);
  });
}
