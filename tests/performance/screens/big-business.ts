/** An invented business with two years of papers and bank lines, entered through the same routes and services as the app's. */
import { randomUUID } from "node:crypto";

import type { PGlite } from "@electric-sql/pglite";

import { codeStatementMovement } from "../../../src/modules/accounting/statement-import-service";
import { reviewDependencies } from "../../../src/modules/bank/review-route-support";
import { createInvoiceFromOcr } from "../../../src/modules/invoices/invoice-service";
import { OCR_FIELD_NAMES, type DocumentId, type OcrResult } from "../../../src/modules/invoices/ocr-provider";
import type { World } from "../../acceptance/harness";
import { openBooks, type OpenBooks } from "../../acceptance/books";
import { csvOf, issueSale, type StatementLine } from "../../acceptance/s2-flows";
import type { FilledWorld } from "./world";

export interface BusinessSize {
  suppliers: number;
  /** Papers with their invoice, all told. */
  invoices: number;
  /** How many of them wait for the owner. */
  invoicesToReview: number;
  sales: number;
  movements: number;
  /** How many of them wait for a category. */
  linesToReview: number;
  /** Bank lines that pay a supplier's invoice. */
  payments: number;
}

export const BIG: BusinessSize = { suppliers: 60, invoices: 400, invoicesToReview: 60, sales: 40, movements: 1500, linesToReview: 30, payments: 120 };
export const SMALL: BusinessSize = { suppliers: 6, invoices: 24, invoicesToReview: 6, sales: 4, movements: 72, linesToReview: 6, payments: 6 };

const MONTHS = 24;
const EXPENSES = ["Stock bought", "Freight in", "Premises", "Staff costs", "Phone"];
const pad = (value: number) => String(value).padStart(2, "0");
const day = (month: number, date: number) => `${2025 + Math.floor(month / 12)}-${pad((month % 12) + 1)}-${pad(date)}`;
const lastDay = (month: number) => new Date(Date.UTC(2025, month + 1, 0)).toISOString().slice(0, 10);

