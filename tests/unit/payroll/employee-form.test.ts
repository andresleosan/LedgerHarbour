import { describe, expect, it } from "vitest";

import en from "../../../src/i18n/messages/en/payroll.json";
import es from "../../../src/i18n/messages/es/payroll.json";
import {
  blockedEmployees,
  cancelledLast,
  emptyEmployeeForm,
  employeeBody,
  formFromEmployee,
  missingNumbers,
  payrollErrorText,
  validateEmployeeForm,
  validateRunForm,
  type EmployeeFormState,
} from "../../../src/app/(app)/business/[businessId]/payroll/employee-form";
import { employeeInputSchema, type EmployeeView } from "../../../src/modules/payroll/service";


function typed(overrides: Partial<EmployeeFormState> = {}): EmployeeFormState {
  return { ...emptyEmployeeForm(), fullName: "Sam Sample", amount: "2400", ...overrides };
}

function view(overrides: Partial<EmployeeView> = {}): EmployeeView {
  return {
    id: "emp-1",
    fullName: "Alex Example",
    tin: "******56C",
    socialSecurityNumber: "******321",
    payBasis: "salary",
    monthlySalary: "2400.00",
    hourlyRate: null,
    paymentMethod: "bank_transfer",
    itisRatePercent: "22.00",
    itisNoticeDate: "2026-01-15",
    employmentType: "subcontractor",
    contractType: "part_time",
    weeklyHours: "37.50",
    registrationCard: "RC-1",
    housingStatus: "Qualified",
    usesLicensedPermission: true,
    isDirector: false,
    shareholdingPercent: "0.00",
    startDate: "2026-01-01",
    endDate: "2026-12-31",
    isActive: true,
    identifiersComplete: true,
    ...overrides,
  };
}

const validationCopy = en.employees.validation;
const errorCopy = {
  locked: en.lockedError,
  importRow: en.errors.importRow,
  import: en.errors.import,
  ruleMissing: en.errors.ruleMissing,
  network: en.errors.network,
  save: en.saveError,
};

describe("employeeBody, add mode", () => {
  it("sends the client key, the numbers typed and exactly one of salary or hourly rate", () => {
    const salary = employeeBody(typed({ tin: " JY123456C ", socialSecurityNumber: "SS7654321" }), null);
    expect(salary).toMatchObject({ fullName: "Sam Sample", tin: "JY123456C", socialSecurityNumber: "SS7654321", payBasis: "salary", monthlySalary: "2400" });
    expect("hourlyRate" in salary).toBe(false);
    const hourly = employeeBody(typed({ payBasis: "hourly", amount: "14.50" }), null);
    expect(hourly).toMatchObject({ payBasis: "hourly", hourlyRate: "14.50" });
    expect("monthlySalary" in hourly).toBe(false);
  });

  it("leaves both number keys out when the fields are empty", () => {
    const body = employeeBody(typed({ tin: "   ", socialSecurityNumber: "" }), null);
    expect("tin" in body).toBe(false);
    expect("socialSecurityNumber" in body).toBe(false);
  });

  it("sends the same fields as before and nothing more", () => {
    const body = employeeBody(typed(), null);
    expect(Object.keys(body).sort()).toEqual(["contractType", "fullName", "isDirector", "itisNoticeDate", "itisRatePercent", "monthlySalary", "paymentMethod", "payBasis", "shareholdingPercent"].sort());
    expect(body).toMatchObject({ itisRatePercent: null, itisNoticeDate: null, isDirector: false, shareholdingPercent: "0", paymentMethod: "bank_transfer", contractType: "full_time" });
  });

  it("never sends the fields the page does not edit", () => {
    const body = employeeBody(typed({ tin: "JY1", socialSecurityNumber: "SS1" }), null);
    for (const key of ["registrationCard", "housingStatus", "isActive", "employmentType", "weeklyHours", "startDate", "endDate", "usesLicensedPermission", "exemptIdNumber"]) expect(key in body, key).toBe(false);
  });
});

