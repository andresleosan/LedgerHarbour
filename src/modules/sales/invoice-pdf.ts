import type { OnboardingActor } from "../tenancy/business-service";
import type { BusinessId } from "../tenancy/types";
import { rateRuleAt } from "../rules";
import { renderPdf, type PdfBlock } from "../pdf/render";
import { authorize, type SalesDependencies } from "./context";
import { formatSerial } from "./invoices";
import { SalesError, type SalesInvoice } from "./types";

export function poundsText(pence: number): string {
  const sign = pence < 0 ? "-" : "";
  const absolute = Math.abs(pence);
  const whole = String(Math.trunc(absolute / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `${sign}£${whole}.${String(absolute % 100).padStart(2, "0")}`;
}

/** The blocks of the PDF, so a test can read them without a renderer. */
export async function invoiceDocument(
  invoice: SalesInvoice,
  original: SalesInvoice | null,
  supplier: { name: string; gstNumber: string | null; registered: boolean },
): Promise<{ title: string; blocks: PdfBlock[] }> {
  const credit = invoice.kind === "credit_note";
  const title = supplier.registered ? (credit ? "Tax credit note" : "Tax invoice") : credit ? "Credit note" : "Invoice";
  const taxPoint = invoice.taxPointDate ?? invoice.issueDate;
  const rows: Array<[string, string]> = [
    [credit ? "Credit note number" : "Invoice number", formatSerial(invoice)],
    ["Date", invoice.issueDate],
  ];
  if (supplier.registered) rows.push(["Tax point", taxPoint]);
  if (original) rows.push(["Credit for", formatSerial(original)]);
  if (invoice.dueDate) rows.push(["Due date", invoice.dueDate]);
  if (invoice.reference) rows.push(["Your reference", invoice.reference]);
  rows.push(["Supplier", supplier.name]);
  if (supplier.registered && supplier.gstNumber) rows.push(["Supplier GST number", supplier.gstNumber]);
  rows.push(["Customer", invoice.customerName]);

  const blocks: PdfBlock[] = [{ type: "keyValues", rows }];
  const rate = supplier.registered ? await rateRuleAt("gst.standard_rate", taxPoint) : null;
  const percent = rate ? `${(rate.numerator * 100) / rate.denominator}%` : "";
  if (supplier.registered) {
    blocks.push({
      type: "table",
      columns: ["Description", "Quantity", "Net", "GST", "Gross"],
      rows: invoice.lines.map((line) => [line.description, line.quantity, poundsText(line.netPence), line.gstPence > 0 ? `${poundsText(line.gstPence)} at ${percent}` : line.gstTreatment.replace("_", " "), poundsText(line.netPence + line.gstPence)]),
      alignRight: [1, 2, 3, 4],
    });
    blocks.push({ type: "keyValues", rows: [["Net total", poundsText(invoice.netPence)], [`GST at ${percent}`, poundsText(invoice.gstPence)], ["Gross total", poundsText(invoice.grossPence)]] });
  } else {
    blocks.push({ type: "table", columns: ["Description", "Quantity", "Amount"], rows: invoice.lines.map((line) => [line.description, line.quantity, poundsText(line.netPence)]), alignRight: [1, 2] });
    blocks.push({ type: "keyValues", rows: [["Total", poundsText(invoice.grossPence)]] });
  }
  if (invoice.notes) blocks.push({ type: "paragraph", text: invoice.notes });
  return { title, blocks };
}

export async function renderSalesInvoicePdf(businessId: BusinessId, invoiceId: string, actor: OnboardingActor, deps: SalesDependencies): Promise<{ fileName: string; bytes: Uint8Array }> {
  await authorize(businessId, actor, deps, "read_finance");
  const invoice = typeof invoiceId === "string" ? await deps.sales.findInvoice(businessId, invoiceId) : null;
  if (!invoice || invoice.status !== "issued") throw new SalesError("INVOICE_NOT_FOUND");
  const original = invoice.creditForId ? await deps.sales.findInvoice(businessId, invoice.creditForId) : null;
  const profile = await deps.profile.profileAt(businessId, invoice.taxPointDate ?? invoice.issueDate);
  const business = await deps.tenancy.findBusiness(businessId);
  const gstNumber = profile.gst.registered ? (await deps.supplierGstNumber?.(businessId)) ?? null : null;
  if (profile.gst.registered && !gstNumber) throw new SalesError("GST_NUMBER_REQUIRED");
  const document = await invoiceDocument(invoice, original, { name: business?.name ?? "", gstNumber, registered: profile.gst.registered });
  return { fileName: `${formatSerial(invoice)}.pdf`, bytes: await renderPdf(document) };
}
