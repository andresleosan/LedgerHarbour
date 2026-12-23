import { execFile } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { inflateSync } from "node:zlib";

import { extractPdfText } from "../pdf/extract-text";

const runFile = promisify(execFile);
const TIME_LIMIT_MS = 10_000;
/** A statement says what it is, and lists its first movements, on its first pages. */
const PAGES = 3;
const INFLATE_BUDGET_BYTES = 8 * 1024 * 1024;

/** What an app without Poppler can still read: text written in plain or Flate streams. Anything else gives nothing. */
function plainText(bytes: Uint8Array): string {
  const source = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString("latin1");
  const parts = [source];
  let budget = INFLATE_BUDGET_BYTES;
  for (const match of source.matchAll(/stream\r?\n/g)) {
    const start = match.index + match[0].length;
    const end = source.indexOf("endstream", start);
    if (end === -1 || budget < 1) break;
    try {
      const inflated = inflateSync(bytes.subarray(start, end), { maxOutputLength: budget });
      budget -= inflated.byteLength;
      parts.push(inflated.toString("latin1"));
    } catch { /* an image or a font */ }
  }
  return extractPdfText(Buffer.from(parts.join("\n"), "latin1"));
}

/** The text layer of the first pages of a PDF; empty for a scan or a file that cannot be read. Never throws. */
export async function pdfTextLayer(bytes: Uint8Array): Promise<string> {
  let directory: string | undefined;
  try {
    directory = await mkdtemp(join(tmpdir(), "ledgerharbour-pdf-"));
    const file = join(directory, "input");
    await writeFile(file, bytes, { mode: 0o600 });
    const { stdout } = await runFile("pdftotext", ["-enc", "UTF-8", "-layout", "-l", String(PAGES), file, "-"], {
      cwd: directory, encoding: "utf8", timeout: TIME_LIMIT_MS, killSignal: "SIGKILL", maxBuffer: 1024 * 1024, windowsHide: true,
    });
    if (stdout.trim()) return stdout;
  } catch { /* no Poppler here, or a file it refuses */ } finally {
    if (directory) await rm(directory, { recursive: true, force: true }).catch(() => undefined);
  }
  try { return plainText(bytes); } catch { return ""; }
}

const TITLE = /\b(bank statement|account statement|statement (period|date|number|no)|your statement|current account|savings account|extracto (bancario|de (la )?cuenta|de movimientos)|periodo del extracto|movimientos de (la )?cuenta|cuenta corriente)\b/;
const BALANCES = /\b(balance (brought|carried) forward|(opening|closing|start(ing)?|end(ing)?|previous) balance|saldo (anterior|inicial|final|de apertura|de cierre))\b/;
const COLUMNS = /\b(paid (in|out)|money (in|out)|withdrawals?|deposits|debits?\s+credits?|cargos?\s+abonos?|(pagos|cargos|debe)\s+(ingresos|abonos|haber))\b/;
const INVOICE = /\b(invoice (no|number|date|to)|tax invoice|vat invoice|gst invoice|amount due|total due|balance due|payment terms|remittance|factura (n|no|num|numero|a)\b|fecha de (la )?factura|total a pagar|facturar a)/;
const DATES = /\b(\d{4}-\d{2}-\d{2}|\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4}|\d{1,2} (jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec|ene|abr|ago|dic)[a-z]*)\b/g;
const AMOUNTS = /\b\d{1,3}(?:[ ,.]?\d{3})*[.,]\d{2}\b(?![/.-]\d)/g;
const MIN_ROWS = 5;

/**
 * Whether a paper's text is a bank statement: it names its balances, calls itself one or has the columns of one, and lists
 * several dated amounts. Careful on purpose: anything that also looks like an invoice is read as an invoice.
 */
export function looksLikeBankStatement(text: string): boolean {
  const plain = text.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^\S\n]+/g, " ");
  if (INVOICE.test(plain) || !BALANCES.test(plain) || !(TITLE.test(plain) || COLUMNS.test(plain))) return false;
  return Math.min(plain.match(DATES)?.length ?? 0, plain.match(AMOUNTS)?.length ?? 0) >= MIN_ROWS;
}

export async function isBankStatementPdf(upload: { originalMimeType: string; data: Uint8Array }): Promise<boolean> {
  return upload.originalMimeType === "application/pdf" && looksLikeBankStatement(await pdfTextLayer(upload.data));
}
