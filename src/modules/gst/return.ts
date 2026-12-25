import type { GstTreatment } from "./contract";
import type { JournalEntry, JournalLineInput } from "../ledger/contract";
import { liveEntries } from "../ledger/live-entries";
import { CONTROL, SYSTEM } from "../ledger/standard-chart";
import type { Allocation } from "../registry/contract";
import { rateRuleAt, ruleAt } from "../rules/rules";
import type { BusinessId } from "../tenancy/types";
import { resolveGstDependencies, type GstDependencies } from "./deps";
import { addDays, addMonths } from "./periods";

export type GstBoxes = [number, number, number, number, number, number, number, number];
export type GstBox = 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8;
export interface GstReturn {
  /** Boxes 1 to 8 in pence. Box 8 above zero is payable, below zero refundable. */
  boxes: GstBoxes;
  /** Journal entry ids behind each box. */
  lines: Record<GstBox, string[]>;
  warnings: string[];
}
export type ReturnDependencies = Pick<GstDependencies, "ledger" | "profiles" | "allocations">;

/**
 * How a ledger line reaches a box (the contract with the workstreams that post):
 * - a line with `gstSide` on any account but `gst_control` is a net amount; a sale is credit less debit,
 *   a purchase is debit less credit, so credit notes, voids and reversals subtract on their own;
 * - a `gst_control` line is the GST. Its own `gstSide` decides the side, else the tagged lines of its entry;
 *   it is never decided from debit or credit;
 * - entries of source kind `bad_debt_relief` are GST on box 7 with no tags needed;
 * - lines on wages and employer contributions, and every `pay_run` and `bad_debt` entry, reach no box.
 */
const SALE_TAXABLE: ReadonlySet<GstTreatment> = new Set(["standard", "zero_rated", "ise_supply"]);
const SALE_ZERO: ReadonlySet<GstTreatment> = new Set(["zero_rated", "ise_supply"]);
const PURCHASE_JERSEY: ReadonlySet<GstTreatment> = new Set(["standard", "zero_rated", "exempt", "unregistered_supplier"]);
const PURCHASE_ABROAD: ReadonlySet<GstTreatment> = new Set(["import_goods", "reverse_charge_services"]);
const NEVER_IN_A_BOX: ReadonlySet<string> = new Set(["pay_run", "bad_debt"]);
const WAGE_ACCOUNTS: ReadonlySet<string> = new Set([SYSTEM.wages, SYSTEM.employerContributions]);
/** Source kinds that are settled later, so the cash scheme follows their payments. */
const SETTLED_LATER: ReadonlySet<string> = new Set(["sales_invoice", "purchase_invoice"]);

type Side = "sale" | "purchase";
interface Component {
  box: 1 | 2 | 4 | 5 | 6 | 7;
  pence: number;
}
export interface ScanResult extends GstReturn {
  /** GST of purchases nobody paid in the rule's months, given back in this period, less what was claimed again as they were paid (GST-9). */
  unpaidReversalPence: number;
  /** Sales of exempt supplies and of all supplies counted for the simple test (GST-10). */
  exemptSalesPence: number;
  totalSalesPence: number;
}

/** `value` times `numerator` over `denominator`, rounded half away from zero, exact for any safe integers. */
export function roundedShare(value: number, numerator: number, denominator: number): number {
  if (denominator === 0) return 0;
  const two = BigInt(2);
  const scaled = (BigInt(Math.abs(value)) * BigInt(numerator) * two + BigInt(denominator)) / (BigInt(denominator) * two);
  return value < 0 ? -Number(scaled) : Number(scaled);
}

const sum = (values: number[]) => values.reduce((total, value) => total + value, 0);
const lineValue = (line: JournalLineInput, side: Side) => (side === "sale" ? line.creditPence - line.debitPence : line.debitPence - line.creditPence);

interface Context {
  period: { from: string; to: string };
  customsApproved: boolean;
  scheme: string;
  retail: { numerator: number; denominator: number } | null;
  warnings: Set<string>;
  exemptSalesPence: number;
  taxableSalesPence: number;
}

