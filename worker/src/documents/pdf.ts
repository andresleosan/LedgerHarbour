// PDFs, opened and drawn in the process of their own that documents get (sandbox.ts).
import { WORKER_MAX_PAGES } from "../contract.ts";
import { UnreadableDocumentError, type PdfPage, type TextRow } from "../types.ts";
import { IMAGE_LONG_SIDE, ours } from "./image.ts";
import { MAX_DOCUMENT_BYTES, MAX_PAGE_CELLS, MAX_PAGE_CHARS } from "./limits.ts";
import { currentDocuments } from "./sandbox.ts";

/** The rows as text: cells joined by three spaces, rows by a line break. */
export function rowsText(rows: TextRow[]) {
  return rows.map((row) => row.cells.map((c) => c.text).join("   ")).join("\n");
}
function usable(text: string) {
  return text.replace(/\s/g, "").length >= 50 && text.replace(/\D/g, "").length >= 10;
}

function refuse(): never {
  throw new UnreadableDocumentError();
}
const number = (n: unknown) => (typeof n === "number" && Number.isFinite(n) ? n : refuse());
/** What that process answers is checked like anything else that comes from a document. */
function checkedRows(value: unknown): TextRow[] | null {
  if (value === null) return null;
  if (!Array.isArray(value)) return refuse();
  let cells = 0;
  let chars = 0;
  return value.map((row: { y?: unknown; cells?: unknown } | null) => {
    if (!Array.isArray(row?.cells) || (cells += row.cells.length) > MAX_PAGE_CELLS) return refuse();
    return {
      y: number(row.y),
      cells: row.cells.map((cell: { x?: unknown; right?: unknown; text?: unknown } | null) => {
        // Joining pieces adds at most one space for each.
        if (typeof cell?.text !== "string" || (chars += cell.text.length) > MAX_PAGE_CHARS + MAX_PAGE_CELLS) return refuse();
        return { x: number(cell.x), right: number(cell.right), text: cell.text };
      }),
    };
  });
}

export async function loadPdf(bytes: Uint8Array, options: { maxPages?: number } = {}): Promise<PdfPage[]> {
  const limit = options.maxPages ?? WORKER_MAX_PAGES;
  if (!Number.isInteger(limit) || limit < 1 || !bytes.length || bytes.length > MAX_DOCUMENT_BYTES) throw new UnreadableDocumentError();
  const file = { bytes: new Uint8Array(bytes), pages: Math.min(limit, WORKER_MAX_PAGES) };
  const documents = currentDocuments();
  const found = await documents.open(file.bytes, file.pages);
  if (!Array.isArray(found) || !found.length || found.length > file.pages) throw new UnreadableDocumentError();
  return found.map((value, i) => {
    const rows = checkedRows(value);
    const text = rows && rowsText(rows);
    const kept = text && usable(text) ? rows : null;
    return {
      page: i + 1,
      text: kept && text,
      rows: kept,
      async render() {
        const [image] = await documents.pictures({ op: "draw", page: i + 1, longSide: IMAGE_LONG_SIDE }, undefined, file);
        if (!image) throw new UnreadableDocumentError();
        return ours(image);
      },
    };
  });
}
