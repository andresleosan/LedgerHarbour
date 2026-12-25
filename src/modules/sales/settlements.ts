import { randomUUID } from "node:crypto";

import type { OnboardingActor } from "../tenancy/business-service";
import type { BusinessId } from "../tenancy/types";
import { parsePounds } from "../accounting/money";
import { assertPeriodOpen } from "../ledger/contract";
import { audit, authorize, boundedText, isoDate, optionalClientKey, positivePence, todayOf, type SalesDependencies } from "./context";
import { createOnce, idFromClientKey, refuseSavedBefore } from "../shared/client-key";
import { splitGst, type GstTreatment } from "../gst/contract";
import { roundedShare } from "../gst/return";
import { settlementLines, type RefundPart } from "./posting";
import { SalesError, type Settlement } from "./types";

export interface RecordSettlementInput {
  /** Makes the request safe to repeat: the payout's id is worked out from it. */
  clientKey?: string;
  /** Tries whose answer was lost: one that did get through is told (`ALREADY_SAVED`) instead of recording another. */
  previousKeys?: string[];
  date: string;
  provider: string;
  reference?: string | null;
  grossPence: number;
  feesPence?: number;
  refundsPence?: number;
}

/** How far back the card sales say what a refund was of. */
const REFUND_DAYS = 92;

/**
 * The GST of a payout's refunds. The report says how much was given back, not of what: it is what the card takings of the last
 * three months were, in their own shares, and standard when there are none.
 */
async function refundParts(businessId: BusinessId, date: string, refundsPence: number, deps: SalesDependencies): Promise<RefundPart[]> {
  const profile = await deps.profile.profileAt(businessId, date);
  if (refundsPence === 0 || !profile.gst.registered) return [];
  const from = new Date(Date.parse(`${date}T00:00:00Z`) - REFUND_DAYS * 86_400_000).toISOString().slice(0, 10);
  const sold = new Map<GstTreatment, number>();
  for (const taking of await deps.sales.listTakings(businessId)) {
    if (taking.method !== "card" || taking.voidedAt || taking.kind === "tip" || taking.kind === "deposit" || taking.takingDate < from || taking.takingDate > date) continue;
    const treatment = taking.gstTreatment ?? "standard";
    sold.set(treatment, (sold.get(treatment) ?? 0) + taking.grossPence);
  }
  if (sold.size === 0) sold.set("standard", 1);
  const parts: RefundPart[] = [];
  let [left, leftSold] = [refundsPence, [...sold.values()].reduce((total, pence) => total + pence, 0)];
  for (const [treatment, pence] of sold) {
    // Of what is left, so the parts add up to the refunds to the penny.
    const grossPence = roundedShare(left, pence, leftSold);
    left -= grossPence;
    leftSold -= pence;
    if (grossPence === 0) continue;
    const { gstPence } = await splitGst({ profile, date, treatment, grossPence });
    parts.push({ treatment, netPence: grossPence - gstPence, gstPence });
  }
  return parts;
}

type Figures = { date: string; grossPence: number; feesPence?: number; refundsPence?: number };
const sameFigures = (stored: Settlement, row: Figures): boolean =>
  stored.settlementDate === row.date && stored.grossPence === row.grossPence && stored.feesPence === (row.feesPence ?? 0) && stored.refundsPence === (row.refundsPence ?? 0);

/**
 * A processor payout: the gross it covers, less fees, less refunds. The gross was cleared into the card account when the
 * takings were recorded; this clears the fees and refunds out of it, leaving the payout for the bank line to match.
 * A repeated request (same `clientKey`) returns the payout it made the first time.
 * A settlement with the same provider, reference and figures is returned as it is, so a re-imported report adds nothing.
 */
