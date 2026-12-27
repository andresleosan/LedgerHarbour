/**
 * What an approved purchase leaves in the books, next to its bank lines and its GST. Each case was once wrong with nobody told.
 * `PURCHASE_BOOKS_MODE=postgres` runs the file on PGlite.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
vi.mock("../../src/modules/auth/session", async (original) => ({ ...(await original<object>()), getCurrentIdentity: async () => ((globalThis as { __acceptance?: { identity?: unknown } }).__acceptance?.identity ?? null) }));
vi.mock("../../src/modules/persistence/repository-factory", async (original) => {
  const actual = await original<typeof import("../../src/modules/persistence/repository-factory")>();
  return { ...actual, getPersistenceContext: () => (globalThis as { __acceptance?: { persistence?: ReturnType<typeof actual.getPersistenceContext> } }).__acceptance?.persistence ?? actual.getPersistenceContext() };
});
import { createLedgerCloseChecks } from "../../src/modules/ledger/close-checks";
import { ledgerDepsFrom } from "../../src/modules/ledger/ledger-deps";
import { approve, books, buy, claimed, closeLab, fromBank, match, openLab, paper, readerDelivers, statement, waiting, type Lab } from "./purchase-flows";
import { enterPurchase, issueCredit, issueSale, openItems } from "./s2-flows";

let l: Lab;
vi.setConfig({ testTimeout: 60_000 });
afterEach(async () => { vi.restoreAllMocks(); await closeLab(l); });

const owed = async () => (await openItems(l.w)).map((item) => item.outstandingPence);
/** A payment of £100 somebody typed, filed under Phone. */
const typed = (over: Record<string, unknown> = {}) => l.w.ok<{ id: string }>("POST", `${l.w.base}/movements`, { accountId: l.books.bankAccountId, date: "2026-03-20", narrative: "Typed payment", headingId: l.books.headings["Phone"], amount: "-100.00", ...over });
const pay = (invoiceId: string, payment: Record<string, unknown>) => l.w.call<{ error?: { code?: string }; lines?: Array<{ id: string }>; paymentStatus?: string }>("PATCH", `/api/invoices/${invoiceId}/payment`, payment);

describe("an invoice paid in parts", () => {
  it("owes what is left after each payment, and no line may pay more than that", async () => {
    l = await openLab("S1");
    const bill = await buy(l, paper("HALF", "2026-03-20", 100_000), { status: "unpaid" }, 0);
    const lines = await statement(l, [
      { date: "2026-03-25", narrative: "FIRST PART", amountPence: -60_000 },
      { date: "2026-04-02", narrative: "TOO MUCH", amountPence: -160_000 },
      { date: "2026-04-10", narrative: "THE REST", amountPence: -40_000 },
    ]);
    expect((await match(l, lines["FIRST PART"], bill.invoiceId, 60_000)).status).toBe(200);
    expect(await owed()).toEqual([-40_000]);
    const { unpaid } = await l.w.ok<{ unpaid: { creditors: { totalPence: number; ties: boolean } } }>("GET", `${l.w.base}/year-end/${l.books.yearId}`);
    expect(unpaid.creditors).toMatchObject({ totalPence: 40_000, ties: true });

    expect((await match(l, lines["TOO MUCH"], bill.invoiceId, 160_000)).status).toBe(409);
    expect((await match(l, lines["THE REST"], bill.invoiceId, 40_000)).status).toBe(200);
    expect(await owed()).toEqual([]);
    expect(await books(l)).toEqual({ bank: -260_000, "cos.purchases": 100_000, suspense: 160_000 });
  });
});

describe("the GST a paper prints", () => {
  const quarter = () => claimed(l, "2026-07-01", "2026-09-30");
  let day = 0;
  // A day each: the same total on the same day would be the same paper twice.
  const read = (invoiceNumber: string, taxAmount: string | null, total = "210.00") => ({ supplier: "Known Supplier", invoiceNumber, invoiceDate: `2026-09-${String(day += 1).padStart(2, "0")}`, subtotal: null, taxAmount, total });

  it("is all the reader claims by itself, whatever the supplier's last invoice carried", async () => {
    l = await openLab("S2");
    await buy(l, paper("KNOWN", "2026-08-01", 21_000, { supplier: "Known Supplier" }), { status: "unpaid" }, 1_000);
    expect(await quarter()).toBe(1_000);

    // None, said or not, is nothing to claim and nothing to ask.
    for (const [number, tax] of [["NIL", "0.00"], ["SILENT", null]] as const) expect((await readerDelivers(l, read(number, tax))).invoice).toMatchObject({ reviewState: "approved", approvedBy: "reader" });
    // VAT of the United Kingdom, in the total or line by line, is not Jersey's to give back.
    expect((await readerDelivers(l, read("UK", "40.00", "240.00"))).invoice.reviewState).toBe("approved");
    expect((await readerDelivers(l, { ...read("UK-LINES", "20.00", "120.00") }, [{ net: "60.00", gst: "12.00" }, { net: "40.00", gst: "8.00" }])).invoice.reviewState).toBe("approved");
    expect(await quarter()).toBe(1_000);
    // Part of it without GST: what is printed, not 5/105 of everything.
    expect((await readerDelivers(l, read("MIXED", "2.00"))).invoice.reviewState).toBe("approved");
    expect(await quarter()).toBe(1_200);
    // Neither: a tax over Jersey's rate that adds up to the total is another country's, and one that nothing proves waits for a person.
    expect((await readerDelivers(l, { ...read("ABROAD", "36.00"), subtotal: "174.00" })).invoice.reviewState).toBe("approved");
    expect(await quarter()).toBe(1_200);
    expect((await readerDelivers(l, read("ODD", "20.00"))).invoice.reviewState).toBe("needs_review");
  });

  it("is what a person's approval claims, shared between the categories; one that nothing proves is refused until it is corrected", async () => {
    l = await openLab("S2");
    const mixed = await buy(l, paper("MIXED", "2026-08-01", 21_000), { status: "unpaid" }, 200);
    expect(mixed.status).toBe(200);
    expect(await quarter()).toBe(200);
    const split = { ...paper("SPLIT", "2026-08-02", 0), codings: [{ heading: "Phone", grossPence: 14_000, treatment: "standard" as const }, { heading: "Stock bought", grossPence: 7_000, treatment: "standard" as const }] };
    expect((await buy(l, split, { status: "unpaid" }, 300)).status).toBe(200);
    expect(await books(l)).toMatchObject({ gst_control: 500, "expense.office": 13_800, "cos.purchases": 27_700 });
    expect((await buy(l, paper("UK", "2026-08-03", 24_000), { status: "unpaid" }, 4_000)).status).toBe(200);

    const odd = await enterPurchase(l.w, l.books, paper("ODD", "2026-08-04", 21_000), 1_000);
    const correct = (taxAmount: string) => l.w.ok("PATCH", `/api/invoices/${odd.invoiceId}/review`, { taxAmount });
    await correct("100.00");
    expect(await approve(l, odd.invoiceId, { status: "unpaid" })).toMatchObject({ status: 409, body: { error: { code: "GST_NOT_ON_PAPER" } } });
    await correct("8.00");
    expect((await approve(l, odd.invoiceId, { status: "unpaid" })).status).toBe(200);
    expect(await quarter()).toBe(1_300);
  });
});

