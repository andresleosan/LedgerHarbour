import { describe, expect, it } from "vitest";

import { approvePack, buildPack, downloadPack, getPack, listPacks, recordFiled, recordPaid, withEffectiveStatus } from "../../../src/modules/filings/pack";
import { exportHandoff, handoffArchive } from "../../../src/modules/filings/handoff";
import { readZip } from "../../../src/modules/filings/zip";
import { FilingError, type BuiltPack } from "../../../src/modules/filings/types";
import { SYSTEM } from "../../../src/modules/ledger/standard-chart";
import { createHash, randomUUID } from "node:crypto";
import { importTemplate } from "../../../src/modules/accounting/template-service";
import { createDocument } from "../../../src/modules/documents/document-service";
import { buildSyntheticTemplate, SYNTHETIC_SHEETS } from "../../fixtures/workbook/synthetic-template";
import { approveYear, reopenYear } from "../../../src/modules/yearend/close";
import { fakeBuilt, filingHarness, MODES, type FilingHarness } from "../../helpers/synthetic/filings";
import type { FilingDeps } from "../../../src/modules/filings/deps";

const PERIOD = "2026-Q4";
const withBuilder = (h: FilingHarness, kind: "gst_return" | "self_employment", make: () => BuiltPack): FilingDeps => ({ ...h.deps, builders: { [kind]: { build: async () => make() } } });
const text = (bytes: Uint8Array) => new TextDecoder().decode(bytes);