export async function fillBusiness(world: FilledWorld, size: BusinessSize, database: PGlite): Promise<OpenBooks> {
  const { persistence, businessId, base, ownerId } = world;
  const books = await openBooks(world as World, "S2");
  await world.ok("PUT", `${base}/profile`, { identifiers: { gstNumber: "INVENTED-GST-1", tin: "INVENTED-TIN-1" } });
  // Written straight to the books: the app opens a year only when the one before is closed, and here both are filled at once.
  await database.exec("DROP INDEX financial_years_one_open_per_business");
  const now = new Date().toISOString();
  const lastYear = await persistence.moneyRepository.createYear({ id: randomUUID(), businessId, startDate: "2025-01-01", endDate: "2025-12-31", status: "open", createdAt: now, updatedAt: now });

  const invoiceIds: string[] = [];
  for (let index = 0; index < size.invoices; index += 1) {
    const id = randomUUID();
    const waits = index >= size.invoices - size.invoicesToReview;
    const month = waits ? 22 + (index % 2) : index % 22;
    const date = day(month, 1 + (index * 7) % 18);
    const total = 20 + (index % 180);
    const currency = index % 23 === 7 ? "EUR" : "GBP";
    await persistence.documentRepository.create({
      id, businessId, uploaderId: ownerId, privateObjectKey: `private/${id}`, originalFileName: `paper-${index}.pdf`, originalMimeType: "application/pdf",
      originalSizeBytes: 4000, checksum: `checksum-${id}`, status: "needs_review", createdAt: `${date}T10:00:00.000Z`,
    });
    const fields = { supplier: `Invented Supplier ${index % size.suppliers}`, invoiceNumber: `N-${index}`, invoiceDate: date, dueDate: null, subtotal: null, taxAmount: null, total: `${total}.00`, currencyReference: currency, expenseCategoryReference: null, notes: null };
    const reading: OcrResult = { fields, confidence: Object.fromEntries(OCR_FIELD_NAMES.map((name) => [name, 0.79])) as OcrResult["confidence"], paper: { kind: "invoice", payment: "unpaid" } };
    const invoice = await createInvoiceFromOcr(businessId, id as DocumentId, reading, {
      tenancyRepository: persistence.tenancyRepository, documentRepository: persistence.documentRepository, invoices: persistence.invoiceRepository, codings: persistence.invoiceCodingRepository,
      headings: persistence.headingRepository, money: persistence.moneyRepository, ledger: persistence.ledgerStore, transaction: persistence.transaction, purchases: persistence.purchasesRepository, profileReader: persistence.profileReader,
    });
    if (waits || currency !== "GBP") continue;
    await world.ok("PATCH", `/api/invoices/${invoice.id}/review`, {
      supplier: fields.supplier, invoiceNumber: fields.invoiceNumber, invoiceDate: date, total: fields.total, currencyReference: "GBP",
      coding: [{ headingId: books.headings[EXPENSES[index % EXPENSES.length]], amount: fields.total, gstTreatment: "exempt" }],
    });
    await world.ok("PATCH", `/api/invoices/${invoice.id}/review`, { action: "approve", payment: { status: "unpaid" } });
    if (index % 31 === 5) await world.ok("POST", `/api/invoices/${invoice.id}/void`, {});
    else invoiceIds.push(invoice.id);
  }

  for (let index = 0; index < size.sales; index += 1) {
    await issueSale(world as World, { key: `K${index}`, customer: `Invented Customer ${index % 8}`, date: day(index % 23, 12), lines: [{ description: "Invented work", netPence: 10_000 + index * 100, treatment: index % 23 >= 18 ? "standard" : "exempt" }] });
  }

  // The bank: a statement a month, whose lines cycle through a few descriptions.
  const perMonth = Math.ceil(size.movements / MONTHS);
  let opening = 500_000;
  let made = 0;
  for (let month = 0; month < MONTHS && made < size.movements; month += 1) {
    const lines: StatementLine[] = [];
    for (let line = 0; line < perMonth && made < size.movements; line += 1, made += 1) {
      const income = line % 3 === 0;
      const pence = 500 + (made * 37) % 9000;
      const waits = made >= size.movements - size.linesToReview;
      lines.push({ date: day(month, 1 + (line % 27)), narrative: `${waits ? "NEW" : income ? "TAKINGS" : "SHOP"} ${pad(made % 40)} REF ${made}`, amountPence: income ? pence : -pence });
    }
    lines.sort((left, right) => left.date.localeCompare(right.date));
    const closing = opening + lines.reduce((sum, line) => sum + line.amountPence, 0);
    await world.ok("POST", `${base}/statement-imports`, { accountId: books.bankAccountId, csv: csvOf(lines), period: { start: day(month, 1), end: lastDay(month), openingPence: opening, closingPence: closing } });
    opening = closing;
  }
  const waiting: Array<{ id: string; narrative: string; amount: string }> = [];
  for (const year of await persistence.moneyRepository.listYears(businessId)) {
    for (const movement of await persistence.moneyRepository.listMovements(businessId, year.id)) if (movement.origin === "statement" && movement.headingId === null) waiting.push(movement);
  }
  const toCode = waiting.filter((line) => !line.narrative.startsWith("NEW"));
  const outgoing = toCode.filter((line) => line.amount.startsWith("-"));
  const paying = outgoing.slice(0, size.payments);
  const chosen = new Set(paying.map((line) => line.id));
  const items = await world.ok<Array<{ source: string; id: string; outstandingPence: number }>>("GET", `${base}/bank/open-items`);
  const payable = items.filter((item) => invoiceIds.includes(item.id));
  for (const [index, line] of paying.entries()) {
    const item = payable[index];
    if (!item) break;
    const pence = Math.min(Math.round(-Number(line.amount) * 100), Math.abs(item.outstandingPence));
    await world.ok("POST", `${base}/bank/allocations`, { movementId: line.id, parts: [{ source: item.source, itemId: item.id, amountPence: pence }] });
  }
  const dependencies = reviewDependencies();
  for (const [index, line] of toCode.filter((candidate) => !chosen.has(candidate.id)).entries()) {
    const out = line.amount.startsWith("-");
    if (out && index % 17 === 0) await world.ok("POST", `${base}/review/${line.id}`, { choice: { kind: "owner_out" }, keepRule: false });
    else await codeStatementMovement(businessId, line.id, books.headings[out ? EXPENSES[index % EXPENSES.length] : "Sales"], world.owner, dependencies);
  }
  await world.ok("POST", `${base}/ledger/locks`, { from: "2025-01-01", to: "2025-01-31", kind: "month", reason: "Closed" });
  await persistence.moneyRepository.updateYear({ ...lastYear, status: "closed" }, businessId);
  await database.exec("CREATE UNIQUE INDEX financial_years_one_open_per_business ON financial_years (business_id) WHERE status = 'open'");
  return books;
}