describe("GST on a purchase still unpaid after six months", () => {
  it("is given back only for the ones nobody paid: not those paid from the bank or by the owner when they were approved", async () => {
    l = await openLab("S2", "2027-06-20T10:00:00Z");
    const from = "2027-01-01"; const to = "2027-03-31";
    expect((await buy(l, paper("BANK", "2026-07-15", 21_000), fromBank(l, "2026-07-20", "210.00"), 1_000)).status).toBe(200);
    expect((await buy(l, paper("OWNER", "2026-07-16", 10_500), { status: "paid_privately" }, 500)).status).toBe(200);
    expect(await claimed(l, from, to)).toBe(0);
    const unpaid = await buy(l, paper("OWED", "2026-07-17", 4_200), { status: "unpaid" }, 200);
    expect(await claimed(l, from, to)).toBe(-200);
    // Paid late, but before that quarter ends: given back and claimed again in it.
    await l.w.ok("PATCH", `${l.w.base}/financial-years/${l.books.yearId}`, { status: "closed" });
    await l.w.ok("POST", `${l.w.base}/financial-years`, { startDate: "2027-01-01", endDate: "2027-12-31" });
    await l.w.ok("PATCH", `/api/invoices/${unpaid.invoiceId}/payment`, fromBank(l, "2027-02-10", "42.00"));
    expect(await claimed(l, from, to)).toBe(0);
  });
});

describe("voiding an invoice a bank line paid", () => {
  const voided = (invoiceId: string) => l.w.call<{ error?: { code?: string } }>("POST", `/api/invoices/${invoiceId}/void`, {});

  it("sends the line back to review for what it paid of it, and only that", async () => {
    l = await openLab("S1");
    const one = await buy(l, paper("ONE", "2026-03-20", 10_000), { status: "unpaid" }, 0);
    const two = await buy(l, paper("TWO", "2026-03-21", 5_000), { status: "unpaid" }, 0);
    const lines = await statement(l, [{ date: "2026-03-25", narrative: "PAYS ONE", amountPence: -10_000 }, { date: "2026-03-26", narrative: "PAYS TWO", amountPence: -5_000 }]);
    await match(l, lines["PAYS ONE"], one.invoiceId, 10_000);
    await match(l, lines["PAYS TWO"], two.invoiceId, 5_000);
    expect(await waiting(l)).toEqual([]);

    expect((await voided(one.invoiceId)).status).toBe(200);
    expect(await waiting(l)).toEqual([lines["PAYS ONE"]]);
    expect(await books(l)).toEqual({ bank: -15_000, suspense: 10_000, "cos.purchases": 5_000 });
    expect((await voided(one.invoiceId)).status).toBe(200);
    expect(await l.w.domainEventFailures()).toBe(0);
  });

  it("is refused, with nothing changed, while the line is in a closed month", async () => {
    l = await openLab("S1");
    const bill = await buy(l, paper("LATE", "2026-03-20", 10_000), { status: "unpaid" }, 0);
    const lines = await statement(l, [{ date: "2026-04-05", narrative: "PAYS IT", amountPence: -10_000 }]);
    await match(l, lines["PAYS IT"], bill.invoiceId, 10_000);
    await l.w.ok("POST", `${l.w.base}/ledger/locks`, { from: "2026-04-01", to: "2026-04-30", kind: "month", reason: "closed" });
    const before = await books(l);
    expect(await voided(bill.invoiceId)).toMatchObject({ status: 409, body: { error: { code: "PERIOD_LOCKED" } } });
    expect(await books(l)).toEqual(before);
    expect(await waiting(l)).toEqual([]);
  });
});

describe("a payment said with its invoice, whose bank line came since", () => {
  it.each([["corrected and approved again"], ["its payment saved again on the bank's day"]])("answers that line and not the next month's: %s", async (how) => {
    l = await openLab("S1");
    const { invoiceId } = await buy(l, paper("RENT", "2026-03-30", 50_000, { heading: "Premises" }), fromBank(l, "2026-03-30", "500.00"), 0);
    await statement(l, [{ date: "2026-03-31", narrative: "RENT MARCH", amountPence: -50_000 }]);
    expect(await books(l)).toEqual({ bank: -50_000, "expense.premises": 50_000 });
    if (how.startsWith("corrected")) {
      const { body: { updatedAt } } = await l.w.call<{ updatedAt: string }>("GET", `/api/invoices/${invoiceId}`);
      await l.w.ok("POST", `/api/invoices/${invoiceId}/correct`, { seen: updatedAt });
      expect((await approve(l, invoiceId, fromBank(l, "2026-03-30", "500.00"))).status).toBe(200);
    } else expect((await pay(invoiceId, fromBank(l, "2026-03-31", "500.00"))).status).toBe(200);
    const lines = await statement(l, [{ date: "2026-04-03", narrative: "RENT APRIL", amountPence: -50_000 }]);
    expect(await books(l)).toEqual({ bank: -100_000, "expense.premises": 50_000, suspense: 50_000 });
    expect(await waiting(l)).toEqual([lines["RENT APRIL"]]);
  });
});

