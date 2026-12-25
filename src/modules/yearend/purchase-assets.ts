import { parsePounds } from "../accounting/money";
import type { InvoiceCodingRepository } from "../invoices/invoice-coding-repository";
import type { InvoiceRepository } from "../invoices/invoice-service";
import type { InvoiceId } from "../invoices/ocr-provider";
import { codingInPounds } from "../invoices/payment-shares";
import type { BusinessId } from "../tenancy/types";
import type { EventHandler } from "../registry/contract";
import { penceRuleAt } from "../rules";
import { createAsset, disposeAsset } from "./assets";
import { nowIso, type YearEndDeps } from "./deps";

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
 * later. An asset already in the register is left as the owner has it; one that left it with its voided invoice, at its cost on the
 * day it entered (removePurchaseAssets), comes back with it.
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
    const known = await yearEnd.repository.findAsset(businessId, id);
    if (known && (known.disposedOn !== known.acquiredOn || known.disposalProceedsPence !== known.costPence)) continue;
    const costPence = parsePounds(line.amount) - (line.gstAmount === undefined ? 0 : parsePounds(line.gstAmount));
    if (costPence <= 0) continue;
    if (known) await yearEnd.repository.saveAsset({ ...known, disposedOn: null, disposalProceedsPence: null });
    const description = [invoice.supplier, invoice.invoiceNumber].filter(Boolean).join(" ").trim().slice(0, 200) || "Purchased asset";
    await createAsset(yearEnd, businessId, { id, description, acquiredOn: invoice.invoiceDate, costPence, sourceInvoiceId: invoice.id });
    created += 1;
  }
  return created;
}

/**
 * The invoice of an asset was voided: it was never bought. Records are kept, so the asset is not deleted: it leaves the register
 * at its cost on the day it entered, with no depreciation, and no allowance is left on it. When the year it was bought in is
 * approved its allowance is already given: it leaves today instead, which gives it back in the open year, where the void itself is.
 */
export async function removePurchaseAssets(deps: PurchaseAssetDeps, businessId: BusinessId, invoiceId: string): Promise<void> {
  const invoice = await deps.invoices.findById(invoiceId as InvoiceId);
  if (!invoice || invoice.businessId !== businessId || !invoice.voidedAt) return;
  const yearEnd = deps.yearEnd();
  const assets = (await yearEnd.repository.listAssets(businessId)).filter((asset) => asset.sourceInvoiceId === invoice.id);
  if (assets.length === 0) return;
  const today = nowIso(yearEnd).slice(0, 10);
  const years = await yearEnd.money.listYears(businessId);
  for (const asset of assets) {
    for (const year of years) await yearEnd.ledger.voidSource(businessId, "depreciation", `${year.id}:${asset.id}`, await yearEnd.ledger.isLocked(businessId, year.endDate) ? today : year.endDate);
    for (const event of await yearEnd.repository.listAssetEvents(businessId, asset.id)) if (event.eventType === "depreciation") await yearEnd.repository.saveAssetEvent({ ...event, amountPence: 0 });
    if (asset.disposedOn !== null) continue;
    const bought = years.find((year) => year.startDate <= asset.acquiredOn && asset.acquiredOn <= year.endDate);
    const approved = bought !== undefined && await yearEnd.ledger.isLocked(businessId, bought.endDate);
    // A car's own pool holds its cost up to the cap; in a year still open it needs no pool of its own.
    const pooled = approved && asset.isCar ? Math.min(asset.costPence, await penceRuleAt("tax.car_cost_cap", bought.endDate)) : asset.costPence;
    await yearEnd.repository.saveAsset({ ...asset, depreciationRatePercent: null, ...(approved ? {} : { isCar: false, privateUsePercent: 0 }) });
    await disposeAsset(yearEnd, businessId, asset.id, { date: approved ? today : asset.acquiredOn, proceedsPence: pooled });
  }
}

export function createPurchaseAssetHandler(deps: () => Promise<PurchaseAssetDeps> | PurchaseAssetDeps): EventHandler {
  return async (event) => {
    if (event.kind === "invoice_approved") await registerPurchaseAssets(await deps(), event.businessId, event.invoiceId);
    if (event.kind === "invoice_voided") await removePurchaseAssets(await deps(), event.businessId, event.invoiceId);
  };
}
