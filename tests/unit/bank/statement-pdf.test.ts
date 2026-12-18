import PDFDocument from "pdfkit";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { createTestDatabase } from "../../../src/db/test-database";
import { createMoneyAccount } from "../../../src/modules/accounting/money-service";
import { FakeStatementAi, inventedReading } from "../../../src/modules/ai/fake-statement-ai";
import { StatementAiUnavailableError } from "../../../src/modules/ai/statement-ai-contract";
import { createMemoryAccountDetailsRepository, createPostgresAccountDetailsRepository } from "../../../src/modules/bank/account-details";
import { createMemoryStatementReadingRepository, createPostgresStatementReadingRepository, type StatementReadingRepository } from "../../../src/modules/bank/reading-repository";
import {
  confirmStatementReading, correctStatementReading, discardStatementReading, forgetRunningStatementReads, getStatementReading, startStatementReading, type StatementPdfDependencies,
} from "../../../src/modules/bank/statement-pdf";
import { getReconciliation } from "../../../src/modules/bank/statement-periods";
import { decryptIdentifier } from "../../../src/modules/security/identifier-crypto";
import { validateUpload } from "../../../src/modules/documents/file-validation";
import type { StorageAdapter } from "../../../src/modules/documents/storage-adapter";
import { InMemoryRateLimiter } from "../../../src/modules/security/rate-limit";
import { createBankWorld, type BankMode, type BankWorld } from "../../helpers/bank/world";

// LH-080: reading a statement PDF in the background with the fake reader. The statement is invented.
class MemoryStorage implements StorageAdapter {
  readonly values = new Map<string, Uint8Array>();
  async put(input: { objectKey: string; data: Uint8Array }) { this.values.set(input.objectKey, input.data.slice()); return { objectKey: input.objectKey, sizeBytes: input.data.byteLength }; }
  async get(objectKey: string) {
    const data = this.values.get(objectKey);
    if (!data) throw new Error("missing object");
    return new ReadableStream<Uint8Array>({ start(controller) { controller.enqueue(data.slice()); controller.close(); } });
  }
}

async function statementPdf(pages: number, name = "november.pdf") {
  const pdf = new PDFDocument({ size: "A4" });
  const chunks: Uint8Array[] = [];
  const done = new Promise<void>((resolve) => pdf.on("end", () => resolve()));
  pdf.on("data", (chunk: Uint8Array) => { chunks.push(chunk); });
  for (let page = 1; page <= pages; page += 1) {
    if (page > 1) pdf.addPage();
    pdf.text(`Invented statement ${name}, page ${page}`);
  }
  pdf.end();
  await done;
  const data = new Uint8Array(Buffer.concat(chunks));
  return validateUpload({ name, mimeType: "application/pdf", sizeBytes: data.byteLength, data });
}

