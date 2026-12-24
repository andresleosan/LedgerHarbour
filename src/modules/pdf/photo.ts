import PDFDocument from "pdfkit";

/** The long side of an A4 page, in points: the photo of a page takes the size of a page. */
const LONG_SIDE = 842;

/** One page with this JPEG filling it, upright by its own orientation. The picture's data goes in untouched. */
export async function jpegAsPdf(jpeg: Uint8Array, size: { width: number; height: number; orientation: number }): Promise<Uint8Array> {
  const turned = size.orientation >= 5;
  const [width, height] = turned ? [size.height, size.width] : [size.width, size.height];
  const scale = LONG_SIDE / Math.max(width, height);
  // A fixed date: the same photo always gives the same file.
  const pdf = new PDFDocument({ size: [width * scale, height * scale], margin: 0, info: { Producer: "LedgerHarbour", CreationDate: new Date(0) } });
  const chunks: Uint8Array[] = [];
  const done = new Promise<void>((resolve, reject) => {
    pdf.on("data", (chunk) => chunks.push(chunk));
    pdf.on("end", () => resolve());
    pdf.on("error", reject);
  });
  pdf.image(Buffer.from(jpeg), 0, 0, { fit: [width * scale, height * scale] });
  pdf.end();
  await done;
  return new Uint8Array(Buffer.concat(chunks));
}
