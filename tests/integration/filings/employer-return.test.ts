import { describe, expect, it } from "vitest";

import { employerReturnBuilder } from "../../../src/modules/filings/kinds/employer-return";
import { buildPack } from "../../../src/modules/filings/pack";
import { EMPLOYER_RETURN_FIELDS } from "../../../src/modules/payroll/employer-return";
import { createPayRun, postPayRun, saveEmployee, type PayrollDependencies } from "../../../src/modules/payroll/service";
import { extractPdfText } from "../../../src/modules/pdf/extract-text";
import { filingHarness, MODES, type FilingHarness } from "../../helpers/synthetic/filings";

const MONTH = "2026-06";
const IDS = [
  { fullName: "Alex Example", tin: "TIN-0001", socialSecurityNumber: "SSN-0001" },
  { fullName: "Blake Sample", tin: "TIN-0002", socialSecurityNumber: "SSN-0002" },
];

const payrollDeps = (h: FilingHarness): PayrollDependencies => ({ tenancyRepository: h.persistence.tenancyRepository, payroll: h.persistence.payrollRepository, ledger: h.ledger, today: () => "2026-07-20" });
const withBuilder = (h: FilingHarness) => ({ ...h.deps, builders: { employer_return: employerReturnBuilder } });

type Person = { fullName: string; tin: string | null; socialSecurityNumber: string };

async function hire(h: FilingHarness, person: Person, salary = "3000.00") {
  return saveEmployee(h.businessId, null, { ...person, payBasis: "salary", monthlySalary: salary, itisRatePercent: "22", itisNoticeDate: "2026-03-01" }, h.ownerId, payrollDeps(h));
}

/** Two employees paid in a posted run; returns the run's totals. */
async function paidRun(h: FilingHarness, people: Person[] = IDS) {
  const employees = [];
  for (const [index, person] of people.entries()) employees.push(await hire(h, person, index === 0 ? "3000.00" : "2000.00"));
  const run = await createPayRun(h.businessId, { period: MONTH, runDate: "2026-06-30", lines: employees.map((employee) => ({ employeeId: employee.id })) }, h.ownerId, payrollDeps(h));
  return postPayRun(h.businessId, run.id, h.ownerId, payrollDeps(h));
}

const occurrences = (text: string, needle: string) => text.split(needle).length - 1;

