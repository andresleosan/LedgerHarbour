import { paidToo, type TaxDate, type TaxDates } from "./tax-dates";

/** `code` is "" when the server could not be reached. */
export type Saved = { ok: true } | { ok: false; code: string };

export const BEFORE_REFERENCE = "Sent before using LedgerHarbour";
export const NOTHING_TO_PAY = "Nothing to pay";

export const canMark = (dates: TaxDates, row: TaxDate): boolean => dates.canEdit && (dates.canApprove || ["approved", "filed", "paid"].includes(row.status));
/** `row` as it was before it was marked. */
export const canUndo = (dates: TaxDates, row: TaxDate): boolean => dates.canApprove && row.status !== "paid";

async function send(method: "PATCH" | "POST", path: string, body: unknown): Promise<{ ok: true; json: unknown } | { ok: false; code: string }> {
  try {
    const response = await fetch(path, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    const json: unknown = await response.json().catch(() => null);
    if (response.ok) return { ok: true, json };
    return { ok: false, code: (json as { error?: { code?: string } } | null)?.error?.code ?? "default" };
  } catch { return { ok: false, code: "" }; }
}

async function patch(businessId: string, row: TaxDate, change: Record<string, unknown>): Promise<Saved> {
  const sent = await send("PATCH", `/api/businesses/${businessId}/obligations`, { kind: row.kind, periodKey: row.periodKey, ...change });
  return sent.ok ? { ok: true } : sent;
}

/** An approved sheet records it itself, which keeps its audit trail. The three tax payments share one, so they never do. */
export const throughSheet = (row: TaxDate): boolean => row.sheet?.status === "approved" && row.sheet.packId !== null && row.kind !== "personal_tax_payment";

async function throughPack(businessId: string, row: TaxDate, step: "filed" | "paid", body: unknown): Promise<Saved> {
  const sent = await send("POST", `/api/businesses/${businessId}/filings/packs/${row.sheet?.packId}/${step}`, body);
  return sent.ok ? { ok: true } : sent;
}

// The reference always goes, even empty: otherwise the one of a mark that was undone comes back.
export function markFiled(businessId: string, row: TaxDate, filedOn: string, reference: string): Promise<Saved> {
  const filedReference = reference.trim() || null;
  if (throughSheet(row)) return throughPack(businessId, row, "filed", { filedOn, reference: filedReference });
  return patch(businessId, row, { status: "filed", filedOn, filedReference });
}

export function markPaid(businessId: string, row: TaxDate, paidOn: string, reference: string, amountPence?: number): Promise<Saved> {
  const paidReference = reference.trim() || null;
  if (throughSheet(row)) return throughPack(businessId, row, "paid", { paidOn, reference: paidReference, amountPence });
  return patch(businessId, row, { status: "paid", paidOn, paidReference });
}

export function markNothingToPay(businessId: string, row: TaxDate, today: string): Promise<Saved> {
  return patch(businessId, row, { status: "paid", paidOn: row.filedOn ?? today, paidReference: NOTHING_TO_PAY });
}

/** "I had already done it": everything that was left. If the second half fails, the row still asks for that half. */
export async function markBefore(businessId: string, row: TaxDate, today: string): Promise<Saved> {
  if (row.left === "file") {
    const filed = await patch(businessId, row, { status: "filed", filedOn: today, filedReference: BEFORE_REFERENCE });
    if (!filed.ok || !paidToo(row.kind) || row.status === "paid") return filed;
  }
  return patch(businessId, row, { status: "paid", paidOn: today, paidReference: BEFORE_REFERENCE });
}

/** Back to how `row` was. A payment is undone in two steps: "filed" alone does not take it away. */
export async function undoMark(businessId: string, row: TaxDate): Promise<Saved> {
  if (row.status !== "filed") return patch(businessId, row, { status: row.status });
  const back = await patch(businessId, row, { status: "approved" });
  if (!back.ok) return back;
  return patch(businessId, row, { status: "filed", ...(row.filedOn ? { filedOn: row.filedOn } : {}), filedReference: row.filedReference });
}

export async function prepareSheet(businessId: string, row: TaxDate): Promise<{ ok: true; packId: string } | { ok: false; code: string }> {
  if (!row.sheet) return { ok: false, code: "INVALID_REQUEST" };
  const sent = await send("POST", `/api/businesses/${businessId}/filings/packs`, { kind: row.sheet.kind, periodKey: row.sheet.periodKey });
  if (!sent.ok) return sent;
  const packId = (sent.json as { pack?: { id?: string } } | null)?.pack?.id;
  return packId ? { ok: true, packId } : { ok: false, code: "default" };
}
