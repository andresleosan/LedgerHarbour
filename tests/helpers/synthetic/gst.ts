import type { LedgerStore, JournalLineInput, SourceKind } from "../../../src/modules/ledger/contract";
import { CONTROL, SYSTEM } from "../../../src/modules/ledger/standard-chart";
import { defaultProfile, type GstScheme, type ProfileAt, type ProfileReader } from "../../../src/modules/profile/contract";
import type { Allocation, AllocationReader } from "../../../src/modules/registry/contract";
import type { BusinessId } from "../../../src/modules/tenancy/types";
import type { GstTreatment } from "../../../src/modules/gst/contract";

export const BUSINESS = "synthetic-gst-business" as BusinessId;

/** A profile reader for a GST-registered business: registered from `from` (default always), with the given scheme. */
export function gstProfiles(options: { from?: string; scheme?: GstScheme; frequency?: "quarterly" | "monthly"; customsApproved?: boolean } = {}): ProfileReader {
  return {
    profileAt: async (_businessId, date): Promise<ProfileAt> => {
      const base = defaultProfile();
      return { ...base, gst: { registered: date >= (options.from ?? "2000-01-01"), scheme: options.scheme ?? "invoice", frequency: options.frequency ?? "quarterly", customsApproved: options.customsApproved ?? false } };
    },
  };
}

export function fakeAllocations(rows: Array<Pick<Allocation, "source" | "itemId" | "amountPence" | "date">> = []): AllocationReader & { rows: typeof rows } {
  return {
    rows,
    forItem: async (_businessId, source, itemId) => rows.filter((row) => row.source === source && row.itemId === itemId).map((row, index) => ({ id: `a${index}`, movementId: `m${index}`, account: "bank:b", ...row })),
    forMovement: async () => [],
  };
}

type Side = "sale" | "purchase";
const net = (account: string, side: Side, treatment: GstTreatment, pence: number): JournalLineInput =>
  side === "sale"
    ? { account, debitPence: pence < 0 ? -pence : 0, creditPence: pence > 0 ? pence : 0, gstTreatment: treatment, gstSide: side }
    : { account, debitPence: pence > 0 ? pence : 0, creditPence: pence < 0 ? -pence : 0, gstTreatment: treatment, gstSide: side };
const gstLine = (side: Side, pence: number, treatment?: GstTreatment): JournalLineInput =>
  side === "sale"
    ? { account: CONTROL.gst, debitPence: pence < 0 ? -pence : 0, creditPence: pence > 0 ? pence : 0, gstSide: side, gstTreatment: treatment }
    : { account: CONTROL.gst, debitPence: pence > 0 ? pence : 0, creditPence: pence < 0 ? -pence : 0, gstSide: side, gstTreatment: treatment };
const control = (account: string, debit: number, credit: number): JournalLineInput => ({ account, debitPence: debit, creditPence: credit });

export interface Posting {
  sourceKind: SourceKind;
  sourceId: string;
  date: string;
  narrative: string;
  lines: JournalLineInput[];
}

/** A sale to a customer on credit: debtors for the gross, income for the net and the GST on the control account. */
export function saleInvoice(sourceId: string, date: string, treatment: GstTreatment, netPence: number, gstPence = 0): Posting {
  return {
    sourceKind: "sales_invoice", sourceId, date, narrative: `Sale ${sourceId}`,
    lines: [control(CONTROL.tradeDebtors, netPence + gstPence, 0), net(SYSTEM.sales, "sale", treatment, netPence), ...(gstPence ? [gstLine("sale", gstPence, treatment)] : [])],
  };
}

/** A credit note: the mirror of the sale. */
export function saleCreditNote(sourceId: string, date: string, treatment: GstTreatment, netPence: number, gstPence = 0): Posting {
  return {
    sourceKind: "sales_credit_note", sourceId, date, narrative: `Credit note ${sourceId}`,
    lines: [control(CONTROL.tradeDebtors, 0, netPence + gstPence), net(SYSTEM.sales, "sale", treatment, -netPence), ...(gstPence ? [gstLine("sale", -gstPence, treatment)] : [])],
  };
}

/** A purchase on credit from a Jersey supplier (or an import, with the Customs GST on the control account). */
export function purchaseInvoice(sourceId: string, date: string, treatment: GstTreatment, netPence: number, gstPence = 0, account = "expense.motor"): Posting {
  return {
    sourceKind: "purchase_invoice", sourceId, date, narrative: `Purchase ${sourceId}`,
    lines: [net(account, "purchase", treatment, netPence), ...(gstPence ? [gstLine("purchase", gstPence, treatment)] : []), control(CONTROL.tradeCreditors, 0, netPence + gstPence)],
  };
}

/** Wages paid from the bank: out of scope of GST. */
export function wages(sourceId: string, date: string, pence: number): Posting {
  return { sourceKind: "movement", sourceId, date, narrative: "Wages", lines: [net(SYSTEM.wages, "purchase", "outside_scope", pence), control("bank:main", 0, pence)] };
}

/** Takings by card for a retail business: gross to clearing, income and GST as the sales module posts them. */
export function takings(sourceId: string, date: string, netPence: number, gstPence: number): Posting {
  return {
    sourceKind: "takings", sourceId, date, narrative: `Takings ${sourceId}`,
    lines: [control(CONTROL.cardClearing, netPence + gstPence, 0), net(SYSTEM.sales, "sale", "standard", netPence), ...(gstPence ? [gstLine("sale", gstPence, "standard")] : [])],
  };
}

export async function postAll(ledger: LedgerStore, postings: Posting[]): Promise<void> {
  for (const posting of postings) await ledger.post({ businessId: BUSINESS, ...posting });
}

/** The worked quarter of the plan (Task 6): boxes 1 to 8 are 1200000, 200000, 1000000, 400000, 80000, 50000, 19000, 31000. */
export function workedQuarter(): Posting[] {
  return [
    saleInvoice("s1", "2026-07-10", "standard", 1_000_000, 50_000),
    saleInvoice("s2", "2026-07-20", "zero_rated", 200_000),
    saleInvoice("s3", "2026-08-02", "exempt", 50_000),
    purchaseInvoice("p1", "2026-08-10", "standard", 300_000, 15_000),
    purchaseInvoice("p2", "2026-08-15", "unregistered_supplier", 100_000),
    wages("w1", "2026-09-05", 300_000),
    {
      sourceKind: "movement", sourceId: "imp1", date: "2026-09-12", narrative: "Imports",
      lines: [net(SYSTEM.purchases, "purchase", "import_goods", 80_000), gstLine("purchase", 4_000, "import_goods"), control("bank:main", 0, 84_000)],
    },
  ];
}
