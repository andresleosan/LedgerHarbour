/** An invoice whose own payment answered a line of the statement: taken off the invoice, that line is the bank's again, and waits. */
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
import { approve, balancesOf, movementsOf, paidFrom, paper, wholeBooks, type Refusal } from "../../helpers/whole-books";

vi.setConfig({ testTimeout: 120_000, hookTimeout: 120_000 });

describe.each(["memory", "postgres"] as AcceptanceMode[])("the line of the bank an invoice's payment answered (%s)", (mode) => {
  let w: World;
  let books: OpenBooks;
  let restoreDate: () => void;
  let invoice: Invoice;
  const CSV = "Date,Description,Amount\n2026-03-22,OLD MILL LTD,-100.00\n";
  const bring = () => w.ok<{ imported: number }>("POST", `${w.base}/statement-imports`, { accountId: books.bankAccountId, csv: CSV });
  const waiting = async () => (await w.ok<Movement[]>("GET", `${w.base}/statement-imports/tray?yearId=${books.yearId}`)).map((line) => [line.movementDate, line.amount]);
  const live = () => movementsOf(w, books, books.bankAccountId);
  const now = async () => (await w.ok<Invoice>("GET", `/api/invoices/${invoice.id}`));
  const pay = (payment: object) => w.call<Invoice & Refusal>("PATCH", `/api/invoices/${invoice.id}/payment`, payment);

  beforeEach(async () => {
    restoreDate = pinDate("2026-12-28T10:00:00.000Z");
    w = await createWorld(mode, "answered");
    books = await openBooks(w, "S1");
    // Two categories: two movements of the app for one line of the bank.
    invoice = await paper(w, { supplier: "Old Mill", date: "2026-03-20", total: "100.00", headingId: "", split: [{ headingId: books.headings["Stock bought"], amount: "60.00" }, { headingId: books.headings.Phone, amount: "40.00" }] });
    expect((await approve(w, invoice.id, paidFrom(books, "2026-03-20", "100.00"))).status).toBe(200);
    expect(await bring()).toMatchObject({ imported: 0 });
    expect(await live()).toHaveLength(2);
  });
  afterEach(async () => { restoreDate(); await w.close(); });

  /** The bank's line and nothing else, on the bank's own day, and the same file brings nothing. */
  const lineIsBack = async () => {
    expect(await waiting()).toEqual([["2026-03-22", "-100.00"]]);
    expect(await balancesOf(w)).toMatchObject({ [`bank:${books.bankAccountId}`]: -10_000, suspense: 10_000 });
    expect(await bring()).toMatchObject({ imported: 0 });
    expect(await live()).toHaveLength(1);
    await wholeBooks(w, books, -10_000);
  };

  it("waits again when the invoice is voided, and is offered as its payment when it is reviewed again", async () => {
    expect((await w.ok<{ payment: object }>("GET", `/api/invoices/${invoice.id}/review`)).payment).toMatchObject({ bankLinesPence: 10_000, typedPence: 0 });
    await w.ok("POST", `/api/invoices/${invoice.id}/void`, {});
    await lineIsBack();
    await w.ok("POST", `/api/invoices/${invoice.id}/correct`, { seen: (await now()).updatedAt });
    await w.ok("PATCH", `/api/invoices/${invoice.id}/review`, { total: "90.00", coding: [{ headingId: books.headings.Phone, amount: "90.00", gstTreatment: "exempt" }] });
    expect((await approve(w, invoice.id, paidFrom(books, "2026-03-20", "90.00"))).body.error?.code).toBe("PAYMENT_LINE_CHOICE");
  });

  it("waits again while the invoice is corrected, and pays it when it is approved", async () => {
    await w.ok("POST", `/api/invoices/${invoice.id}/correct`, { seen: (await now()).updatedAt });
    await lineIsBack();
    const again = await approve(w, invoice.id, paidFrom(books, "2026-03-20", "100.00"));
    expect(again.body, again.text).toMatchObject({ paymentStatus: "paid", paidOn: "2026-03-22" });
    expect(await waiting()).toEqual([]);
    expect(await live()).toHaveLength(1);
    await wholeBooks(w, books, -10_000);
  });

  it("said to be another payment, the new one does not pass for the line that waits", async () => {
    await w.ok("POST", `/api/invoices/${invoice.id}/correct`, { seen: (await now()).updatedAt });
    expect((await approve(w, invoice.id, paidFrom(books, "2026-03-20", "100.00", { bankLine: "none" }))).status).toBe(200);
    expect((await live()).filter((movement) => movement.origin === "invoice").map((movement) => movement.sourceRef)).toEqual([null, null]);
    await wholeBooks(w, books, -20_000);
  });

  it("waits again when the invoice is said not to be paid; any other payment asks for that first", async () => {
    const before = await balancesOf(w);
    for (const other of [paidFrom(books, "2026-03-20", "90.00"), { status: "paid_privately" }, { ...paidFrom(books, "2026-03-20", "100.00"), accountId: books.cashAccountId }]) {
      expect((await pay(other)).body.error?.code).toBe("PAID_BY_BANK_LINE");
    }
    // The same payment, on another day, is still the one the bank has.
    expect((await pay(paidFrom(books, "2026-03-21", "100.00"))).status).toBe(200);
    expect(await balancesOf(w)).toEqual(before);
    expect(await waiting()).toEqual([]);
    expect((await pay({ status: "unpaid" })).body.paymentStatus).toBe("unpaid");
    expect(await balancesOf(w)).toMatchObject({ trade_creditors: -10_000 });
    await lineIsBack();
  });

  it("comes back once, however many times the payment was saved before and after", async () => {
    expect((await pay(paidFrom(books, "2026-03-21", "100.00"))).status).toBe(200);
    expect((await pay({ status: "unpaid" })).status).toBe(200);
    expect((await pay(paidFrom(books, "2026-03-20", "100.00", { bankLine: "none" }))).status).toBe(200);
    expect((await live()).filter((movement) => movement.origin === "invoice").map((movement) => movement.sourceRef)).toEqual([null, null]);
    await w.ok("POST", `/api/invoices/${invoice.id}/void`, {});
    await lineIsBack();
  });

  it("is not corrected when the bank's day is in a period already filed", async () => {
    const periods = w.persistence.profileRepository;
    await periods.syncPeriods(w.businessId, [{ kind: "gst_return", frequency: "quarterly", periodKey: "2026-Q1", periodStart: "2026-03-22", periodEnd: "2026-03-31", dueDate: "2026-04-30" }]);
    await periods.updatePeriod(w.businessId, (await periods.findPeriod(w.businessId, "gst_return", "2026-Q1"))!.id, { status: "filed" });
    expect((await w.call<Refusal>("POST", `/api/invoices/${invoice.id}/correct`, { seen: (await now()).updatedAt })).body.error?.code).toBe("CORRECTION_FILED");
    expect(await live()).toHaveLength(2);
  });

  it.each([["when it was saved again", false], ["when what was kept has lost one of its marks", true]])("comes back whole, two of its categories being of the same amount: %s", async (_, lost) => {
    const twin = await paper(w, { supplier: "Twin Halves", date: "2026-04-20", total: "100.00", headingId: "", split: [{ headingId: books.headings["Stock bought"], amount: "50.00" }, { headingId: books.headings.Phone, amount: "50.00" }] });
    await approve(w, twin.id, paidFrom(books, "2026-04-20", "100.00"));
    const csv = "Date,Description,Amount\n2026-04-22,TWIN HALVES,-100.00\n";
    await w.ok("POST", `${w.base}/statement-imports`, { accountId: books.bankAccountId, csv });
    await w.ok("PATCH", `/api/invoices/${twin.id}/payment`, paidFrom(books, "2026-04-21", "100.00"));
    const money = w.persistence.moneyRepository;
    const halves = async () => money.listInvoiceMovements(w.businessId, twin.id);
    if (lost) await money.updateMovement({ ...(await halves())[1], sourceRef: null }, w.businessId);
    else expect((await halves()).map((movement) => movement.sourceRef)).toEqual([expect.stringMatching(/^answered:2026-04-22:/), expect.stringMatching(/^answered:2026-04-22:/)]);
    expect((await w.ok<{ payment: object }>("GET", `/api/invoices/${twin.id}/review`)).payment).toMatchObject({ bankLinesPence: 10_000 });
    await w.ok("POST", `/api/invoices/${twin.id}/void`, {});
    expect(await waiting()).toEqual([["2026-04-22", "-100.00"]]);
    expect(await w.ok("POST", `${w.base}/statement-imports`, { accountId: books.bankAccountId, csv })).toMatchObject({ imported: 0 });
    await wholeBooks(w, books, -20_000);
  });

  it("refuses it all when the bank's day is in a closed month", async () => {
    await w.ok("POST", `${w.base}/ledger/locks`, { from: "2026-03-22", to: "2026-03-31", kind: "month", reason: "closed" });
    const before = await balancesOf(w);
    expect((await w.call("POST", `/api/invoices/${invoice.id}/void`, {})).status).toBe(409);
    expect((await w.call<Refusal>("POST", `/api/invoices/${invoice.id}/correct`, { seen: (await now()).updatedAt })).body.error?.code).toBe("CORRECTION_CLOSED");
    expect(await balancesOf(w)).toEqual(before);
    expect(await live()).toHaveLength(2);
  });
});
