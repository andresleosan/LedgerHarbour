import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";

import { messages } from "@/i18n/config";

const invoice = (id: string, more: object) => ({ id, invoiceDate: "2026-08-01", invoiceNumber: null, total: "12.00", currencyReference: "GBP", reviewState: "approved", voidedAt: null, paymentStatus: "unpaid", ...more });
const suppliers = [{ contact: { id: "c1", name: "Example Cafe", gstNumber: null }, invoices: [invoice("i1", { readerPaper: { kind: "receipt" } }), invoice("i2", { readerPaper: { kind: "invoice" } })] }];
vi.mock("next/navigation", () => ({ notFound: () => { throw new Error("not found"); }, useSearchParams: () => new URLSearchParams("locale=en"), usePathname: () => "/" }));
vi.mock("@/modules/auth/session", () => ({ getCurrentIdentity: async () => ({ providerUserId: "u1" }) }));
vi.mock("@/app/(app)/business/[businessId]/contacts/load-suppliers", () => ({ loadSuppliers: async () => suppliers }));
vi.mock("@/app/(app)/business/[businessId]/contacts/supplier-line", () => ({ supplierSummary: () => "" }));
const { default: SupplierPage } = await import("@/app/(app)/business/[businessId]/contacts/[contactId]/page");

it("says of a receipt what the list of invoices says: it is no debt, it lacks how it was paid", async () => {
  const html = renderToStaticMarkup(await SupplierPage({ params: Promise.resolve({ businessId: "b1", contactId: "c1" }) }));
  // What is owed comes first, so each row is told by its invoice and not by its place.
  const rows = html.split('data-testid="supplier-invoice"').slice(1);
  const [receipt, bill] = ["i1", "i2"].map((id) => rows.find((row) => row.includes(`/invoices/${id}?`))!);
  expect(rows).toEqual([bill, receipt]);
  expect(bill).toContain(messages.en.invoices.stateUnpaid);
  expect(receipt).toContain(messages.en.invoices.statePaymentMissing);
  expect(receipt).not.toContain(messages.en.invoices.stateUnpaid);
  expect(bill).not.toContain(messages.en.invoices.statePaymentMissing);
});
