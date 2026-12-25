/** A paper that arrives after its line in the statement: one purchase, one payment and one cost, however it is approved and undone. */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("../../../src/modules/auth/session", async (original) => ({ ...(await original<object>()), getCurrentIdentity: async () => ((globalThis as { __acceptance?: { identity?: unknown } }).__acceptance?.identity ?? null) }));
vi.mock("../../../src/modules/persistence/repository-factory", async (original) => {
  const actual = await original<typeof import("../../../src/modules/persistence/repository-factory")>();
  return { ...actual, getPersistenceContext: () => (globalThis as { __acceptance?: { persistence?: ReturnType<typeof actual.getPersistenceContext> } }).__acceptance?.persistence ?? actual.getPersistenceContext() };
});

// First, so that what tells an invoice about its payments reads this file's books in PostgreSQL too.
import "../../../src/modules/registry";
import type { Movement } from "../../../src/modules/accounting/money-repository";
import type { Invoice } from "../../../src/modules/invoices/invoice-service";
import type { InvoiceId } from "../../../src/modules/invoices/ocr-provider";
import { openBooks, type OpenBooks } from "../../acceptance/books";
import { createWorld, pinDate, type AcceptanceMode, type World } from "../../acceptance/harness";
import { approve, balancesOf, importLines, movementsOf, paidFrom, paper, wholeBooks } from "../../helpers/whole-books";