describe.each<BankMode>(["memory", "postgres"])("reading a statement pdf (%s)", (mode) => {
  let database: Awaited<ReturnType<typeof createTestDatabase>> | undefined;
  beforeAll(async () => {
    if (mode === "postgres") database = await createTestDatabase();
  }, 60_000);
  afterAll(async () => {
    await database?.close();
  });
  beforeEach(() => forgetRunningStatementReads());

  const setup = async (options: { ai?: FakeStatementAi | null; reads?: number } = {}) => {
    const w: BankWorld = await createBankWorld(mode, database);
    const ai = options.ai === undefined ? new FakeStatementAi() : options.ai;
    const readings: StatementReadingRepository = database ? createPostgresStatementReadingRepository(database.db) : createMemoryStatementReadingRepository();
    const accountDetails = database ? createPostgresAccountDetailsRepository(database.db) : createMemoryAccountDetailsRepository();
    const tasks: Array<() => Promise<void>> = [];
    const dependencies: StatementPdfDependencies = {
      ...w.dependencies, ai, readings, accountDetails, documentRepository: w.documents, storage: new MemoryStorage(),
      readLimiter: new InMemoryRateLimiter({ maxRequests: options.reads ?? 10, windowMs: 86_400_000 }),
      background: (work) => { tasks.push(work); },
    };
    /** Runs the reads the requests left behind, as the server does once it has answered. */
    const settle = async () => { await Promise.all(tasks.splice(0).map((task) => task())); };
    /** A statement PDF uploaded and read: the reading as the screen gets it. */
    const ready = async (name = "november.pdf") => {
      const started = await startStatementReading(w.businessId, await statementPdf(1, name), w.identity, dependencies);
      await settle();
      return getStatementReading(w.businessId, started.id, w.identity, dependencies);
    };
    return { w, ai, readings, accountDetails, dependencies, settle, tasks, ready };
  };

  it("reads after the request answers, keeps the account number only encrypted and audits the line count only", async () => {
    const { w, ai, readings, dependencies, settle } = await setup();
    const upload = await statementPdf(2);
    const started = await startStatementReading(w.businessId, upload, w.identity, dependencies);
    expect(started).toMatchObject({ status: "reading", proposal: null, failure: null });
    expect(ai!.readSizes).toEqual([]);
    await settle();
    expect(ai!.readSizes).toEqual([upload.originalSizeBytes]);

    const ready = await getStatementReading(w.businessId, started.id, w.identity, dependencies);
    expect(ready).toMatchObject({ status: "ready", proposal: { bankName: "Banco Ejemplo", accountNumberMasked: "***********821", periodStart: "2026-11-01", periodEnd: "2026-11-30", ok: true } });
    expect(ready.proposal!.rows).toHaveLength(3);
    expect(JSON.stringify(ready)).not.toContain("40001234567821");

    const stored = (await readings.find(w.businessId, started.id))!;
    expect(stored.reading!.accountNumber).toBe("");
    expect(stored.accountNumberEncrypted).toMatch(/^v1:/);
    expect(JSON.stringify(stored)).not.toContain("40001234567821");
    expect(await w.documents.findById(stored.documentId)).toMatchObject({ documentType: "bank_statement", originalMimeType: "application/pdf" });

    const read = (await w.tenancy.listAuditEvents(w.businessId)).filter((event) => event.type === "statement_read");
    expect(read.map((event) => event.metadata)).toEqual([{ lines: 3 }]);

    // The same file again is not read again.
    expect((await startStatementReading(w.businessId, upload, w.identity, dependencies)).id).toBe(started.id);
    await settle();
    expect(ai!.readSizes).toHaveLength(1);
  });

  it("refuses before any read or stored file: no reader, not a pdf, more than 20 pages", async () => {
    const off = await setup({ ai: null });
    await expect(startStatementReading(off.w.businessId, await statementPdf(1), off.w.identity, off.dependencies)).rejects.toMatchObject({ code: "READER_OFF" });
    const { w, ai, dependencies } = await setup();
    const photo = { ...(await statementPdf(1)), originalFileName: "november.png", originalMimeType: "image/png", format: "png" as const };
    await expect(startStatementReading(w.businessId, photo, w.identity, dependencies)).rejects.toMatchObject({ code: "DOCUMENT_NOT_PDF" });
    await expect(startStatementReading(w.businessId, await statementPdf(21), w.identity, dependencies)).rejects.toMatchObject({ code: "PDF_PAGES" });
    expect(ai!.readSizes).toEqual([]);
    expect(await w.documents.listByBusinessId(w.businessId)).toEqual([]);
  });

  it("starts again a read the server stopped, counting each attempt, and gives up after three or at the daily limit", async () => {
    const tries = await setup();
    const reading = await startStatementReading(tries.w.businessId, await statementPdf(1), tries.w.identity, tries.dependencies);
    for (const attempts of [2, 3]) {
      forgetRunningStatementReads();
      tries.tasks.splice(0);
      await getStatementReading(tries.w.businessId, reading.id, tries.w.identity, tries.dependencies);
      expect((await tries.readings.find(tries.w.businessId, reading.id))!.attempts).toBe(attempts);
    }
    forgetRunningStatementReads();
    expect(await getStatementReading(tries.w.businessId, reading.id, tries.w.identity, tries.dependencies)).toMatchObject({ status: "failed", failure: "attempts" });
    expect(tries.ai!.readSizes).toEqual([]);

    const limited = await setup({ reads: 1 });
    const first = await startStatementReading(limited.w.businessId, await statementPdf(1), limited.w.identity, limited.dependencies);
    forgetRunningStatementReads();
    expect(await getStatementReading(limited.w.businessId, first.id, limited.w.identity, limited.dependencies)).toMatchObject({ status: "failed", failure: "limit" });
    await expect(startStatementReading(limited.w.businessId, await statementPdf(1, "december.pdf"), limited.w.identity, limited.dependencies)).rejects.toMatchObject({ code: "READING_LIMIT" });
  });

  it("keeps only the latest attempt's answer, so a late one cannot overwrite it", async () => {
    const { w, ai, readings, dependencies, tasks } = await setup();
    const reading = await startStatementReading(w.businessId, await statementPdf(1), w.identity, dependencies);
    const [late] = tasks.splice(0);
    forgetRunningStatementReads();
    await getStatementReading(w.businessId, reading.id, w.identity, dependencies);
    // The first attempt answers after the second was claimed: nothing is saved from it.
    await late();
    expect((await readings.find(w.businessId, reading.id))).toMatchObject({ status: "reading", attempts: 2, reading: null });
    // While the second attempt runs, a look does not start a third.
    await getStatementReading(w.businessId, reading.id, w.identity, dependencies);
    expect((await readings.find(w.businessId, reading.id))!.attempts).toBe(2);
    await Promise.all(tasks.splice(0).map((task) => task()));
    expect(await getStatementReading(w.businessId, reading.id, w.identity, dependencies)).toMatchObject({ status: "ready" });
    expect(ai!.readSizes).toHaveLength(2);
  });

  it("leaves a refused read failed with a fixed code, and the same file can be read again with its stored copy", async () => {
    const refusing = new FakeStatementAi(undefined, () => { throw new StatementAiUnavailableError("refusal"); });
    const { w, readings, dependencies, settle } = await setup({ ai: refusing });
    const upload = await statementPdf(1);
    const first = await startStatementReading(w.businessId, upload, w.identity, dependencies);
    await settle();
    expect(await getStatementReading(w.businessId, first.id, w.identity, dependencies)).toMatchObject({ status: "failed", failure: "refused", proposal: null });
    const again = await startStatementReading(w.businessId, upload, w.identity, { ...dependencies, ai: new FakeStatementAi() });
    expect(again.id).not.toBe(first.id);
    expect((await readings.find(w.businessId, again.id))!.documentId).toBe((await readings.find(w.businessId, first.id))!.documentId);
    expect((await w.tenancy.listAuditEvents(w.businessId)).some((event) => event.type === "statement_read")).toBe(false);
  });

  it("confirms into a new account with the bank's details, imports the lines with the balances and keeps the pdf as the evidence", async () => {
    const { w, readings, accountDetails, dependencies, ready } = await setup();
    const reading = await ready();
    expect(reading).toMatchObject({ status: "ready", matchedAccountId: null, proposal: { ok: true } });
    const confirmed = await confirmStatementReading(w.businessId, reading.id, { newAccountName: "Banco Ejemplo" }, w.identity, dependencies);
    expect(confirmed).toMatchObject({ accountCreated: true, imported: 3, reading: { status: "confirmed", matchedAccountId: confirmed.accountId } });

    const account = await w.dependencies.money!.findAccount(confirmed.accountId, w.businessId);
    expect(account).toMatchObject({ name: "Banco Ejemplo", kind: "bank", sheetName: null });
    const [details] = await accountDetails.list(w.businessId);
    expect(details).toMatchObject({ accountId: confirmed.accountId, bankName: "Banco Ejemplo" });
    expect(decryptIdentifier(details.accountNumberEncrypted!)).toBe("40001234567821");
    expect(JSON.stringify(account)).not.toContain("v1:");

    const stored = (await readings.find(w.businessId, reading.id))!;
    expect(stored).toMatchObject({ status: "confirmed", moneyAccountId: confirmed.accountId, statementPeriodId: confirmed.statementPeriodId });
    const period = (await w.bank.findStatementPeriod(w.businessId, confirmed.statementPeriodId))!;
    expect(period).toMatchObject({ moneyAccountId: confirmed.accountId, periodStart: "2026-11-01", periodEnd: "2026-11-30", openingPence: 125000, closingPence: 127830, documentId: stored.documentId });
    expect(await getReconciliation(w.businessId, period.id, w.identity, w.dependencies)).toMatchObject({ movementsPence: 2830, differencePence: 0, ties: true });
    const lines = (await w.dependencies.money!.listMovements(w.businessId, w.yearId, confirmed.accountId)).map((movement) => [movement.movementDate, movement.amount, movement.origin]);
    expect(lines).toEqual([["2026-11-03", "-62.30", "statement"], ["2026-11-12", "98.10", "statement"], ["2026-11-28", "-7.50", "statement"]]);

    const audit = (await w.tenancy.listAuditEvents(w.businessId)).filter((event) => event.type === "statement_reading_confirmed");
    expect(audit.map((event) => event.metadata)).toEqual([{ imported: 3, statementPeriodId: period.id }]);
    await expect(confirmStatementReading(w.businessId, reading.id, { accountId: confirmed.accountId }, w.identity, dependencies)).rejects.toMatchObject({ code: "READING_NOT_READY" });
  });

  it("chooses the account that has the number, fills an account that has none, and never mixes two numbers", async () => {
    const { w, accountDetails, dependencies, ready } = await setup();
    const first = await ready("november.pdf");
    // The business's own bank account has no number yet: confirming into it fills in the bank's details.
    const into = await confirmStatementReading(w.businessId, first.id, { accountId: w.bankId }, w.identity, dependencies);
    expect(into).toMatchObject({ accountId: w.bankId, accountCreated: false, imported: 3 });
    expect((await accountDetails.list(w.businessId)).map((entry) => [entry.accountId, entry.bankName])).toEqual([[w.bankId, "Banco Ejemplo"]]);

    // Another PDF of the same account is matched to it, and cannot go to another account or a new one.
    const second = await ready("november-copy.pdf");
    expect(second.matchedAccountId).toBe(w.bankId);
    const other = await createMoneyAccount(w.businessId, { name: "Another bank", kind: "bank" }, w.identity, w.dependencies);
    await expect(confirmStatementReading(w.businessId, second.id, { accountId: other.id }, w.identity, dependencies)).rejects.toMatchObject({ code: "ACCOUNT_NUMBER_MISMATCH" });
    await expect(confirmStatementReading(w.businessId, second.id, { newAccountName: "Again" }, w.identity, dependencies)).rejects.toMatchObject({ code: "ACCOUNT_NUMBER_MISMATCH" });
    await expect(confirmStatementReading(w.businessId, second.id, { accountId: w.cashId }, w.identity, dependencies)).rejects.toMatchObject({ code: "ACCOUNT_NOT_BANK" });
    expect((await getStatementReading(w.businessId, second.id, w.identity, dependencies)).status).toBe("ready");
    // Its lines are the ones already imported: nothing twice.
    expect(await confirmStatementReading(w.businessId, second.id, { accountId: w.bankId }, w.identity, dependencies)).toMatchObject({ imported: 0 });
  });

  it("keeps a reading that does not add up from being confirmed until the owner corrects the line, and notes each correction", async () => {
    const misread = new FakeStatementAi(undefined, () => {
      const reading = inventedReading();
      reading.pages[1].lines[0].amount = "89.10";
      return reading;
    });
    const { w, dependencies, ready } = await setup({ ai: misread });
    const reading = await ready();
    expect(reading.proposal).toMatchObject({ ok: false });
    expect(reading.proposal!.problems.some((problem) => "page" in problem && problem.page === 2)).toBe(true);
    await expect(confirmStatementReading(w.businessId, reading.id, { accountId: w.bankId }, w.identity, dependencies)).rejects.toMatchObject({ code: "READING_DOES_NOT_TIE" });
    await expect(correctStatementReading(w.businessId, reading.id, { page: 2, line: 9, field: "amount", value: "98.10" }, w.identity, dependencies)).rejects.toMatchObject({ code: "INVALID_CORRECTION" });
    await expect(correctStatementReading(w.businessId, reading.id, { page: 2, line: 1, field: "balance", value: "1285.80" }, w.identity, dependencies)).rejects.toMatchObject({ code: "INVALID_CORRECTION" });

    const corrected = await correctStatementReading(w.businessId, reading.id, { page: 2, line: 1, field: "amount", value: " 98.10 " }, w.identity, dependencies);
    expect(corrected).toMatchObject({ proposal: { ok: true }, corrections: [{ page: 2, line: 1, field: "amount", from: "89.10", to: "98.10" }] });
    const audit = (await w.tenancy.listAuditEvents(w.businessId)).filter((event) => event.type === "statement_reading_corrected");
    expect(audit.map((event) => event.metadata)).toEqual([{ page: 2, line: 1, field: "amount" }]);
    expect(await confirmStatementReading(w.businessId, reading.id, { accountId: w.bankId }, w.identity, dependencies)).toMatchObject({ imported: 3 });
  });

  it("refuses before making anything when a line falls outside the open years, and lets the owner discard the reading", async () => {
    const lastYear = new FakeStatementAi(undefined, () => {
      const reading = inventedReading();
      reading.periodStart = "2025-11-01";
      reading.periodEnd = "2025-11-30";
      for (const page of reading.pages) for (const line of page.lines) line.date = line.date.replace("2026", "2025");
      return reading;
    });
    const { w, dependencies, ready, settle } = await setup({ ai: lastYear });
    const reading = await ready();
    const accounts = (await w.dependencies.money!.listAccounts(w.businessId)).length;
    await expect(confirmStatementReading(w.businessId, reading.id, { newAccountName: "Banco Ejemplo" }, w.identity, dependencies)).rejects.toMatchObject({ code: "READING_OUTSIDE_OPEN_YEAR" });
    expect(await w.dependencies.money!.listAccounts(w.businessId)).toHaveLength(accounts);

    expect(await discardStatementReading(w.businessId, reading.id, w.identity, dependencies)).toMatchObject({ status: "discarded" });
    await expect(confirmStatementReading(w.businessId, reading.id, { accountId: w.bankId }, w.identity, dependencies)).rejects.toMatchObject({ code: "READING_NOT_READY" });
    await expect(discardStatementReading(w.businessId, reading.id, w.identity, dependencies)).rejects.toMatchObject({ code: "READING_NOT_READY" });
    await settle();
  });

  it("runs one confirmation at a time: two at once import the lines once", async () => {
    const { w, dependencies, ready } = await setup();
    const reading = await ready();
    const outcomes = await Promise.allSettled([1, 2].map(() => confirmStatementReading(w.businessId, reading.id, { accountId: w.bankId }, w.identity, dependencies)));
    expect(outcomes.filter((outcome) => outcome.status === "fulfilled")).toHaveLength(1);
    expect(outcomes.find((outcome) => outcome.status === "rejected")).toMatchObject({ reason: { code: "READING_NOT_READY" } });
    expect(await w.dependencies.money!.listMovements(w.businessId, w.yearId, w.bankId)).toHaveLength(3);
  });

  it("matches the account when the number is printed another way: separators, or an IBAN ending with the sort code and number", async () => {
    let reads = 0;
    const printed = new FakeStatementAi(undefined, () => {
      reads += 1;
      const reading = inventedReading();
      if (reads === 2) reading.accountNumber = "4000-1234-5678-21";
      if (reads === 3) reading.accountNumber = "GB29 NWBK 4000 1234 5678 21";
      return reading;
    });
    const { w, dependencies, ready } = await setup({ ai: printed });
    const first = await ready("november.pdf");
    await confirmStatementReading(w.businessId, first.id, { accountId: w.bankId }, w.identity, dependencies);
    expect((await ready("dashes.pdf")).matchedAccountId).toBe(w.bankId);
    const iban = await ready("iban.pdf");
    expect(iban).toMatchObject({ matchedAccountId: w.bankId, proposal: { accountNumberMasked: expect.stringMatching(/^\*+821$/) } });
    // A number that is only the last digits is not enough to choose an account.
    const short = await createMoneyAccount(w.businessId, { name: "Short number", kind: "bank" }, w.identity, w.dependencies);
    await expect(confirmStatementReading(w.businessId, iban.id, { accountId: short.id }, w.identity, dependencies)).rejects.toMatchObject({ code: "ACCOUNT_NUMBER_MISMATCH" });
  });

  it("says which lines were left out because their period is locked, as the CSV import does", async () => {
    const { w, dependencies, ready } = await setup();
    await w.ledger.lock(w.businessId, { from: "2026-11-01", to: "2026-11-10", kind: "month", reason: "Early November filed" }, w.actorId);
    const reading = await ready();
    const confirmed = await confirmStatementReading(w.businessId, reading.id, { accountId: w.bankId }, w.identity, dependencies);
    expect(confirmed).toMatchObject({ imported: 2, rejected: [{ page: 1, line: 1, date: "2026-11-03" }] });
  });

  it("brings back a discarded reading of the same file, corrections included, without reading or counting it again", async () => {
    const { w, ai, dependencies, settle } = await setup({ reads: 1 });
    const upload = await statementPdf(1);
    const first = await startStatementReading(w.businessId, upload, w.identity, dependencies);
    await settle();
    await correctStatementReading(w.businessId, first.id, { page: 1, line: 1, field: "description", value: "ISLAND FUEL" }, w.identity, dependencies);
    await discardStatementReading(w.businessId, first.id, w.identity, dependencies);
    const again = await startStatementReading(w.businessId, upload, w.identity, dependencies);
    expect(again).toMatchObject({ status: "ready", corrections: [{ page: 1, line: 1, field: "description", to: "ISLAND FUEL" }] });
    expect(again.id).not.toBe(first.id);
    expect(ai!.readSizes).toHaveLength(1);
  });

  it("keeps a confirmation running for a while, and makes one the server stopped ready to confirm again", async () => {
    const { w, readings, dependencies, ready } = await setup();
    const reading = await ready();
    const stored = (await readings.find(w.businessId, reading.id))!;
    const running = (await readings.update({ ...stored, status: "confirming", updatedAt: new Date(Date.parse(stored.updatedAt) + 1).toISOString() }, stored))!;
    expect((await getStatementReading(w.businessId, reading.id, w.identity, dependencies)).status).toBe("confirming");
    await readings.update({ ...running, updatedAt: new Date(Date.now() - 10 * 60_000).toISOString() }, running);
    expect((await getStatementReading(w.businessId, reading.id, w.identity, dependencies)).status).toBe("ready");
    expect(await confirmStatementReading(w.businessId, reading.id, { accountId: w.bankId }, w.identity, dependencies)).toMatchObject({ imported: 3 });
  });

  it("saves one of two corrections made at once and refuses the other, so nothing is overwritten unseen", async () => {
    const { w, readings, dependencies, ready } = await setup();
    const reading = await ready();
    const fix = (value: string) => correctStatementReading(w.businessId, reading.id, { page: 1, line: 1, field: "description", value }, w.identity, dependencies);
    const outcomes = await Promise.allSettled([fix("EDIT A"), fix("EDIT B")]);
    expect(outcomes.filter((outcome) => outcome.status === "fulfilled")).toHaveLength(1);
    expect(outcomes.find((outcome) => outcome.status === "rejected")).toMatchObject({ reason: { code: "READING_NOT_READY" } });
    expect((await readings.find(w.businessId, reading.id))!.corrections).toHaveLength(1);
  });
});

