import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { createTestDatabase } from "../../../src/db/test-database";
import type { AuthIdentity } from "../../../src/modules/auth/auth-provider";
import { ACTIVITY_CATEGORIES, activityCategory, loadActivity } from "../../../src/modules/experience/activity";
import { ExperienceError } from "../../../src/modules/experience/errors";
import { createInMemoryOnboardingRepository, type OnboardingRepository } from "../../../src/modules/tenancy/business-service";
import { createPostgresOnboardingRepository } from "../../../src/modules/tenancy/postgres-tenancy-repository";
import { createApprovedBusiness } from "../../helpers/business-fixtures";

import { MembershipRole } from "../../../src/modules/permissions/roles";

const RAW_TYPE = /[a-z]+_[a-z_]+/;

describe("activity categories (CTL-2)", () => {
  it("sorts the types of the audit trail into posting, approval, lock, unlock, rule, profile and export", () => {
    const expected: Record<string, (typeof ACTIVITY_CATEGORIES)[number]> = {
      sales_invoice_issued: "posting",
      statement_imported: "posting",
      ledger_adjustment_recorded: "posting",
      invoice_approved: "approval",
      financial_year_approved: "approval",
      period_locked: "lock",
      period_unlocked: "unlock",
      financial_year_reopened: "unlock",
      // Nothing records a change of the rule register yet: the category is ready for the day something does.
      rule_register_changed: "rule",
      profile_changed: "profile",
      identifier_changed: "profile",
      obligation_status_changed: "profile",
      report_exported: "export",
      workbook_exported: "export",
      archive_downloaded: "export",
      member_invited: "other",
      something_nobody_listed: "other",
    };
    for (const [type, category] of Object.entries(expected)) expect(activityCategory(type), type).toBe(category);
  });
});

