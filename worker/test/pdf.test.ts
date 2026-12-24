import { expect, it } from "vitest";
import PDFDocument from "pdfkit";
import { fitImage, IMAGE_LONG_SIDE } from "../src/documents/image.ts";
import { loadPdf } from "../src/documents/pdf.ts";
import { UnreadableDocumentError } from "../src/types.ts";
async function sample(pages = 1, password?: string, rotate = false) {
  const doc = new PDFDocument({ userPassword: password });
  if (rotate) Object.assign(doc.page.dictionary.data, { Rotate: 90 });
  const chunks: Buffer[] = [];
  doc.on("data", (chunk) => chunks.push(chunk));
  const done = new Promise<void>((resolve) => doc.on("end", resolve));
  doc.text("02/08/2026 SECOND PAYMENT 123456", 50, 150);
  doc
    .text("987.60", 450, 100)
    .text("-12.40", 340, 100)
    .text("CARD PAYMENT", 150, 100)
    .text("01/08/2026", 50, 100);
  for (let i = 1; i < pages; i++) doc.addPage().rect(50, 50, 80, 80).fill();
  doc.end();
  await done;
  return Buffer.concat(chunks);
}
it("preserves row and column order and renders a page without text", async () => {
  const [first, second] = await loadPdf(await sample(2));
  expect(first.text).toMatch(
    /^01\/08\/2026   CARD PAYMENT   -12.40   987.60\n02\/08/,
  );
  expect(second.text).toBeNull();
  const png = Buffer.from(await second.render());
  expect(png.subarray(0, 8).toString("hex")).toBe("89504e470d0a1a0a");
  expect(Math.max(png.readUInt32BE(16), png.readUInt32BE(20))).toBe(IMAGE_LONG_SIDE);
  // A large photo is scaled to the same long side; a small one is drawn again at its size, once.
  const { createCanvas } = await import("@napi-rs/canvas");
  const big = new Uint8Array(createCanvas(1500, 2100).toBuffer("image/jpeg", 80));
  const { loadImage } = await import("@napi-rs/canvas");
  const fitted = await loadImage(Buffer.from(await fitImage(big)));
  expect([fitted.width, fitted.height]).toEqual([1000, IMAGE_LONG_SIDE]);
  const small = new Uint8Array(createCanvas(300, 400).toBuffer("image/jpeg", 80));
  const again = await fitImage(small);
  expect(again).not.toBe(small);
  const same = await loadImage(Buffer.from(again));
  expect([same.width, same.height]).toEqual([300, 400]);
  expect(await fitImage(again)).toBe(again);
  const junk = new Uint8Array([255, 216, 255, 217]);
  expect(await fitImage(junk)).toBe(junk);
});
it("rejects oversized, malformed and encrypted input", async () => {
  for (const bytes of [
    await sample(21),
    new Uint8Array([1]),
    await sample(1, "test"),
  ])
    await expect(loadPdf(bytes)).rejects.toBeInstanceOf(
      UnreadableDocumentError,
    );
});
it("uses the image for rotated pages", async () => {
  const [page] = await loadPdf(await sample(1, undefined, true));
  expect(page.text).toBeNull();
  expect((await page.render()).length).toBeGreaterThan(100);
});
