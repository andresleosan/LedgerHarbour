import PDFDocument from "pdfkit";
import { describe, expect, it } from "vitest";
import { deflateSync } from "node:zlib";

import { countPdfPages } from "../../../src/modules/documents/pdf-pages";

// LH-080: a statement PDF over 20 pages is refused before any read, so the count must never come out low.
async function pdfWithPages(pages: number): Promise<Uint8Array> {
  const pdf = new PDFDocument({ size: "A4" });
  const chunks: Uint8Array[] = [];
  const done = new Promise<void>((resolve) => pdf.on("end", () => resolve()));
  pdf.on("data", (chunk: Uint8Array) => { chunks.push(chunk); });
  for (let page = 1; page <= pages; page += 1) {
    if (page > 1) pdf.addPage();
    pdf.text(`Invented statement, page ${page}`);
  }
  pdf.end();
  await done;
  return new Uint8Array(Buffer.concat(chunks));
}

/** A PDF whose page objects sit only inside one compressed object stream, as many generators write them. */
function withObjectStream(content: Buffer, dictionary = `${plain} /Filter /FlateDecode`): Uint8Array {
  return new Uint8Array(Buffer.concat([
    Buffer.from(`%PDF-1.5\n1 0 obj\n<< ${dictionary} /Length ${content.byteLength} >>\nstream\n`, "latin1"),
    content,
    Buffer.from("\nendstream\nendobj\n%%EOF\n", "latin1"),
  ]));
}

/** The content of an object stream: its table of numbers and places, then the objects. */
function packed(objects: Record<number, string>): { content: Buffer; dictionary: string } {
  let at = 0;
  const table = Object.entries(objects).map(([id, body]) => { const entry = `${id} ${at}`; at += body.length + 1; return entry; }).join(" ") + " ";
  return { content: Buffer.from(table + Object.values(objects).join(" "), "latin1"), dictionary: `/Type /ObjStm /N ${Object.keys(objects).length} /First ${table.length}` };
}

/** A PDF written by hand, each object as given. */
const written = (objects: Record<number, string>) => new TextEncoder().encode(`%PDF-1.5\n${Object.entries(objects).map(([id, body]) => `${id} 0 obj\n${body}\nendobj\n`).join("")}trailer\n<< /Root 1 0 R >>\n%%EOF\n`);

const { content: pageObjects, dictionary: plain } = packed({ 3: "<< /Type /Page /Parent 5 0 R >>", 4: "<</Type/Page/Parent 5 0 R>>", 5: "<< /Type /Pages /Count 2 /Kids [3 0 R 4 0 R] >>" });