describe("employeeBody, edit mode", () => {
  it("leaves the number keys and the client key out when nothing was typed, and carries the stored fields unchanged", () => {
    const existing = view();
    const body = employeeBody(formFromEmployee(existing), existing);
    expect("tin" in body).toBe(false);
    expect("socialSecurityNumber" in body).toBe(false);
    expect("clientKey" in body).toBe(false);
    expect("exemptIdNumber" in body).toBe(false);
    expect(body).toMatchObject({
      employmentType: "subcontractor",
      weeklyHours: "37.50",
      usesLicensedPermission: true,
      startDate: "2026-01-01",
      endDate: "2026-12-31",
      registrationCard: "RC-1",
      housingStatus: "Qualified",
      isActive: true,
      fullName: "Alex Example",
      payBasis: "salary",
      monthlySalary: "2400.00",
      itisRatePercent: "22.00",
      itisNoticeDate: "2026-01-15",
      contractType: "part_time",
    });
  });

  it("sends only the social security number when only that was typed", () => {
    const existing = view({ tin: null, identifiersComplete: false });
    const body = employeeBody({ ...formFromEmployee(existing), socialSecurityNumber: "SS99" }, existing);
    expect(body.socialSecurityNumber).toBe("SS99");
    expect("tin" in body).toBe(false);
  });

  it("follows the Still paid checkbox", () => {
    const existing = view();
    expect(employeeBody({ ...formFromEmployee(existing), isActive: false }, existing).isActive).toBe(false);
  });

  it("sends null for the stored fields that are empty", () => {
    const existing = view({ weeklyHours: null, startDate: null, endDate: null, registrationCard: null, housingStatus: null, itisRatePercent: null, itisNoticeDate: null, employmentType: "employed", usesLicensedPermission: false });
    const body = employeeBody(formFromEmployee(existing), existing);
    expect(body).toMatchObject({ weeklyHours: null, startDate: null, endDate: null, registrationCard: null, housingStatus: null, itisRatePercent: null, itisNoticeDate: null });
  });
});

describe("no body ever has an empty or null number", () => {
  it("never writes tin or social security number as an empty string or null", () => {
    const existing = view();
    const bodies = [
      employeeBody(typed(), null),
      employeeBody(typed({ tin: "", socialSecurityNumber: " " }), null),
      employeeBody(formFromEmployee(existing), existing),
      employeeBody({ ...formFromEmployee(existing), tin: "  " }, existing),
    ];
    for (const body of bodies) {
      for (const key of ["tin", "socialSecurityNumber"]) if (key in body) expect(typeof body[key] === "string" && (body[key] as string).length > 0, key).toBe(true);
    }
  });
});

describe("every body from a valid form passes the server schema", () => {
  const existing = view();
  const existingHourly = view({ payBasis: "hourly", monthlySalary: null, hourlyRate: "14.50", isDirector: true, shareholdingPercent: "25.50", itisRatePercent: null, itisNoticeDate: null, weeklyHours: null, startDate: null, endDate: null, registrationCard: null, housingStatus: null });
  const cases: Array<[string, Record<string, unknown>]> = [
    ["add, salary, no numbers", employeeBody(typed(), null)],
    ["add, hourly with numbers, rate and date", employeeBody(typed({ payBasis: "hourly", amount: "14.5", tin: "JY1", socialSecurityNumber: "SS1", itisRatePercent: "22", itisNoticeDate: "2026-01-15", isDirector: true, shareholdingPercent: "50" }), null)],
    ["edit, as loaded", employeeBody(formFromEmployee(existing), existing)],
    ["edit, hourly director", employeeBody(formFromEmployee(existingHourly), existingHourly)],
    ["edit, left the business", employeeBody({ ...formFromEmployee(existing), isActive: false, tin: "JY999" }, existing)],
  ];
  for (const [name, body] of cases) {
    it(name, () => {
      const parsed = employeeInputSchema.safeParse(body);
      expect(parsed.success, JSON.stringify(parsed.success ? null : parsed.error.issues)).toBe(true);
    });
  }
});

