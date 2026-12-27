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
