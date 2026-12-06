import { describe, expect, it } from "vitest";

import { createTestDatabase } from "../../src/db/test-database";
import type { PostingInput } from "../../src/modules/ledger/contract";
import { createMemoryLedgerStore } from "../../src/modules/ledger/memory-ledger-store";
import { standardChart } from "../../src/modules/ledger/standard-chart";
import { createPersistenceContext } from "../../src/modules/persistence/repository-factory";
import { NotBuiltYet } from "../../src/modules/shared/not-built-yet";
import { agedBalances } from "../../src/modules/reports/aged-balances";
import { balanceSheet } from "../../src/modules/reports/balance-sheet";
import { cashByMonth } from "../../src/modules/reports/cash-by-month";
import { gstAccount } from "../../src/modules/reports/gst-account";
import type { ReportDeps } from "../../src/modules/reports/ledger-read";
import { profitAndLoss } from "../../src/modules/reports/profit-and-loss";
import { syntheticBusiness } from "../helpers/synthetic-books";

const STATEMENT_LINES = 5000;
const DOCUMENTS = 1500;
const LIMIT_MS = 2000;

const sqlText = (value: string) => `'${value.replace(/'/g, "''")}'`;
const day = (offset: number) => new Date(Date.UTC(2025, 0, 1) + offset * 86_400_000).toISOString().slice(0, 10);

/** 5000 bank lines over two years, 1500 supplier invoices that each carry a document, and a payment for every other invoice. */
function postings(businessId: PostingInput["businessId"], bank: string): PostingInput[] {
  const expenses = ["expense.motor_fuel", "expense.office", "expense.premises", "expense.repairs", "expense.other"];
  const list: PostingInput[] = [];
  for (let line = 0; line < STATEMENT_LINES; line += 1) {
    const pence = 1000 + (line % 97) * 100;
    const date = day((line * 7) % 730);
    list.push(line % 2 === 0
      ? { businessId, sourceKind: "movement", sourceId: `perf-line-${line}`, date, narrative: `Takings ${line}`, lines: [{ account: bank, debitPence: pence, creditPence: 0 }, { account: "income.sales", debitPence: 0, creditPence: pence }] }
      : { businessId, sourceKind: "movement", sourceId: `perf-line-${line}`, date, narrative: `Spend ${line}`, lines: [{ account: expenses[line % expenses.length], debitPence: pence, creditPence: 0 }, { account: bank, debitPence: 0, creditPence: pence }] });
  }
  for (let invoice = 0; invoice < DOCUMENTS; invoice += 1) {
    const net = 5000 + (invoice % 41) * 250;
    const gst = Math.round(net / 20);
    const contactId = `supplier-${invoice % 60}`;
    const date = day((invoice * 11) % 700);
    list.push({
      businessId, sourceKind: "purchase_invoice", sourceId: `perf-invoice-${invoice}`, date, narrative: `Invoice ${invoice}`, documentId: `perf-doc-${invoice}`,
      lines: [{ account: "expense.office", debitPence: net, creditPence: 0 }, { account: "gst_control", debitPence: gst, creditPence: 0 }, { account: "trade_creditors", debitPence: 0, creditPence: net + gst, contactId }],
    });
    if (invoice % 2 === 0) {
      list.push({
        businessId, sourceKind: "movement", sourceId: `perf-payment-${invoice}`, date: day(Math.min(729, (invoice * 11) % 700 + 20)), narrative: `Payment ${invoice}`,
        lines: [{ account: "trade_creditors", debitPence: net + gst, creditPence: 0, contactId }, { account: bank, debitPence: 0, creditPence: net + gst }],
      });
    }
  }
  return list;
}

