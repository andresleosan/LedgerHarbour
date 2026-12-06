import { describe, expect, it } from "vitest";

import type { SalesRepository } from "../../../src/modules/sales/repository";
import type { Settlement, SalesInvoice, Taking } from "../../../src/modules/sales/types";
import type { BusinessId } from "../../../src/modules/tenancy/types";

export interface SalesRepositoryFixture {
  repository: SalesRepository;
  businessId: BusinessId;
  otherBusinessId: BusinessId;
  close?: () => Promise<void>;
}

const now = "2026-03-01T10:00:00.000Z";

export function invoiceDraft(businessId: BusinessId, id: string, overrides: Partial<SalesInvoice> = {}): Omit<SalesInvoice, "serialNumber"> {
  return {
    id,
    businessId,
    kind: "invoice",
    creditForId: null,
    contactId: null,
    customerName: "Invented Customer Ltd",
    issueDate: "2026-03-01",
    taxPointDate: "2026-03-01",
    dueDate: "2026-03-31",
    reference: "PO-7",
    notes: null,
    netPence: 100000,
    gstPence: 5000,
    grossPence: 105000,
    paidPence: 0,
    paidOn: null,
    status: "issued",
    issuedAt: now,
    voidedAt: null,
    writtenOffOn: null,
    badDebtNetPence: 0,
    badDebtGstPence: 0,
    reliefAcceptedOn: null,
    createdBy: null,
    createdAt: now,
    updatedAt: now,
    lines: [{ lineNo: 1, description: "Consulting", quantity: "2.5", netPence: 100000, gstPence: 5000, gstTreatment: "standard", accountKey: "income.sales" }],
    ...overrides,
  };
}

export function describeSalesRepositoryContract(name: string, create: () => Promise<SalesRepositoryFixture>): void {
  describe(`sales repository contract: ${name}`, () => {
    it("numbers invoices in sequence per business and reuses a number whose transaction failed", async () => {
      const { repository, businessId, otherBusinessId, close } = await create();
      try {
        const first = await repository.createInvoice(invoiceDraft(businessId, "inv-1"));
        expect(first.serialNumber).toBe(1);
        await expect(repository.transaction(async () => {
          await repository.createInvoice(invoiceDraft(businessId, "inv-2"));
          throw new Error("request failed");
        })).rejects.toThrow("request failed");
        const retried = await repository.createInvoice(invoiceDraft(businessId, "inv-2"));
        expect(retried.serialNumber).toBe(2);
        const other = await repository.createInvoice(invoiceDraft(otherBusinessId, "inv-3"));
        expect(other.serialNumber).toBe(1);
        expect((await repository.listInvoices(businessId)).map((invoice) => invoice.serialNumber)).toEqual([1, 2]);
      } finally {
        await close?.();
      }
    }, 120_000);

    it("stores lines and exact amounts, saves header changes and keeps businesses apart", async () => {
      const { repository, businessId, otherBusinessId, close } = await create();
      try {
        await repository.createInvoice(invoiceDraft(businessId, "inv-1"));
        const found = await repository.findInvoice(businessId, "inv-1");
        expect(found).toMatchObject({ grossPence: 105000, gstPence: 5000, customerName: "Invented Customer Ltd", dueDate: "2026-03-31" });
        expect(found?.lines).toEqual([{ lineNo: 1, description: "Consulting", quantity: "2.5", netPence: 100000, gstPence: 5000, gstTreatment: "standard", accountKey: "income.sales" }]);
        expect(await repository.findInvoice(otherBusinessId, "inv-1")).toBeNull();
        const saved = await repository.saveInvoice({ ...found!, paidPence: 40000, paidOn: "2026-03-10", writtenOffOn: "2026-03-20", badDebtNetPence: 57000, badDebtGstPence: 3000 });
        expect(saved).toMatchObject({ paidPence: 40000, paidOn: "2026-03-10", writtenOffOn: "2026-03-20", badDebtNetPence: 57000, badDebtGstPence: 3000, serialNumber: 1 });
        expect(saved.lines).toHaveLength(1);
      } finally {
        await close?.();
      }
    }, 120_000);

    it("stores takings and settlements and finds a settlement by provider and reference", async () => {
      const { repository, businessId, otherBusinessId, close } = await create();
      try {
        const taking: Taking = {
          id: "t-1", businessId, takingDate: "2026-03-02", method: "card", kind: "service_charge", grossPence: 105000, gstPence: 5000, gstTreatment: "standard",
          movementId: null, serviceChargeCompulsory: true, serviceChargePassedToStaff: "Shared monthly through payroll", notes: null, voidedAt: null, createdBy: null, createdAt: now, updatedAt: now,
        };
        await repository.createTaking(taking);
        expect(await repository.findTaking(businessId, "t-1")).toEqual(taking);
        expect(await repository.findTaking(otherBusinessId, "t-1")).toBeNull();
        const voided = await repository.saveTaking({ ...taking, voidedAt: "2026-03-03T09:00:00.000Z" });
        expect(voided.voidedAt).toBe("2026-03-03T09:00:00.000Z");

        const settlement: Settlement = {
          id: "s-1", businessId, settlementDate: "2026-03-04", provider: "Invented Pay", reference: "PAYOUT-1", grossPence: 105000, feesPence: 1838, refundsPence: 2100, payoutPence: 101062, voidedAt: null, createdBy: null, createdAt: now,
        };
        await repository.createSettlement(settlement);
        expect(await repository.findSettlementByReference(businessId, "Invented Pay", "PAYOUT-1")).toEqual(settlement);
        expect(await repository.findSettlementByReference(otherBusinessId, "Invented Pay", "PAYOUT-1")).toBeNull();
        expect((await repository.listSettlements(businessId)).map((row) => row.id)).toEqual(["s-1"]);
      } finally {
        await close?.();
      }
    }, 120_000);
  });
}
