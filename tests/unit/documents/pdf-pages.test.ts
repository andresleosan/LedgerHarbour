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
    expect(countPdfPages(withObjectStream(pageObjects, plain))).toBe(2);
  });

  it("gives no count when it cannot look everywhere, so the file is refused", () => {
    expect(countPdfPages(withObjectStream(deflateSync(pageObjects), `${plain} /Filter /LZWDecode`))).toBeNull();
    expect(countPdfPages(withObjectStream(deflateSync(pageObjects), `${plain} /Filter [ /ASCII85Decode /FlateDecode ]`))).toBeNull();
    expect(countPdfPages(withObjectStream(Buffer.from("not compressed at all", "latin1")))).toBeNull();
    // A small stream that would inflate past the budget is not opened.
    expect(countPdfPages(withObjectStream(deflateSync(Buffer.alloc(70 * 1024 * 1024))))).toBeNull();
  });

  it("answers a crafted file in one pass, so an upload cannot hold the server", () => {
    // Many /ObjStm marks in one dictionary: scanning back to the start for each one took seconds here and hours for 10 MB.
    const crafted = new TextEncoder().encode(`%PDF-1.5\n1 0 obj\n<< ${"/ObjStm ".repeat(30_000)}>>\nstream\nx\nendstream\nendobj\n%%EOF\n`);
    const started = performance.now();
    expect(countPdfPages(crafted)).toBe(0);
    expect(performance.now() - started).toBeLessThan(250);
    // More object streams than any statement has: refused.
    expect(countPdfPages(new TextEncoder().encode(`%PDF-1.5\n${"1 0 obj\n<< /Type /ObjStm >>\nstream\nx\nendstream\nendobj\n".repeat(1001)}%%EOF\n`))).toBeNull();
  });

  it.each(["1 0 obj (", "1 0 obj <<", "1 0 obj [", "1 0 obj %", "1 0 obj <", "obj", "1 0 obj /", "1 0 obj <</Kids["])("gives up on ten megabytes of %j in bounded time", (piece) => {
    // Each object would read on to the end of the file: without a budget this takes hours.
    const started = performance.now();
    expect(countPdfPages(new TextEncoder().encode(piece.repeat(Math.floor(10_000_000 / piece.length)))) || null).toBeNull();
    expect(performance.now() - started).toBeLessThan(5_000);
  }, 20_000);

  it("sees a page however its name is written", () => {
    expect(countPdfPages(written({ 3: "<< /Type /P#61ge >>", 4: "<< /#54ype /Page >>", 5: "<< /Type%\n/Page >>", 6: "<< /Type\0/Page >>", 7: "<< /Type /Pages /Kids [] >>" }))).toBe(4);
    expect(countPdfPages(withObjectStream(deflateSync(pageObjects), `${plain.replace("/ObjStm", "/Obj#53tm")} /Filter /Fl#61teDecode`))).toBe(2);
  });

  it("is not led astray by a comment or a string in the dictionary of an object stream", () => {
    for (const decoy of ["% stream\n", "% >> stream\n", "/X (>> stream\n) ", "/X (\\) >> stream\n) "]) {
      expect(countPdfPages(withObjectStream(deflateSync(pageObjects), `${plain} ${decoy}/Filter /FlateDecode`))).toBe(2);
    }
  });

  it("counts what the page tree leads to, also a page shown many times or with no type", () => {
    const tree = (root: string, more: Record<number, string> = {}) => written({ 1: "<< /Type /Catalog /Pages 2 0 R >>", 2: root, 3: "<< /Type /Page >>", ...more });
    expect(countPdfPages(tree("<< /Type /Pages /Count 1 /Kids [3 0 R] >>"))).toBe(1);
    expect(countPdfPages(tree(`<< /Type /Pages /Count 1 /Kids [${"3 0 R ".repeat(30)}] >>`))).toBe(30);
    expect(countPdfPages(tree("<< /Type /Pages /Count 1 /Kids 9 0 R >>", { 9: `[${"3 0 R ".repeat(30)}]` }))).toBe(30);
    expect(countPdfPages(tree("<< /Kids [3 0 R 4 0 R] >>", { 4: "<< /Contents 8 0 R >>" }))).toBe(2);
    expect(countPdfPages(tree("<< /Kids [4 0 R 4 0 R] >>", { 4: "<< /Kids [3 0 R 3 0 R 3 0 R] >>" }))).toBe(6);
    // A circle, a page that is not in the file, a key said twice and an object number that cannot be read: never a low count.
    expect(countPdfPages(tree("<< /Kids [3 0 R 2 0 R] >>"))).toBe(Infinity);
    expect(countPdfPages(tree("<< /Kids [3 0 R 8 0 R] >>"))).toBeNull();
    expect(countPdfPages(tree("<< /Kids [3 0 R] /Kids [3 0 R 3 0 R] >>"))).toBeNull();
    expect(countPdfPages(tree("<< /Kids [3 0 R] >>\nendobj\n2 %\n0 obj << /Kids [3 0 R 3 0 R] >>"))).toBeNull();
  });

  it("finds the pages behind a stream with no end of its own", () => {
    // A reader goes by /Length and finds the second object stream; a scan that jumped to the next endstream would skip it.
    const hidden = deflateSync(pageObjects);
    const crafted = Buffer.concat([
      Buffer.from("%PDF-1.5\n9 0 obj\n<< /Type /Page >>\nendobj\n1 0 obj\n<< /Type /ObjStm /N 0 /First 0 /Length 2 >>\nstream\nx\n", "latin1"),
      Buffer.from(`2 0 obj\n<< ${plain} /Filter /FlateDecode /Length ${hidden.byteLength} >>\nstream\n`, "latin1"),
      hidden,
      Buffer.from("\nendstream\nendobj\n%%EOF\n", "latin1"),
    ]);
    expect(countPdfPages(new Uint8Array(crafted))).toBe(3);
  });

  it("finds no pages in something that is not a pdf", () => {
    expect(countPdfPages(new TextEncoder().encode("Date,Description,Amount\n2026-05-01,Coffee,-3.20\n"))).toBe(0);
  });
});