describe.each(["memory", "postgres"] as AcceptanceMode[])("a paper after its bank line (%s)", (mode) => {
  let w: World;
  let books: OpenBooks;
  let restoreDate: () => void;
  let lines: Record<string, Movement>;
  /** What the bank's own app says at the end, whatever is filed here. */
  const BANK = 100000 - 9645 - 4000 - 7700 - 7700 - 5000 + 2100 - 3030;
  const stored = async (invoice: Invoice) => (await w.persistence.invoiceRepository.findById(invoice.id as InvoiceId))!;
  const code = (line: Movement, heading: string) => w.ok("PATCH", `${w.base}/statement-imports/tray/${line.id}`, { headingId: books.headings[heading] });
  const waiting = async () => (await w.ok<Movement[]>("GET", `${w.base}/statement-imports/tray?yearId=${books.yearId}`)).map((line) => line.narrative);
  const balanced = () => wholeBooks(w, books, BANK);
  /** The match is let go as from the bank's page, and the invoice voided. */
  const takeBack = async (invoice: Invoice, line: Movement) => {
    await w.ok("POST", `${w.base}/bank/allocations`, { movementId: line.id, parts: [{ source: "purchase_invoice", itemId: invoice.id, amountPence: 0 }] });
    await w.ok("POST", `/api/invoices/${invoice.id}/void`, {});
  };

  beforeAll(async () => {
    restoreDate = pinDate("2026-12-28T10:00:00.000Z");
    w = await createWorld(mode, "after-line");
    books = await openBooks(w, "S1");
    lines = await importLines(w, books, [
      ["2026-12-01", "TAKINGS", "1000.00"], ["2026-12-05", "COSTLESS WHOLESALE", "-96.45"], ["2026-12-06", "CORNER SHOP", "-40.00"], ["2026-12-08", "MILL ONE", "-77.00"],
      ["2026-12-10", "MILL TWO", "-77.00"], ["2026-12-12", "TIDE PLUMBING", "-50.00"], ["2026-12-14", "REFUND MEADOW", "21.00"], ["2026-12-15", "FREIGHT LTD", "-30.30"],
    ]);
    await code(lines.TAKINGS, "Sales");
  }, 120_000);
  afterAll(async () => { restoreDate(); await w.close(); });

  it("joins a receipt paid by card to the line that waits, and leaves it waiting again when it is taken back", async () => {
    const before = await balancesOf(w);
    const receipt = await paper(w, { supplier: "Costless", date: "2026-12-04", total: "96.45", headingId: books.headings["Stock bought"] });
    const approved = await approve(w, receipt.id, paidFrom(books, "2026-12-04", "96.45"));
    expect(approved.status, approved.text).toBe(200);
    // Paid on the bank's day, by the bank's own line.
    expect(approved.body).toMatchObject({ paymentStatus: "paid", paidAccountId: books.bankAccountId, paidOn: "2026-12-05", amountDebited: "96.45" });
    expect((await movementsOf(w, books)).filter((movement) => movement.amount === "-96.45")).toHaveLength(1);
    expect(await waiting()).not.toContain("COSTLESS WHOLESALE");
    expect((await balanced()).profit).toBe(100000 - 9645);
    expect((await balancesOf(w)).trade_creditors ?? 0).toBe(0);

    await takeBack(receipt, lines["COSTLESS WHOLESALE"]);
    expect(await waiting()).toContain("COSTLESS WHOLESALE");
    expect(await balancesOf(w)).toEqual(before);
    await balanced();
  });

  it("joins it to a line already filed as a cost, which goes back to that category when it is taken back", async () => {
    await code(lines["CORNER SHOP"], "Phone");
    const before = await balancesOf(w);
    const profit = (await balanced()).profit;
    const receipt = await paper(w, { supplier: "Corner Shop", date: "2026-12-06", total: "40.00", headingId: books.headings["Stock bought"] });
    expect((await approve(w, receipt.id, paidFrom(books, "2026-12-06", "40.00"))).status).toBe(200);
    // The cost is there once, where the invoice says.
    expect(await balanced()).toMatchObject({ profit });
    const after = await balancesOf(w);
    expect([after["expense.office"] ?? 0, after["cos.purchases"]]).toEqual([0, 4000]);

    await takeBack(receipt, lines["CORNER SHOP"]);
    expect(await balancesOf(w)).toEqual(before);
    await balanced();
  });

  // «Deshacer» and «Corregir» (../../../src/modules/invoices/undo-approval.ts, correct-invoice.ts).
  it.each([["paid from the bank", "COSTLESS WHOLESALE", null], ["paid from the bank, whose line was a cost already", "CORNER SHOP", "Phone"], ["said not to be paid, and then which line it was", "TIDE PLUMBING", "Premises"]] as const)("undone or corrected, the line that the approval joined is as it was: %s", async (how, name, heading) => {
    const line = lines[name];
    if (heading && name !== "CORNER SHOP") await code(line, heading);
    const asItWas = async () => ({ balances: await balancesOf(w), line: await w.persistence.moneyRepository.findMovement(line.id, w.businessId), joined: await w.persistence.bankRepository.listAllocationsForMovement(w.businessId, line.id), waiting: await waiting() });
    const before = await asItWas();
    const { profit } = await balanced();
    const amount = line.amount.replace("-", "");
    const invoice = await paper(w, { supplier: "Taken Back", date: line.movementDate, total: amount, headingId: books.headings["Stock bought"] });
    const payment = how.startsWith("said") ? { status: "unpaid", bankLine: line.id } : paidFrom(books, line.movementDate, amount);
    // It does not name the supplier, so it is said once; brought back to review, it is known.
    const approved = await approve(w, invoice.id, { ...payment, bankLine: line.id });
    expect(approved.body.paymentStatus, approved.text).toBe("paid");
    // The same statement brought in again finds the bank's own line, which stays whatever becomes of the invoice.
    await w.ok("POST", `${w.base}/statement-imports`, { accountId: books.bankAccountId, csv: `Date,Description,Amount\n${line.movementDate},${name},${line.amount}\n` });

    const undone = await w.call<Invoice>("POST", `/api/invoices/${invoice.id}/undo-approval`, { approvedAt: approved.body.updatedAt });
    expect(undone.status, undone.text).toBe(200);
    expect(await asItWas()).toEqual(before);
    expect(await balanced()).toMatchObject({ profit });

    const again = await approve(w, invoice.id, payment);
    expect(again.body.paymentStatus, again.text).toBe("paid");
    const corrected = await w.call<Invoice>("POST", `/api/invoices/${invoice.id}/correct`, { seen: again.body.updatedAt });
    expect(corrected.status, corrected.text).toBe(200);
    expect(await asItWas()).toEqual(before);
    expect(await balanced()).toMatchObject({ profit });
    // What was said about its payment is proposed again, on the day of the bank.
    expect((await stored(invoice)).correctedFrom).toMatchObject({ paymentStatus: "paid", paidOn: line.movementDate });
    if (heading && name !== "CORNER SHOP") await w.persistence.moneyRepository.updateMovement({ ...line, headingId: null, updatedAt: new Date().toISOString() }, w.businessId);
  });

  // The bank took what it took, whatever is put right on the paper: without asking, the line would stay and a second payment be written.
  it.each([["undone", "COSTLESS WHOLESALE"], ["corrected", "COSTLESS WHOLESALE"], ["corrected", "CORNER SHOP"]])("%s and put right with another total or date, it is asked whether %s is still its payment", async (how, name) => {
    const line = lines[name];
    const amount = line.amount.replace("-", "");
    const before = await balancesOf(w);
    const invoice = await paper(w, { supplier: "Put Right", date: line.movementDate, total: amount, headingId: books.headings["Stock bought"] });
    const takenBack = async (approved: Invoice) => w.ok<Invoice>("POST", `/api/invoices/${invoice.id}/${how === "undone" ? "undo-approval" : "correct"}`, how === "undone" ? { approvedAt: approved.updatedAt } : { seen: approved.updatedAt });
    const putRight = (invoiceDate: string, total: string) => w.ok("PATCH", `/api/invoices/${invoice.id}/review`, { invoiceDate, total, coding: [{ headingId: books.headings["Stock bought"], amount: total, gstTreatment: "exempt" }] });
    const asksAbout = async (payment: object) => {
      const asked = await approve(w, invoice.id, payment);
      expect([asked.status, asked.body.error?.code, asked.body.lines?.map((one) => one.narrative)]).toEqual([409, "PAYMENT_LINE_CHOICE", [name]]);
      expect(await balancesOf(w)).toEqual(before);
    };
    await takenBack((await approve(w, invoice.id, paidFrom(books, line.movementDate, amount, { bankLine: line.id }))).body);
    await putRight(line.movementDate, "35.00");
    await asksAbout(paidFrom(books, line.movementDate, "35.00"));
    // A line that is a cost already would be counted beside the invoice too; one that waits is still asked about in «Por revisar».
    if (name === "CORNER SHOP") await asksAbout({ status: "unpaid" });
    const again = await approve(w, invoice.id, { ...paidFrom(books, line.movementDate, "35.00"), bankLine: line.id });
    expect(again.body, again.text).toMatchObject({ paymentStatus: "paid", paidOn: line.movementDate, amountDebited: amount });
    expect((await movementsOf(w, books)).filter((movement) => movement.origin === "invoice")).toEqual([]);
    await balanced();

    await takenBack(again.body);
    await putRight("2026-10-05", amount);
    await asksAbout(paidFrom(books, "2026-10-05", amount));
    // Nothing is left of it, and the line is as it was.
    await w.ok("POST", `/api/invoices/${invoice.id}/discard`, {});
    expect(await balancesOf(w)).toEqual(before);
  });

  it("part of its line, in a month closed since, keeps it from being corrected", async () => {
    const line = lines["COSTLESS WHOLESALE"];
    const invoice = await paper(w, { supplier: "Costless", date: "2026-11-10", total: "96.45", headingId: books.headings["Stock bought"] });
    expect((await approve(w, invoice.id, paidFrom(books, "2026-12-05", "96.45"))).status).toBe(200);
    await w.ok("POST", `${w.base}/bank/allocations`, { movementId: line.id, parts: [{ source: "purchase_invoice", itemId: invoice.id, amountPence: -4000 }] });
    const month = { from: "2026-12-01", to: "2026-12-31" };
    await w.ok("POST", `${w.base}/ledger/locks`, { ...month, kind: "month", reason: "month closed" });
    const before = await balancesOf(w);
    const refused = await w.call<{ error?: { code: string } }>("POST", `/api/invoices/${invoice.id}/correct`, { seen: (await stored(invoice)).updatedAt });
    expect([refused.status, refused.body.error?.code]).toEqual([409, "CORRECTION_CLOSED"]);
    expect(await balancesOf(w)).toEqual(before);
    await w.ok("POST", `${w.base}/ledger/locks/unlock`, { ...month, reason: "a correction" });
    expect((await w.call("POST", `/api/invoices/${invoice.id}/correct`, { seen: (await stored(invoice)).updatedAt })).status).toBe(200);
    expect(await waiting()).toContain("COSTLESS WHOLESALE");
    await w.ok("POST", `/api/invoices/${invoice.id}/discard`, {});
    await balanced();
  });

  it("a line joined to it later is somebody else's decision: neither undoes it without being told", async () => {
    const line = lines["COSTLESS WHOLESALE"];
    const invoice = await paper(w, { supplier: "Costless", date: "2026-12-04", total: "96.45", headingId: books.headings["Stock bought"] });
    const approved = await approve(w, invoice.id, paidFrom(books, "2026-12-04", "96.45"));
    const join = (amountPence: number) => w.ok("POST", `${w.base}/bank/allocations`, { movementId: line.id, parts: [{ source: "purchase_invoice", itemId: invoice.id, amountPence }] });
    await join(0);
    await join(-9645);
    expect((await w.call("POST", `/api/invoices/${invoice.id}/undo-approval`, { approvedAt: approved.body.updatedAt })).status).toBe(409);
    const refused = await w.call<{ error?: { code: string } }>("POST", `/api/invoices/${invoice.id}/correct`, { seen: (await stored(invoice)).updatedAt });
    expect([refused.status, refused.body.error?.code]).toEqual([409, "CORRECTION_BANK"]);
    expect((await stored(invoice)).reviewState).toBe("approved");
    await takeBack(invoice, line);
  });

  it("asks which line it was when several fit, and takes the answer or a payment of its own", async () => {
    const pay = paidFrom(books, "2026-12-09", "77.00");
    const first = await paper(w, { supplier: "Old Mill", date: "2026-12-09", total: "77.00", headingId: books.headings["Stock bought"] });
    const before = await balancesOf(w);
    const asked = await approve(w, first.id, pay);
    expect([asked.status, asked.body.error?.code]).toEqual([409, "PAYMENT_LINE_CHOICE"]);
    expect(asked.body.lines?.map((line) => [line.date, line.narrative])).toEqual([["2026-12-08", "MILL ONE"], ["2026-12-10", "MILL TWO"]]);
    expect(await balancesOf(w)).toEqual(before);
    expect((await stored(first)).reviewState).not.toBe("approved");

    expect((await approve(w, first.id, { ...pay, bankLine: lines["MILL TWO"].id })).body.paidOn).toBe("2026-12-10");
    // The one that is left is alone now, so the next paper needs no question.
    const second = await paper(w, { supplier: "Old Mill", date: "2026-12-09", total: "77.00", number: "N-second", headingId: books.headings["Stock bought"] });
    expect((await approve(w, second.id, pay)).body.paidOn).toBe("2026-12-08");
    expect((await balanced()).bank).toBe(BANK);
    // A line that already pays an invoice pays no other.
    const third = await paper(w, { supplier: "Old Mill", date: "2026-12-09", total: "77.00", number: "N-third", headingId: books.headings["Stock bought"] });
    expect((await approve(w, third.id, { ...pay, bankLine: lines["MILL ONE"].id })).body.error?.code).toBe("INVALID_PAYMENT");
    expect((await stored(third)).reviewState).not.toBe("approved");
  });

  it("an invoice said not to be paid, whose line is already a cost, is asked about instead of counted twice", async () => {
    await code(lines["TIDE PLUMBING"], "Premises");
    const profit = (await balanced()).profit;
    const invoice = await paper(w, { supplier: "Tide Plumbing", date: "2026-12-02", total: "50.00", headingId: books.headings.Premises });
    const asked = await approve(w, invoice.id, { status: "unpaid" });
    expect([asked.status, asked.body.error?.code, asked.body.lines?.map((line) => line.narrative)]).toEqual([409, "PAYMENT_LINE_CHOICE", ["TIDE PLUMBING"]]);
    const approved = await approve(w, invoice.id, { status: "unpaid", bankLine: lines["TIDE PLUMBING"].id });
    expect(approved.body).toMatchObject({ paymentStatus: "paid", paidOn: "2026-12-12", amountDebited: "50.00" });
    expect(await balanced()).toMatchObject({ profit });

    // The line goes: the invoice is owed, and its cost is still there once.
    const { [`bank:${books.bankAccountId}`]: bank } = await balancesOf(w);
    await w.ok("DELETE", `${w.base}/statement-imports/tray/${lines["TIDE PLUMBING"].id}`);
    expect((await stored(invoice)).paymentStatus).toBe("unpaid");
    const after = await balancesOf(w);
    expect([after.trade_creditors, after[`bank:${books.bankAccountId}`]]).toEqual([-5000, bank + 5000]);
    // Brought back by the same statement, it is offered as its payment.
    await w.ok("POST", `/api/invoices/${invoice.id}/void`, {});
    await w.persistence.moneyRepository.updateMovement({ ...lines["TIDE PLUMBING"], headingId: null, deletedAt: null, updatedAt: new Date().toISOString() }, w.businessId);
    await code(lines["TIDE PLUMBING"], "Premises");
    expect(await balanced()).toMatchObject({ profit });
    // Another purchase of the same amount, still to be paid: the owner says so and it goes in as they say.
    const other = await paper(w, { supplier: "Harbour Paints", date: "2026-12-11", total: "50.00", headingId: books.headings.Premises });
    expect((await approve(w, other.id, { status: "unpaid", bankLine: "none" })).body.paymentStatus).toBe("unpaid");
    expect(await balanced()).toMatchObject({ profit: profit - 5000 });
    await w.ok("POST", `/api/invoices/${other.id}/void`, {});
  });

  it("joins a refund to its line, and a payment with several categories to one line", async () => {
    const { profit } = await balanced();
    const note = await paper(w, { supplier: "Meadow Lane", date: "2026-12-13", total: "21.00", kind: "credit_note", headingId: books.headings["Stock bought"] });
    expect((await approve(w, note.id, paidFrom(books, "2026-12-13", "21.00"))).body.paidOn).toBe("2026-12-14");
    const split = await paper(w, { supplier: "Freight", date: "2026-12-15", total: "30.30", headingId: "", split: [{ headingId: books.headings["Freight in"], amount: "20.20" }, { headingId: books.headings.Phone, amount: "10.10" }] });
    expect((await approve(w, split.id, paidFrom(books, "2026-12-15", "30.30"))).body.paymentStatus).toBe("paid");
    expect((await movementsOf(w, books)).filter((movement) => movement.origin === "invoice")).toEqual([]);
    expect(await balanced()).toMatchObject({ profit: profit + 2100 - 3030 });
  });

  it("asks before it joins the payment of another shop, and sends the line of a voided invoice back to review", async () => {
    const beer = (await importLines(w, books, [["2026-12-24", "BEER BARON LTD", "-310.00"]]))["BEER BARON LTD"];
    await code(beer, "Stock bought");
    const before = await balancesOf(w);
    const pay = (extra: object = {}) => paidFrom(books, "2026-12-26", "310.00", extra);
    const fridge = await paper(w, { supplier: "Fridge Repairs", date: "2026-12-26", total: "310.00", headingId: books.headings.Premises });
    const asked = await approve(w, fridge.id, pay());
    expect([asked.status, asked.body.error?.code, asked.body.lines?.map((line) => line.narrative)]).toEqual([409, "PAYMENT_LINE_CHOICE", ["BEER BARON LTD"]]);
    expect(await balancesOf(w)).toEqual(before);
    expect((await approve(w, fridge.id, pay({ bankLine: "none" }))).body.paidOn).toBe("2026-12-26");
    await w.ok("POST", `/api/invoices/${fridge.id}/void`, {});
    expect(await balancesOf(w)).toEqual(before);

    // The one it names needs no question.
    const drinks = await paper(w, { supplier: "Beer Baron", date: "2026-12-23", total: "310.00", headingId: books.headings["Stock bought"] });
    expect((await approve(w, drinks.id, paidFrom(books, "2026-12-23", "310.00"))).body.paidOn).toBe("2026-12-24");
    await w.ok("POST", `/api/invoices/${drinks.id}/void`, {});
    expect(await waiting()).toContain("BEER BARON LTD");
    expect(await w.persistence.moneyRepository.findMovement(beer.id, w.businessId)).toMatchObject({ headingId: null });
    await w.ok("DELETE", `${w.base}/statement-imports/tray/${beer.id}`);
  });

  it("a payment with no line near it is written as before", async () => {
    const invoice = await paper(w, { supplier: "Far Away", date: "2026-11-02", total: "96.45", headingId: books.headings["Stock bought"] });
    expect((await approve(w, invoice.id, paidFrom(books, "2026-11-02", "96.45"))).status).toBe(200);
    expect((await movementsOf(w, books)).filter((movement) => movement.origin === "invoice").map((movement) => movement.amount)).toEqual(["-96.45"]);
    await wholeBooks(w, books, BANK - 9645);
  });

  it("marking an invoice as paid later finds the line too", async () => {
    const { profit } = await wholeBooks(w, books, BANK - 9645);
    await w.ok("POST", `${w.base}/statement-imports`, { accountId: books.bankAccountId, csv: "Date,Description,Amount\n2026-12-20,PEAR TREE,-12.00\n" });
    const line = (await movementsOf(w, books)).find((movement) => movement.narrative === "PEAR TREE")!;
    const invoice = await paper(w, { supplier: "Pear Tree", date: "2026-12-18", total: "12.00", headingId: books.headings["Stock bought"] });
    expect((await approve(w, invoice.id, { status: "unpaid" })).status).toBe(200);
    const paid = await w.ok<Invoice>("PATCH", `/api/invoices/${invoice.id}/payment`, paidFrom(books, "2026-12-18", "12.00"));
    expect(paid.paidOn).toBe(line.movementDate);
    expect(await wholeBooks(w, books, BANK - 9645 - 1200)).toMatchObject({ profit: profit - 1200 });
  });
});