describe("validateEmployeeForm", () => {
  const check = (overrides: Partial<EmployeeFormState>) => validateEmployeeForm(typed(overrides), validationCopy);

  it("accepts a plain form", () => {
    expect(check({})).toEqual({});
    expect(check({ amount: "14.50", payBasis: "hourly" })).toEqual({});
  });

  it("asks for the name", () => {
    expect(check({ fullName: "   " })).toEqual({ fullName: en.employees.validation.name });
  });

  it("asks for an amount in pounds", () => {
    for (const amount of ["", "abc", "12.345".replace(".345", "."), "1234567890"]) expect(check({ amount }).amount, amount).toBe(en.employees.validation.amount);
    expect(check({ amount: "£2,400.00" }).amount).toBeUndefined();
  });

  it("wants the rate and the notice date together", () => {
    expect(check({ itisRatePercent: "22" })).toEqual({ noticeDate: en.employees.validation.ratePair });
    expect(check({ itisNoticeDate: "2026-01-15" })).toEqual({ rate: en.employees.validation.ratePair });
    expect(check({ itisRatePercent: "22", itisNoticeDate: "2026-01-15" })).toEqual({});
  });

  it("wants a rate from 0 to 100", () => {
    for (const rate of ["abc", "101", "100.5", "22.123", "-3"]) expect(check({ itisRatePercent: rate, itisNoticeDate: "2026-01-15" }).rate, rate).toBe(en.employees.validation.rate);
    expect(check({ itisRatePercent: "100", itisNoticeDate: "2026-01-15" })).toEqual({});
    expect(check({ itisRatePercent: "0", itisNoticeDate: "2026-01-15" })).toEqual({});
  });

  it("wants a share from 0 to 100 for a director only", () => {
    expect(check({ isDirector: true, shareholdingPercent: "101" })).toEqual({ shareholding: en.employees.validation.share });
    expect(check({ isDirector: true, shareholdingPercent: "abc" })).toEqual({ shareholding: en.employees.validation.share });
    expect(check({ isDirector: true, shareholdingPercent: "" })).toEqual({});
    expect(check({ isDirector: true, shareholdingPercent: "100" })).toEqual({});
    expect(check({ isDirector: false, shareholdingPercent: "abc" })).toEqual({});
  });

  it("has the five sentences in both languages", () => {
    for (const key of ["name", "amount", "ratePair", "rate", "share"] as const) {
      expect(en.employees.validation[key].length).toBeGreaterThan(5);
      expect(es.employees.validation[key].length).toBeGreaterThan(5);
    }
  });
});

describe("validateRunForm", () => {
  const staff = [view({ id: "a", payBasis: "salary" }), view({ id: "h", payBasis: "hourly", monthlySalary: null, hourlyRate: "14.50" })];
  const copy = en.runs.validation;

  it("asks for at least one person", () => {
    expect(validateRunForm({ period: "2026-11", runDate: "2026-11-27", included: {}, hours: {} }, staff, copy)).toEqual({ none: copy.none });
  });

  it("asks for the pay date", () => {
    expect(validateRunForm({ period: "2026-11", runDate: "", included: { a: true }, hours: {} }, staff, copy)).toEqual({ runDate: copy.date });
  });

  it("checks the month", () => {
    expect(validateRunForm({ period: "2026-13", runDate: "2026-11-27", included: { a: true }, hours: {} }, staff, copy)).toEqual({ period: copy.month });
    expect(validateRunForm({ period: "", runDate: "2026-11-27", included: { a: true }, hours: {} }, staff, copy)).toEqual({ period: copy.month });
  });

  it("checks the hours of each ticked hourly employee only", () => {
    expect(validateRunForm({ period: "2026-11", runDate: "2026-11-27", included: { h: true }, hours: {} }, staff, copy)).toEqual({ hours: { h: copy.hours } });
    expect(validateRunForm({ period: "2026-11", runDate: "2026-11-27", included: { h: true }, hours: { h: "abc" } }, staff, copy)).toEqual({ hours: { h: copy.hours } });
    expect(validateRunForm({ period: "2026-11", runDate: "2026-11-27", included: { h: true }, hours: { h: "37.5" } }, staff, copy)).toEqual({});
    expect(validateRunForm({ period: "2026-11", runDate: "2026-11-27", included: { a: true, h: false }, hours: {} }, staff, copy)).toEqual({});
  });

  it("ignores a ticked person who is no longer paid", () => {
    expect(validateRunForm({ period: "2026-11", runDate: "2026-11-27", included: { x: true }, hours: {} }, [view({ id: "x", isActive: false })], copy)).toEqual({ none: copy.none });
  });
});

