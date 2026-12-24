/** What the owner compares: the bank's own balance, the home page, the profit report, the balance sheet and the GST all have to say the same. */
import { expect } from "vitest";

import { loadDashboard } from "../../src/modules/experience/dashboard";
import { runtimeExperienceDependencies } from "../../src/modules/experience/runtime";
import type { Invoice } from "../../src/modules/invoices/invoice-service";
import type { DocumentId } from "../../src/modules/invoices/ocr-provider";
import type { BalanceSheet } from "../../src/modules/reports/balance-sheet";
import type { ProfitAndLoss } from "../../src/modules/reports/profit-and-loss";
import type { Movement } from "../../src/modules/accounting/money-repository";
import type { OpenBooks } from "../acceptance/books";
import { penceOfText, uploadForm } from "../acceptance/c1-flows";
import type { World } from "../acceptance/harness";

const YEAR = { from: "2026-01-01", to: "2026-12-31" };
let serial = 0;

/** Every account that is not at zero, debit positive: the books, to compare a before with an after. */
export async function balancesOf(w: World): Promise<Record<string, number>> {
  return Object.fromEntries([...await w.persistence.ledgerStore.balances(w.businessId, { to: "2027-12-31" })].filter(([, pence]) => pence !== 0).sort());
}

/** Checks the books against each other and returns the figures the owner reads. Today has to be past the last movement. */
export async function wholeBooks(w: World, books: OpenBooks, bankSays: number): Promise<{ profit: number; bank: number }> {
  const entries = await w.persistence.ledgerStore.listEntries(w.businessId, {});
  for (const entry of entries) expect(entry.lines.reduce((sum, line) => sum + line.debitPence - line.creditPence, 0), entry.narrative).toBe(0);
  const balances = await balancesOf(w);
  const movements = await movementsOf(w, books, books.bankAccountId);
  const opening = penceOfText((await w.persistence.moneyRepository.listOpenings(w.businessId, books.yearId)).get(books.bankAccountId) ?? "0.00");
  expect(opening + movements.reduce((sum, movement) => sum + penceOfText(movement.amount), 0), "the movements reach the bank's own balance").toBe(bankSays);
  expect(balances[`bank:${books.bankAccountId}`] ?? 0, "the books say what the bank says").toBe(bankSays);

  const home = await loadDashboard(w.businessId, w.ownerId, await runtimeExperienceDependencies());
  expect(home.bankBalancePence, "the home page says what the bank says").toBe(bankSays);
  const { report } = await w.ok<{ report: ProfitAndLoss }>("GET", `${w.base}/reports/profit-and-loss?from=${YEAR.from}&to=${YEAR.to}`);
  expect(home.profit.pence, "the home page and the profit report agree").toBe(report.netProfit.current.pence);
  const sheet = await w.ok<{ report: BalanceSheet }>("GET", `${w.base}/reports/balance-sheet?at=${YEAR.to}`);
  expect(sheet.report.check, "the balance sheet balances").toMatchObject({ balances: true, differencePence: 0 });
  expect(await w.domainEventFailures()).toBe(0);
  return { profit: home.profit.pence, bank: home.bankBalancePence };
}

export const movementsOf = (w: World, books: OpenBooks, accountId?: string) =>
  w.ok<Movement[]>("GET", `${w.base}/movements?yearId=${books.yearId}${accountId ? `&accountId=${accountId}` : ""}`);

/** Brings in a statement as a CSV and returns its lines as stored, by description. */
export async function importLines(w: World, books: OpenBooks, lines: Array<[date: string, description: string, amount: string]>, period: object = {}): Promise<Record<string, Movement>> {
  const csv = ["Date,Description,Amount", ...lines.map((line) => line.join(","))].join("\n");
  await w.ok("POST", `${w.base}/statement-imports`, { accountId: books.bankAccountId, csv: `${csv}\n`, ...(Object.keys(period).length > 0 ? { period } : {}) });
  return Object.fromEntries((await movementsOf(w, books, books.bankAccountId)).filter((movement) => movement.origin === "statement").map((movement) => [movement.narrative, movement]));
}

/** A paper read and checked, ready to approve. */
export async function paper(w: World, input: { supplier: string; date: string; total: string; headingId: string; kind?: "invoice" | "credit_note"; tax?: string; treatment?: string; number?: string; split?: Array<{ headingId: string; amount: string }> }): Promise<Invoice> {
  serial += 1;
  const uploaded = await w.ok<{ id: string; document?: { id: string } }>("POST", `${w.base}/documents`, undefined, { raw: uploadForm(`supplier-${input.supplier.replace(/ /g, "_")}-${serial}.pdf`, `whole books ${serial}`) });
  const documentId = (uploaded.document?.id ?? uploaded.id) as DocumentId;
  await w.ok("POST", `/api/documents/${documentId}/process`, {});
  const invoice = (await w.persistence.invoiceRepository.findByDocumentId(documentId))!;
  return w.ok<Invoice>("PATCH", `/api/invoices/${invoice.id}/review`, {
    supplier: input.supplier, invoiceNumber: input.number ?? `N-${serial}`, invoiceDate: input.date, total: input.total, taxAmount: input.tax ?? "0.00", subtotal: null, currencyReference: "GBP", kind: input.kind ?? "invoice",
    coding: (input.split ?? [{ headingId: input.headingId, amount: input.total }]).map((line) => ({ ...line, gstTreatment: input.treatment ?? "exempt" })),
  });
}

export interface Refusal { error?: { code: string }; lines?: Array<{ id: string; date: string; narrative: string }> }
export const approve = (w: World, invoiceId: string, payment: object) => w.call<Invoice & Refusal>("PATCH", `/api/invoices/${invoiceId}/review`, { action: "approve", payment });
export const paidFrom = (books: OpenBooks, paidOn: string, amountDebited: string, extra: object = {}) => ({ status: "paid", accountId: books.bankAccountId, paidOn, amountDebited, ...extra });
