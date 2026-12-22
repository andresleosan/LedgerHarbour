import { randomUUID } from "node:crypto";

import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import type { MoneyRepository } from "../../../src/modules/accounting/money-repository";
import { settleInvoiceReading, type InvoiceSettleDependencies } from "../../../src/modules/invoices/invoice-reading";
import { updateInvoice, type Invoice } from "../../../src/modules/invoices/invoice-service";
import type { DocumentId } from "../../../src/modules/invoices/ocr-provider";
import type { StoredFact } from "../../../src/modules/profile/repository";
import { normalizeContactName } from "../../../src/modules/purchases/repository";
import { READER_AUTO_ACCEPT_KEY } from "../../../src/modules/worker/auto-accept";
import type { InvoiceReading } from "../../../src/modules/worker/contract";
import type { WorkerJob } from "../../../src/modules/worker/queue";
import { interrupted, refusingAudit } from "../../helpers/interruptions";
import { purchasesFixture, type PersistenceModeName, type PurchasesFixture } from "../../helpers/synthetic/purchases";

// LH-082 (AUT-4): every doubt that keeps an invoice waiting is asked again inside the approval's own transaction.
// Invented suppliers, numbers and amounts only.
describe.each<PersistenceModeName>(["memory", "postgres"])("an automatic invoice while something changes (LH-082, %s)", (mode) => {
  let f: PurchasesFixture;
  beforeAll(async () => {
    f = await purchasesFixture(mode);
  }, 120_000);
  afterAll(async () => {
    await f.close();
  });
  afterEach(() => vi.restoreAllMocks());

  async function world() {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "info").mockImplementation(() => {});
    const supplier = `Invented Harbour Supplies ${randomUUID().slice(0, 8)}`;
    const now = new Date().toISOString();
    const contact = await f.context.purchasesRepository.createContact({
      id: `contact-${randomUUID()}`, businessId: f.businessId, name: supplier, normalizedName: normalizeContactName(supplier), kind: "supplier", email: null, gstNumber: null,
      defaultHeadingId: f.headings.fuel, defaultGstTreatment: "standard", defaultMoneyAccountId: null, mergedIntoId: null, isActive: true, createdAt: now, updatedAt: now,
    });
    const setting = { mode: "on" };
    const deps: InvoiceSettleDependencies = {
      tenancyRepository: f.deps.tenancyRepository!, documentRepository: f.deps.documentRepository!, invoices: f.deps.invoices!, jobs: f.context.jobRepository,
      transaction: f.deps.transaction, codings: f.deps.codings, headings: f.deps.headings, money: f.deps.money, ledger: f.deps.ledger, purchases: f.deps.purchases, profileReader: f.deps.profileReader,
      readerSettings: { listFacts: async () => [{ key: READER_AUTO_ACCEPT_KEY, value: setting.mode, effectiveFrom: "2026-01-01", createdAt: "2026-01-01T00:00:00.000Z" } as StoredFact] },
    };
    const reading = (invoiceNumber: string, invoiceDate: string): InvoiceReading => ({
      fields: { supplier, invoiceNumber, invoiceDate, dueDate: null, subtotal: "100.00", taxAmount: "0.00", total: "100.00", currencyReference: "GBP" },
      supplierGstNumber: null, lines: [], textLayer: true, warnings: [], checks: { evidence: true, secondReader: false, sums: true }, paper: { kind: "invoice", payment: "unpaid" },
    });
    const paper = async () => {
      const id = randomUUID();
      await f.context.documentRepository.create({
        id, businessId: f.businessId, uploaderId: f.ownerId, privateObjectKey: `private/${id}`, originalFileName: "invented.pdf",
        originalMimeType: "application/pdf", originalSizeBytes: 4, checksum: `checksum-${id}`, status: "processing", createdAt: now,
      });
      return id as DocumentId;
    };
    const settle = async (id: DocumentId, given: { number?: string; date?: string; deps?: InvoiceSettleDependencies } = {}): Promise<Invoice> => {
      const job: WorkerJob = {
        id: randomUUID(), businessId: f.businessId, kind: "invoice_read", subjectId: id, status: "claimed", attempts: 1, payload: null, failure: null, workerId: "pc-1",
        leaseUntil: null, progressPage: null, progressPages: null, createdAt: now, updatedAt: now, expiresAt: now,
      };
      await settleInvoiceReading(job, { ok: true, output: reading(given.number ?? "INV-1001", given.date ?? "2026-11-04") }, given.deps ?? deps);
      return (await f.context.invoiceRepository.findByDocumentId(id))!;
    };
    const during = (action: () => Promise<unknown>): InvoiceSettleDependencies => ({ ...deps, money: interrupted<MoneyRepository>(f.deps.money!, "transaction", action) });
    return { deps, setting, contact, paper, settle, during };
  }

  it("still goes in when nothing changes", async () => {
    const s = await world();
    expect(await s.settle(await s.paper())).toMatchObject({ reviewState: "approved", approvedBy: "reader" });
    // The first approval loads the whole registry, which is slow on a busy machine.
  }, 30_000);

  it("waits when the setting is turned off, or the supplier loses its category, while it settles", async () => {
    const off = await world();
    expect((await off.settle(await off.paper(), { deps: off.during(async () => { off.setting.mode = "off"; }) })).reviewState).not.toBe("approved");
    const changed = await world();
    const deps = changed.during(() => f.context.purchasesRepository.updateContact({ ...changed.contact, defaultHeadingId: null }));
    expect((await changed.settle(await changed.paper(), { deps })).reviewState).not.toBe("approved");
  });

  it("waits when a person saves the invoice between its checks and its approval", async () => {
    const s = await world();
    const id = await s.paper();
    let saved = false;
    const deps: InvoiceSettleDependencies = {
      ...s.deps,
      readerSettings: {
        listFacts: async (businessId) => {
          if (!saved) {
            saved = true;
            const invoice = (await f.context.invoiceRepository.findByDocumentId(id))!;
            await new Promise((resolve) => setTimeout(resolve, 5));
            await updateInvoice(invoice.id, f.ownerId, { notes: "Invented note: ask the supplier first" }, f.deps);
          }
          return s.deps.readerSettings!.listFacts(businessId);
        },
      },
    };
    expect(await s.settle(id, { deps })).toMatchObject({ notes: "Invented note: ask the supplier first", reviewState: expect.not.stringMatching("approved") });
  });

  it("waits when the same invoice comes in by another way while it settles", async () => {
    const s = await world();
    const other = await s.paper();
    const deps = s.during(() => s.settle(other, { deps: { ...s.deps, readerSettings: null } }));
    expect((await s.settle(await s.paper(), { deps })).reviewState).not.toBe("approved");
  });

  it("waits when its payment is filed under a category while it settles", async () => {
    const s = await world();
    const line = await f.context.moneyRepository.createMovement({
      id: randomUUID(), businessId: f.businessId, financialYearId: f.yearId, moneyAccountId: f.bankAccountId, movementDate: "2026-06-10", narrative: "TPV 4471", headingId: null, amount: "-100.00",
      origin: "statement", sourceInvoiceId: null, transferGroupId: null, sourceRef: `stmt:${randomUUID()}`, createdBy: f.ownerId, createdAt: "2026-06-11T00:00:00.000Z", updatedAt: "2026-06-11T00:00:00.000Z", deletedAt: null,
    });
    const deps = s.during(() => f.context.moneyRepository.updateMovement({ ...line, headingId: f.headings.phone }, f.businessId));
    expect((await s.settle(await s.paper(), { date: "2026-06-04", deps })).reviewState).not.toBe("approved");
    await f.context.moneyRepository.updateMovement({ ...line, headingId: null }, f.businessId);
  });

  it("never enters both of two identical invoices settled at the same moment", async () => {
    const s = await world();
    const papers = [await s.paper(), await s.paper()];
    const settled = await Promise.all(papers.map((id) => s.settle(id)));
    expect(settled.filter((invoice) => invoice.reviewState === "approved").length).toBeLessThanOrEqual(1);
  });

  it("waits when its audit cannot be written", async () => {
    const s = await world();
    // PostgreSQL has one transaction for all the stores; in memory each store undoes its own.
    const whole = f.deps.transaction;
    const refused: Partial<InvoiceSettleDependencies> = whole
      ? { transaction: (operation) => whole((inner) => operation(refusingAudit(inner, "invoice_approved"))) }
      : { tenancyRepository: refusingAudit(f.context.tenancyRepository, "invoice_approved") };
    expect((await s.settle(await s.paper(), { deps: { ...s.deps, ...refused } })).reviewState).not.toBe("approved");
  });

  it("waits when its date falls in a locked period, which the ledger would refuse after the approval", async () => {
    const s = await world();
    await f.lock("2026-03-01", "2026-03-31");
    expect((await s.settle(await s.paper(), { date: "2026-03-04" })).reviewState).not.toBe("approved");
  });
});