function describeActivity(mode: "memory" | "postgres") {
  describe(`activity screen data: ${mode}`, () => {
    let database: Awaited<ReturnType<typeof createTestDatabase>> | undefined;
    // Its own time: on a loaded machine the migrations alone can take more than a test's 5 s.
    beforeAll(async () => { if (mode === "postgres") database = await createTestDatabase(); }, 120_000);
    afterAll(async () => { await database?.close(); });

    async function world() {
      const tenancy: OnboardingRepository = database ? createPostgresOnboardingRepository(database.db) : createInMemoryOnboardingRepository();
      const owner: AuthIdentity = { providerUserId: `act-${randomUUID().slice(0, 8)}`, email: `owner-${randomUUID().slice(0, 8)}@example.test`, displayName: "Owner", emailVerified: true };
      const business = await createApprovedBusiness(tenancy, `Activity ${randomUUID().slice(0, 6)}`, owner);
      const ownerId = await tenancy.upsertUser(owner);
      return { tenancy, owner, ownerId, businessId: business.id };
    }

    it("says which paper or bank line each entry is about, and one tap on a proposal is one row", async () => {
      const { tenancy, ownerId, businessId } = await world();
      for (const [type, entityId] of [["invoice_approved", "invoice-1"], ["statement_movement_coded", "line-1"], ["review_proposal_accepted", "line-1"], ["statement_movement_coded", "line-2"]]) await tenancy.appendAuditEvent({ businessId, actorId: ownerId, type, entityId });
      const line = (id: string, narrative: string) => ({ id, narrative, amount: "-23.10" });
      const papers = {
        invoices: { listByBusinessId: async () => [{ id: "invoice-1", documentId: "document-1", supplier: "Old Mill Bakery", total: "105.00", currencyReference: "GBP" }] },
        sales: { listInvoices: async () => [] },
        money: { listYears: async () => [{ id: "year-1" }], listMovements: async () => [line("line-1", "TIDE PLUMBING"), line("line-2", "ACCOUNT FEE")] },
      } as unknown as Parameters<typeof loadActivity>[5];
      const about = (await loadActivity(businessId, ownerId, tenancy, "en", {}, papers)).flatMap((entry) => (entry.subject ? [`${entry.subject.name} ${entry.subject.path}`] : []));
      expect(about.sort()).toEqual(["ACCOUNT FEE /movements", "Old Mill Bakery /invoices/invoice-1", "TIDE PLUMBING /movements"]);
    });

    it("lists posting, approval, lock, unlock, rule, profile and export events with actor, time and a sentence, never the stored type", async () => {
      const { tenancy, ownerId, businessId } = await world();
      const types = ["sales_invoice_issued", "invoice_approved", "period_locked", "period_unlocked", "rule_register_changed", "profile_changed", "report_exported", "member_invited"];
      for (const type of types) await tenancy.appendAuditEvent({ businessId, actorId: ownerId, type, entityId: `entity-${type}` });
      const entries = await loadActivity(businessId, ownerId, tenancy, "en");
      const byCategory = new Set(entries.map((entry) => entry.category));
      for (const category of ["posting", "approval", "lock", "unlock", "rule", "profile", "export"] as const) expect(byCategory.has(category), category).toBe(true);
      for (const entry of entries) {
        // The owner reading their own feed sees "You"; emails go only to someone who manages members.
        expect(entry.actor).toBe("You");
        expect(Number.isNaN(Date.parse(entry.at))).toBe(false);
        expect(entry.label).not.toMatch(RAW_TYPE);
        expect(entry.label).not.toMatch(/debit|credit|journal|nominal/i);
      }
      expect(entries.find((entry) => entry.category === "lock")?.label).toBe("A period was closed.");
      // The synthetic rule event has no sentence of its own: it gets its category's.
      expect(entries.find((entry) => entry.category === "rule")?.label).toBe("A rule changed.");
      expect((await loadActivity(businessId, ownerId, tenancy, "es")).find((entry) => entry.category === "unlock")?.label).toBe("Se reabrió un periodo.");
    });

    it("marks what the reader entered by itself (LH-082, AUT-4), in the name of who uploaded the paper", async () => {
      const set = await withMember("accountant");
      await set.tenancy.appendAuditEvent({ businessId: set.businessId, actorId: set.ownerId, type: "invoice_approved", entityId: "auto-1", metadata: { paymentStatus: "unpaid", by: "reader" } });
      await set.tenancy.appendAuditEvent({ businessId: set.businessId, actorId: set.ownerId, type: "invoice_approved", entityId: "hand-1", metadata: { paymentStatus: "unpaid" } });
      const seen = await loadActivity(set.businessId, set.memberId, set.tenancy, "en");
      expect(seen.map((entry) => [entry.actor, entry.automatic ?? false])).toEqual(expect.arrayContaining([["The reader, for Owner", true], ["Owner", false]]));
      expect((await loadActivity(set.businessId, set.ownerId, set.tenancy, "es")).filter((entry) => entry.automatic).map((entry) => entry.actor)).toEqual(["El lector, en tu nombre"]);
    });

    it("says the reader read a statement without calling it automatic: nothing entered the books, whatever the setting (LH-082)", async () => {
      const { tenancy, ownerId, businessId } = await world();
      await tenancy.appendAuditEvent({ businessId, actorId: ownerId, type: "statement_read", entityId: "reading-1", metadata: { lines: 3, by: "reader" } });
      await tenancy.appendAuditEvent({ businessId, actorId: ownerId, type: "statement_reading_confirmed", entityId: "reading-2", metadata: { imported: 3, by: "reader" } });
      const read = async (locale: "en" | "es") => (await loadActivity(businessId, ownerId, tenancy, locale)).filter((entry) => entry.actor === (locale === "en" ? "The reader, for you" : "El lector, en tu nombre"));
      expect((await read("en")).map((entry) => [entry.label, entry.automatic ?? false])).toEqual(expect.arrayContaining([
        ["A bank statement PDF was read. Reading it enters nothing in your books.", false], ["A bank statement was imported.", true],
      ]));
      expect((await read("es")).map((entry) => entry.label)).toContain("Se leyó un extracto bancario en PDF. Leerlo no registra nada en tus libros.");
    });

    it("filters by category, shows the newest first, and refuses a stranger", async () => {
      const { tenancy, ownerId, businessId } = await world();
      for (const type of ["period_locked", "report_exported", "period_locked"]) await tenancy.appendAuditEvent({ businessId, actorId: ownerId, type, entityId: `${type}-${randomUUID()}` });
      const locks = await loadActivity(businessId, ownerId, tenancy, "en", { category: "lock" });
      expect(locks).toHaveLength(2);
      expect(locks[0].at >= locks[1].at).toBe(true);
      const stranger = await tenancy.upsertUser({ providerUserId: `stranger-${randomUUID().slice(0, 6)}`, email: `stranger-${randomUUID().slice(0, 6)}@example.test`, displayName: "Stranger", emailVerified: true });
      await expect(loadActivity(businessId, stranger, tenancy, "en")).rejects.toMatchObject({ code: "BUSINESS_ACCESS_DENIED" });
      await expect(loadActivity(businessId, stranger, tenancy, "en")).rejects.toBeInstanceOf(ExperienceError);
    });

    async function withMember(role: MembershipRole) {
      const set = await world();
      const identity: AuthIdentity = { providerUserId: `m-${randomUUID().slice(0, 8)}`, email: `${role}-${randomUUID().slice(0, 8)}@example.test`, displayName: role, emailVerified: true };
      const userId = await set.tenancy.upsertUser(identity);
      await set.tenancy.createMembership({ membershipId: randomUUID(), userId, businessId: set.businessId, role, isActive: true, status: "active" });
      return { ...set, memberId: userId, memberEmail: identity.email };
    }

    it("shows actor emails only to someone who manages members; everyone else sees you or the role", async () => {
      const set = await withMember("accountant");
      await set.tenancy.appendAuditEvent({ businessId: set.businessId, actorId: set.ownerId, type: "period_locked", entityId: "p1" });
      await set.tenancy.appendAuditEvent({ businessId: set.businessId, actorId: set.memberId, type: "report_exported", entityId: "r1" });
      const asOwner = await loadActivity(set.businessId, set.ownerId, set.tenancy, "en");
      expect(asOwner.find((entry) => entry.category === "export")?.actor).toBe(set.memberEmail);
      const asAccountant = await loadActivity(set.businessId, set.memberId, set.tenancy, "en");
      expect(asAccountant.find((entry) => entry.category === "lock")?.actor).toBe("Owner");
      expect(asAccountant.find((entry) => entry.category === "export")?.actor).toBe("You");
      expect(JSON.stringify(asAccountant)).not.toContain("@example.test");
      expect((await loadActivity(set.businessId, set.memberId, set.tenancy, "es")).find((entry) => entry.category === "lock")?.actor).toBe("Propietario");
      // A bookkeeper does not manage members either.
      const bookkeeper = await withMember("administrator");
      await bookkeeper.tenancy.appendAuditEvent({ businessId: bookkeeper.businessId, actorId: bookkeeper.ownerId, type: "period_locked", entityId: "p2" });
      expect(JSON.stringify(await loadActivity(bookkeeper.businessId, bookkeeper.memberId, bookkeeper.tenancy, "en"))).not.toContain("@example.test");
    });

    it("hides pay events from who may not manage pay, and number events from who may not read the numbers", async () => {
      const set = await withMember("viewer");
      for (const type of ["payroll_run_posted", "payroll_identifiers_revealed", "identifier_changed", "identifier_read", "period_locked"]) await set.tenancy.appendAuditEvent({ businessId: set.businessId, actorId: set.ownerId, type, entityId: type });
      const labels = (entries: Awaited<ReturnType<typeof loadActivity>>) => entries.map((entry) => entry.label);
      const asViewer = await loadActivity(set.businessId, set.memberId, set.tenancy, "en");
      expect(labels(asViewer)).toContain("A period was closed.");
      expect(asViewer.filter((entry) => ["posting", "profile"].includes(entry.category))).toEqual([]);
      const asOwner = await loadActivity(set.businessId, set.ownerId, set.tenancy, "en");
      expect(asOwner.filter((entry) => ["posting", "profile"].includes(entry.category)).length).toBe(4);
      // A bookkeeper manages pay but may not read the numbers.
      const bookkeeper = await withMember("administrator");
      for (const type of ["payroll_run_posted", "identifier_changed", "payroll_identifiers_revealed"]) await bookkeeper.tenancy.appendAuditEvent({ businessId: bookkeeper.businessId, actorId: bookkeeper.ownerId, type, entityId: type });
      const seen = await loadActivity(bookkeeper.businessId, bookkeeper.memberId, bookkeeper.tenancy, "en");
      expect(seen.filter((entry) => entry.category === "posting")).toHaveLength(1);
      expect(seen.filter((entry) => entry.category === "profile")).toEqual([]);
    });
  });
}

describeActivity("memory");
describeActivity("postgres");