export async function recordSettlement(businessId: BusinessId, input: RecordSettlementInput, actor: OnboardingActor, deps: SalesDependencies): Promise<Settlement> {
  const context = await authorize(businessId, actor, deps, "edit_finance");
  const clientKey = optionalClientKey(input?.clientKey);
  const id = clientKey ? idFromClientKey(businessId, clientKey) : randomUUID();
  const findRepeated = () => deps.sales.findSettlement(businessId, id);
  if (clientKey) {
    const repeated = await findRepeated();
    if (repeated) return repeated;
  }
  await refuseSavedBefore(input?.previousKeys, async (key) => { const saved = await deps.sales.findSettlement(businessId, idFromClientKey(businessId, key)); return saved && !saved.voidedAt ? saved : null; });
  const date = isoDate(input?.date);
  const provider = boundedText(input.provider, "provider", 100)!;
  const reference = boundedText(input.reference, "reference", 100, { optional: true });
  const grossPence = positivePence(input.grossPence, "grossPence");
  const feesPence = positivePence(input.feesPence ?? 0, "feesPence", { allowZero: true });
  const refundsPence = positivePence(input.refundsPence ?? 0, "refundsPence", { allowZero: true });
  const payoutPence = grossPence - feesPence - refundsPence;
  if (payoutPence < 0) throw new SalesError("INVALID_SALES_REQUEST", "payout");
  if (reference) {
    const existing = await deps.sales.findSettlementByReference(businessId, provider, reference);
    // The same payout is returned; the same reference with other amounts is a correction, and it must not look saved.
    if (existing && !sameFigures(existing, { date, grossPence, feesPence, refundsPence })) throw new SalesError("SETTLEMENT_RECORDED");
    if (existing) return existing;
  }
  await assertPeriodOpen(deps.ledger, businessId, date);
  const refunds = await refundParts(businessId, date, refundsPence, deps);
  return createOnce(findRepeated, () => deps.sales.transaction(async () => {
    const saved = await deps.sales.createSettlement({ id, businessId, settlementDate: date, provider, reference, grossPence, feesPence, refundsPence, payoutPence, voidedAt: null, createdBy: context.actorId, createdAt: new Date().toISOString() });
    if (feesPence + refundsPence > 0) {
      await deps.ledger.post({ businessId, sourceKind: "settlement", sourceId: saved.id, date, narrative: `${provider} payout${reference ? ` ${reference}` : ""}`, lines: settlementLines(saved, refunds) });
    }
    await audit(deps, context, { type: "settlement_recorded", entityId: saved.id, metadata: { provider, payoutPence } });
    return saved;
  }));
}

export async function voidSettlement(businessId: BusinessId, settlementId: string, input: { date?: string }, actor: OnboardingActor, deps: SalesDependencies): Promise<Settlement> {
  const context = await authorize(businessId, actor, deps, "edit_finance");
  const date = input?.date === undefined ? todayOf(deps) : isoDate(input.date);
  return deps.sales.settling(businessId, async () => {
    const settlement = typeof settlementId === "string" ? await deps.sales.findSettlement(businessId, settlementId) : null;
    if (!settlement) throw new SalesError("SETTLEMENT_NOT_FOUND");
    if (settlement.voidedAt) return settlement;
    if ((await deps.allocationReader.forItem(businessId, "settlement", settlement.id)).length > 0) throw new SalesError("INVOICE_HAS_RECEIPTS", "payout already matched to a bank line");
    const saved = await deps.sales.saveSettlement({ ...settlement, voidedAt: new Date().toISOString() });
    await deps.ledger.voidSource(businessId, "settlement", settlement.id, date);
    await audit(deps, context, { type: "settlement_voided", entityId: settlement.id });
    return saved;
  });
}

export async function listSettlements(businessId: BusinessId, actor: OnboardingActor, deps: SalesDependencies): Promise<Settlement[]> {
  await authorize(businessId, actor, deps, "read_finance");
  return deps.sales.listSettlements(businessId);
}

export interface ParsedSettlementRow extends RecordSettlementInput {
  line: number;
}

