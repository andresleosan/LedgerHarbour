/** What an account had when it began: said once, in the books from that moment, taken from the first statement when the owner agrees, and carried to the next year. */
import { randomUUID } from "node:crypto";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../../src/modules/auth/session", async (original) => ({ ...(await original<object>()), getCurrentIdentity: async () => ((globalThis as { __acceptance?: { identity?: unknown } }).__acceptance?.identity ?? null) }));
vi.mock("../../../src/modules/persistence/repository-factory", async (original) => {
  const actual = await original<typeof import("../../../src/modules/persistence/repository-factory")>();
  return { ...actual, getPersistenceContext: () => (globalThis as { __acceptance?: { persistence?: ReturnType<typeof actual.getPersistenceContext> } }).__acceptance?.persistence ?? actual.getPersistenceContext() };
});

import type { MoneyAccountWithOpening } from "../../../src/modules/accounting/money-service";
import type { StatementPreview } from "../../../src/modules/accounting/statement-import-service";
import type { ConfirmedReading, StatementReadingView } from "../../../src/modules/bank/statement-pdf";
import type { Reconciliation } from "../../../src/modules/bank/statement-periods";
import { openBooks, type OpenBooks } from "../../acceptance/books";
import { uploadForm } from "../../acceptance/c1-flows";
import { createWorld, pinDate, type AcceptanceMode, type World } from "../../acceptance/harness";
import { balancesOf, importLines, wholeBooks } from "../../helpers/whole-books";

