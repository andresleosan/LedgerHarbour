import { parsePounds } from "../accounting/money";
import type { InvoiceCodingRepository } from "../invoices/invoice-coding-repository";
import type { InvoiceRepository } from "../invoices/invoice-service";
import type { InvoiceId } from "../invoices/ocr-provider";
import { codingInPounds } from "../invoices/payment-shares";
import type { BusinessId } from "../tenancy/types";
import type { EventHandler } from "../registry/contract";
import { createAsset } from "./assets";
import type { YearEndDeps } from "./deps";

export interface PurchaseAssetDeps {
  invoices: Pick<InvoiceRepository, "findById">;
  codings: Pick<InvoiceCodingRepository, "list">;
  yearEnd: () => YearEndDeps;
}

/** The register id of the n-th asset line of an invoice; the same id on every approval, so a second approval adds nothing. */
export const purchaseAssetId = (invoiceId: string, index: number): string => `invoice:${invoiceId}:${index}`;

/**
 * YE-4: a purchase line the owner marked as an asset (`is_asset` on the coding) enters the asset register when the
 * invoice is approved, at its cost without the GST on it, dated the invoice date. The owner gives the depreciation rate
 * later. An asset already in the register is left as the owner has it.
 */
export async function registerPurchaseAssets(deps: PurchaseAssetDeps, businessId: BusinessId, invoiceId: string): Promise<number> {
  const invoice = await deps.invoices.findById(invoiceId as InvoiceId);
  if (!invoice || invoice.businessId !== businessId || invoice.reviewState !== "approved" || invoice.voidedAt || !invoice.invoiceDate) return 0;
  if ((invoice.kind ?? "invoice") === "credit_note") return 0;
  const coding = codingInPounds(invoice, await deps.codings.list(businessId, invoice.id));
  const yearEnd = deps.yearEnd();
  let created = 0;
  for (const [index, line] of coding.entries()) {
    if (!line.isAsset) continue;
    const id = purchaseAssetId(invoice.id, index);
    if (await yearEnd.repository.findAsset(businessId, id)) continue;
    const costPence = parsePounds(line.amount) - (line.gstAmount === undefined ? 0 : parsePounds(line.gstAmount));
    if (costPence <= 0) continue;
    const description = [invoice.supplier, invoice.invoiceNumber].filter(Boolean).join(" ").trim().slice(0, 200) || "Purchased asset";
    await createAsset(yearEnd, businessId, { id, description, acquiredOn: invoice.invoiceDate, costPence, sourceInvoiceId: invoice.id });
    created += 1;
  }
  return created;
}

export function createPurchaseAssetHandler(deps: () => Promise<PurchaseAssetDeps> | PurchaseAssetDeps): EventHandler {
  return async (event) => {
    if (event.kind !== "invoice_approved") return;
    await registerPurchaseAssets(await deps(), event.businessId, event.invoiceId);
  };
}