describe("saving again the payment an invoice already has", () => {
  it("does not take another supplier's equal line for it", async () => {
    l = await openLab("S1");
    const { invoiceId } = await buy(l, paper("MINE", "2026-03-20", 10_000), fromBank(l, "2026-03-20", "100.00"), 0);
    const lines = await statement(l, [{ date: "2026-03-21", narrative: "MINE LTD", amountPence: -10_000 }, { date: "2026-03-23", narrative: "SUPPLIER MINE AND OTHERS", amountPence: -10_000 }]);
    expect(await waiting(l)).toEqual([lines["SUPPLIER MINE AND OTHERS"]]);
    for (const paidOn of ["2026-03-20", "2026-03-21"]) {
      expect((await pay(invoiceId, fromBank(l, paidOn, "100.00"))).status).toBe(200);
      expect(await books(l)).toEqual({ bank: -20_000, "cos.purchases": 10_000, suspense: 10_000 });
      expect(await waiting(l)).toEqual([lines["SUPPLIER MINE AND OTHERS"]]);
    }
  });
});

describe("reviewing again a voided invoice that several bank lines paid", () => {
  it("proposes it as not paid: no payment is written beside the bank's own", async () => {
    l = await openLab("S1");
    const { invoiceId } = await buy(l, paper("TWO", "2026-03-20", 10_000), { status: "unpaid" }, 0);
    const lines = await statement(l, [{ date: "2026-03-25", narrative: "PART ONE", amountPence: -6_000 }, { date: "2026-03-28", narrative: "PART TWO", amountPence: -4_000 }]);
    await match(l, lines["PART ONE"], invoiceId, 6_000);
    await match(l, lines["PART TWO"], invoiceId, 4_000);
    await l.w.ok("POST", `/api/invoices/${invoiceId}/void`, {});
    const { body: { updatedAt } } = await l.w.call<{ updatedAt: string }>("GET", `/api/invoices/${invoiceId}`);
    const { correctedFrom } = await l.w.ok<{ correctedFrom: unknown }>("POST", `/api/invoices/${invoiceId}/correct`, { seen: updatedAt });
    expect(correctedFrom).toEqual({ paymentStatus: "unpaid", paidAccountId: null, paidOn: null, amountDebited: null });
    expect((await approve(l, invoiceId, { status: "unpaid" })).status).toBe(200);
    expect(await books(l)).toEqual({ bank: -10_000, "cos.purchases": 10_000, trade_creditors: -10_000, suspense: 10_000 });
  });
});

describe("saying how an invoice was paid when a bank line paid it", () => {
  const review = async (invoiceId: string) => (await l.w.ok<{ payment: { status: string; bankLinesPence: number } }>("GET", `/api/invoices/${invoiceId}/review`)).payment;

  it.each([["all of it", 10_000], ["a part", 6_000]])("is refused for %s, and «not paid» sends the line back to review", async (_, pence) => {
    l = await openLab("S1");
    const bill = await buy(l, paper("BILL", "2026-03-20", 10_000), { status: "unpaid" }, 0);
    const lines = await statement(l, [{ date: "2026-03-25", narrative: "THE BANK", amountPence: -pence }]);
    await match(l, lines["THE BANK"], bill.invoiceId, pence);
    const before = await books(l);
    expect(await review(bill.invoiceId)).toMatchObject({ status: pence === 10_000 ? "paid" : "unpaid", bankLinesPence: pence, typedPence: 0 });

    for (const payment of [fromBank(l, "2026-03-25", "100.00"), { status: "paid_privately" }]) expect(await pay(bill.invoiceId, payment)).toMatchObject({ status: 409, body: { error: { code: "PAID_BY_BANK_LINE" } } });
    expect(await books(l)).toEqual(before);

    expect((await pay(bill.invoiceId, { status: "unpaid" })).status).toBe(200);
    expect(await review(bill.invoiceId)).toMatchObject({ status: "unpaid", bankLinesPence: 0 });
    expect(await waiting(l)).toEqual([lines["THE BANK"]]);
    expect(await owed()).toEqual([-10_000]);
    expect(await books(l)).toEqual({ bank: -pence, suspense: pence, trade_creditors: -10_000, "cos.purchases": 10_000 });
    expect((await pay(bill.invoiceId, { status: "paid_privately" })).status).toBe(200);
  });
});

describe("letting go of a bank line that has a category", () => {
  const file = (id: string) => l.w.ok("POST", `${l.w.base}/review/${id}`, { choice: { kind: "category", headingId: l.books.headings["Phone"] }, keepRule: false });
  /** «Soltar la línea y corregir», and approved again with the payment it proposes. */
  const corrected = async (invoiceId: string) => {
    const { body: { updatedAt } } = await l.w.call<{ updatedAt: string }>("GET", `/api/invoices/${invoiceId}`);
    const back = await l.w.ok<{ correctedFrom: { paymentStatus: string } }>("POST", `/api/invoices/${invoiceId}/correct`, { seen: updatedAt, releaseBank: true });
    expect(back.correctedFrom.paymentStatus).toBe("unpaid");
    return approve(l, invoiceId, { status: "unpaid" });
  };

  it("leaves all of it waiting when the category was only for the rest", async () => {
    l = await openLab("S1");
    const { invoiceId } = await buy(l, paper("PART", "2026-08-20", 10_000), { status: "unpaid" }, 0);
    const lines = await statement(l, [{ date: "2026-08-25", narrative: "CARD SHOP", amountPence: -15_000 }]);
    await match(l, lines["CARD SHOP"], invoiceId, 10_000);
    await file(lines["CARD SHOP"]);
    expect(await books(l)).toEqual({ bank: -15_000, "cos.purchases": 10_000, "expense.office": 5_000 });
    expect((await corrected(invoiceId)).status).toBe(200);
    expect(await books(l)).toEqual({ bank: -15_000, "cos.purchases": 10_000, trade_creditors: -10_000, suspense: 15_000 });
    expect(await waiting(l)).toEqual([lines["CARD SHOP"]]);
  });

  it("leaves them all waiting when several paid it, so that no cost is there twice", async () => {
    l = await openLab("S1");
    const { invoiceId } = await buy(l, paper("TWO", "2026-03-20", 10_000), { status: "unpaid" }, 0);
    const lines = await statement(l, [{ date: "2026-03-25", narrative: "PART ONE", amountPence: -6_000 }, { date: "2026-03-28", narrative: "PART TWO", amountPence: -4_000 }]);
    for (const [name, pence] of [["PART ONE", 6_000], ["PART TWO", 4_000]] as const) { await file(lines[name]); await match(l, lines[name], invoiceId, pence); }
    expect(await books(l)).toEqual({ bank: -10_000, "cos.purchases": 10_000 });
    expect((await corrected(invoiceId)).status).toBe(200);
    expect(await books(l)).toEqual({ bank: -10_000, "cos.purchases": 10_000, trade_creditors: -10_000, suspense: 10_000 });
    expect((await waiting(l)).sort()).toEqual(Object.values(lines).sort());
  });
});

