import { describe, expect, it } from "vitest";

import { extractPdfText } from "../../../src/modules/pdf/extract-text";
import { renderPdf } from "../../../src/modules/pdf/render";

describe("renderPdf", () => {
  it("starts with the PDF header", async () => {
    const bytes = await renderPdf({ title: "Tax invoice", blocks: [] });
    expect(Buffer.from(bytes.subarray(0, 5)).toString("latin1")).toBe("%PDF-");
  });

  it("writes every kind of block and the text can be read back", async () => {
    const bytes = await renderPdf({
      title: "Tax invoice",
      blocks: [
        { type: "heading", text: "Invoice INV-001 (copy)", level: 1 },
        { type: "heading", text: "Totals", level: 2 },
        { type: "paragraph", text: "Net £1,000.00, GST at 5% £50.00" },
        { type: "keyValues", rows: [["Supplier", "Harbour Bakes"], ["GST number", "******56C"]] },
        { type: "table", columns: ["Item", "Net"], rows: [["Loaves", "1,000.00"]], alignRight: [1] },
        { type: "signature", label: "Director" },
      ],
    });
    const text = extractPdfText(bytes);
    for (const expected of ["Tax invoice", "Invoice INV-001 (copy)", "Totals", "Net £1,000.00, GST at 5% £50.00", "Supplier", "Harbour Bakes", "******56C", "Loaves", "1,000.00", "Director"]) {
      expect(text).toContain(expected);
    }
  });

  it("adds pages for a long table", async () => {
    const rows = Array.from({ length: 120 }, (_, index) => [`Line ${index}`, `${index}.00`]);
    const bytes = await renderPdf({ title: "Ledger", blocks: [{ type: "table", columns: ["Line", "Amount"], rows, alignRight: [1] }] });
    const text = extractPdfText(bytes);
    expect(text).toContain("Line 0");
    expect(text).toContain("Line 119");
    expect((Buffer.from(bytes).toString("latin1").match(/\/Type \/Page\n/g) ?? []).length).toBeGreaterThan(1);
  });
});