for (const [name, create] of MODES) {
  describe(`employer return pack: ${name}`, () => {
    it("prints a cover and one page per employee with the 22 fields, identifiers in full on the owner's sheet only", async () => {
      const mode = await create();
      try {
        const h = await filingHarness("E", mode);
        const run = await paidRun(h);
        const pack = await buildPack(h.businessId, "employer_return", MONTH, h.ownerId, withBuilder(h));

        const value = (key: string) => pack.figures.find((figure) => figure.key === key)?.value;
        expect(value("employees")).toBe(2);
        expect(value("total_gross")).toBe(run.grossPence);
        expect(value("total_tax")).toBe(run.itisPence);
        expect(value("total_employee_contributions")).toBe(run.primaryPence);
        expect(value("total_employer_contributions")).toBe(run.secondaryPence);
        expect(value("due_date")).toBe("2026-07-15");
        expect(pack.payByDate).toBe("2026-07-15");
        expect(pack.payPence).toBe(run.itisPence + run.primaryPence + run.secondaryPence);
        expect(pack.officialUrl).toBe("https://www.gov.je/TaxesMoney/IncomeTax/Employers/Returns/Pages/CompletingCombinedEmployerReturn.aspx");
        expect(pack.ruleRows.map((rule) => rule.name)).toEqual(["employer.return_due_days"]);

        const pdf = extractPdfText(pack.pdf!);
        for (const label of EMPLOYER_RETURN_FIELDS) expect(occurrences(pdf, label), label).toBe(2);
        for (const person of IDS) for (const text of [person.fullName, person.tin, person.socialSecurityNumber]) expect(pdf).toContain(text);
        expect(pdf).toContain("15 July 2026");
        expect(pack.csv).toContain("TIN-0001");
        expect(pack.csv!.split("\n")[0]).toContain("Weekly contracted hours");
        expect(pack.figures.find((figure) => figure.key === "identifiers")?.value).toBe("shown");

        const stored = JSON.stringify(pack.figures);
        for (const person of IDS) for (const text of [person.tin, person.socialSecurityNumber]) expect(stored).not.toContain(text);
        expect(stored).toContain("*****001");
        expect(JSON.stringify(await h.persistence.tenancyRepository.listAuditEvents(h.businessId))).not.toContain("TIN-0001");

        const lower = pdf.toLowerCase();
        for (const word of ["debit", "credit", "journal", "nominal", "xml", "upload"]) expect(lower, word).not.toContain(word);
        expect(pack.csv!.toLowerCase()).not.toContain("xml");
        expect(pack.figures.find((figure) => figure.key === "blockers")).toBeUndefined();
      } finally {
        await mode.close();
      }
    }, 120_000);

    it("masks the identifiers when a bookkeeper builds it", async () => {
      const mode = await create();
      try {
        const h = await filingHarness("E", mode);
        await paidRun(h);
        const bookkeeper = await h.addMember("general_admin");
        const pack = await buildPack(h.businessId, "employer_return", MONTH, bookkeeper, withBuilder(h));
        expect(pack.figures.find((figure) => figure.key === "identifiers")?.value).toBe("masked");
        const pdf = extractPdfText(pack.pdf!);
        expect(pdf).not.toContain("TIN-0001");
        expect(pdf).not.toContain("SSN-0002");
        expect(pdf).toContain("*****001");
        expect(pack.csv).not.toContain("TIN-0001");
        expect(JSON.stringify(pack.figures)).not.toContain("SSN-0001");
      } finally {
        await mode.close();
      }
    }, 120_000);

    it("blocks, with a count and an empty sheet, when an employee has no TIN", async () => {
      const mode = await create();
      try {
        const h = await filingHarness("E", mode);
        await paidRun(h, [IDS[0], { fullName: "Casey Nothin", tin: null, socialSecurityNumber: "SSN-0003" }]);
        const pack = await buildPack(h.businessId, "employer_return", MONTH, h.ownerId, withBuilder(h));
        const blockers = pack.figures.find((figure) => figure.key === "blockers")?.value as string;
        expect(blockers).toContain("1 employee has no Tax Identification Number");
        expect(pack.figures.find((figure) => figure.key === "blockers_es")?.value).toContain("A un empleado le falta el número fiscal");
        expect(blockers).not.toContain("SSN-0003");
        expect(pack.figures.find((figure) => figure.key === "employees")?.value).toBeNull();
        expect(pack.payPence).toBeNull();
        expect(pack.figures.some((figure) => figure.key.startsWith("employee_"))).toBe(false);
        const pdf = extractPdfText(pack.pdf!);
        expect(pdf).not.toContain("Casey Nothin");
        expect(pdf).not.toContain("Weekly contracted hours");
        expect(JSON.stringify(pack.figures)).not.toContain("TIN-0001");
      } finally {
        await mode.close();
      }
    }, 120_000);

    it("gives zero totals and a warning that nil returns are not prepared when no run was posted", async () => {
      const mode = await create();
      try {
        const h = await filingHarness("E", mode);
        const pack = await buildPack(h.businessId, "employer_return", "2026-08", h.ownerId, withBuilder(h));
        expect(pack.figures.filter((figure) => figure.kind === "pence").map((figure) => figure.value)).toEqual([0, 0, 0, 0]);
        expect(pack.figures.find((figure) => figure.key === "employees")?.value).toBe(0);
        expect(pack.figures.find((figure) => figure.key === "due_date")?.value).toBe("2026-09-15");
        expect(String(pack.figures.find((figure) => figure.key === "warnings")?.value)).toContain("nil return");
        expect(pack.figures.some((figure) => figure.key === "identifiers")).toBe(false);
        await expect(buildPack(h.businessId, "employer_return", "2026-13", h.ownerId, withBuilder(h))).rejects.toMatchObject({ code: "INVALID_REQUEST" });
      } finally {
        await mode.close();
      }
    }, 120_000);
  });
}
