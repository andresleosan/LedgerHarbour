import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";

import { messages } from "@/i18n/config";

const invoice = (id: string, more: object) => ({ id, invoiceDate: "2026-08-01", invoiceNumber: null, total: "12.00", currencyReference: "GBP", reviewState: "approved", voidedAt: null, paymentStatus: "unpaid", ...more });
const suppliers = [{ contact: { id: "c1", name: "Example Cafe", gstNumber: null }, invoices: [invoice("i1", { readerPaper: { kind: "receipt" } }), invoice("i2", { readerPaper: { kind: "invoice" } })] }];
vi.mock("next/navigation", () => ({ notFound: () => { throw new Error("not found"); }, useSearchParams: () => new URLSearchParams("locale=en"), usePathname: () => "/" }));
vi.mock("@/modules/auth/session", () => ({ getCurrentIdentity: async () => ({ providerUserId: "u1" }) }));
vi.mock("@/app/(app)/business/[businessId]/contacts/load-suppliers", () => ({ loadSuppliers: async () => suppliers }));
vi.mock("@/app/(app)/business/[businessId]/contacts/supplier-line", () => ({ supplierLine: () => "" }));
const { default: SupplierPage } = await import("@/app/(app)/business/[businessId]/contacts/[contactId]/page");

it("says of a receipt what the list of invoices says: it is no debt, it lacks how it was paid", async () => {
  const html = renderToStaticMarkup(await SupplierPage({ params: Promise.resolve({ businessId: "b1", contactId: "c1" }) }));
  const [receipt, bill] = html.split('data-testid="supplier-invoice"').slice(1);
  expect(receipt).toContain(messages.en.invoices.statePaymentMissing);
  expect(receipt).not.toContain(messages.en.invoices.stateUnpaid);
  expect(bill).not.toContain(messages.en.invoices.statePaymentMissing);
});
