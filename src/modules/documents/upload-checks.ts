import { execFile } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { hasSeveralPages, type ValidatedUpload } from "./file-validation";

/** The most pages the local reader takes of an invoice. */
export const MAX_INVOICE_PAGES = 20;
const TIME_LIMIT_MS = 5_000;

export const UNREADABLE_UPLOAD_CODES = {
  PASSWORD_PROTECTED: "DOCUMENT_PASSWORD_PROTECTED",
  TOO_MANY_PAGES: "DOCUMENT_TOO_MANY_PAGES",
  MULTIPAGE_IMAGE: "DOCUMENT_MULTIPAGE_IMAGE",
} as const;
export type UnreadableUploadCode = (typeof UNREADABLE_UPLOAD_CODES)[keyof typeof UNREADABLE_UPLOAD_CODES];

/** A file nobody could read: said at once, instead of after its turn in the reader's queue. */
export class UnreadableUploadError extends Error {
  readonly name = "UnreadableUploadError";
  constructor(readonly code: UnreadableUploadCode, readonly details: { pages?: number; maxPages?: number } = {}) {
    super(code);
  }
}

export interface PdfFacts {
  passwordProtected: boolean;
  pages: number | null;
}

/** What Poppler says of a PDF; null when it is not installed here or gives no clear answer. */
export async function pdfFacts(bytes: Uint8Array): Promise<PdfFacts | null> {
  let directory: string | undefined;
  try {
    directory = await mkdtemp(join(tmpdir(), "ledgerharbour-pdf-"));
    const file = join(directory, "input");
    await writeFile(file, bytes, { mode: 0o600 });
    return await new Promise((resolve) => {
      execFile("pdfinfo", [file], {
        cwd: directory, encoding: "utf8", timeout: TIME_LIMIT_MS, killSignal: "SIGKILL", maxBuffer: 256 * 1024, windowsHide: true,
      }, (error, stdout, stderr) => {
        if (error) return resolve(/incorrect password/i.test(stderr) ? { passwordProtected: true, pages: null } : null);
        const pages = Number(/^Pages:\s+(\d+)/m.exec(stdout)?.[1]);
        resolve({ passwordProtected: false, pages: Number.isInteger(pages) ? pages : null });
      });
    });
  } catch {
    return null;
  } finally {
    if (directory) await rm(directory, { recursive: true, force: true }).catch(() => undefined);
  }
}

/** Refuses a purchase paper only when it is sure nobody can read it. `reader`: the local reader takes the papers, and of a TIFF it sees one page. */
export async function requireReadable(upload: ValidatedUpload, reader: boolean, facts: typeof pdfFacts = pdfFacts): Promise<void> {
  if (reader && hasSeveralPages(upload)) throw new UnreadableUploadError(UNREADABLE_UPLOAD_CODES.MULTIPAGE_IMAGE);
  const found = upload.format === "pdf" ? await facts(upload.data) : null;
  if (found?.passwordProtected) throw new UnreadableUploadError(UNREADABLE_UPLOAD_CODES.PASSWORD_PROTECTED);
  if (found?.pages && found.pages > MAX_INVOICE_PAGES) throw new UnreadableUploadError(UNREADABLE_UPLOAD_CODES.TOO_MANY_PAGES, { pages: found.pages, maxPages: MAX_INVOICE_PAGES });
}