function cells(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (quoted) {
      if (char === '"' && text[index + 1] === '"') { cell += '"'; index += 1; }
      else if (char === '"') quoted = false;
      else cell += char;
    } else if (char === '"') quoted = true;
    else if (char === ",") { row.push(cell); cell = ""; }
    else if (char === "\n" || char === "\r") {
      if (char === "\r" && text[index + 1] === "\n") index += 1;
      row.push(cell);
      cell = "";
      if (row.some((value) => value.trim() !== "")) rows.push(row);
      row = [];
    } else cell += char;
  }
  row.push(cell);
  if (row.some((value) => value.trim() !== "")) rows.push(row);
  return rows;
}

/**
 * Reads a processor's payout report. Needs a header row naming `date`, `gross`, and optionally `reference`, `fees`, `refunds`;
 * amounts are pounds. A row that cannot be read is listed, never guessed.
 */
export function parseSettlementCsv(text: string, provider: string): { rows: ParsedSettlementRow[]; rejected: Array<{ line: number; reason: string }> } {
  const table = cells(text);
  const header = (table[0] ?? []).map((name) => name.trim().toLowerCase());
  const column = (name: string) => header.indexOf(name);
  const [dateAt, grossAt, feesAt, refundsAt, referenceAt] = ["date", "gross", "fees", "refunds", "reference"].map(column);
  if (dateAt < 0 || grossAt < 0) throw new SalesError("INVALID_SALES_REQUEST", "csv header needs date and gross");
  const rows: ParsedSettlementRow[] = [];
  const rejected: Array<{ line: number; reason: string }> = [];
  table.slice(1).forEach((cellsOfRow, offset) => {
    const line = offset + 2;
    try {
      const pence = (at: number) => (at < 0 || !cellsOfRow[at]?.trim() ? 0 : parsePounds(cellsOfRow[at].trim()));
      rows.push({ line, date: isoDate(cellsOfRow[dateAt]?.trim()), provider, reference: referenceAt < 0 ? null : cellsOfRow[referenceAt]?.trim() || null, grossPence: pence(grossAt), feesPence: pence(feesAt), refundsPence: pence(refundsAt) });
    } catch {
      rejected.push({ line, reason: "date or amount could not be read" });
    }
  });
  return { rows, rejected };
}

/**
 * Records every readable row of a payout report. A row already recorded is skipped: by its reference, or without one by its day
 * and amounts (two equal payouts of one report are two). One recorded with other amounts is listed, not added beside it.
 */
export async function importSettlementCsv(businessId: BusinessId, input: { provider: string; csv: string }, actor: OnboardingActor, deps: SalesDependencies): Promise<{ recorded: Settlement[]; rejected: Array<{ line: number; reason: string }> }> {
  const provider = boundedText(input?.provider, "provider", 100)!;
  if (typeof input.csv !== "string" || input.csv.length > 1_000_000) throw new SalesError("INVALID_SALES_REQUEST", "csv");
  const parsed = parseSettlementCsv(input.csv, provider);
  const recorded: Settlement[] = [];
  const rejected = [...parsed.rejected];
  const before = (await deps.sales.listSettlements(businessId)).filter((stored) => stored.provider === provider && stored.voidedAt === null);
  const taken = new Set<string>();
  for (const row of parsed.rows) {
    try {
      if (!row.reference) {
        const ofDay = before.filter((stored) => stored.settlementDate === row.date && !taken.has(stored.id));
        const same = ofDay.find((stored) => sameFigures(stored, row));
        if (same) { taken.add(same.id); recorded.push(same); continue; }
        if (ofDay.some((stored) => !parsed.rows.some((other) => sameFigures(stored, other)))) throw new SalesError("SETTLEMENT_RECORDED");
      }
      recorded.push(await recordSettlement(businessId, row, actor, deps));
    } catch (error) {
      if (error instanceof SalesError && error.code === "SETTLEMENT_RECORDED") { rejected.push({ line: row.line, reason: "recorded with other amounts" }); continue; }
      if (!(error instanceof SalesError) || error.code !== "INVALID_SALES_REQUEST") throw error;
      rejected.push({ line: row.line, reason: "amounts do not add up" });
    }
  }
  return { recorded, rejected };
}