describe("a payment somebody typed", () => {
  it("is still found when its invoice comes, after the statement brought its own line", async () => {
    l = await openLab("S1");
    const { id } = await typed();
    await statement(l, [{ date: "2026-03-21", narrative: "SUPPLIER LATE", amountPence: -10_000 }]);
    const { invoiceId } = await enterPurchase(l.w, l.books, paper("LATE", "2026-03-20", 10_000), 0);
    for (const payment of [fromBank(l, "2026-03-20", "100.00"), { status: "unpaid" }]) {
      const asked = await approve(l, invoiceId, payment);
      expect([asked.status, asked.body.error?.code]).toEqual([409, "PAYMENT_LINE_CHOICE"]);
    }
    expect((await approve(l, invoiceId, { status: "unpaid", bankLine: id })).status).toBe(200);
    expect(await books(l)).toEqual({ bank: -10_000, "cos.purchases": 10_000 });
  });

  it("keeps its amount while it pays an invoice, and says so; anything else of it can change", async () => {
    l = await openLab("S1");
    const { id } = await typed({ narrative: "Quay Repairs" });
    await buy(l, paper("FIX", "2026-03-20", 10_000, { supplier: "Quay Repairs", heading: "Phone" }), fromBank(l, "2026-03-20", "100.00"), 0);
    const change = (changes: object) => l.w.call<{ error?: { code?: string } }>("PATCH", `${l.w.base}/movements/${id}`, changes);
    expect(await change({ amount: "-90.00" })).toMatchObject({ status: 409, body: { error: { code: "MOVEMENT_PAYS" } } });
    expect((await change({ amount: "-100.00", narrative: "Quay Repairs, till", date: "2026-03-21" })).status).toBe(200);
    expect(await books(l)).toEqual({ bank: -10_000, "expense.office": 10_000 });
    expect(await owed()).toEqual([]);
  });

  it.each(["bankAccountId", "cashAccountId"] as const)("is asked about when it is taken off its invoice, where it would count again on its own (%s)", async (account) => {
    l = await openLab("S1");
    const accountId = l.books[account];
    const { id } = await typed({ accountId, narrative: "Quay Repairs" });
    const { invoiceId } = await buy(l, paper("FIX", "2026-03-20", 10_000, { supplier: "Quay Repairs" }), { ...fromBank(l, "2026-03-20", "100.00"), accountId }, 0);
    const joined = await books(l);
    expect(joined).toMatchObject({ "cos.purchases": 10_000 });
    // The screen says beforehand that this one stays in Movements, instead of promising a line to review.
    expect((await l.w.ok<{ payment: object }>("GET", `/api/invoices/${invoiceId}/review`)).payment).toMatchObject({ bankLinesPence: 10_000, typedPence: 10_000 });
    const asked = await pay(invoiceId, { status: "unpaid" });
    expect([asked.status, asked.body.error?.code, asked.body.lines?.map((line) => line.id)]).toEqual([409, "PAYMENT_LINE_CHOICE", [id]]);
    expect((await pay(invoiceId, { status: "unpaid", bankLine: id })).body.paymentStatus).toBe("paid");
    expect(await books(l)).toEqual(joined);
    // Two costs, because the owner says that they are: the one typed, and the invoice still owed.
    expect((await pay(invoiceId, { status: "unpaid", bankLine: "none" })).body.paymentStatus).toBe("unpaid");
    expect(await books(l)).toEqual({ ...joined, "expense.office": 10_000, trade_creditors: -10_000 });
  });
});

describe("an invoice paid before its own date", () => {
  it("takes the payment out of the books when it is taken back or the invoice is voided", async () => {
    l = await openLab("S1");
    const change = (invoiceId: string) => l.w.ok("PATCH", `/api/invoices/${invoiceId}/payment`, { status: "unpaid" });
    const early = fromBank(l, "2026-03-10", "100.00");
    const back = await buy(l, paper("BACK", "2026-03-20", 10_000), early, 0);
    const gone = await buy(l, paper("GONE", "2026-03-21", 10_000), early, 0);
    expect(await books(l)).toEqual({ bank: -20_000, "cos.purchases": 20_000 });
    await change(back.invoiceId);
    await l.w.ok("POST", `/api/invoices/${gone.invoiceId}/void`, {});
    expect(await books(l)).toEqual({ trade_creditors: -10_000, "cos.purchases": 10_000 });
  });
});

describe("what was unpaid at the end of a year that is closed later", () => {
  it("still lists what was paid or received since, for what was owed that day, in the close and in the notes for the accountant", async () => {
    l = await openLab("S1", "2027-01-20T10:00:00Z");
    const matched = await buy(l, paper("MATCHED", "2026-12-10", 10_000), { status: "unpaid" }, 0);
    const parts = await buy(l, paper("PARTS", "2026-12-11", 9_000), { status: "unpaid" }, 0);
    const said = await buy(l, paper("SAID", "2026-12-12", 7_000), { status: "unpaid" }, 0);
    const sale = await issueSale(l.w, { key: "SALE", customer: "Blue Cafe", date: "2026-12-13", lines: [{ description: "Work", netPence: 5_000, treatment: "standard" }] });
    await match(l, (await statement(l, [{ date: "2026-12-20", narrative: "PART ONE", amountPence: -4_000 }]))["PART ONE"], parts.invoiceId, 4_000);
    await l.w.ok("PATCH", `${l.w.base}/financial-years/${l.books.yearId}`, { status: "closed" });
    const next = await l.w.ok<{ id: string }>("POST", `${l.w.base}/financial-years`, { startDate: "2027-01-01", endDate: "2027-12-31" });
    const since = await statement(l, [{ date: "2027-01-05", narrative: "PAYS", amountPence: -10_000 }, { date: "2027-01-06", narrative: "PART TWO", amountPence: -5_000 }, { date: "2027-01-07", narrative: "BLUE CAFE", amountPence: 5_000 }], next.id);
    await match(l, since.PAYS, matched.invoiceId, 10_000);
    await match(l, since["PART TWO"], parts.invoiceId, 5_000);
    await match(l, since["BLUE CAFE"], sale.id, 5_000, "sales_invoice");
    await l.w.ok("PATCH", `/api/invoices/${said.invoiceId}/payment`, fromBank(l, "2027-01-08", "70.00"));
    expect(await owed()).toEqual([]);

    const { unpaid } = await l.w.ok<{ unpaid: Record<"creditors" | "debtors", { items: Array<{ owedPence: number }>; ties: boolean }> }>("GET", `${l.w.base}/year-end/${l.books.yearId}`);
    expect(unpaid.creditors).toMatchObject({ items: [{ owedPence: 10_000 }, { owedPence: 5_000 }, { owedPence: 7_000 }], ties: true });
    expect(unpaid.debtors).toMatchObject({ items: [{ owedPence: 5_000 }], ties: true });
    const notes = await l.w.ok<{ unpaidInvoices: Array<{ total: string }> }>("GET", `${l.w.base}/financial-years/${l.books.yearId}/annex?format=json`);
    expect(notes.unpaidInvoices.map((invoice) => invoice.total)).toEqual(["100.00", "50.00", "70.00"]);
  });
});