function componentsOf(entry: JournalEntry, context: Context): Component[] {
  if (NEVER_IN_A_BOX.has(entry.sourceKind)) return [];
  const gstLines = entry.lines.filter((line) => line.account === CONTROL.gst);
  // A correction is only its marked line; the other side may be the same account, when the books had the GST already.
  if (entry.sourceKind === "gst_correction") {
    return gstLines.flatMap((line): Component[] => (line.gstSide ? [{ box: line.gstSide === "sale" ? 6 : 7, pence: lineValue(line, line.gstSide) }] : []));
  }
  if (entry.sourceKind === "bad_debt_relief") {
    const pence = sum(gstLines.map((line) => lineValue(line, "purchase")));
    return pence === 0 ? [] : [{ box: 7, pence }];
  }
  // A payment to or from Revenue Jersey (a bank line against the GST account, nothing else) settles a return; it is in no box.
  if (gstLines.length > 0 && entry.lines.every((line) => line.account === CONTROL.gst || line.account.startsWith("bank:"))) return [];
  const netLines = entry.lines.filter((line) => line.account !== CONTROL.gst && line.gstSide !== undefined && !WAGE_ACCOUNTS.has(line.account));
  const sides = new Set(netLines.map((line) => line.gstSide));
  const entrySide: Side | undefined = sides.size === 1 ? [...sides][0] : undefined;
  const out: Component[] = [];
  const retailTakings = context.retail !== null && entry.sourceKind === "takings";
  let retailGross = 0;

  for (const line of netLines) {
    const side = line.gstSide as Side;
    const treatment = line.gstTreatment;
    if (treatment === undefined) {
      context.warnings.add(`A line of "${entry.narrative}" has no GST treatment, so it is in no box.`);
      continue;
    }
    const net = lineValue(line, side);
    if (side === "sale") {
      if (retailTakings && treatment === "standard") {
        retailGross += net;
        continue;
      }
      if (treatment === "exempt") context.exemptSalesPence += net;
      if (SALE_TAXABLE.has(treatment)) {
        context.taxableSalesPence += net;
        out.push({ box: 1, pence: net });
        if (SALE_ZERO.has(treatment)) out.push({ box: 2, pence: net });
      }
    } else if (PURCHASE_JERSEY.has(treatment)) {
      out.push({ box: 4, pence: net });
    } else if (PURCHASE_ABROAD.has(treatment)) {
      out.push({ box: 5, pence: net });
    }
  }

  const treatmentsOn = (side: Side) => new Set(netLines.filter((line) => line.gstSide === side).map((line) => line.gstTreatment));
  for (const line of gstLines) {
    const side = line.gstSide ?? entrySide;
    if (side === undefined) {
      context.warnings.add(`The GST on "${entry.narrative}" is not marked as on a sale or a purchase, so it is in no box.`);
      continue;
    }
    const treatments = line.gstTreatment !== undefined ? new Set([line.gstTreatment]) : treatmentsOn(side);
    const onlyTreatment = treatments.size === 1 ? [...treatments][0] : undefined;
    if (onlyTreatment === "import_goods" && context.customsApproved) continue; // GST-7: Customs-approved businesses claim no import GST
    if (onlyTreatment === "reverse_charge_services") {
      context.warnings.add(`GST on a reverse charge service ("${entry.narrative}") is not counted: check it with Revenue Jersey's guidance.`);
      continue;
    }
    const pence = lineValue(line, side);
    if (side === "sale") {
      if (retailTakings) retailGross += pence;
      else out.push({ box: 6, pence });
    } else {
      out.push({ box: 7, pence });
    }
  }

  if (retailTakings && context.retail && retailGross !== 0) {
    // GST-3: the output GST of the retail scheme is a fixed part of the takings (5/105).
    const outputGst = roundedShare(retailGross, context.retail.numerator, context.retail.denominator);
    context.taxableSalesPence += retailGross - outputGst;
    out.push({ box: 1, pence: retailGross - outputGst }, { box: 6, pence: outputGst });
  }
  return out.filter((component) => component.pence !== 0);
}

/** The gross of an invoice entry: what it puts on the debtors or creditors control. */
function grossOf(entry: JournalEntry): number {
  const control = entry.lines.filter((line) => line.account === CONTROL.tradeDebtors || line.account === CONTROL.tradeCreditors);
  return Math.abs(sum(control.map((line) => line.debitPence - line.creditPence)));
}

type Payment = Pick<Allocation, "amountPence" | "date">;
const amountOf = (payment: Payment) => Math.abs(payment.amountPence);

/**
 * The payments said when a purchase was approved, by its document: from an account of the business or from the owner's
 * pocket. They have entries of their own against the supplier; a bank line matched later is an allocation instead.
 */
function paymentsSaid(entries: readonly JournalEntry[]): Map<string, Payment[]> {
  const said = new Map<string, Payment[]>();
  for (const entry of liveEntries(entries)) {
    if (!entry.documentId || !(entry.sourceKind === "movement" || (entry.sourceKind === "purchase_invoice" && entry.sourceId.endsWith(":paid_privately")))) continue;
    const amountPence = sum(entry.lines.filter((line) => line.account === CONTROL.tradeCreditors).map((line) => line.debitPence - line.creditPence));
    if (amountPence !== 0) said.set(entry.documentId, [...(said.get(entry.documentId) ?? []), { amountPence, date: entry.date }]);
  }
  return said;
}

/** Cumulative paid up to and including `date`, never above the gross. */
function paidThrough(allocations: Payment[], date: string, gross: number): number {
  return Math.min(gross, sum(allocations.filter((allocation) => allocation.date <= date).map(amountOf)));
}

