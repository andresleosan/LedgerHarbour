import { describe, expect, it } from "vitest";

import { ocrResultFromReading } from "../../../src/modules/invoices/reader-result";
import { settleLines } from "../../../src/modules/purchases/lines";
import type { InvoiceReading } from "../../../src/modules/worker/contract";

// LH-082: the discount an invoice prints under its lines. Invented suppliers and amounts.
const base = { supplier: "Invented Timber", invoiceNumber: "T-1", invoiceDate: "2026-11-04", dueDate: null, currencyReference: "GBP" };
function settled(fields: { subtotal: string | null; taxAmount: string | null; total: string }, lines: [string, string, string | null][], extra: Partial<InvoiceReading> = {}) {
  const reading: InvoiceReading = { fields: { ...base, ...fields }, supplierGstNumber: null, lines: lines.map(([description, net, gst]) => ({ description, quantity: 1, net, gst })), textLayer: true, warnings: [], checks: { evidence: true, secondReader: false, sums: true }, ...extra };
  const result = ocrResultFromReading(reading);
  return settleLines(result.lines!, { gst: fields.taxAmount, total: fields.total, ...(result.sumsProven ? { subtotalProven: fields.subtotal } : {}) });
}
const printed = { subtotal: "90.00", taxAmount: "4.50", total: "94.50" };
const goods: [string, string, string | null][] = [["Oak", "33.33", null], ["Pine", "66.67", null]];

describe("lines with a discount printed under them", () => {
  it("ties lines - discount = subtotal, with the GST the document gives", () => {
    const check = settled(printed, goods);
    expect(check).toMatchObject({ status: "ok", lines: [{ netPence: 3333, gstPence: 150 }, { netPence: 6667, gstPence: 300 }, { description: "Discount", netPence: -1000, gstPence: 0 }] });
    expect(settled({ subtotal: "100.00", taxAmount: "5.00", total: "105.00" }, [["Oak", "120.00", "5.00"]])).toMatchObject({ status: "ok", lines: [{ gstPence: 500 }, { netPence: -2000 }] });
    expect(settled({ subtotal: "90.00", taxAmount: null, total: "90.00" }, goods).status).toBe("ok");
  });

  it.each<[string, Parameters<typeof settled>]>([
    ["the reader could not explain the difference", [printed, goods, { warnings: [{ field: "lines", code: "sum_mismatch" }, { field: "subtotal", code: "sum_mismatch" }] }]],
    ["the reader did not check the sums", [printed, goods, { checks: { evidence: true, secondReader: false, sums: false } }]],
    ["an older reader says nothing of them", [printed, goods, { checks: undefined }]],
    ["two readers differ on a line", [printed, goods, { crossCheck: { readers: ["a", "b"], complete: true, choices: [{ field: "lines[0].net", values: [{ value: "33.33", readers: [0] }, { value: "23.33", readers: [1] }] }] } }]],
    ["the totals do not add up to the penny", [{ ...printed, total: "94.51" }, goods]],
    ["the discount was read as one more thing bought", [printed, [["Oak", "100.00", null], ["Trade discount 10%", "10.00", null]]]],
    ["the lines fall short", [{ subtotal: "110.00", taxAmount: "5.50", total: "115.50" }, goods]],
    ["the lines print another GST", [printed, [["Oak", "100.00", "5.00"]]]],
  ])("still waits when %s", (_name, given) => expect(settled(...given).status).toBe("mismatch"));
});