describe("a year closed and not approved yet", () => {
  const closeYear = () => l.w.ok("PATCH", `${l.w.base}/financial-years/${l.books.yearId}`, { status: "closed" });
  const CLOSED = { status: 409, body: { error: { code: "FINANCIAL_YEAR_CLOSED" } } };

  it("keeps what paid an invoice, and the invoice", async () => {
    l = await openLab("S1", "2027-01-20T10:00:00Z");
    const paid = await buy(l, paper("DEC", "2026-12-10", 10_000), { status: "unpaid" }, 0);
    const mine = await buy(l, paper("MINE", "2026-12-11", 3_000), { status: "paid_privately" }, 0);
    const due = await buy(l, paper("DUE", "2026-12-12", 2_000), { status: "unpaid" }, 0);
    const lines = await statement(l, [{ date: "2026-12-15", narrative: "PAYS", amountPence: -10_000 }]);
    await match(l, lines.PAYS, paid.invoiceId, 10_000);
    await closeYear();
    const before = await books(l);
    for (const { invoiceId } of [paid, mine, due]) expect(await l.w.call("POST", `/api/invoices/${invoiceId}/void`, {})).toMatchObject(CLOSED);
    for (const { invoiceId } of [paid, mine]) expect(await pay(invoiceId, { status: "unpaid" })).toMatchObject(CLOSED);
    expect(await books(l)).toEqual(before);
    expect(await owed()).toEqual([-2_000]);
  });

  it("keeps a line where it was: letting go of what it paid would move its result", async () => {
    l = await openLab("S1", "2027-01-20T10:00:00Z");
    const sale = await issueSale(l.w, { key: "S", customer: "Quay Cafe", date: "2026-12-10", lines: [{ description: "Work", netPence: 10_000, treatment: "standard" }] });
    const lines = await statement(l, [{ date: "2026-12-15", narrative: "QUAY CAFE", amountPence: 15_000 }]);
    await match(l, lines["QUAY CAFE"], sale.id, 10_000, "sales_invoice");
    await l.w.ok("POST", `${l.w.base}/review/${lines["QUAY CAFE"]}`, { choice: { kind: "category", headingId: l.books.headings["Sundry income"] }, keepRule: false });
    await closeYear();
    const before = await books(l);
    expect(before).toEqual({ bank: 15_000, "income.sales": -10_000, "income.other": -5_000 });
    expect(await match(l, lines["QUAY CAFE"], sale.id, 0, "sales_invoice")).toMatchObject(CLOSED);
    expect(await books(l)).toEqual(before);
    expect(await owed()).toEqual([]);
  });
});

describe("an invoice dated in a closed period", () => {
  const close = (month: string, last: number) => l.w.ok("POST", `${l.w.base}/ledger/locks`, { from: `${month}-01`, to: `${month}-${last}`, kind: "month", reason: "closed" });

  it("is not approved while the period is closed, and is once it is open again", async () => {
    l = await openLab("S2");
    await close("2026-07", 31);
    for (const [key, payment] of [["OWED", { status: "unpaid" }], ["OWNER", { status: "paid_privately" }], ["BANK", fromBank(l, "2026-08-02", "210.00")]] as const) {
      const late = await buy(l, paper(key, "2026-07-15", 21_000), payment, 1_000);
      expect(late).toMatchObject({ status: 409, code: "INVOICE_DATE_LOCKED" });
      expect((await l.w.ok<{ invoice: { reviewState: string } }>("GET", `/api/invoices/${late.invoiceId}/review`)).invoice.reviewState).not.toBe("approved");
      expect(await books(l)).toEqual({});
      if (key !== "BANK") continue;
      await l.w.ok("POST", `${l.w.base}/ledger/locks/unlock`, { from: "2026-07-01", to: "2026-07-31", reason: "a late invoice" });
      expect((await approve(l, late.invoiceId, payment)).status).toBe(200);
      expect(await books(l)).toEqual({ bank: -21_000, "cos.purchases": 20_000, gst_control: 1_000 });
    }
  });

  it("can still be paid in an open month, whatever its category is linked to by then; not as paid by the owner on its own date", async () => {
    l = await openLab("S1");
    const bill = await buy(l, paper("JULY", "2026-07-15", 21_000), { status: "unpaid" }, 0);
    await close("2026-07", 31);
    await l.w.ok("PUT", `${l.w.base}/ledger/headings/${l.books.headings["Stock bought"]}`, { accountKey: "expense.office" });
    expect(await l.w.call("PATCH", `/api/invoices/${bill.invoiceId}/payment`, { status: "paid_privately" })).toMatchObject({ status: 409, body: { error: { code: "INVOICE_DATE_LOCKED" } } });
    await l.w.ok("PATCH", `/api/invoices/${bill.invoiceId}/payment`, fromBank(l, "2026-08-02", "210.00"));
    expect(await books(l)).toEqual({ bank: -21_000, "cos.purchases": 21_000 });
    expect(await l.w.domainEventFailures()).toBe(0);
  });
});

