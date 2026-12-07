import { describe, expect, it } from "vitest";

import { benefitsInKindBuilder, BENEFITS_IN_KIND_INPUT, type BenefitsInKindInput } from "../../../src/modules/filings/kinds/benefits-in-kind";
import { saveFilingInput } from "../../../src/modules/filings/inputs";
import { buildPack } from "../../../src/modules/filings/pack";
import { createPayRun, postPayRun, saveEmployee, type PayrollDependencies } from "../../../src/modules/payroll/service";
import { extractPdfText } from "../../../src/modules/pdf/extract-text";
import { filingHarness, MODES, type FilingHarness } from "../../helpers/synthetic/filings";

const payrollDeps = (h: FilingHarness): PayrollDependencies => ({ tenancyRepository: h.persistence.tenancyRepository, payroll: h.persistence.payrollRepository, ledger: h.ledger, today: () => "2026-07-20" });
const withBuilder = (h: FilingHarness) => ({ ...h.deps, builders: { benefits_in_kind: benefitsInKindBuilder } });

/** Two employees paid in June 2026; returns their ids. */
async function staff(h: FilingHarness): Promise<[string, string]> {
  const people = [
    { fullName: "Alex Example", tin: "TIN-0001", socialSecurityNumber: "SSN-0001", monthlySalary: "3000.00" },
    { fullName: "Blake Sample", tin: "TIN-0002", socialSecurityNumber: "SSN-0002", monthlySalary: "2000.00" },
  ];
  const ids: string[] = [];
  for (const person of people) ids.push((await saveEmployee(h.businessId, null, { ...person, payBasis: "salary", itisRatePercent: "22", itisNoticeDate: "2026-03-01" }, h.ownerId, payrollDeps(h))).id);
  const run = await createPayRun(h.businessId, { period: "2026-06", runDate: "2026-06-30", lines: ids.map((employeeId) => ({ employeeId })) }, h.ownerId, payrollDeps(h));
  await postPayRun(h.businessId, run.id, h.ownerId, payrollDeps(h));
  return [ids[0], ids[1]];
}

const benefits = (employeeId: string): BenefitsInKindInput => [
  { employeeId, kind: "company_car", description: "Pool car", valuePence: 120_000 },
  { employeeId, kind: "private_medical", valuePence: 45_050 },
];

for (const [name, create] of MODES) {
  describe(`benefits in kind pack: ${name}`, () => {
    it("lists each employee with totals, 'No benefits provided' for the other, the rule-based due date and the identifiers in full for an owner", async () => {
      const mode = await create();
      try {
        const h = await filingHarness("E", mode);
        const [first] = await staff(h);
        await saveFilingInput(h.businessId, h.yearId, BENEFITS_IN_KIND_INPUT, benefits(first), h.ownerId, h.deps);
        const pack = await buildPack(h.businessId, "benefits_in_kind", "2026", h.ownerId, withBuilder(h));

        const value = (key: string) => pack.figures.find((figure) => figure.key === key)?.value;
        expect(value("employee_1_total")).toBe(165_050);
        expect(value("employee_2_total")).toBe(0);
        expect(value("total_benefits")).toBe(165_050);
        expect(value("due_date")).toBe("2027-01-15");
        expect(pack.ruleRows.map((rule) => rule.name)).toEqual(["employer.benefits_in_kind_due"]);
        expect(pack.payByDate).toBeNull();
        expect(pack.officialUrl).toContain("BenefitsInKind");
        expect(pack.figures.find((figure) => figure.key === "blockers")).toBeUndefined();

        const pdf = extractPdfText(pack.pdf!);
        expect(pdf).toContain("Alex Example");
        expect(pdf).toContain("Blake Sample");
        expect(pdf.split("No benefits provided").length - 1).toBe(1);
        expect(pdf).toContain("£1,200.00");
        expect(pdf).toContain("£1,650.50");
        expect(pdf).toContain("Pool car");
        for (const prompt of ["Company car", "Private medical cover", "Accommodation", "Loan", "Other benefit"]) expect(pdf).toContain(prompt);
        expect(pdf).toContain("15 January 2027");
        expect(pdf).toContain("specification");
        expect(pdf).toContain("TIN-0001");
        expect(pack.csv).toContain("No benefits provided");
        expect(value("identifiers")).toBe("shown");

        const stored = JSON.stringify(pack.figures);
        for (const text of ["TIN-0001", "SSN-0002"]) expect(stored).not.toContain(text);
        const lower = pdf.toLowerCase();
        for (const word of ["debit", "credit", "journal", "nominal"]) expect(lower, word).not.toContain(word);
      } finally {
        await mode.close();
      }
    }, 120_000);

    it("masks the identifiers for a bookkeeper", async () => {
      const mode = await create();
      try {
        const h = await filingHarness("E", mode);
        const [first] = await staff(h);
        await saveFilingInput(h.businessId, h.yearId, BENEFITS_IN_KIND_INPUT, benefits(first), h.ownerId, h.deps);
        const bookkeeper = await h.addMember("general_admin");
        const pack = await buildPack(h.businessId, "benefits_in_kind", "2026", bookkeeper, withBuilder(h));
        expect(pack.figures.find((figure) => figure.key === "identifiers")?.value).toBe("masked");
        const pdf = extractPdfText(pack.pdf!);
        expect(pdf).not.toContain("TIN-0001");
        expect(pdf).toContain("*****001");
        expect(pack.csv).not.toContain("SSN-0002");
      } finally {
        await mode.close();
      }
    }, 120_000);

    it("blocks while the benefits are not entered, and for a benefit that names no employee, but not for an empty list", async () => {
      const mode = await create();
      try {
        const h = await filingHarness("E", mode);
        const [first] = await staff(h);
        const missing = await buildPack(h.businessId, "benefits_in_kind", "2026", h.ownerId, withBuilder(h));
        expect(String(missing.figures.find((figure) => figure.key === "blockers")?.value)).toContain("have not been entered");

        await saveFilingInput(h.businessId, h.yearId, BENEFITS_IN_KIND_INPUT, [...benefits(first), { employeeId: "nobody", kind: "loan", valuePence: 1_000 }], h.ownerId, h.deps);
        const orphan = await buildPack(h.businessId, "benefits_in_kind", "2026", h.ownerId, withBuilder(h));
        expect(String(orphan.figures.find((figure) => figure.key === "blockers")?.value)).toContain("not an employee");

        await saveFilingInput(h.businessId, h.yearId, BENEFITS_IN_KIND_INPUT, [], h.ownerId, h.deps);
        const none = await buildPack(h.businessId, "benefits_in_kind", "2026", h.ownerId, withBuilder(h));
        expect(none.figures.find((figure) => figure.key === "blockers")).toBeUndefined();
        expect(extractPdfText(none.pdf!).split("No benefits provided").length - 1).toBe(2);
        await expect(buildPack(h.businessId, "benefits_in_kind", "26", h.ownerId, withBuilder(h))).rejects.toMatchObject({ code: "INVALID_REQUEST" });
      } finally {
        await mode.close();
      }
    }, 120_000);
  });
}