describe("report performance", () => {
  it(`returns each report in under two seconds with ${STATEMENT_LINES} statement lines and ${DOCUMENTS} documents posted`, async () => {
    const database = await createTestDatabase();
    try {
      const persistence = createPersistenceContext({ mode: "postgres", database: database.db });
      const books = await syntheticBusiness("S1", persistence);
      const bank = `bank:${books.bankAccountId}`;
      const accountRows = [...standardChart("sole_trader").map((account) => ({ ...account })), ...[bank, `bank:${books.cashAccountId}`].map((key) => ({ key, name: key, type: "asset", reportLine: "assets.bank", selfEmploymentField: null, defaultGstTreatment: "outside_scope", taxTreatment: "allowable", parentKey: null }))];
      await database.execute(accountRows.map((account, index) => `INSERT INTO accounts (id, business_id, key, name, type, report_line, default_gst_treatment, tax_treatment, parent_key, sort_order) VALUES (${sqlText(`perf-account-${index}`)}, ${sqlText(books.businessId)}, ${sqlText(account.key)}, ${sqlText(account.name.slice(0, 100))}, ${sqlText(account.type)}, ${sqlText(account.reportLine)}, ${sqlText(account.defaultGstTreatment)}, ${sqlText(account.taxTreatment)}, ${account.parentKey ? sqlText(account.parentKey) : "NULL"}, ${index}) ON CONFLICT DO NOTHING;`).join("\n"));
      await database.execute(`INSERT INTO documents (id, business_id, uploader_id, private_object_key, original_file_name, original_mime_type, original_size_bytes, status) SELECT 'perf-doc-' || g, ${sqlText(books.businessId)}, ${sqlText(books.ownerId)}, 'perf/' || g, 'perf-' || g || '.pdf', 'application/pdf', 1000, 'uploaded' FROM generate_series(0, ${DOCUMENTS - 1}) AS g;`);

      // The PostgreSQL ledger store is built by Task 2; until it is merged the same figures run against the memory store.
      let ledger = persistence.ledgerStore;
      let storeName = "postgres";
      const entries = postings(books.businessId, bank);
      try {
        await ledger.post(entries[0]);
      } catch (error) {
        if (!(error instanceof NotBuiltYet)) throw error;
        ledger = createMemoryLedgerStore();
        storeName = "memory (PostgreSQL ledger store not merged yet)";
        await ledger.post(entries[0]);
      }
      for (const entry of entries.slice(1)) await ledger.post(entry);

      const deps: ReportDeps = {
        ledger,
        chart: persistence.chartReader,
        profile: persistence.profileReader,
        moneyAccounts: async (businessId) => (await persistence.moneyRepository.listAccounts(businessId)).map((account) => ({ id: account.id, name: account.name })),
        year: async (businessId, yearId) => persistence.moneyRepository.findYear(yearId, businessId),
      };
      const timed: Record<string, number> = {};
      const run = async <T>(name: string, report: () => Promise<T>): Promise<T> => {
        const started = performance.now();
        const result = await report();
        timed[name] = Math.round(performance.now() - started);
        return result;
      };
      const { businessId, yearId } = books;
      await run("profitAndLoss", () => profitAndLoss(businessId, { from: "2026-01-01", to: "2026-12-31" }, { comparative: true, monthly: true }, deps));
      await run("balanceSheet", () => balanceSheet(businessId, "2026-12-31", { comparative: true }, deps));
      await run("cashByMonth", () => cashByMonth(businessId, yearId, deps));
      const aged = await run("agedBalances", () => agedBalances(businessId, "2026-12-31", "suppliers", deps));
      await run("gstAccount", () => gstAccount(businessId, { from: "2026-01-01", to: "2026-12-31" }, deps));

      // Every other invoice is paid, so only the suppliers whose invoices are all unpaid remain.
      expect(aged.contacts.length).toBe(30);
      console.info(`report timings (ms) on the ${storeName} store: ${JSON.stringify(timed)}`);
      for (const [name, milliseconds] of Object.entries(timed)) expect(milliseconds, name).toBeLessThan(LIMIT_MS);
    } finally {
      await database.close();
    }
  }, 900_000);
});
