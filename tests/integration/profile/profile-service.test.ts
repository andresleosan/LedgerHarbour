import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { createTestDatabase } from "../../../src/db/test-database";
import { createMemoryLedgerStore } from "../../../src/modules/ledger/memory-ledger-store";
import { createStandardChartReader } from "../../../src/modules/ledger/standard-chart";
import { createPersistenceContext, type PersistenceContext } from "../../../src/modules/persistence/repository-factory";
import { createProfileReader } from "../../../src/modules/profile/reader";
import { sendDueReminders } from "../../../src/modules/profile/reminders";
import { IDENTIFIER_KINDS } from "../../../src/modules/profile/repository";
import { getProfileView, listObligationPeriods, saveProfileAnswers, setObligationStatus } from "../../../src/modules/profile/service";
import { thresholdWarnings } from "../../../src/modules/profile/watch";
import { decryptIdentifier } from "../../../src/modules/security/identifier-crypto";
import type { BusinessId } from "../../../src/modules/tenancy/types";
import { profileDepsFor, writeSyntheticProfile } from "../../helpers/synthetic/profile";
import { syntheticBusiness } from "../../helpers/synthetic-books";

type Closer = () => Promise<void>;

async function contextFor(mode: "memory" | "postgres"): Promise<{ persistence: PersistenceContext; close: Closer }> {
  if (mode === "memory") return { persistence: createPersistenceContext({ mode: "memory" }), close: async () => {} };
  const database = await createTestDatabase();
  return { persistence: createPersistenceContext({ mode: "postgres", database: database.db }), close: () => database.close() };
}

