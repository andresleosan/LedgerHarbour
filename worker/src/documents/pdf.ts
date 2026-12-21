import { createCanvas } from "@napi-rs/canvas";
import {
  getDocument,
  type PDFDocumentProxy,
  type PDFPageProxy,
} from "pdfjs-dist/legacy/build/pdf.mjs";
import { WORKER_MAX_PAGES } from "../contract.ts";
import { UnreadableDocumentError, type PdfPage } from "../types.ts";
import { IMAGE_LONG_SIDE } from "./image.ts";

async function withDocument<T>(
  bytes: Uint8Array,
  work: (pdf: PDFDocumentProxy) => Promise<T>,
) {
  const task = getDocument({
    data: new Uint8Array(bytes),
    verbosity: 0,
    useSystemFonts: true,
    isEvalSupported: false,
  } as Parameters<typeof getDocument>[0]);
  try {
    return await work(await task.promise);
  } catch {
    throw new UnreadableDocumentError();
  } finally {
    await task.destroy();
  }
}
async function pageText(page: PDFPageProxy) {
  if (page.rotate !== 0) return null;
  const { items } = await page.getTextContent();
  const parts = items
    .flatMap((item) => {
      if (!("str" in item) || !item.str.trim()) return [];
      const [, , , , x, y] = item.transform;
      return [
        {
          x,
          y,
          width: item.width,
          space: item.height * 0.28,
          text: item.str.trim(),
        },
      ];
    })
    .sort((a, b) => b.y - a.y);
  const rows: (typeof parts)[] = [];
  for (const part of parts) {
    const row = rows.at(-1);
    if (row && row[0].y - part.y < 2) row.push(part);
    else rows.push([part]);
  }
  const text = rows
    .map((row) =>
      row
        .sort((a, b) => a.x - b.x)
        .map((part, i) => {
          if (!i) return part.text;
          const previous = row[i - 1];
          const gap = part.x - previous.x - previous.width;
          const separator =
            gap > 2 * previous.space
              ? "   "
              : gap > previous.space * 0.35
                ? " "
                : "";
          return separator + part.text;
        })
        .join(""),
    )
    .join("\n");
  return text.replace(/\s/g, "").length >= 50 &&
    text.replace(/\D/g, "").length >= 10
    ? text
    : null;
}
async function render(page: PDFPageProxy) {
  const size = page.getViewport({ scale: 1 });
  const viewport = page.getViewport({
    scale: IMAGE_LONG_SIDE / Math.max(size.width, size.height),
  });
  const canvas = createCanvas(
    Math.round(viewport.width),
    Math.round(viewport.height),
  );
  await page.render({
    canvas: canvas as unknown as HTMLCanvasElement,
    viewport,
  }).promise;
  return canvas.toBuffer("image/png");
}
export async function loadPdf(
  bytes: Uint8Array,
  options: { maxPages?: number } = {},
): Promise<PdfPage[]> {
  const limit = options.maxPages ?? WORKER_MAX_PAGES;
  if (!Number.isInteger(limit) || limit < 1 || bytes.length > 10 * 1024 * 1024)
    throw new UnreadableDocumentError();
  const source = new Uint8Array(bytes);
  return withDocument(source, async (pdf) => {
    if (!pdf.numPages || pdf.numPages > Math.min(limit, WORKER_MAX_PAGES))
      throw new UnreadableDocumentError();
    const pages: PdfPage[] = [];
    for (let page = 1; page <= pdf.numPages; page++) {
      const current = await pdf.getPage(page);
      const text = await pageText(current);
      current.cleanup();
      // Reopen only for image requests so idle pages hold no PDF worker or canvas.
      pages.push({
        page,
        text,
        render: () =>
          withDocument(source, async (doc) => render(await doc.getPage(page))),
      });
    }
    return pages;
  });
}