/** What the credit notes of each sale take off its debt, by the sale, and which notes those are. A voided one adds what it took. */
async function creditsOfSales(businessId: BusinessId, entries: readonly JournalEntry[], overrides: Partial<GstDependencies>): Promise<{ notes: ReadonlySet<string>; bySale: ReadonlyMap<string, Payment[]> }> {
  const credits = entries.filter((entry) => entry.sourceKind === "sales_credit_note");
  const bySale = new Map<string, Payment[]>();
  const notes = new Set<string>();
  if (credits.length === 0) return { notes, bySale };
  const { sales } = await resolveGstDependencies(overrides, ["sales"]);
  const saleOf = new Map((await sales.listInvoices(businessId)).map((invoice) => [invoice.id, invoice.creditForId]));
  for (const entry of credits) {
    const sale = saleOf.get(entry.sourceId);
    if (!sale) continue;
    const amountPence = sum(entry.lines.filter((line) => line.account === CONTROL.tradeDebtors).map((line) => line.creditPence - line.debitPence));
    notes.add(entry.sourceId);
    bySale.set(sale, [...(bySale.get(sale) ?? []), { amountPence, date: entry.date }]);
  }
  return { notes, bySale };
}

export async function scanGst(
  businessId: BusinessId,
  period: { from: string; to: string },
  overrides: Partial<GstDependencies> = {},
): Promise<ScanResult> {
  const { ledger, profiles, allocations } = await resolveGstDependencies(overrides, ["ledger", "profiles", "allocations"]);
  const closing = await profiles.profileAt(businessId, period.to);
  const scheme = closing.gst.scheme;
  const context: Context = {
    period,
    customsApproved: closing.gst.customsApproved,
    scheme,
    retail: scheme === "retail" ? await rateRuleAt("gst.retail_scheme_fraction", period.to) : null,
    warnings: new Set(),
    exemptSalesPence: 0,
    taxableSalesPence: 0,
  };
  const boxes: number[] = [0, 0, 0, 0, 0, 0, 0, 0];
  const lines: Record<GstBox, string[]> = { 1: [], 2: [], 3: [], 4: [], 5: [], 6: [], 7: [], 8: [] };
  const add = (box: number, pence: number, entryId: string) => {
    if (pence === 0) return;
    boxes[box - 1] += pence;
    if (!lines[box as GstBox].includes(entryId)) lines[box as GstBox].push(entryId);
  };

  // Everything up to the end of the period: the cash scheme and the six-month rule read older entries.
  const entries = await ledger.listEntries(businessId, { to: period.to });
  const registered = new Map<string, boolean>();
  const registeredAt = async (date: string) => {
    if (!registered.has(date)) registered.set(date, (await profiles.profileAt(businessId, date)).gst.registered);
    return registered.get(date)!; // GST-11: no GST before the effective date
  };
  const allocationCache = new Map<string, Allocation[]>();
  const allocationsFor = async (source: string, itemId: string) => {
    const key = `${source}:${itemId}`;
    if (!allocationCache.has(key)) allocationCache.set(key, await allocations.forItem(businessId, source, itemId));
    return allocationCache.get(key)!;
  };

  const said = paymentsSaid(entries);
  const credits = scheme === "cash" ? await creditsOfSales(businessId, entries, overrides) : null;

  for (const entry of entries) {
    if (!(await registeredAt(entry.date))) continue;
    const cashBasis = scheme === "cash" && SETTLED_LATER.has(entry.sourceKind) && grossOf(entry) > 0;
    if (!cashBasis && (entry.date < period.from || entry.date > period.to)) continue;
    const components = componentsOf(entry, context);
    if (components.length === 0) continue;
    if (credits?.notes.has(entry.sourceId)) continue; // it counts through its sale
    if (!cashBasis) {
      for (const component of components) add(component.box, component.pence, entry.id);
      continue;
    }
    // Cash accounting: the entry counts in the periods its payments fall in, share by share, and never for more than its credit
    // notes leave of it: what is credited before it is collected was never due, and what is credited after goes back that day.
    const gross = grossOf(entry);
    const paid: Payment[] = [...(await allocationsFor(entry.sourceKind, entry.sourceId)), ...(entry.sourceKind === "purchase_invoice" ? said.get(entry.documentId ?? "") ?? [] : [])];
    const credited = credits?.bySale.get(entry.sourceId) ?? [];
    const settledBy = (date: string) => Math.min(paidThrough(paid, date, gross), gross - sum(credited.filter((credit) => credit.date <= date).map((credit) => credit.amountPence)));
    const through = settledBy(period.to);
    const before = settledBy(addDays(period.from, -1));
    for (const component of components) {
      add(component.box, roundedShare(component.pence, through, gross) - roundedShare(component.pence, before, gross), entry.id);
    }
  }

  let unpaidReversalPence = 0;
  if (scheme === "invoice" || scheme === "annual") {
    const givenBack = (box: number, pence: number, entryId: string) => { unpaidReversalPence -= pence; add(box, pence, entryId); };
    await applyInputGstReversals(entries, { period, add: givenBack, registeredAt, allocationsFor, said });
  }

  boxes[2] = boxes[0] - boxes[1];
  boxes[7] = boxes[5] - boxes[6];
  const warnings = [...context.warnings, ...(await boxWarnings(boxes as GstBoxes, period.to))];
  return {
    boxes: boxes as GstBoxes,
    lines,
    warnings,
    unpaidReversalPence,
    exemptSalesPence: context.exemptSalesPence,
    totalSalesPence: context.taxableSalesPence + context.exemptSalesPence,
  };
}

