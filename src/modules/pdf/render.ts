import PDFDocument from "pdfkit";

export type PdfBlock =
  | { type: "heading"; text: string; level: 1 | 2 }
  | { type: "paragraph"; text: string }
  | { type: "keyValues"; rows: Array<[string, string]> }
  | { type: "table"; columns: string[]; rows: string[][]; alignRight?: number[] }
  | { type: "signature"; label: string }
  /** Starts a new page; at the top of a page it adds nothing. */
  | { type: "pageBreak" };

const MARGIN = 50;
const BODY_SIZE = 10;
const ROW_GAP = 4;

/**
 * Renders plain blocks to a PDF. Streams are left uncompressed so the text of a pack can be read
 * back with `extractPdfText` in tests; the documents are small.
 */
export async function renderPdf(document: { title: string; blocks: PdfBlock[] }): Promise<Uint8Array> {
  const pdf = new PDFDocument({ size: "A4", margin: MARGIN, compress: false, info: { Title: document.title, Producer: "LedgerHarbour" } });
  const chunks: Uint8Array[] = [];
  const done = new Promise<void>((resolve, reject) => {
    pdf.on("data", (chunk) => chunks.push(chunk));
    pdf.on("end", () => resolve());
    pdf.on("error", reject);
  });

  const width = pdf.page.width - MARGIN * 2;
  const bottom = () => pdf.page.height - pdf.page.margins.bottom;
  const room = (height: number) => {
    if (pdf.y + height > bottom()) pdf.addPage();
  };

  pdf.font("Helvetica-Bold").fontSize(20).text(document.title, MARGIN, MARGIN, { width });
  pdf.moveDown(0.8);

  for (const block of document.blocks) {
    switch (block.type) {
      case "heading": {
        const size = block.level === 1 ? 16 : 12.5;
        pdf.font("Helvetica-Bold").fontSize(size);
        room(pdf.heightOfString(block.text, { width }) + size);
        pdf.moveDown(0.5).text(block.text, MARGIN, pdf.y, { width });
        pdf.moveDown(0.3);
        break;
      }
      case "paragraph": {
        pdf.font("Helvetica").fontSize(BODY_SIZE);
        room(Math.min(pdf.heightOfString(block.text, { width }), 60));
        pdf.text(block.text, MARGIN, pdf.y, { width });
        pdf.moveDown(0.6);
        break;
      }
      case "keyValues": {
        const labelWidth = width * 0.4;
        for (const [label, value] of block.rows) {
          pdf.font("Helvetica-Bold").fontSize(BODY_SIZE);
          const labelHeight = pdf.heightOfString(label, { width: labelWidth - 8 });
          pdf.font("Helvetica");
          const valueHeight = pdf.heightOfString(value, { width: width - labelWidth });
          const height = Math.max(labelHeight, valueHeight);
          room(height + ROW_GAP);
          const top = pdf.y;
          pdf.font("Helvetica-Bold").text(label, MARGIN, top, { width: labelWidth - 8 });
          pdf.font("Helvetica").text(value, MARGIN + labelWidth, top, { width: width - labelWidth });
          pdf.x = MARGIN;
          pdf.y = top + height + ROW_GAP;
        }
        pdf.moveDown(0.4);
        break;
      }
      case "table": {
        const columns = block.columns.length;
        if (columns === 0) break;
        const cell = width / columns;
        const right = new Set(block.alignRight ?? []);
        const draw = (cells: string[], bold: boolean) => {
          pdf.font(bold ? "Helvetica-Bold" : "Helvetica").fontSize(BODY_SIZE);
          const height = Math.max(...cells.map((text) => pdf.heightOfString(text, { width: cell - 8 })));
          room(height + ROW_GAP + (bold ? 0 : 0));
          const top = pdf.y;
          cells.forEach((text, index) => pdf.text(text, MARGIN + index * cell, top, { width: cell - 8, align: right.has(index) ? "right" : "left" }));
          pdf.x = MARGIN;
          pdf.y = top + height + ROW_GAP;
          return top + height + ROW_GAP / 2;
        };
        const rule = draw(block.columns, true);
        pdf.moveTo(MARGIN, rule).lineTo(MARGIN + width, rule).lineWidth(0.5).strokeColor("#444444").stroke();
        for (const row of block.rows) draw(Array.from({ length: columns }, (_, index) => row[index] ?? ""), false);
        pdf.moveDown(0.6);
        break;
      }
      case "pageBreak": {
        if (pdf.y > MARGIN + 1) pdf.addPage();
        break;
      }
      case "signature": {
        room(70);
        pdf.moveDown(2);
        const line = pdf.y;
        pdf.moveTo(MARGIN, line).lineTo(MARGIN + 220, line).lineWidth(0.5).strokeColor("#444444").stroke();
        pdf.font("Helvetica").fontSize(BODY_SIZE).text(block.label, MARGIN, line + 4, { width: 220 });
        pdf.moveDown(1);
        break;
      }
    }
  }

  pdf.end();
  await done;
  const total = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.length;
  }
  return bytes;
}