describe("a save the app was cut off from, before the books", () => {
  const minutes = (count: number) => vi.setSystemTime(new Date(Date.now() + count * 60_000));
  /** What Home shows, and to how many people at once. */
  const home = async (people = 1) => {
    const { loadDashboard } = await import("../../src/modules/experience/dashboard");
    const { runtimeExperienceDependencies } = await import("../../src/modules/experience/runtime");
    const deps = await runtimeExperienceDependencies();
    return Promise.all(Array.from({ length: people }, async () => {
      const { bankBalancePence, profit } = await loadDashboard(l.w.businessId, l.w.ownerId, deps);
      return [bankBalancePence, profit.pence];
    }));
  };
  /** The monthly review, and then its check of the books on its own: run together, the test runner may hand the second one an empty database. */
  const booksCheck = async () => {
    await l.w.ok("GET", `${l.w.base}/monthly?month=2026-03`);
    const deps = ledgerDepsFrom(l.w.persistence);
    return createLedgerCloseChecks(async () => deps).find((check) => check.key === "ledger_in_step")!.run(l.w.businessId, { from: "2026-03-01", to: "2026-03-31" });
  };
  const entries = async () => (await l.w.persistence.ledgerStore.listEntries(l.w.businessId, {})).length;
  /** Approved and paid, with the books cut off at the first thing they were given. */
  async function lost(key: string) {
    const cut = vi.spyOn(l.w.persistence.ledgerStore, "post").mockRejectedValueOnce(new Error("connection closed"));
    const bill = await buy(l, paper(key, "2026-03-20", 10_000), fromBank(l, "2026-03-20", "100.00"), 0);
    cut.mockRestore();
    expect(await books(l)).toEqual({});
    return bill;
  }

  it("enters them when Home is opened, once, however many open it", async () => {
    l = await openLab("S1");
    await lost("LOST");
    // It may still be on its way: whoever saved it gets a minute to finish.
    expect(await home()).toEqual([[0, 0]]);
    minutes(2);
    expect(await home(2)).toEqual([[-10_000, -10_000], [-10_000, -10_000]]);
    expect(await books(l)).toEqual({ bank: -10_000, "cos.purchases": 10_000 });
    const written = await entries();
    expect(written).toBe(2);
    await home();
    expect(await booksCheck()).toMatchObject({ status: "done" });
    expect(await entries()).toBe(written);
  });

  it("leaves nothing in the books of an invoice voided while it was being entered", async () => {
    l = await openLab("S1");
    const bill = await lost("GONE");
    minutes(2);
    const store = l.w.persistence.ledgerStore;
    const post = store.post.bind(store);
    vi.spyOn(store, "post").mockImplementationOnce(async (input) => {
      await l.w.ok("POST", `/api/invoices/${bill.invoiceId}/void`, {});
      return post(input);
    });
    await home();
    expect(await books(l)).toEqual({});
  });

  it.each([["voided", {}], ["put back to unpaid", { trade_creditors: -10_000, "cos.purchases": 10_000 }], ["sent back to review", {}]])("takes out of the books what an invoice %s left in them", async (how, left) => {
    l = await openLab("S1");
    const bill = await buy(l, paper("LEFT", "2026-03-20", 10_000), fromBank(l, "2026-03-20", "100.00"), 0);
    const { updatedAt } = await l.w.ok<{ updatedAt: string }>("GET", `/api/invoices/${bill.invoiceId}`);
    const cut = vi.spyOn(l.w.persistence.ledgerStore, "voidSource").mockRejectedValueOnce(new Error("connection closed"));
    if (how === "voided") await l.w.ok("POST", `/api/invoices/${bill.invoiceId}/void`, {});
    else if (how === "put back to unpaid") await l.w.ok("PATCH", `/api/invoices/${bill.invoiceId}/payment`, { status: "unpaid" });
    else await l.w.ok("POST", `/api/invoices/${bill.invoiceId}/correct`, { seen: updatedAt });
    cut.mockRestore();
    expect(await books(l)).not.toEqual(left);
    expect(await booksCheck()).toMatchObject({ status: "open" });
    minutes(2);
    await home();
    expect(await books(l)).toEqual(left);
    expect(await booksCheck()).toMatchObject({ status: "done" });
  });

  /** Saved, with the books cut off before they heard of it. */
  const unheard = async (save: () => Promise<{ status: number }>) => {
    const cut = ["post", "voidSource"].map((method) => vi.spyOn(l.w.persistence.ledgerStore, method as "post").mockRejectedValue(new Error("connection closed")));
    expect((await save()).status).toBeLessThan(300);
    for (const one of cut) one.mockRestore();
  };
  const change = (id: string, changes: object) => () => l.w.call("PATCH", `${l.w.base}/movements/${id}`, changes);
  const file = (id: string, heading: string | null) => l.w.call("PATCH", `${l.w.base}/statement-imports/tray/${id}`, { headingId: heading && l.books.headings[heading] });
  const unpaidBill = () => buy(l, paper("STALE", "2026-03-20", 10_000), { status: "unpaid" }, 0);
  const payingLine = async () => (await statement(l, [{ date: "2026-03-25", narrative: "PAYS", amountPence: -10_000 }])).PAYS;

  it.each<[string, () => Promise<() => Promise<{ status: number }>>, Record<string, number>]>([
    ["a line matched with its invoice", async () => { const [bill, line] = [await unpaidBill(), await payingLine()]; return () => match(l, line, bill.invoiceId, 10_000); }, { bank: -10_000, "cos.purchases": 10_000 }],
    ["part of a filed line matched with it", async () => { const [bill, line] = [await unpaidBill(), await payingLine()]; await file(line, "Phone"); return () => match(l, line, bill.invoiceId, 6_000); }, { bank: -10_000, "cos.purchases": 10_000, "expense.office": 4_000, trade_creditors: -4_000 }],
    ["a line let go by its invoice", async () => { const [bill, line] = [await unpaidBill(), await payingLine()]; await match(l, line, bill.invoiceId, 10_000); return () => match(l, line, bill.invoiceId, 0); }, { bank: -10_000, "cos.purchases": 10_000, suspense: 10_000, trade_creditors: -10_000 }],
    ["a line given a category", async () => { const line = await payingLine(); return () => file(line, "Phone"); }, { bank: -10_000, "expense.office": 10_000 }],
    ["a line given another category", async () => { const line = await payingLine(); await file(line, "Stock bought"); return () => file(line, "Phone"); }, { bank: -10_000, "expense.office": 10_000 }],
    ["a line said to be the owner's", async () => { const line = await payingLine(); return () => l.w.call("POST", `${l.w.base}/review/${line}`, { choice: { kind: "owner_out" } }); }, { bank: -10_000, owner_drawings: 10_000 }],
    ["a payment of another amount", async () => change((await typed()).id, { amount: "-10.00" }), { bank: -1_000, "expense.office": 1_000 }],
    ["a payment on another day", async () => change((await typed()).id, { date: "2026-03-21" }), { bank: -10_000, "expense.office": 10_000 }],
    ["a payment from another account", async () => change((await typed()).id, { accountId: l.books.cashAccountId }), { cash: -10_000, "expense.office": 10_000 }],
    ["a transfer of another amount", async () => {
      const made = await l.w.ok<{ transferGroupId: string }>("POST", `${l.w.base}/transfers`, { fromAccountId: l.books.bankAccountId, toAccountId: l.books.cashAccountId, date: "2026-03-20", amount: "100.00", headingId: l.books.headings["Phone"] });
      return () => l.w.call("PATCH", `${l.w.base}/transfers/${made.transferGroupId}`, { amount: "10.00" });
    }, { bank: -1_000, cash: 1_000 }],
  ])("puts right what the books still say of %s", async (_, prepare, right) => {
    l = await openLab("S1");
    const save = await prepare();
    const before = await entries();
    await unheard(save);
    expect(await entries()).toBe(before);
    expect(await booksCheck()).toMatchObject({ status: "open" });
    minutes(2);
    await home();
    const cash = `bank:${l.books.cashAccountId}`;
    expect(Object.fromEntries(Object.entries(await books(l)).map(([key, pence]) => [key === cash ? "cash" : key, pence]))).toEqual(right);
    expect(await booksCheck()).toMatchObject({ status: "done" });
    const written = await entries();
    await home();
    expect(await entries()).toBe(written);
  });

  it("leaves a stale entry of a closed period, and what was filed before its line of the workbook was linked", async () => {
    l = await openLab("S1");
    const { id } = await typed();
    await unheard(change(id, { amount: "-10.00" }));
    await l.w.ok("POST", `${l.w.base}/ledger/locks`, { from: "2026-03-01", to: "2026-03-31", kind: "month", reason: "closed" });
    minutes(2);
    const stale = await entries();
    await home();
    expect(await entries()).toBe(stale);
    await l.w.ok("POST", `${l.w.base}/ledger/locks/unlock`, { from: "2026-03-01", to: "2026-03-31", reason: "opened" });
    await home();
    expect(await books(l)).toEqual({ bank: -1_000, "expense.office": 1_000 });

    // Linking a category elsewhere does not rewrite the books, not even of a line changed before that.
    await change(id, { narrative: "Renamed" })();
    minutes(1);
    await l.w.ok("PUT", `${l.w.base}/ledger/headings/${l.books.headings["Phone"]}`, { accountKey: "expense.other" });
    minutes(2);
    const written = await entries();
    await home();
    expect(await entries()).toBe(written);
  });

  it("waits for a closed period to be opened again, and says so", async () => {
    l = await openLab("S1");
    await lost("CLOSED");
    minutes(2);
    await l.w.ok("POST", `${l.w.base}/ledger/locks`, { from: "2026-03-01", to: "2026-03-31", kind: "month", reason: "closed" });
    await home();
    expect(await books(l)).toEqual({});
    expect(await booksCheck()).toMatchObject({ status: "open", es: expect.stringContaining("periodo cerrado") });
    await l.w.ok("POST", `${l.w.base}/ledger/locks/unlock`, { from: "2026-03-01", to: "2026-03-31", reason: "a missing invoice" });
    expect(await booksCheck()).toMatchObject({ status: "done" });
    expect(await books(l)).toEqual({ bank: -10_000, "cos.purchases": 10_000 });
  });
});