/** GST-9: input GST on an invoice still unpaid after the rule's months comes off box 7, and goes back on as it is paid. */
async function applyInputGstReversals(
  entries: JournalEntry[],
  helpers: {
    period: { from: string; to: string };
    add: (box: number, pence: number, entryId: string) => void;
    registeredAt: (date: string) => Promise<boolean>;
    allocationsFor: (source: string, itemId: string) => Promise<Allocation[]>;
    said: ReadonlyMap<string, Payment[]>;
  },
): Promise<void> {
  const { period, add, said } = helpers;
  for (const entry of liveEntries(entries)) {
    if (entry.sourceKind !== "purchase_invoice") continue;
    if (!(await helpers.registeredAt(entry.date))) continue;
    const gross = sum(entry.lines.filter((line) => line.account === CONTROL.tradeCreditors).map((line) => line.creditPence - line.debitPence));
    const gst = sum(entry.lines.filter((line) => line.account === CONTROL.gst && line.gstTreatment !== "import_goods").map((line) => lineValue(line, "purchase")));
    if (gross <= 0 || gst <= 0) continue;
    const months = Number((await ruleAt("gst.input_reversal_months", entry.date)).value);
    const cutoff = addMonths(entry.date, months);
    const paid: Payment[] = [...(await helpers.allocationsFor("purchase_invoice", entry.sourceId)), ...(said.get(entry.documentId ?? "") ?? [])];
    const unpaidAtCutoff = gross - paidThrough(paid, cutoff, gross);
    if (unpaidAtCutoff <= 0) continue;
    if (cutoff >= period.from && cutoff <= period.to) add(7, -roundedShare(gst, unpaidAtCutoff, gross), entry.id);
    // Claimed again as the unpaid part is paid, by the share of the payments after the cutoff.
    const late = paid.filter((allocation) => allocation.date > cutoff);
    const lateThrough = (date: string) => Math.min(unpaidAtCutoff, sum(late.filter((allocation) => allocation.date <= date).map(amountOf)));
    add(7, roundedShare(gst, lateThrough(period.to), gross) - roundedShare(gst, lateThrough(addDays(period.from, -1)), gross), entry.id);
  }
}

function percentText(rate: { numerator: number; denominator: number }): string {
  return `${Number(((rate.numerator * 100) / rate.denominator).toFixed(2))}%`;
}

/** The two warnings the online form gives (GST-5): box 6 against box 3 and box 7 against boxes 4 and 5, at the standard rate. */
async function boxWarnings(boxes: GstBoxes, date: string): Promise<string[]> {
  const rate = await rateRuleAt("gst.standard_rate", date);
  const warnings: string[] = [];
  if (boxes[5] * rate.denominator > boxes[2] * rate.numerator) {
    warnings.push(`Box 6 is more than ${percentText(rate)} of box 3. Check the treatment of each sale before you file.`);
  }
  if (boxes[6] * rate.denominator > (boxes[3] + boxes[4]) * rate.numerator) {
    warnings.push(`Box 7 is more than ${percentText(rate)} of boxes 4 and 5. Check the GST you are reclaiming before you file.`);
  }
  return warnings;
}

/** The eight boxes of one GST period, from the ledger (GST-4). Warnings are plain sentences for the owner. */
export async function computeGstReturn(
  businessId: BusinessId,
  period: { from: string; to: string },
  overrides: Partial<GstDependencies> = {},
): Promise<GstReturn> {
  const { boxes, lines, warnings } = await scanGst(businessId, period, overrides);
  return { boxes, lines, warnings };
}

/** Whether a return is paid or refunded, from box 8. */
export function settlementOf(boxes: GstBoxes): { kind: "payable" | "refundable" | "nil"; amountPence: number } {
  const box8 = boxes[7];
  return { kind: box8 > 0 ? "payable" : box8 < 0 ? "refundable" : "nil", amountPence: Math.abs(box8) };
}