describe.each(["memory", "postgres"] as const)("business profile, obligations and calendar (%s mode)", (mode) => {
  let persistence: PersistenceContext;
  let close: Closer;
  beforeAll(async () => {
    ({ persistence, close } = await contextFor(mode));
  }, 60_000);
  afterAll(async () => {
    await close();
  });

  const range = { from: "2026-01-01", to: "2027-12-31" };

  it("gives S1 at 2026-06-30 and S2 at 2026-07-01 when GST registration takes effect on 2026-07-01", async () => {
    const books = await syntheticBusiness("S2", persistence);
    await writeSyntheticProfile("S2", persistence, books);
    const reader = createProfileReader(persistence.profileRepository);
    expect((await reader.profileAt(books.businessId, "2026-06-30")).code).toBe("S1");
    expect(await reader.profileAt(books.businessId, "2026-07-01")).toMatchObject({ code: "S2", gst: { registered: true, scheme: "invoice", frequency: "quarterly" } });
  }, 30_000);

  it("reads a business with no answers as the default S1 profile", async () => {
    const books = await syntheticBusiness("S1", persistence);
    expect(await createProfileReader(persistence.profileRepository).profileAt(books.businessId, "2026-06-01")).toEqual({
      legalForm: "sole_trader", code: "S1", unsupportedReason: null, employer: false,
      gst: { registered: false, scheme: "invoice", frequency: "quarterly", customsApproved: false }, yearEnd: { month: 12, day: 31 },
    });
  }, 30_000);

  it("dates an answer again when its value changes, and only then", async () => {
    const books = await syntheticBusiness("S1", persistence);
    const answer = async (value: string) => {
      await new Promise((resolve) => { setTimeout(resolve, 10); });
      return (await persistence.profileRepository.saveFact({ businessId: books.businessId, key: "gst_registered", value, effectiveFrom: "2026-01-01", answeredBy: books.ownerId })).createdAt;
    };
    const first = await answer("false");
    expect(await answer("false")).toBe(first);
    expect(Date.parse(await answer("true"))).toBeGreaterThan(Date.parse(first));
  }, 30_000);

  it("marks a company as unsupported for each unsupported answer, with a reason", async () => {
    const books = await syntheticBusiness("C1", persistence);
    const deps = profileDepsFor(persistence);
    const reader = createProfileReader(persistence.profileRepository);
    await saveProfileAnswers(books.businessId, { answers: [{ key: "legal_form", value: "company", effectiveFrom: "2026-01-01" }] }, books.ownerId, deps);
    expect((await reader.profileAt(books.businessId, "2026-06-01")).code).toBe("C1");
    for (const answer of [
      { key: "company_activity", value: "financial_services" },
      { key: "retail_turnover_pence", value: "200000000" },
      { key: "economic_substance", value: "true" },
      { key: "non_sterling_account", value: "true" },
    ]) {
      await saveProfileAnswers(books.businessId, { answers: [{ ...answer, effectiveFrom: "2026-02-01" }] }, books.ownerId, deps);
      const profile = await reader.profileAt(books.businessId, "2026-06-01");
      expect(profile.code, answer.key).toBe("unsupported");
      expect(profile.unsupportedReason, answer.key).toEqual(expect.any(String));
      await saveProfileAnswers(books.businessId, { answers: [{ key: answer.key, value: answer.key === "retail_turnover_pence" ? "0" : answer.key === "company_activity" ? "none" : "false", effectiveFrom: "2026-02-01" }] }, books.ownerId, deps);
      expect((await reader.profileAt(books.businessId, "2026-06-01")).code, `${answer.key} cleared`).toBe("C1");
    }
  }, 30_000);

  it("lists the S1 obligations with their statuses and keeps each period's status across calls", async () => {
    const books = await syntheticBusiness("S1", persistence);
    const deps = profileDepsFor(persistence);
    await writeSyntheticProfile("S1", persistence, books, deps);
    const first = await listObligationPeriods(books.businessId, range, deps);
    const dueOf = (kind: string, periodKey: string) => first.find((period) => period.kind === kind && period.periodKey === periodKey)?.dueDate;
    expect(dueOf("personal_return", "2026")).toBe("2027-07-31");
    expect(dueOf("personal_tax_payment", "2026-first")).toBe("2026-11-30");
    expect(dueOf("personal_tax_payment", "2026-second")).toBe("2027-05-31");
    expect(dueOf("personal_tax_payment", "2026-balance")).toBe("2027-11-30");
    expect(first.filter((period) => period.kind === "manpower_return" && period.dueDate.startsWith("2027")).map((period) => period.dueDate)).toEqual(["2027-01-31", "2027-07-31"]);
    expect(first.every((period) => period.status === "not_started")).toBe(true);
    expect(first.map((period) => period.dueDate)).toEqual([...first.map((period) => period.dueDate)].sort());

    await setObligationStatus(books.businessId, "personal_return", "2026", "ready_to_review", { actorId: books.ownerId }, deps);
    const second = await listObligationPeriods(books.businessId, range, deps);
    expect(second).toHaveLength(first.length);
    expect(second.find((period) => period.kind === "personal_return" && period.periodKey === "2026")?.status).toBe("ready_to_review");
  }, 60_000);

  it("lists the S2 GST periods once registered, due on the last day of the following month", async () => {
    const books = await syntheticBusiness("S2", persistence);
    const deps = profileDepsFor(persistence);
    await writeSyntheticProfile("S2", persistence, books, deps);
    const periods = await listObligationPeriods(books.businessId, range, deps);
    expect(periods.filter((period) => period.kind === "gst_return").map((period) => [period.periodKey, period.periodEnd, period.dueDate])).toContainEqual(["2026-Q4", "2026-12-31", "2027-01-31"]);
    expect(periods.some((period) => period.kind === "gst_return" && period.periodKey === "2026-Q2")).toBe(false);
  }, 60_000);

  it("lists the company and employer obligations with the annual confirmation fee", async () => {
    const company = await syntheticBusiness("C1", persistence);
    const deps = profileDepsFor(persistence);
    await writeSyntheticProfile("C1", persistence, company, deps);
    const periods = await listObligationPeriods(company.businessId, range, deps);
    expect(periods.find((period) => period.kind === "accounts_approval" && period.periodKey === "2026")?.dueDate).toBe("2027-10-31");
    expect(periods.find((period) => period.kind === "corporate_return" && period.periodKey === "2026")?.dueDate).toBe("2027-11-30");
    expect(periods.find((period) => period.kind === "annual_confirmation" && period.periodKey === "2027")).toMatchObject({ periodStart: "2027-01-01", periodEnd: "2027-02-28", feePence: 22200 });

    const employer = await syntheticBusiness("E", persistence);
    await writeSyntheticProfile("E", persistence, employer, deps);
    const staffed = await listObligationPeriods(employer.businessId, range, deps);
    expect(staffed.find((period) => period.kind === "employer_return" && period.periodKey === "2026-11")?.dueDate).toBe("2026-12-15");
    expect(staffed.find((period) => period.kind === "benefits_in_kind" && period.periodKey === "2026")?.dueDate).toBe("2027-01-15");
  }, 60_000);

  it("keeps filed and paid separate and audits each change", async () => {
    const books = await syntheticBusiness("S1", persistence);
    const deps = profileDepsFor(persistence);
    await writeSyntheticProfile("S1", persistence, books, deps);
    await listObligationPeriods(books.businessId, range, deps);
    const key = ["personal_return", "2026"] as const;

    const approved = await setObligationStatus(books.businessId, ...key, "approved", { actorId: books.ownerId }, deps);
    expect(approved.approvedAt).not.toBeNull();
    const filed = await setObligationStatus(books.businessId, ...key, "filed", { actorId: books.ownerId, filedOn: "2027-06-01", filedReference: "REF-1" }, deps);
    expect(filed).toMatchObject({ status: "filed", filedOn: "2027-06-01", filedReference: "REF-1", paidOn: null });
    const paid = await setObligationStatus(books.businessId, ...key, "paid", { actorId: books.ownerId, paidOn: "2027-06-15", paidReference: "PAY-1" }, deps);
    expect(paid).toMatchObject({ status: "paid", filedOn: "2027-06-01", filedReference: "REF-1", paidOn: "2027-06-15", paidReference: "PAY-1" });

    const paidFirst = ["personal_tax_payment", "2026-first"] as const;
    await setObligationStatus(books.businessId, ...paidFirst, "paid", { actorId: books.ownerId, paidOn: "2026-11-20" }, deps);
    const filedAfter = await setObligationStatus(books.businessId, ...paidFirst, "filed", { actorId: books.ownerId, filedOn: "2026-11-25" }, deps);
    expect(filedAfter).toMatchObject({ status: "paid", filedOn: "2026-11-25", paidOn: "2026-11-20" });

    const audit = (await persistence.tenancyRepository.listAuditEvents(books.businessId)).filter((event) => event.type === "obligation_status_changed");
    expect(audit.length).toBe(5);
    expect(new Set(audit.map((event) => event.entityId)).size).toBe(2);
  }, 60_000);

  it("sends a reminder for the same period and lead time once", async () => {
    const books = await syntheticBusiness("S1", persistence);
    const deps = profileDepsFor(persistence, "2027-07-10");
    await writeSyntheticProfile("S1", persistence, books, deps);
    // The default lead times are 30 and 7 days: 2027-07-10 is 21 days before the 31 July return.
    const first = await sendDueReminders(books.businessId, deps);
    expect(first).toBeGreaterThan(0);
    const sentAfterFirst = deps.email.sent.length;
    expect(sentAfterFirst).toBeGreaterThan(0);
    expect(await sendDueReminders(books.businessId, deps)).toBe(0);
    expect(deps.email.sent.length).toBe(sentAfterFirst);
    const [period] = (await listObligationPeriods(books.businessId, { from: "2027-07-31", to: "2027-07-31" }, deps)).filter((entry) => entry.kind === "personal_return");
    expect(await persistence.profileRepository.listReminders(books.businessId, period.id)).toEqual([{ leadDays: 30, channel: "email" }]);

    // Seven days out the 7-day reminder goes once more; a filed period gets none.
    const later = { ...deps, today: () => "2027-07-24" };
    const reminded = await sendDueReminders(books.businessId, later);
    expect(reminded).toBeGreaterThan(0);
    expect(await persistence.profileRepository.listReminders(books.businessId, period.id)).toEqual(expect.arrayContaining([{ leadDays: 30, channel: "email" }, { leadDays: 7, channel: "email" }]));
    await setObligationStatus(books.businessId, "personal_return", "2026", "filed", { actorId: books.ownerId }, later);
    const count = deps.email.sent.length;
    await sendDueReminders(books.businessId, { ...later, today: () => "2027-07-30" });
    expect(deps.email.sent.slice(count).some((message) => message.subject.includes("personal return"))).toBe(false);
  }, 60_000);

  it("stores a TIN as ciphertext and shows it masked", async () => {
    const books = await syntheticBusiness("S1", persistence);
    const deps = profileDepsFor(persistence);
    const view = await saveProfileAnswers(books.businessId, { identifiers: { tin: "JY123456C", gstNumber: "GST-4455" } }, books.ownerId, deps);
    expect(view.identifiers.tin).toBe("******56C");
    expect(view.identifiers.gstNumber).toBe("*****455");
    expect(view.identifiers.employerReference).toBeNull();
    expect(JSON.stringify(view)).not.toContain("JY123456C");
    const stored = await persistence.profileRepository.findProfile(books.businessId);
    expect(stored?.identifiers.tin).not.toContain("JY123456C");
    expect(stored?.identifiers.tin).toMatch(/^v1:/);
    expect(decryptIdentifier(stored!.identifiers.tin!)).toBe("JY123456C");
    expect(Object.keys(stored!.identifiers).sort()).toEqual([...IDENTIFIER_KINDS].sort());
    const again = await getProfileView(books.businessId, books.ownerId, "2026-06-01", deps);
    expect(again.identifiers.tin).toBe("******56C");
    const audit = (await persistence.tenancyRepository.listAuditEvents(books.businessId)).filter((event) => event.type === "identifier_changed");
    expect(JSON.stringify(audit)).not.toContain("JY123456C");
    expect(audit).toHaveLength(1);
  }, 30_000);

  describe("threshold watch (PRO-5)", () => {
    async function postSales(businessId: BusinessId, pence: number, treatment: "sales" | "exempt" = "sales") {
      const ledger = createMemoryLedgerStore();
      await ledger.post({ businessId, sourceKind: "takings", sourceId: `t-${pence}`, date: "2026-05-01", narrative: "Takings", lines: [{ account: "trade_debtors", debitPence: pence, creditPence: 0 }, { account: treatment === "sales" ? "income.sales" : "income.own_use_goods", debitPence: 0, creditPence: pence }] });
      return ledger;
    }

    it("raises the GST registration warning at 27000000 pence of rolling taxable sales and not at 26999999", async () => {
      const books = await syntheticBusiness("S1", persistence);
      const deps = { ...profileDepsFor(persistence), chart: createStandardChartReader() };
      await writeSyntheticProfile("S1", persistence, books, deps);
      const at = (ledger: ReturnType<typeof createMemoryLedgerStore>) => thresholdWarnings(books.businessId, "2026-12-06", { ...deps, ledger });
      expect((await at(await postSales(books.businessId, 27_000_000))).map((warning) => warning.kind)).toContain("gst_registration");
      expect((await at(await postSales(books.businessId, 26_999_999))).map((warning) => warning.kind)).not.toContain("gst_registration");
      expect(await at(await postSales(books.businessId, 27_000_000))).toContainEqual(expect.objectContaining({ kind: "gst_registration", level: "approaching", limitPence: 30_000_000 }));
    }, 30_000);

    it("shows the accountant guidance with continue and export for a sole trader above 10000000 pence, not at it", async () => {
      const books = await syntheticBusiness("S1", persistence);
      const deps = { ...profileDepsFor(persistence), chart: createStandardChartReader() };
      await writeSyntheticProfile("S1", persistence, books, deps);
      const above = await thresholdWarnings(books.businessId, "2026-12-06", { ...deps, ledger: await postSales(books.businessId, 10_000_001) });
      expect(above.find((warning) => warning.kind === "accountant_guidance")?.actions).toEqual(["continue", "export_handoff_pack"]);
      const at = await thresholdWarnings(books.businessId, "2026-12-06", { ...deps, ledger: await postSales(books.businessId, 10_000_000) });
      expect(at.some((warning) => warning.kind === "accountant_guidance")).toBe(false);
    }, 30_000);

    it("does not count sales older than twelve months", async () => {
      const books = await syntheticBusiness("S1", persistence);
      const deps = { ...profileDepsFor(persistence), chart: createStandardChartReader() };
      const ledger = createMemoryLedgerStore();
      await ledger.post({ businessId: books.businessId, sourceKind: "takings", sourceId: "old", date: "2025-12-06", narrative: "Old", lines: [{ account: "trade_debtors", debitPence: 30_000_000, creditPence: 0 }, { account: "income.sales", debitPence: 0, creditPence: 30_000_000 }] });
      expect(await thresholdWarnings(books.businessId, "2026-12-06", { ...deps, ledger })).toEqual([]);
    }, 30_000);

    it.each([
      ["cash", 125_000_000, 150_000_000],
      ["annual", 50_000_000, 60_000_000],
    ] as const)("warns a %s-accounting business against the limit for staying in the scheme, not the one for joining it", async (scheme, joinLimit, stayLimit) => {
      const books = await syntheticBusiness("S2", persistence);
      const deps = { ...profileDepsFor(persistence), chart: createStandardChartReader() };
      await saveProfileAnswers(books.businessId, { answers: [{ key: "gst_registered", value: "true", effectiveFrom: "2026-01-01" }, { key: "gst_scheme", value: scheme, effectiveFrom: "2026-01-01" }] }, books.ownerId, deps);
      const at = async (pence: number) => (await thresholdWarnings(books.businessId, "2026-12-06", { ...deps, ledger: await postSales(books.businessId, pence) })).filter((warning) => warning.kind === "gst_scheme_limit");
      expect(await at(joinLimit)).toEqual([]);
      expect(await at((stayLimit * 9) / 10)).toEqual([expect.objectContaining({ scheme, level: "approaching", limitPence: stayLimit })]);
      expect(await at(stayLimit)).toEqual([expect.objectContaining({ scheme, level: "reached", limitPence: stayLimit })]);
    }, 30_000);
  });
});
