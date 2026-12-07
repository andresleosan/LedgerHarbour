import { afterEach, describe, expect, it } from "vitest";

import { approveInvoice } from "../../../src/modules/invoices/invoice-service";
import { yearEndDepsFor } from "../../../src/modules/yearend/runtime";
import { purchaseAssetId, registerPurchaseAssets } from "../../../src/modules/yearend/purchase-assets";
import { assetRegister } from "../../../src/modules/yearend/assets";
import { purchasesFixture, type PurchasesFixture } from "../../helpers/synthetic/purchases";

// Synthetic books only: invented supplier, amounts and dates.
describe("a purchase line marked as an asset enters the year-end register", () => {
  const opened: PurchasesFixture[] = [];
  afterEach(async () => {
    while (opened.length) await opened.pop()!.close();
  });

  it("registers it on approval, once, at cost without GST, and leaves the owner's later edits alone", async () => {
    const f = await purchasesFixture("memory");
    opened.push(f);
    const invoice = await f.read({ fields: { supplier: "Harbour Ovens Ltd", subtotal: "500.00", taxAmount: "25.00", total: "525.00", invoiceDate: "2026-03-01" }, confidence: { supplier: 0.95, invoiceNumber: 0.95 } });
    await f.context.invoiceCodingRepository.replace(f.businessId, invoice.id, [
      { headingId: f.headings.rent, amount: "25.00" },
      { headingId: f.headings.fuel, amount: "500.00", isAsset: true },
    ], new Date().toISOString());
    await approveInvoice(invoice.id, f.ownerId, f.deps, { status: "unpaid" });

    const yearEnd = yearEndDepsFor(f.context);
    const deps = { invoices: f.context.invoiceRepository, codings: f.context.invoiceCodingRepository, yearEnd: () => yearEnd };
    // Approving emits invoice_approved and the registered year-end handler enters the asset; asking again adds nothing.
    expect(await registerPurchaseAssets(deps, f.businessId, invoice.id)).toBe(0);
    const [row] = await assetRegister(yearEnd, f.businessId, "2026-12-31");
    expect(row.asset).toMatchObject({ id: purchaseAssetId(invoice.id, 1), costPence: 50000, acquiredOn: "2026-03-01", sourceInvoiceId: invoice.id, depreciationRatePercent: null });
    expect(row.asset.description).toContain("Harbour Ovens Ltd");

    await yearEnd.repository.saveAsset({ ...row.asset, depreciationRatePercent: 20 });
    expect(await registerPurchaseAssets(deps, f.businessId, invoice.id)).toBe(0);
    expect((await assetRegister(yearEnd, f.businessId, "2026-12-31"))[0].asset.depreciationRatePercent).toBe(20);
  }, 60_000);

  it("registers nothing for an invoice that is not approved", async () => {
    const f = await purchasesFixture("memory");
    opened.push(f);
    const invoice = await f.read({ fields: { supplier: "Harbour Ovens Ltd", subtotal: "500.00", taxAmount: "0.00", total: "500.00", invoiceDate: "2026-03-01" } });
    await f.context.invoiceCodingRepository.replace(f.businessId, invoice.id, [{ headingId: f.headings.fuel, amount: "500.00", isAsset: true }], new Date().toISOString());
    const yearEnd = yearEndDepsFor(f.context);
    expect(await registerPurchaseAssets({ invoices: f.context.invoiceRepository, codings: f.context.invoiceCodingRepository, yearEnd: () => yearEnd }, f.businessId, invoice.id)).toBe(0);
  }, 60_000);
});