describe("two people at the same moment", () => {
  const statuses = (answers: ReadonlyArray<{ status: number }>) => answers.map((answer) => answer.status).sort();
  const sell = (key: string) => issueSale(l.w, { key, customer: "Blue Cafe", date: "2026-03-20", lines: [{ description: "Work", netPence: 10_000, treatment: "standard" }] });

  it("cannot match two whole payments to one invoice, bought or sold, nor two halves lose one of them", async () => {
    l = await openLab("S1");
    const bill = await buy(l, paper("BILL", "2026-03-20", 10_000), { status: "unpaid" }, 0);
    const [sale, halves] = [await sell("SALE"), await sell("HALVES")];
    const lines = await statement(l, ["OUT 1", "OUT 2", "IN 1", "IN 2", "HALF 1", "HALF 2"].map((narrative, index) => (
      { date: `2026-04-0${index + 1}`, narrative, amountPence: narrative.startsWith("OUT") ? -10_000 : narrative.startsWith("IN") ? 10_000 : 5_000 })));
    expect(statuses(await Promise.all(["OUT 1", "OUT 2"].map((line) => match(l, lines[line], bill.invoiceId, 10_000))))).toEqual([200, 404]);
    expect(statuses(await Promise.all(["IN 1", "IN 2"].map((line) => match(l, lines[line], sale.id, 10_000, "sales_invoice"))))).toEqual([200, 404]);
    expect(statuses(await Promise.all(["HALF 1", "HALF 2"].map((line) => match(l, lines[line], halves.id, 5_000, "sales_invoice"))))).toEqual([200, 200]);
    expect(await owed()).toEqual([]);
    // What is left without a place is the second payment out and the second one in.
    expect(await books(l)).toEqual({ bank: 10_000, "cos.purchases": 10_000, "income.sales": -20_000 });
    expect(await waiting(l)).toHaveLength(2);
  });

  it("leave the books as the invoice was left, when both say how it was paid", async () => {
    l = await openLab("S1");
    const bill = await buy(l, paper("BOTH", "2026-03-20", 10_000), { status: "unpaid" }, 0);
    const store = l.w.persistence.ledgerStore;
    const post = store.post.bind(store);
    let entering!: () => void;
    let second: Promise<unknown> = Promise.resolve();
    const first = new Promise<void>((resolve) => { entering = resolve; });
    // The first one has read how it was paid and is about to enter it, when the second one says otherwise.
    vi.spyOn(store, "post").mockImplementation(async (input) => {
      if (input.sourceId.endsWith(":paid_privately")) {
        entering();
        await new Promise((resolve) => { setImmediate(resolve); });
        await Promise.race([second, new Promise((resolve) => { setTimeout(resolve, 1_000); })]);
      }
      return post(input);
    });
    const privately = pay(bill.invoiceId, { status: "paid_privately" });
    await first;
    second = pay(bill.invoiceId, { status: "unpaid" });
    expect(statuses([await privately, await second as { status: number }])).toEqual([200, 200]);
    expect(await books(l)).toEqual({ "cos.purchases": 10_000, trade_creditors: -10_000 });
  });

  it("cannot credit one invoice twice over", async () => {
    l = await openLab("S1");
    const sale = await sell("SALE");
    const credit = () => l.w.call("POST", `${l.w.base}/sales/invoices/${sale.id}/credit-notes`, { date: "2026-03-23", creditPence: 10_000 });
    expect(statuses(await Promise.all([credit(), credit()]))).toEqual([201, 409]);
    expect(await books(l)).toEqual({});
  });

  it("cannot pay an invoice while it is voided", async () => {
    l = await openLab("S1");
    const bill = await buy(l, paper("BILL", "2026-03-20", 10_000), { status: "unpaid" }, 0);
    const lines = await statement(l, [{ date: "2026-04-01", narrative: "PAYS", amountPence: -10_000 }]);
    await Promise.all([match(l, lines.PAYS, bill.invoiceId, 10_000), l.w.call("POST", `/api/invoices/${bill.invoiceId}/void`, {})]);
    const review = await l.w.ok<{ invoice: { voidedAt: string | null } }>("GET", `/api/invoices/${bill.invoiceId}/review`);
    // Whoever was first: a voided invoice holds no line, and one that stands is paid by it.
    expect(await books(l)).toEqual(review.invoice.voidedAt ? { bank: -10_000, suspense: 10_000 } : { bank: -10_000, "cos.purchases": 10_000 });
  });
});

