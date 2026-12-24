import { deflateSync } from "node:zlib";

import { describe, expect, it } from "vitest";

import { validateUpload } from "../../../src/modules/documents/file-validation";
import { isBankStatementPdf, pdfTextLayer } from "../../../src/modules/documents/statement-detect";
import { stripJpegMetadata } from "../../../src/modules/worker/jpeg";
import { inventedJpeg } from "../worker/jpeg-fixture";

// LH-082: anybody with an account can send a file made to be slow. The app looks at it in its only thread, so whatever it is
// (10 MB at most) nobody else may wait for it: some 80 ms at worst when this was measured, seconds before the caps.
const SIZE = 10 * 1024 * 1024 - 200;
/** Between what the caps leave and the least any of these took without them, so a busy machine does not fail it. */
const MOST_MS = 400;
const fill = (unit: Buffer | string, size = SIZE) => Buffer.alloc(size, unit);
const pdfOf = (...body: (Buffer | string)[]) => new Uint8Array(Buffer.concat(["%PDF-1.7\n", ...body, "\n%%EOF\n"].map((part) => Buffer.from(part as string))));
const flate = (text: string | Buffer) => Buffer.concat([Buffer.from("stream\n"), deflateSync(text), Buffer.from("\nendstream\n")]);

/** The longest the thread was held while it ran, the best of three. */
async function held(run: () => unknown): Promise<number> {
  const times: number[] = [];
  for (let turn = 0; turn < 3; turn += 1) {
    let longest = 0;
    let last = performance.now();
    const beat = () => { const now = performance.now(); longest = Math.max(longest, now - last); last = now; };
    const timer = setInterval(beat, 1);
    try { await run(); } catch { /* refused: only its time counts */ }
    beat();
    clearInterval(timer);
    times.push(longest);
  }
  return Math.min(...times);
}

describe("files made to be slow", { timeout: 60_000 }, () => {
  it.each([
    ["an array of thousands of strings", () => pdfOf("BT\n[", fill("(a)", SIZE - 100), "]TJ\nET")],
    ["thousands of text blocks", () => pdfOf(fill("BT\n(a)Tj\nET\n"))],
    ["thousands of broken streams", () => pdfOf(fill("1 0 obj /ObjStm stream\nxendstream "))],
    ["thousands of streams that inflate", () => pdfOf(fill(flate(Buffer.alloc(400_000, "BT\n(a)Tj\nET\n"))))],
  ])("a PDF with %s", async (_name, make) => {
    const data = make();
    expect(await held(() => pdfTextLayer(data))).toBeLessThan(MOST_MS);
  });

  it("a photo with millions of comments, or pieces", async () => {
    const jpeg = Buffer.from(inventedJpeg({ width: 3000, height: 4000, orientation: 6 }));
    const comments = new Uint8Array(Buffer.concat([jpeg.subarray(0, 2), fill(Buffer.from([0xff, 0xfe, 0, 2]), SIZE - jpeg.length), jpeg.subarray(2)]));
    expect(await held(() => stripJpegMetadata(comments))).toBeLessThan(MOST_MS);
    const png = new Uint8Array(Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), fill(Buffer.from([0, 0, 0, 0, 0x49, 0x44, 0x41, 0x54, 0x35, 0xaf, 0x06, 0x1e]))]));
    const heicHead = Buffer.alloc(8);
    heicHead.writeUInt32BE(SIZE);
    heicHead.write("ftyp", 4);
    const heic = new Uint8Array(Buffer.concat([heicHead, Buffer.from("heic"), Buffer.alloc(SIZE - 12)]));
    for (const data of [png, heic]) expect(await held(() => validateUpload({ name: "a.jpg", mimeType: "", sizeBytes: data.byteLength, data }))).toBeLessThan(MOST_MS);
  });

  it("still finds a statement's text behind the pictures and fonts of its page", async () => {
    const rows = ["02/11/2026 Example Cafe 3.20 1,246.80", "03/11/2026 Sample Garage 45.00 1,201.80", "05/11/2026 Card sales 210.00 1,411.80", "09/11/2026 Rent 650.00 761.80", "12/11/2026 Fee 9.50 752.30"];
    const page = ["Your statement", "Opening balance 1,250.00", ...rows, "Closing balance 752.30"].map((line) => `(${line}) Tj`).join("\n");
    const data = pdfOf(flate(Buffer.alloc(3 * 1024 * 1024, "picture")), flate("BT font table"), flate(`BT\n${page}\nET`));
    expect(await isBankStatementPdf({ originalMimeType: "application/pdf", data })).toBe(true);
  });
});
