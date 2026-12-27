/** An invoice said to be paid whose payments, one or several, are in the books already as costs: the same money is never written twice without asking. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../../src/modules/auth/session", async (original) => ({ ...(await original<object>()), getCurrentIdentity: async () => ((globalThis as { __acceptance?: { identity?: unknown } }).__acceptance?.identity ?? null) }));
vi.mock("../../../src/modules/persistence/repository-factory", async (original) => {
  const actual = await original<typeof import("../../../src/modules/persistence/repository-factory")>();
  return { ...actual, getPersistenceContext: () => (globalThis as { __acceptance?: { persistence?: ReturnType<typeof actual.getPersistenceContext> } }).__acceptance?.persistence ?? actual.getPersistenceContext() };
});

import "../../../src/modules/registry";
import type { Movement } from "../../../src/modules/accounting/money-repository";
import type { Invoice } from "../../../src/modules/invoices/invoice-service";
import { openBooks, type OpenBooks } from "../../acceptance/books";
import { createWorld, pinDate, type AcceptanceMode, type World } from "../../acceptance/harness";
import { approve, balancesOf, importLines, paidFrom, paper, wholeBooks, type Refusal } from "../../helpers/whole-books";

vi.setConfig({ testTimeout: 120_000, hookTimeout: 120_000 });

describe.each(["memory", "postgres"] as AcceptanceMode[])("an invoice whose payments are costs already (%s)", (mode) => {
  let w: World;
  let books: OpenBooks;
  let restoreDate: () => void;
  let lines: Record<string, Movement>;
  let invoice: Invoice;
  const BANK = -4_000 - 6_000 - 2_500 - 10_000;
  const pay = (payment: object) => w.call<Invoice & Refusal & { lines?: Array<{ id: string; amount: string; parts?: Array<{ date: string; amount: string }> }> }>("PATCH", `/api/invoices/${invoice.id}/payment`, payment);
  const total = (extra: object = {}) => paidFrom(books, "2026-06-30", "100.00", extra);
  const now = async () => (await w.ok<Invoice>("GET", `/api/invoices/${invoice.id}`));

  beforeEach(async () => {
    restoreDate = pinDate("2026-12-28T10:00:00.000Z");
    w = await createWorld(mode, "in-parts");
    books = await openBooks(w, "S1");
    lines = await importLines(w, books, [["2026-04-02", "OLD MILL 1", "-40.00"], ["2026-05-02", "OLD MILL 2", "-60.00"], ["2026-05-20", "OLD MILL SHOP", "-25.00"], ["2026-05-03", "SOMEBODY ELSE", "-100.00"]]);
    for (const line of Object.values(lines)) await w.ok("PATCH", `${w.base}/statement-imports/tray/${line.id}`, { headingId: books.headings.Phone });
    invoice = await paper(w, { supplier: "Old Mill", date: "2026-03-20", total: "100.00", headingId: books.headings["Stock bought"] });
  });
  afterEach(async () => { restoreDate(); await w.close(); });

  it("asks about the ones that add up to it, and those pay it", async () => {
    expect((await approve(w, invoice.id, { status: "unpaid", bankLine: "none" })).status).toBe(200);
    const before = await balancesOf(w);
    const asked = await pay(total());
    expect([asked.status, asked.body.error?.code]).toEqual([409, "PAYMENT_LINE_CHOICE"]);
    expect(asked.body.lines).toEqual([expect.objectContaining({ amount: "-100.00", parts: [{ date: "2026-04-02", amount: "-40.00" }, { date: "2026-05-02", amount: "-60.00" }] })]);
    expect(await balancesOf(w)).toEqual(before);

    const paid = await pay(total({ bankLine: asked.body.lines![0].id }));
    expect(paid.body, paid.text).toMatchObject({ paymentStatus: "paid", paidOn: "2026-05-02", amountDebited: "100.00" });
    // The cost is there once, where the invoice says; what is left under Phone is the other two.
    expect(await balancesOf(w)).toEqual({ [`bank:${books.bankAccountId}`]: BANK, "cos.purchases": 10_000, "expense.office": 12_500 });
    await wholeBooks(w, books, BANK);
    expect((await pay({ status: "unpaid" })).status).toBe(200);
    expect(await balancesOf(w)).toMatchObject({ trade_creditors: -10_000, suspense: 10_000 });
  });

  it("asks when it is approved too, and undoing or correcting that lets go of all of them", async () => {
    const before = await balancesOf(w);
    const asked = await approve(w, invoice.id, total());
    expect(asked.body.error?.code).toBe("PAYMENT_LINE_CHOICE");
    const those = total({ bankLine: asked.body.lines![0].id });
    const approved = await approve(w, invoice.id, those);
    expect(approved.body.paymentStatus, approved.text).toBe("paid");
    await w.ok("POST", `/api/invoices/${invoice.id}/undo-approval`, { approvedAt: approved.body.updatedAt });
    expect(await balancesOf(w)).toEqual(before);
    expect((await approve(w, invoice.id, those)).status).toBe(200);
    await w.ok("POST", `/api/invoices/${invoice.id}/correct`, { seen: (await now()).updatedAt });
    expect(await balancesOf(w)).toEqual(before);
    await wholeBooks(w, books, BANK);
  });

  // Put right, it may say another total or another supplier: what paid it before is still what the bank took.
  it.each([["another total", { total: "90.00" }], ["another supplier", { supplier: "Quite Another" }]])("corrected to %s, asks about all that paid it before", async (_, change) => {
    const before = await balancesOf(w);
    const asked = await approve(w, invoice.id, total());
    expect((await approve(w, invoice.id, total({ bankLine: asked.body.lines![0].id }))).status).toBe(200);
    await w.ok("POST", `/api/invoices/${invoice.id}/correct`, { seen: (await now()).updatedAt });
    const pounds = (change as { total?: string }).total ?? "100.00";
    await w.ok("PATCH", `/api/invoices/${invoice.id}/review`, { ...change, coding: [{ headingId: books.headings["Stock bought"], amount: pounds, gstTreatment: "exempt" }] });
    const again = await approve(w, invoice.id, paidFrom(books, "2026-06-30", pounds));
    expect([again.body.error?.code, again.body.lines?.[0]]).toEqual(["PAYMENT_LINE_CHOICE", expect.objectContaining({ paidBefore: true, amount: "-100.00", parts: [{ date: "2026-04-02", amount: "-40.00" }, { date: "2026-05-02", amount: "-60.00" }] })]);
    expect(await balancesOf(w)).toEqual(before);
    expect((await approve(w, invoice.id, paidFrom(books, "2026-06-30", pounds, { bankLine: again.body.lines![0].id }))).body).toMatchObject({ paymentStatus: "paid", amountDebited: "100.00" });
    await wholeBooks(w, books, BANK);
    // Voided and reviewed again it is the same.
    await w.ok("POST", `/api/invoices/${invoice.id}/void`, {});
    await w.ok("POST", `/api/invoices/${invoice.id}/correct`, { seen: (await now()).updatedAt });
    expect((await approve(w, invoice.id, paidFrom(books, "2026-06-30", pounds))).body.lines?.[0]).toMatchObject({ paidBefore: true, amount: "-100.00" });
  });

  const putRight = async (change: { total?: string; invoiceNumber?: string }, pounds: string) => {
    await w.ok("POST", `/api/invoices/${invoice.id}/correct`, { seen: (await now()).updatedAt });
    await w.ok("PATCH", `/api/invoices/${invoice.id}/review`, { ...change, coding: [{ headingId: books.headings["Stock bought"], amount: pounds, gstTreatment: "exempt" }] });
  };

  it("corrected twice, still asks about what paid a part of it", async () => {
    const asked = await approve(w, invoice.id, total());
    expect((await approve(w, invoice.id, total({ bankLine: asked.body.lines![0].id }))).status).toBe(200);
    await putRight({ total: "120.00" }, "120.00");
    const again = await approve(w, invoice.id, { status: "unpaid" });
    expect((await approve(w, invoice.id, { status: "unpaid", bankLine: again.body.lines![0].id })).body.paymentStatus).toBe("unpaid");
    const owed = await balancesOf(w);
    expect(owed.trade_creditors).toBe(-2_000);
    await putRight({ invoiceNumber: "PUT-RIGHT-2" }, "120.00");
    const third = await approve(w, invoice.id, { status: "unpaid" });
    expect([third.body.error?.code, third.body.lines?.[0]]).toEqual(["PAYMENT_LINE_CHOICE", expect.objectContaining({ paidBefore: true, amount: "-100.00" })]);
    expect((await approve(w, invoice.id, { status: "unpaid", bankLine: third.body.lines![0].id })).status).toBe(200);
    expect(await balancesOf(w)).toEqual(owed);
    // Voided from there, they wait in review: only a payment would be written beside them.
    await w.ok("POST", `/api/invoices/${invoice.id}/void`, {});
    await putRight({}, "120.00");
    expect((await approve(w, invoice.id, paidFrom(books, "2026-06-30", "120.00"))).body.lines?.[0]).toMatchObject({ paidBefore: true, amount: "-100.00" });
  });

  it("said to be paid with less than it costs, leaves the rest owed", async () => {
    const asked = await approve(w, invoice.id, total());
    expect((await approve(w, invoice.id, total({ bankLine: asked.body.lines![0].id }))).status).toBe(200);
    await putRight({}, "100.00");
    // One of the two turns out to pay another invoice.
    const other = await paper(w, { supplier: "Old Mill", date: "2026-05-01", total: "60.00", headingId: books.headings["Stock bought"] });
    expect((await approve(w, other.id, paidFrom(books, "2026-05-02", "60.00"))).status).toBe(200);
    const again = await approve(w, invoice.id, total());
    const left = again.body.lines!.find((line) => line.id === lines["OLD MILL 1"].id)!;
    expect((await approve(w, invoice.id, total({ bankLine: left.id }))).body).toMatchObject({ paymentStatus: "unpaid", amountDebited: null });
    expect((await balancesOf(w)).trade_creditors).toBe(-6_000);
    await wholeBooks(w, books, BANK);
  });

  it("corrected to more than what paid it, leaves the difference owed", async () => {
    const asked = await approve(w, invoice.id, total());
    expect((await approve(w, invoice.id, total({ bankLine: asked.body.lines![0].id }))).status).toBe(200);
    await putRight({ total: "120.00" }, "120.00");
    const more = paidFrom(books, "2026-06-30", "120.00");
    const again = await approve(w, invoice.id, more);
    expect((await approve(w, invoice.id, { ...more, bankLine: again.body.lines![0].id })).body.paymentStatus).toBe("unpaid");
    expect((await balancesOf(w)).trade_creditors).toBe(-2_000);
    await wholeBooks(w, books, BANK);
  });

  it("offers them beside somebody else's payment of the same amount near the day", async () => {
    const asked = await approve(w, invoice.id, paidFrom(books, "2026-05-02", "100.00"));
    expect(asked.body.lines?.map((one) => (one as { parts?: unknown[] }).parts?.length ?? one.narrative)).toEqual([2, "SOMEBODY ELSE"]);
    expect((await approve(w, invoice.id, paidFrom(books, "2026-05-02", "100.00", { bankLine: asked.body.lines![0].id }))).body.paymentStatus).toBe("paid");
    await wholeBooks(w, books, BANK);
  });

  it("taken off, asks about all the payments somebody typed, and part of it leaves the rest owed", async () => {
    const typed: Movement[] = [];
    for (const [date, amount] of [["2026-04-10", "-30.00"], ["2026-04-11", "-70.00"]]) typed.push(await w.ok("POST", `${w.base}/movements`, { accountId: books.cashAccountId, date, narrative: "By hand", headingId: books.headings.Phone, amount }));
    expect((await approve(w, invoice.id, { status: "unpaid", bankLine: "none" })).status).toBe(200);
    const before = await balancesOf(w);
    const join = (movementId: string, amountPence: number) => w.ok("POST", `${w.base}/bank/allocations`, { movementId, parts: [{ source: "purchase_invoice", itemId: invoice.id, amountPence }] });
    await join(typed[0].id, -3_000);
    await join(typed[1].id, -7_000);
    const paid = await balancesOf(w);
    const asked = await pay({ status: "unpaid" });
    expect(asked.body.lines).toEqual([expect.objectContaining({ paidBefore: true, amount: "-100.00", parts: [{ date: "2026-04-10", amount: "-30.00" }, { date: "2026-04-11", amount: "-70.00" }] }), expect.objectContaining({ narrative: "SOMEBODY ELSE" })]);
    expect((await pay({ status: "unpaid", bankLine: asked.body.lines![0].id })).body).toMatchObject({ paymentStatus: "paid", amountDebited: "100.00" });
    expect(await balancesOf(w)).toEqual(paid);
    expect((await pay({ status: "unpaid", bankLine: "none" })).body.paymentStatus).toBe("unpaid");
    expect(await balancesOf(w)).toEqual(before);

    await join(typed[0].id, -3_000);
    await join(lines["SOMEBODY ELSE"].id, -7_000);
    const mixed = await pay({ status: "unpaid" });
    expect(mixed.body.lines).toEqual([expect.objectContaining({ id: typed[0].id })]);
    expect((await pay({ status: "unpaid", bankLine: typed[0].id })).body.paymentStatus).toBe("unpaid");
    expect((await balancesOf(w)).trade_creditors).toBe(-7_000);
  });

  it("does not ask the bank about each of a year of small movements", async () => {
    await importLines(w, books, Array.from({ length: 40 }, (_, day) => [`2026-0${4 + Math.floor(day / 20)}-${String(5 + (day % 20)).padStart(2, "0")}`, `CORNER ${day}`, "-1.10"]));
    const asked = vi.spyOn(w.persistence.bankRepository, "listAllocationsForMovement");
    expect((await approve(w, invoice.id, total())).body.lines).toHaveLength(1);
    expect(asked.mock.calls.length).toBeLessThan(5);
  });

  it("takes the owner's word that it is another payment, and asks nothing when none adds up", async () => {
    expect((await approve(w, invoice.id, { status: "unpaid", bankLine: "none" })).status).toBe(200);
    expect((await pay(total({ bankLine: "nothing of the sort" }))).body.error?.code).toBe("INVALID_PAYMENT");
    expect((await pay(total({ bankLine: "none" }))).body.paymentStatus).toBe("paid");
    await wholeBooks(w, books, BANK - 10_000);
    const other = await paper(w, { supplier: "Old Mill", date: "2026-03-21", total: "90.00", headingId: books.headings["Stock bought"] });
    expect((await approve(w, other.id, paidFrom(books, "2026-06-30", "90.00"))).status).toBe(200);
    await wholeBooks(w, books, BANK - 19_000);
  });

  it("asks about a single one of the supplier's that is far from the day said", async () => {
    const small = await paper(w, { supplier: "Old Mill", date: "2026-03-21", total: "25.00", headingId: books.headings["Stock bought"] });
    const asked = await approve(w, small.id, paidFrom(books, "2026-06-30", "25.00"));
    expect(asked.body.lines).toEqual([{ id: lines["OLD MILL SHOP"].id, date: "2026-05-20", narrative: "OLD MILL SHOP", amount: "-25.00", accountId: books.bankAccountId }]);
  });
});