describe.each(["memory", "postgres"] as AcceptanceMode[])("the opening balance of an account (%s)", (mode) => {
  let w: World;
  let books: OpenBooks;
  let restoreDate: () => void;

  beforeEach(async () => {
    restoreDate = pinDate("2026-12-31T10:00:00.000Z");
    w = await createWorld(mode, "opening");
    books = await openBooks(w, "S1");
    // On PostgreSQL the notices only see this world when a bank route loads the registry first (see s2-book.test.ts).
    await w.ok("GET", `${w.base}/bank/open-items`);
  }, 120_000);
  afterEach(async () => { restoreDate(); await w.close(); });

  const setOpening = (amount: string, yearId = books.yearId) => w.call("PATCH", `${w.base}/money-accounts/${books.bankAccountId}`, { openingBalance: { yearId, amount } });
  const openingOf = async (yearId = books.yearId) => (await w.ok<MoneyAccountWithOpening[]>("GET", `${w.base}/money-accounts?yearId=${yearId}`)).find((account) => account.id === books.bankAccountId)!.openingBalance;
  const position = (pence: number) => w.ok("POST", `${w.base}/year-end/${books.yearId}`, { action: "opening_position", input: { bank: [{ accountId: books.bankAccountId, pence }], stockPence: 0, unpaidSuppliers: [] } });

  /** A statement the reader has read, waiting for the owner. */
  const statement = async (start: string, end: string, opening: string, closing: string, lines: Array<[string, string, string]>): Promise<string> => {
    const uploaded = await w.ok<{ id: string; document?: { id: string } }>("POST", `${w.base}/documents`, undefined, { raw: uploadForm(`statement-${start}.pdf`, `statement ${start}`) });
    const now = new Date().toISOString();
    const id = randomUUID();
    await w.persistence.statementReadingRepository.create({
      id, businessId: w.businessId, documentId: uploaded.document?.id ?? uploaded.id, sha256: id.replace(/-/g, "").padEnd(64, "0"), status: "ready", attempts: 1,
      reading: { bankName: "Example Bank", accountNumber: "", periodStart: start, periodEnd: end, openingBalance: opening, closingBalance: closing, pages: [{ page: 1, openingBalance: opening, closingBalance: closing, lines: lines.map(([date, description, amount]) => ({ date, description, amount, balance: "" })) }] },
      accountNumberEncrypted: null, corrections: [], failure: null, moneyAccountId: null, statementPeriodId: null, createdBy: w.ownerId, startedAt: now, createdAt: now, updatedAt: now,
    });
    return id;
  };
  const confirm = (id: string, extra: object = {}) => w.ok<ConfirmedReading>("POST", `${w.base}/statement-readings/${id}/confirm`, { accountId: books.bankAccountId, ...extra });
  const december = () => statement("2026-12-01", "2026-12-31", "4210.55", "4110.55", [["2026-12-05", "COSTLESS", "-100.00"]]);

  it("is in the books as soon as it is saved, once, wherever it is said", async () => {
    expect((await setOpening("1000.00")).status).toBe(200);
    await wholeBooks(w, books, 100000);
    await position(100000);
    await wholeBooks(w, books, 100000);
    // The last word is the one that counts, from either screen.
    await position(120000);
    expect(await openingOf()).toBe("1200.00");
    await wholeBooks(w, books, 120000);
    expect((await setOpening("900.00")).status).toBe(200);
    await wholeBooks(w, books, 90000);
    await importLines(w, books, [["2026-12-02", "COSTLESS", "-50.00"]]);
    await wholeBooks(w, books, 85000);
    expect((await balancesOf(w)).owner_capital).toBe(-90000);
    expect((await setOpening("0.00")).status).toBe(200);
    await wholeBooks(w, books, -5000);
  }, 120_000);

  it("goes on into the next year with what the account closed with", async () => {
    await setOpening("1000.00");
    await importLines(w, books, [["2026-12-02", "COSTLESS", "-100.00"]]);
    await w.ok("PATCH", `${w.base}/financial-years/${books.yearId}`, { status: "closed" });
    const next = await w.ok<{ id: string }>("POST", `${w.base}/financial-years`, { startDate: "2027-01-01", endDate: "2027-12-31" });
    expect(await openingOf(next.id)).toBe("900.00");
    await w.ok("POST", `${w.base}/movements`, { accountId: books.bankAccountId, date: "2027-01-04", narrative: "Bread", headingId: books.headings["Stock bought"], amount: "-100.00" });
    const summary = await w.ok<{ byAccount: Array<{ accountId: string; closingPence: number }> }>("GET", `${w.base}/financial-years/${next.id}/summary`);
    expect(summary.byAccount.find((row) => row.accountId === books.bankAccountId)?.closingPence).toBe(80000);
    expect((await balancesOf(w))[`bank:${books.bankAccountId}`]).toBe(80000);
    // It comes from the year before, so it is not written by hand a second time.
    expect((await setOpening("5.00", next.id)).status).toBe(409);
  }, 120_000);

  it("is offered from the first statement, and kept when an earlier one arrives", async () => {
    await importLines(w, books, [["2026-11-20", "NOVEMBER CARD", "-10.00"]]);
    const id = await december();
    const view = await w.ok<StatementReadingView>("GET", `${w.base}/statement-readings/${id}`);
    expect(view.opening).toEqual({ date: "2026-12-01", pence: 421055, newAccount: true, accountIds: [books.bankAccountId] });
    await confirm(id, { setOpening: true });
    // The balance on 1 December is the statement's, with what was already in the books before it.
    expect(await openingOf()).toBe("4220.55");
    await wholeBooks(w, books, 411055);

    const earlier = await statement("2026-11-01", "2026-11-30", "3000.00", "4210.55", [["2026-11-20", "NOVEMBER CARD", "-10.00"], ["2026-11-25", "TAKINGS", "1220.55"]]);
    expect((await w.ok<StatementReadingView>("GET", `${w.base}/statement-readings/${earlier}`)).opening?.accountIds).toEqual([]);
    await confirm(earlier);
    expect(await openingOf()).toBe("3000.00");
    await wholeBooks(w, books, 411055);
  }, 120_000);

  it("is left alone when the owner says no, and never written over one put by hand", async () => {
    await confirm(await december());
    expect(await openingOf()).toBe("0.00");
    await wholeBooks(w, books, -10000);

    await setOpening("50.00");
    const earlier = await statement("2026-11-01", "2026-11-30", "3000.00", "2990.00", [["2026-11-20", "NOVEMBER CARD", "-10.00"]]);
    expect((await w.ok<StatementReadingView>("GET", `${w.base}/statement-readings/${earlier}`)).opening?.accountIds).toEqual([]);
    await confirm(earlier, { setOpening: true });
    expect(await openingOf()).toBe("50.00");
    await wholeBooks(w, books, 5000 - 10000 - 1000);
  }, 120_000);

  // ---- The same first statement, brought as a CSV.
  const csv = (...lines: string[]) => ["Date,Description,Amount,Balance", ...lines].join("\n");
  const withBalances = (file: string) => ({ accountId: books.bankAccountId, csv: file });
  const preview = (file: string) => w.ok<StatementPreview>("POST", `${w.base}/statement-imports/preview`, withBalances(file));
  const importCsv = (file: string, extra: object = {}) => w.ok("POST", `${w.base}/statement-imports`, { ...withBalances(file), ...extra });
  const periods = () => w.ok<Reconciliation[]>("GET", `${w.base}/bank/periods`);
  const balances = async (start: string, openingPence: number, closingPence: number, extra: object = {}) =>
    w.ok<Reconciliation>("PATCH", `${w.base}/bank/periods/${(await periods()).find(({ period }) => period.periodStart === start)!.period.id}`, { action: "balances", openingPence, closingPence, ...extra });
  const DECEMBER = csv("2026-12-01,TAKINGS,620.00,1620.00", "2026-12-04,BEER BARON,-310.00,1310.00", "2026-12-12,TAKINGS,480.00,1790.00");
  const NOVEMBER = csv("2026-11-20,CARD FEE,-10.00,890.00", "2026-11-25,TAKINGS,110.00,1000.00");

  it("comes with a CSV that has the balance on every line, as it does with the PDF", async () => {
    expect(await preview(DECEMBER)).toMatchObject({ period: { openingPence: 100000, closingPence: 179000 }, opening: { date: "2026-12-01", pence: 100000 } });
    await importCsv(DECEMBER, { setOpening: true });
    expect(await openingOf()).toBe("1000.00");
    await wholeBooks(w, books, 179000);
    expect((await periods()).map((item) => item.ties)).toEqual([true]);
    // Only the first statement says it; an earlier one moves it to its own day.
    expect((await preview(NOVEMBER)).opening).toBeNull();
    await importCsv(NOVEMBER, { setOpening: true });
    expect(await openingOf()).toBe("900.00");
    await wholeBooks(w, books, 179000);
  }, 120_000);

  it("is left alone by a CSV when the owner says no or had put one", async () => {
    await importCsv(DECEMBER);
    expect(await openingOf()).toBe("0.00");
    await wholeBooks(w, books, 79000);
    await setOpening("50.00");
    expect((await preview(NOVEMBER)).opening).toBeNull();
    await importCsv(NOVEMBER, { setOpening: true });
    expect(await openingOf()).toBe("50.00");
    await wholeBooks(w, books, 5000 + 79000 + 10000);
  }, 120_000);

  it("comes with the balances typed later, and until then the notices say that they are missing", async () => {
    await importLines(w, books, [["2026-12-01", "TAKINGS", "620.00"], ["2026-12-04", "BEER BARON", "-310.00"]]);
    await wholeBooks(w, books, 31000);
    const bankNotices = async () => (await w.ok<{ items: Array<{ kind: string; es: { title: string } }> }>("GET", `${w.base}/inbox`)).items.filter((item) => item.kind.startsWith("bank_") && item.kind !== "bank_lines_to_code").map((item) => [item.kind, item.es.title]);
    expect(await bankNotices()).toEqual([["bank_balances_missing", "Faltan los saldos de 1 extracto"]]);

    expect((await periods()).map((item) => item.startsAccount)).toEqual([true]);
    expect((await balances("2026-12-01", 100000, 131000, { setOpening: true })).ties).toBe(true);
    expect(await openingOf()).toBe("1000.00");
    await wholeBooks(w, books, 131000);
    expect(await bankNotices()).toEqual([]);

    // The next one only says its own balances, unless it comes from before.
    await importLines(w, books, [["2026-11-25", "TAKINGS", "110.00"]]);
    expect((await periods()).map((item) => item.startsAccount ?? false)).toEqual([false, false]);
    await balances("2026-11-25", 89000, 100000, { setOpening: true });
    expect(await openingOf()).toBe("890.00");
    await wholeBooks(w, books, 131000);
  }, 120_000);

  it("is not written by the balances typed later once the start of the year is filed", async () => {
    await importLines(w, books, [["2026-12-01", "TAKINGS", "620.00"]]);
    await w.persistence.ledgerStore.lock(w.businessId, { from: "2026-01-01", to: "2026-03-31", kind: "gst_period", reason: "Q1 filed" }, w.ownerId);
    expect((await periods()).map((item) => item.startsAccount ?? false)).toEqual([false]);
    await balances("2026-12-01", 100000, 162000, { setOpening: true });
    expect(await openingOf()).toBe("0.00");
    await wholeBooks(w, books, 62000);
  }, 120_000);

  it("keeps matching a CSV downloaded before its last day was over, once the next one brings the rest of that day", async () => {
    await importCsv(csv("2026-12-01,TAKINGS,620.00,1620.00", "2026-12-04,BEER BARON,-310.00,1310.00"), { setOpening: true });
    await importCsv(csv("2026-12-04,BEER BARON,-310.00,1310.00", "2026-12-04,LEMON STALL,-4.50,1305.50", "2026-12-06,TAKINGS,10.00,1315.50"));
    await wholeBooks(w, books, 131550);
    expect((await periods()).map((item) => [item.period.periodEnd, item.period.closingPence, item.ties])).toEqual([["2026-12-04", 130550, true], ["2026-12-06", 131550, true]]);
  }, 120_000);
});