for (const [name, create] of MODES) {
  describe(`filing pack framework: ${name}`, () => {
    const T = 90_000;

    it("builds version 1 as a draft with a hash, returns the same pack for the same figures and rewrites a draft in place", async () => {
      const mode = await create();
      try {
        const h = await filingHarness("S2", mode);
        let figures: Array<[string, number]> = [["box1", 100], ["box8", 31_000]];
        const deps = withBuilder(h, "gst_return", () => fakeBuilt(figures));
        const first = await buildPack(h.businessId, "gst_return", PERIOD, h.ownerId, deps);
        expect(first).toMatchObject({ kind: "gst_return", periodKey: PERIOD, version: 1, status: "draft", previousPackId: null });
        expect(first.sha256).toMatch(/^[0-9a-f]{64}$/);
        expect(new TextDecoder().decode((first.pdf as Uint8Array).slice(0, 5))).toBe("%PDF-");
        expect(first.csv).toContain("box8,31000");

        const again = await buildPack(h.businessId, "gst_return", PERIOD, h.ownerId, deps);
        expect(again.id).toBe(first.id);
        expect(await listPacks(h.businessId, h.ownerId, {}, deps)).toHaveLength(1);

        figures = [["box1", 100], ["box8", 32_000]];
        const rewritten = await buildPack(h.businessId, "gst_return", PERIOD, h.ownerId, deps);
        expect(rewritten.id).toBe(first.id);
        expect(rewritten.version).toBe(1);
        expect(rewritten.sha256).not.toBe(first.sha256);
        expect(await listPacks(h.businessId, h.ownerId, {}, deps)).toHaveLength(1);
      } finally {
        await mode.close();
      }
    }, T);

    it("refuses an unknown kind, a bad period and a person without edit access", async () => {
      const mode = await create();
      try {
        const h = await filingHarness("S2", mode);
        const deps = withBuilder(h, "gst_return", () => fakeBuilt([["a", 1]]));
        await expect(buildPack(h.businessId, "nonsense", PERIOD, h.ownerId, deps)).rejects.toMatchObject({ code: "INVALID_REQUEST" });
        await expect(buildPack(h.businessId, "gst_return", "../x", h.ownerId, deps)).rejects.toMatchObject({ code: "INVALID_REQUEST" });
        const viewer = await h.addMember("viewer");
        await expect(buildPack(h.businessId, "gst_return", PERIOD, viewer, deps)).rejects.toMatchObject({ code: "INSUFFICIENT_CAPABILITY" });
        await expect(listPacks(h.businessId, viewer, {}, deps)).resolves.toEqual([]);
        await expect(buildPack(h.businessId, "partnership", "2030", h.ownerId, h.deps)).rejects.toBeInstanceOf(FilingError);
      } finally {
        await mode.close();
      }
    }, T);

    it("approves only for approve_filing, freezes the files and the hash, sets the obligation to approved, and a change after approval is version 2 with the differences", async () => {
      const mode = await create();
      try {
        const h = await filingHarness("S2", mode);
        let figures: Array<[string, number]> = [["box1", 100], ["box8", 31_000]];
        const deps = withBuilder(h, "gst_return", () => fakeBuilt(figures));
        const draft = await buildPack(h.businessId, "gst_return", PERIOD, h.ownerId, deps);
        const bookkeeper = await h.addMember("general_admin");
        await expect(approvePack(h.businessId, draft.id, bookkeeper, deps)).rejects.toMatchObject({ code: "INSUFFICIENT_CAPABILITY" });

        const approved = await approvePack(h.businessId, draft.id, h.ownerId, deps);
        expect(approved).toMatchObject({ status: "approved", approvedBy: h.ownerId, sha256: draft.sha256 });
        expect(approved.approvedAt).not.toBeNull();
        expect(await approvePack(h.businessId, draft.id, h.ownerId, deps)).toMatchObject({ id: draft.id, status: "approved" });
        const period = await h.persistence.profileRepository.findPeriod(h.businessId, "gst_return", PERIOD);
        expect(period).toMatchObject({ status: "approved" });

        // Same figures: the approved pack stays.
        expect((await buildPack(h.businessId, "gst_return", PERIOD, h.ownerId, deps)).id).toBe(draft.id);

        figures = [["box1", 100], ["box8", 33_000], ["box9", 5]];
        const second = await buildPack(h.businessId, "gst_return", PERIOD, h.ownerId, deps);
        expect(second).toMatchObject({ version: 2, previousPackId: draft.id, status: "draft" });
        const view = await getPack(h.businessId, second.id, h.ownerId, deps);
        expect(view.changes).toEqual([
          { key: "box8", label: "box8", before: 31_000, after: 33_000 },
          { key: "box9", label: "box9", before: undefined, after: 5 },
        ]);
        expect(view.versions.map((entry) => entry.version)).toEqual([1, 2]);
        // The frozen v1 files are untouched.
        const frozen = await h.persistence.filingRepository.findPack(h.businessId, draft.id);
        expect(frozen?.sha256).toBe(draft.sha256);
        expect(frozen?.status).toBe("approved");
        const csv = await downloadPack(h.businessId, draft.id, "csv", h.ownerId, deps);
        expect(csv.bytes).toBe(draft.csv);
      } finally {
        await mode.close();
      }
    }, T);

    it("records filed and paid separately with date, reference and the confirmation document, and needs an approved pack", async () => {
      const mode = await create();
      try {
        const h = await filingHarness("S2", mode);
        const deps = withBuilder(h, "gst_return", () => fakeBuilt([["box8", 31_000]]));
        const draft = await buildPack(h.businessId, "gst_return", PERIOD, h.ownerId, deps);
        await expect(recordFiled(h.businessId, draft.id, h.ownerId, { filedOn: "2027-01-20" }, deps)).rejects.toMatchObject({ code: "INVALID_STATE" });
        await approvePack(h.businessId, draft.id, h.ownerId, deps);
        await expect(recordFiled(h.businessId, draft.id, h.ownerId, { filedOn: "not-a-date" }, deps)).rejects.toMatchObject({ code: "INVALID_REQUEST" });
        await expect(recordFiled(h.businessId, draft.id, h.ownerId, { filedOn: "2027-01-20", documentId: "someone-elses-document" }, deps)).rejects.toMatchObject({ code: "INVALID_REQUEST" });

        await recordFiled(h.businessId, draft.id, h.ownerId, { filedOn: "2027-01-20", reference: "GST-REF-1" }, deps);
        let period = await h.persistence.profileRepository.findPeriod(h.businessId, "gst_return", PERIOD);
        expect(period).toMatchObject({ status: "filed", filedOn: "2027-01-20", filedReference: "GST-REF-1", paidOn: null });

        await recordPaid(h.businessId, draft.id, h.ownerId, { paidOn: "2027-01-28", reference: "BANK-9", amountPence: 31_000 }, deps);
        period = await h.persistence.profileRepository.findPeriod(h.businessId, "gst_return", PERIOD);
        expect(period).toMatchObject({ status: "paid", filedOn: "2027-01-20", filedReference: "GST-REF-1", paidOn: "2027-01-28", paidReference: "BANK-9" });
        const events = await h.persistence.tenancyRepository.listAuditEvents(h.businessId);
        expect(events.map((event) => event.type)).toEqual(expect.arrayContaining(["filing_pack_built", "filing_pack_approved", "filing_recorded_filed", "filing_recorded_paid"]));
      } finally {
        await mode.close();
      }
    }, T);

    it("shows a pack as invalid once its year was reopened, and a year approved again does not revive it", async () => {
      const mode = await create();
      try {
        const h = await filingHarness("S1", mode);
        await h.ledger.post({ businessId: h.businessId, sourceKind: "adjustment", sourceId: "s1", date: "2026-05-01", narrative: "Sale", lines: [{ account: `bank:${h.bankAccountId}`, debitPence: 5_000, creditPence: 0 }, { account: SYSTEM.sales, debitPence: 0, creditPence: 5_000 }] });
        await approveYear(h.deps.yearEnd, h.businessId, h.yearId, h.ownerId);
        const deps = withBuilder(h, "self_employment", () => fakeBuilt([["turnover", 5_000]], { financialYearId: h.yearId }));
        const pack = await buildPack(h.businessId, "self_employment", "2026", h.ownerId, deps);
        const basis = pack.figures.find((figure) => figure.key === "year_snapshot");
        expect(basis?.value).toMatch(/^[0-9a-f]{64}$/);
        expect((await withEffectiveStatus(h.deps, pack)).status).toBe("draft");

        await reopenYear(h.deps.yearEnd, h.businessId, h.yearId, "Found a missing sale", h.ownerId);
        expect((await getPack(h.businessId, pack.id, h.ownerId, deps)).pack.status).toBe("invalid");
        await expect(approvePack(h.businessId, pack.id, h.ownerId, deps)).rejects.toMatchObject({ code: "INVALID_STATE" });

        await approveYear(h.deps.yearEnd, h.businessId, h.yearId, h.ownerId);
        expect((await getPack(h.businessId, pack.id, h.ownerId, deps)).pack.status).toBe("invalid");

        // Building again gives a new version linked to the invalid one.
        const rebuilt = await buildPack(h.businessId, "self_employment", "2026", h.ownerId, deps);
        expect(rebuilt).toMatchObject({ version: 2, previousPackId: pack.id, status: "draft" });
      } finally {
        await mode.close();
      }
    }, T);

    it("builds the handoff archive with the statements, the ledger, the unpaid lists and the asset register", async () => {
      const mode = await create();
      try {
        const h = await filingHarness("S1", mode);
        await h.ledger.post({ businessId: h.businessId, sourceKind: "adjustment", sourceId: "s1", date: "2026-05-01", narrative: "Sale", lines: [{ account: `bank:${h.bankAccountId}`, debitPence: 5_000, creditPence: 0 }, { account: SYSTEM.sales, debitPence: 0, creditPence: 5_000 }] });
        const archive = await handoffArchive(h.businessId, h.yearId, { deps: h.deps, workbook: new Uint8Array([1, 2, 3]) });
        const files = await readZip(archive);
        expect([...files.keys()]).toEqual(expect.arrayContaining(["README.txt", "trial-balance.csv", "ledger.csv", "profit-and-loss.csv", "balance-sheet.csv", "asset-register.csv", "unpaid-suppliers.csv", "unpaid-customers.csv", "documents.csv", "accountants-workbook.xlsx"]));
        expect(text(files.get("ledger.csv")!)).toContain("Sale");
        expect(text(files.get("trial-balance.csv")!)).toContain("income.sales");
        expect(Array.from(files.get("accountants-workbook.xlsx")!)).toEqual([1, 2, 3]);
        const without = await readZip(await handoffArchive(h.businessId, h.yearId, { deps: h.deps }));
        expect(without.has("accountants-workbook.xlsx")).toBe(false);
      } finally {
        await mode.close();
      }
    }, T);
  });

  describe(`filing pack kinds and the handoff export: ${name}`, () => {
    it("has a builder for every pack kind", async () => {
      const { builderFor } = await import("../../../src/modules/filings/kinds");
      const { PACK_KINDS } = await import("../../../src/modules/filings/types");
      for (const kind of PACK_KINDS) expect(builderFor(kind).build).toBeTypeOf("function");
    });

    it("exports the archive for a person with read access, audits it, and refuses a person without a membership", async () => {
      const mode = await create();
      try {
        const h = await filingHarness("S1", mode);
        const viewer = await h.addMember("viewer");
        const files = await readZip(await exportHandoff(h.businessId, h.yearId, viewer, h.deps));
        expect(files.has("trial-balance.csv")).toBe(true);
        expect(files.has("accountants-workbook.xlsx")).toBe(false);
        expect((await h.persistence.tenancyRepository.listAuditEvents(h.businessId)).some((event) => event.type === "handoff_exported")).toBe(true);
        await expect(exportHandoff(h.businessId, h.yearId, "nobody" as never, h.deps)).rejects.toMatchObject({ code: "BUSINESS_ACCESS_DENIED" });
      } finally {
        await mode.close();
      }
    }, 90_000);
  });

  describe(`filing pack edge cases: ${name}`, () => {
    it("puts the filled workbook and every stored document into the archive when a template is loaded", async () => {
      const mode = await create();
      try {
        const h = await filingHarness("S1", mode);
        const { persistence } = h;
        const now = new Date().toISOString();
        // A sheet name cannot be changed on an account: retire the two accounts and add two that sit on the template's sheets.
        for (const account of await persistence.moneyRepository.listAccounts(h.businessId)) await persistence.moneyRepository.updateAccount({ ...account, isActive: false, updatedAt: now }, h.businessId);
        await persistence.moneyRepository.createAccount({ id: randomUUID(), businessId: h.businessId, name: "Current", kind: "bank", sheetName: SYNTHETIC_SHEETS.main, isActive: true, createdAt: now, updatedAt: now });
        await persistence.moneyRepository.createAccount({ id: randomUUID(), businessId: h.businessId, name: "Float", kind: "cash", sheetName: SYNTHETIC_SHEETS.cash, isActive: true, createdAt: now, updatedAt: now });
        await importTemplate(h.businessId, { name: "accounts.xlsx", mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", data: await buildSyntheticTemplate() }, h.ownerId, h.deps.workbook);
        const data = new TextEncoder().encode("synthetic receipt, not a real document");
        const document = await createDocument({ businessId: h.businessId, upload: { originalFileName: "receipt.pdf", originalMimeType: "application/pdf", originalSizeBytes: data.length, checksum: createHash("sha256").update(data).digest("hex"), format: "pdf", data } }, h.ownerId, { tenancyRepository: persistence.tenancyRepository, documentRepository: persistence.documentRepository, storage: persistence.storage });

        const files = await readZip(await exportHandoff(h.businessId, h.yearId, h.ownerId, h.deps));
        const workbook = files.get("accountants-workbook.xlsx");
        expect(workbook && workbook.length > 1000).toBe(true);
        expect(String.fromCharCode(...workbook!.slice(0, 2))).toBe("PK");
        expect(text(files.get(`documents/${document.id}-receipt.pdf`)!)).toBe("synthetic receipt, not a real document");
        expect(text(files.get("documents.csv")!)).toContain(document.id);
      } finally {
        await mode.close();
      }
    }, 90_000);

    it("does not leave a pack approved when it has no obligation to move", async () => {
      const mode = await create();
      try {
        const h = await filingHarness("S1", mode);
        const deps = { ...h.deps, builders: { benefits_in_kind: { build: async () => fakeBuilt([["total", 0]]) } } };
        const pack = await buildPack(h.businessId, "benefits_in_kind", "2026", h.ownerId, deps);
        await expect(approvePack(h.businessId, pack.id, h.ownerId, deps)).rejects.toMatchObject({ code: "NO_OBLIGATION" });
        expect((await getPack(h.businessId, pack.id, h.ownerId, deps)).pack.status).toBe("draft");
        expect((await h.persistence.tenancyRepository.listAuditEvents(h.businessId)).some((event) => event.type === "filing_pack_approved")).toBe(false);
      } finally {
        await mode.close();
      }
    }, 90_000);

    it("shows a pack built before its year was approved as invalid once that year is approved and then reopened", async () => {
      const mode = await create();
      try {
        const h = await filingHarness("S1", mode);
        await h.ledger.post({ businessId: h.businessId, sourceKind: "adjustment", sourceId: "s1", date: "2026-05-01", narrative: "Sale", lines: [{ account: `bank:${h.bankAccountId}`, debitPence: 5_000, creditPence: 0 }, { account: SYSTEM.sales, debitPence: 0, creditPence: 5_000 }] });
        const deps = withBuilder(h, "self_employment", () => fakeBuilt([["turnover", 5_000]], { financialYearId: h.yearId }));
        const pack = await buildPack(h.businessId, "self_employment", "2026", h.ownerId, deps);
        expect(pack.figures.find((figure) => figure.key === "year_snapshot")?.value).toBe("not approved");
        await approveYear(h.deps.yearEnd, h.businessId, h.yearId, h.ownerId);
        expect((await getPack(h.businessId, pack.id, h.ownerId, deps)).pack.status).toBe("draft");
        await reopenYear(h.deps.yearEnd, h.businessId, h.yearId, "Found a missing sale", h.ownerId);
        expect((await getPack(h.businessId, pack.id, h.ownerId, deps)).pack.status).toBe("invalid");
      } finally {
        await mode.close();
      }
    }, 90_000);
  });
}