describe("cancelledLast", () => {
  it("puts a cancelled run below the one that took its place, and leaves the rest as it was", () => {
    const runs = [["void", "2026-12"], ["posted", "2026-12"], ["void", "2026-11"], ["draft", "2026-10"], ["posted", "2026-10"]].map(([status, period]) => ({ status: status as "void", period }));
    expect(cancelledLast(runs)).toEqual([runs[1], runs[0], runs[2], runs[3], runs[4]]);
  });
});

describe("payrollErrorText", () => {
  it("names a locked month", () => {
    expect(payrollErrorText("PERIOD_LOCKED", undefined, errorCopy)).toBe(en.lockedError);
  });

  it("names the line of an import that could not be read", () => {
    expect(payrollErrorText("IMPORT_INVALID", { row: 3 }, errorCopy)).toBe("Line 3 of the summary could not be read, or its employee does not match exactly one of your employees.");
    expect(payrollErrorText("IMPORT_INVALID", {}, errorCopy)).toBe(en.errors.import);
    expect(payrollErrorText("IMPORT_INVALID", undefined, errorCopy)).toBe(en.errors.import);
  });

  it("says when the rates for the date are not there", () => {
    expect(payrollErrorText("RULE_MISSING", undefined, errorCopy)).toBe(en.errors.ruleMissing);
  });

  it("says when the server could not be reached", () => {
    expect(payrollErrorText("NETWORK", undefined, errorCopy)).toBe(en.errors.network);
  });

  it("falls back to the save sentence", () => {
    for (const code of [undefined, "INVALID_PAYROLL_REQUEST", "SOMETHING_ELSE", "IDENTIFIERS_MISSING"]) expect(payrollErrorText(code, undefined, errorCopy)).toBe(en.saveError);
  });

  it("has the same sentences in Spanish", () => {
    const spanish = { locked: es.lockedError, importRow: es.errors.importRow, import: es.errors.import, ruleMissing: es.errors.ruleMissing, network: es.errors.network, save: es.saveError };
    expect(payrollErrorText("IMPORT_INVALID", { row: 7 }, spanish)).toContain("7");
    expect(payrollErrorText("NETWORK", undefined, spanish)).toBe(es.errors.network);
  });
});

describe("the warning before the employer return", () => {
  const sam = view({ id: "sam", fullName: "Sam Sample", tin: null, socialSecurityNumber: null, identifiersComplete: false });
  const kim = view({ id: "kim", fullName: "Kim Key", tin: "******56C", socialSecurityNumber: null, identifiersComplete: false });
  const alex = view({ id: "alex" });
  const run = (period: string, status: "draft" | "posted" | "void", ids: string[]) => ({ period, status, lines: ids.map((employeeId) => ({ employeeId })) });

  it("says which number is missing", () => {
    expect(missingNumbers(sam)).toBe("both");
    expect(missingNumbers(kim)).toBe("ssn");
    expect(missingNumbers(view({ socialSecurityNumber: "******321", tin: null }))).toBe("tin");
    expect(missingNumbers(alex)).toBeNull();
  });

  it("blocks the month for people paid in a posted run of that month whose numbers are missing", () => {
    const runs = [run("2026-11", "posted", ["sam", "kim", "alex"]), run("2026-10", "posted", ["alex"])];
    expect(blockedEmployees([sam, kim, alex], runs, "2026-11").map((employee) => employee.id)).toEqual(["sam", "kim"]);
    expect(blockedEmployees([sam, kim, alex], runs, "2026-10")).toEqual([]);
  });

  it("ignores draft and cancelled runs and other months", () => {
    const runs = [run("2026-11", "draft", ["sam"]), run("2026-11", "void", ["kim"]), run("2026-09", "posted", ["sam"])];
    expect(blockedEmployees([sam, kim], runs, "2026-11")).toEqual([]);
  });
});
