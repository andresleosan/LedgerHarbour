import { describe, expect, it } from "vitest";

import type { Invoice } from "../../../src/modules/invoices/invoice-service";
import { defaultProfile } from "../../../src/modules/profile/contract";
import { invoiceEntry } from "../../../src/modules/ledger/posting-rules";
import type { BusinessId } from "../../../src/modules/tenancy/types";

// Invented invoice: a 500.00 oven marked as an asset and 25.00 of cleaning.
describe("a purchase line marked as an asset", () => {
  it("is posted to fixed assets, not to the expense it was coded to", async () => {
    const invoice = { id: "inv-1", invoiceDate: "2026-03-01", supplier: "Harbour Ovens Ltd", invoiceNumber: "A-1", kind: "invoice", taxAmount: null, documentId: "doc-1" } as unknown as Invoice;
    const expense = { key: "expense.cleaning", name: "Cleaning", type: "expense", reportLine: "expenses.other", selfEmploymentField: null, defaultGstTreatment: "outside_scope", taxTreatment: "allowable", parentKey: null } as const;
    const entry = await invoiceEntry({
      businessId: "business-1" as BusinessId, invoice, profile: defaultProfile(), accountOf: () => expense,
      coding: [{ headingId: "h1", amount: "25.00" }, { headingId: "h1", amount: "500.00", isAsset: true }],
    });
    expect(entry.lines).toEqual([
      { account: "expense.cleaning", debitPence: 2500, creditPence: 0 },
      { account: "fixed_assets", debitPence: 50000, creditPence: 0 },
      { account: "trade_creditors", debitPence: 0, creditPence: 52500 },
    ]);
  });
});