describe("cash accounting", () => {
  /** GST on sales (box 6) and on purchases (box 7) of a quarter. */
  const quarter = async (from: string, to: string) => (await l.w.ok<{ return: { boxes: number[] } }>("GET", `${l.w.base}/gst/returns?from=${from}&to=${to}`)).return.boxes.slice(5, 7);
  const summer = () => quarter("2026-07-01", "2026-09-30");
  const autumn = () => quarter("2026-10-01", "2026-12-31");

  it("charges the GST of what was collected of a sale once its credit note is off, and claims that of a purchase when it was paid", async () => {
    l = await openLab("S2");
    await l.w.ok("PUT", `${l.w.base}/profile`, { answers: [{ key: "gst_scheme", value: "cash", effectiveFrom: "2026-07-01" }] });
    const sell = (key: string) => issueSale(l.w, { key, customer: "Blue Cafe", date: "2026-08-01", lines: [{ description: "Work", netPence: 100_000, treatment: "standard" }] });
    const half = { date: "2026-08-10", grossPence: 52_500 };
    const [sale, paidWhole] = [await sell("HALF"), await sell("WHOLE")];
    const lines = await statement(l, [{ date: "2026-08-20", narrative: "THE OTHER HALF", amountPence: 52_500 }, { date: "2026-08-21", narrative: "THE WHOLE", amountPence: 105_000 }]);
    await issueCredit(l.w, sale.id, half);
    expect(await summer()).toEqual([0, 0]);
    await match(l, lines["THE OTHER HALF"], sale.id, 52_500, "sales_invoice");
    expect(await summer()).toEqual([2_500, 0]);
    // Collected in full and credited in the next quarter: the GST of the half goes back then.
    await match(l, lines["THE WHOLE"], paidWhole.id, 105_000, "sales_invoice");
    await issueCredit(l.w, paidWhole.id, { ...half, date: "2026-10-10" });
    expect(await summer()).toEqual([7_500, 0]);
    expect(await autumn()).toEqual([-2_500, 0]);

    await buy(l, paper("BANK", "2026-08-15", 21_000), fromBank(l, "2026-10-02", "210.00"), 1_000);
    await buy(l, paper("OWNER", "2026-08-16", 10_500), { status: "paid_privately" }, 500);
    await buy(l, paper("OWED", "2026-08-17", 4_200), { status: "unpaid" }, 200);
    expect(await summer()).toEqual([7_500, 500]);
    expect(await autumn()).toEqual([-2_500, 1_000]);
  });
});

describe("an invoice in another currency", () => {
  it("costs the pounds that left the bank, and nothing is owed after", async () => {
    l = await openLab("S1");
    const pay = (invoiceId: string, payment: Record<string, unknown>) => l.w.ok("PATCH", `/api/invoices/${invoiceId}/payment`, payment);
    const { invoiceId } = await enterPurchase(l.w, l.books, paper("EUROS", "2026-03-20", 10_000), 0);
    await l.w.ok("PATCH", `/api/invoices/${invoiceId}/review`, { currencyReference: "EUR", coding: [{ headingId: l.books.headings["Stock bought"], amount: "70.00" }, { headingId: l.books.headings["Premises"], amount: "30.00", isAsset: true }] });
    expect((await approve(l, invoiceId, fromBank(l, "2026-03-22", "86.50"))).status).toBe(200);
    expect(await books(l)).toEqual({ bank: -8_650, "cos.purchases": 6_055, fixed_assets: 2_595 });
    const { assets } = await l.w.ok<{ assets: Array<{ asset: { costPence: number } }> }>("GET", `${l.w.base}/year-end/${l.books.yearId}`);
    expect(assets.map((row) => row.asset.costPence)).toEqual([2_595]);
    // Taken back, nothing says what it will cost: its figures stand as printed until it is paid.
    await pay(invoiceId, { status: "unpaid" });
    expect(await books(l)).toEqual({ trade_creditors: -10_000, "cos.purchases": 7_000, fixed_assets: 3_000 });
    await pay(invoiceId, fromBank(l, "2026-04-22", "90.00"));
    expect(await books(l)).toEqual({ bank: -9_000, "cos.purchases": 6_300, fixed_assets: 2_700 });
  });
});
