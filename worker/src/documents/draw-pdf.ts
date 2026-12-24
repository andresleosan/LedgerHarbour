// Opens and draws PDFs. Runs only in the process of its own that documents get (child.ts).
import { inflateSync } from "node:zlib";
import { createCanvas } from "@napi-rs/canvas";
import { getDocument, type PDFDocumentProxy, type PDFPageProxy } from "pdfjs-dist/legacy/build/pdf.mjs";
import type { TextCell, TextRow } from "../types.ts";
import { MAX_PAGE_CELLS, MAX_PAGE_CHARS, MAX_PIXELS, MAX_STREAM_BYTES, MAX_STREAMS_BYTES } from "./limits.ts";

const numberAfter = (dict: string, names: string) => Number(new RegExp(`/(?:${names})\\s+(\\d{1,10})(?!\\s+\\d+\\s+R)`).exec(dict)?.[1] ?? 0);

/**
 * Whether the file declares more than any invoice or statement has: a picture of too many pixels, or streams that
 * decompress to too much. A quick look that saves the wait; what it does not see still meets the time and memory limits.
 */
export function asksTooMuch(bytes: Uint8Array): boolean {
  const file = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let total = 0;
  let end = 0;
  for (let at = file.indexOf("stream"); at >= 0; at = file.indexOf("stream", Math.max(at + 6, end))) {
    const start = file[at + 6] === 13 ? (file[at + 7] === 10 ? at + 8 : at + 7) : file[at + 6] === 10 ? at + 7 : 0;
    if (!start) continue;
    const head = file.toString("latin1", Math.max(end, at - 2048), at);
    const dict = head.slice(head.lastIndexOf(" obj") + 1);
    const close = file.indexOf("endstream", start);
    end = close < 0 ? file.length : close;
    if (/\/Subtype\s*\/Image\b/.test(dict)) {
      if (numberAfter(dict, "Width|W") * numberAfter(dict, "Height|H") > MAX_PIXELS) return true;
      end += 9;
      continue;
    }
    if (/\/(?:FlateDecode|Fl)\b/.test(dict))
      try {
        total += inflateSync(file.subarray(start, end), { maxOutputLength: MAX_STREAM_BYTES }).length;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ERR_BUFFER_TOO_LARGE") return true;
        // Damaged or encrypted: the PDF library decides.
      }
    else total += end - start;
    if (total > MAX_STREAMS_BYTES) return true;
    end += 9;
  }
  return false;
}

/**
 * Rows of text from top to bottom. Fragments closer than about two spaces are
 * joined into one cell; a wider gap starts a new cell, so each cell keeps its
 * horizontal position (columns such as "Paid out" and "Paid in" stay apart).
 */
async function pageRows(page: PDFPageProxy): Promise<TextRow[] | null> {
  if (page.rotate !== 0) return null;
  const { items } = await page.getTextContent();
  let chars = 0;
  const parts = items
    .flatMap((item) => {
      if (!("str" in item) || !item.str.trim()) return [];
      const [, , , , x, y] = item.transform;
      chars += item.str.length;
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
  // No paper has so much on a page, and everything after this reads it whole.
  if (parts.length > MAX_PAGE_CELLS || chars > MAX_PAGE_CHARS) throw new Error("too much text");
  const groups: (typeof parts)[] = [];
  for (const part of parts) {
    const row = groups.at(-1);
    if (row && row[0].y - part.y < 2) row.push(part);
    else groups.push([part]);
  }
  return groups.map((row) => {
    const cells: TextCell[] = [];
    row
      .sort((a, b) => a.x - b.x)
      .forEach((part, i) => {
        const previous = row[i - 1];
        const gap = previous ? part.x - previous.x - previous.width : Infinity;
        const cell = cells.at(-1);
        if (cell && gap <= 2 * previous.space) {
          cell.text += (gap > previous.space * 0.35 ? " " : "") + part.text;
          cell.right = Math.max(cell.right, part.x + part.width);
        } else
          cells.push({ x: part.x, right: part.x + part.width, text: part.text });
      });
    return { y: row[0].y, cells };
  });
}

export interface OpenPdf {
  /** The printed rows of each page, or null when it cannot be read as text. */
  pages: (TextRow[] | null)[];
  draw(page: number, longSide: number): Promise<Buffer>;
  close(): Promise<void>;
}
export async function openPdf(bytes: Uint8Array, maxPages: number): Promise<OpenPdf> {
  if (asksTooMuch(bytes)) throw new Error("asks too much");
  const task = getDocument({
    data: new Uint8Array(bytes),
    verbosity: 0,
    useSystemFonts: true,
    isEvalSupported: false,
  } as Parameters<typeof getDocument>[0]);
  try {
    const pdf: PDFDocumentProxy = await task.promise;
    if (!pdf.numPages || pdf.numPages > maxPages) throw new Error("pages");
    const pages: (TextRow[] | null)[] = [];
    for (let page = 1; page <= pdf.numPages; page++) {
      const current = await pdf.getPage(page);
      pages.push(await pageRows(current));
      current.cleanup();
    }
    return {
      pages,
      async draw(number, longSide) {
        const page = await pdf.getPage(number);
        const size = page.getViewport({ scale: 1 });
        const viewport = page.getViewport({ scale: longSide / Math.max(size.width, size.height) });
        const canvas = createCanvas(Math.round(viewport.width), Math.round(viewport.height));
        await page.render({ canvas: canvas as unknown as HTMLCanvasElement, viewport }).promise;
        page.cleanup();
        return canvas.toBuffer("image/png");
      },
      close: () => task.destroy(),
    };
  } catch (error) {
    await task.destroy();
    throw error;
  }
}