describe("counting the pages of a statement pdf", () => {
  it("counts the pages a generator wrote, not the page tree", async () => {
    expect(countPdfPages(await pdfWithPages(1))).toBe(1);
    expect(countPdfPages(await pdfWithPages(21))).toBe(21);
  });

  it("looks inside compressed object streams", () => {
    expect(countPdfPages(withObjectStream(deflateSync(pageObjects)))).toBe(2);
    expect(countPdfPages(withObjectStream(deflateSync(pageObjects), `${plain} /Filter [ /FlateDecode ]`))).toBe(2);
  });

  it("gives no count when it cannot look everywhere, so the file is refused", () => {
    expect(countPdfPages(withObjectStream(deflateSync(pageObjects), `${plain} /Filter /LZWDecode`))).toBeNull();
    expect(countPdfPages(withObjectStream(deflateSync(pageObjects), `${plain} /Filter [ /ASCII85Decode /FlateDecode ]`))).toBeNull();
    expect(countPdfPages(withObjectStream(deflateSync(pageObjects), `${plain} /Filter /FlateDecode /DecodeParms << /Predictor 12 >>`))).toBeNull();
    expect(countPdfPages(withObjectStream(pageObjects, plain))).toBeNull();
    expect(countPdfPages(withObjectStream(Buffer.from("not compressed at all", "latin1")))).toBeNull();
    // A small stream that would inflate past the budget is not opened.
    expect(countPdfPages(withObjectStream(deflateSync(Buffer.alloc(70 * 1024 * 1024))))).toBeNull();
  });

  it("refuses the dictionary of an object stream that is not written as generators do", () => {
    const flate = (dictionary: string) => countPdfPages(withObjectStream(deflateSync(pageObjects), dictionary));
    // Its type is not needed to find it.
    expect(flate(`${plain.replace("/Type /ObjStm ", "")} /Filter /FlateDecode`)).toBe(2);
    // Without its type and with those numbers in other objects; an entry of the table of contents is another thing.
    const untyped = (keys: string) => flate(`${keys} /Filter /FlateDecode`);
    for (const keys of ["/N 3 /First 8 0 R", "/First 8 0 R /N 3", "/N 8 0 R /First /X", "/First%\n 18 /N 3"]) expect(untyped(keys), keys).toBeNull();
    expect(countPdfPages(written({ 3: "<< /Type /Page >>", 4: "<< /Title (A) /First 5 0 R /Last 5 0 R >>", 5: "<< /N 3 >>\nstream\nx\nendstream" }))).toBe(1);
    for (const decoy of ["% stream\n", "% >> stream\n", "/X (>> stream\n) ", "/Filter /LZWDecode ", "/X 1 "]) expect(flate(`${plain} ${decoy}/Filter /FlateDecode`), decoy).toBeNull();
    expect(flate(`${plain} /Filter /Fl#61teDecode`)).toBeNull();
    expect(flate(`${plain.replace("/ObjStm", "/Obj#53tm")} /Filter /FlateDecode`)).toBeNull();
  });

  it("refuses a page whose name is hidden, and counts one that does not say its type", () => {
    for (const page of ["/Type /P#61ge", "/#54ype /Page", "/Type%\n/Page", "/Type 7 0 R"]) {
      expect(countPdfPages(written({ 3: "<< /Type /Page >>", 4: `<< ${page} >>` })), page).toBeNull();
      expect(countPdfPages(withObjectStream(deflateSync(Buffer.from(`4 0 << ${page} >>`, "latin1")))), page).toBeNull();
    }
    expect(countPdfPages(written({ 3: "<< /Type\0/Page >>", 4: "<< /BaseFont /Arial#20Bold /Subtype /Type1 >>" }))).toBe(1);
    expect(countPdfPages(written({ 3: "<< /Contents 8 0 R >>", 4: "<< /Contents [8 0 R] >>", 5: "<< /Subtype /Text /Contents (a note) >>" }))).toBe(2);
  });

  it("refuses a page tree that shows a page twice or cannot be followed", () => {
    const tree = (kids: string, more: Record<number, string> = {}) => countPdfPages(written({ 1: "<< /Type /Catalog /Pages 2 0 R >>", 2: `<< /Type /Pages /Kids ${kids} >>`, 3: "<< /Type /Page /Kids [] >>", ...more }));
    expect(tree("[3 0 R]")).toBe(1);
    expect(tree("[4 0 R]", { 4: "<< /Type /Pages /Kids [3 0 R] >>" })).toBe(1);
    // Two pages that do not say so and have nothing on them, next to one that does.
    expect(tree("[3 0 R 4 0 R 5 0 R]", { 4: "<< /MediaBox [0 0 9 9] >>", 5: "<< >>" })).toBe(3);
    // The lists of a form and of a name tree hold no pages.
    expect(tree("[3 0 R]", { 4: "<< /FT /Btn /Kids [5 0 R 6 0 R] >>", 5: "<< /Subtype /Widget >>", 6: "<< /Subtype/Widget >>", 7: "<< /Kids [8 0 R] >>", 8: "<< /Limits [(a) (b)] /Names [] >>" })).toBe(1);
    for (const kids of ["[3 0 R 3 0 R]", "[3 0 R 03 0 R]", "9 0 R", "[3 0 R % 4 0 R\n]", "% x\n[3 0 R]", "[<< /Type /Page >>]", "[3 0 R"]) expect(tree(kids), kids).toBeNull();
    expect(tree("[4 0 R 5 0 R]", { 4: "<< /Kids [3 0 R] >>", 5: "<< /Kids [3 0 R] >>" })).toBeNull();
    // Wherever the second list is, and however its object is numbered.
    expect(tree("[3 0 R]", { 6: "(\n2 % x\n0 obj << /Kids [3 0 R] >> endobj)" })).toBeNull();
  });

  it.each(["/ObjStm ", "/First 1 ", "/Kids[", "/Kids[1 0 R ", "/Type ", "/#", "/a#", "1 0 obj<<", "/Type /Page "])("answers ten megabytes of %j in one pass, so an upload cannot hold the server", (piece) => {
    const crafted = new TextEncoder().encode(piece.repeat(Math.floor(10_000_000 / piece.length)));
    const started = performance.now();
    const pages = countPdfPages(crafted);
    expect(performance.now() - started).toBeLessThan(5_000);
    expect(pages === null || pages < 1 || pages > 20).toBe(true);
  }, 20_000);

  it("reads ten megabytes of one number once, in the file and inside an object stream", () => {
    const [long, blank] = ["1".repeat(10_000_000), " ".repeat(10_000_000)];
    const texts = ["/Kids[", "/Kids[1 ", "/First ", "/Type ", "/#", "/Contents "].flatMap((start) => [`${start}${long}`, `${start}${long}]`, `${start}${blank}]`]);
    for (const text of texts) {
      for (const file of [new TextEncoder().encode(text), withObjectStream(deflateSync(Buffer.from(text, "latin1")))]) {
        const started = performance.now();
        countPdfPages(file);
        expect(performance.now() - started, text.slice(0, 20)).toBeLessThan(5_000);
      }
    }
  }, 120_000);

  it("refuses more object streams than any statement has", () => {
    const one = Buffer.from(withObjectStream(deflateSync(Buffer.from("4 0 null", "latin1")), "/Type /ObjStm /N 1 /First 4 /Filter /FlateDecode")).toString("latin1");
    expect(countPdfPages(Buffer.from(one.repeat(2), "latin1"))).toBe(0);
    expect(countPdfPages(Buffer.from(one.repeat(1001), "latin1"))).toBeNull();
  });

  it("finds the pages behind a stream with no end of its own", () => {
    // A reader goes by /Length and finds the second object stream; a scan that jumped to the next endstream would skip it.
    const [empty, hidden] = [deflateSync(Buffer.from("4 0 null", "latin1")), deflateSync(pageObjects)];
    const crafted = Buffer.concat([
      Buffer.from("%PDF-1.5\n9 0 obj\n<< /Type /Page >>\nendobj\n1 0 obj\n<< /Type /ObjStm /N 1 /First 4 /Filter /FlateDecode >>\nstream\n", "latin1"), empty,
      Buffer.from(`\n2 0 obj\n<< ${plain} /Filter /FlateDecode /Length ${hidden.byteLength} >>\nstream\n`, "latin1"), hidden,
      Buffer.from("\nendstream\nendobj\n%%EOF\n", "latin1"),
    ]);
    expect(countPdfPages(new Uint8Array(crafted))).toBe(3);
  });

  it("finds no pages in something that is not a pdf", () => {
    expect(countPdfPages(new TextEncoder().encode("Date,Description,Amount\n2026-05-01,Coffee,-3.20\n"))).toBe(0);
  });
});
