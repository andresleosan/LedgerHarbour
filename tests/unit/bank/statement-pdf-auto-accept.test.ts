import PDFDocument from "pdfkit";
import { beforeEach, describe, expect, it } from "vitest";

import { createMoneyAccount } from "../../../src/modules/accounting/money-service";
import { importStatement } from "../../../src/modules/accounting/statement-import-service";
import { inventedReading } from "../../../src/modules/ai/fake-statement-ai";
import { WorkerStatementAi } from "../../../src/modules/ai/worker-statement-ai";
import { createMemoryAccountDetailsRepository } from "../../../src/modules/bank/account-details";
import { createMemoryStatementReadingRepository } from "../../../src/modules/bank/reading-repository";
import {
  confirmStatementReading, forgetRunningStatementReads, getStatementReading, settleStatementReading, startStatementReading, type StatementPdfDependencies,
} from "../../../src/modules/bank/statement-pdf";
import { validateUpload } from "../../../src/modules/documents/file-validation";
import type { StorageAdapter } from "../../../src/modules/documents/storage-adapter";
import type { StoredFact } from "../../../src/modules/profile/repository";
import { encryptIdentifier } from "../../../src/modules/security/identifier-crypto";
import { InMemoryRateLimiter } from "../../../src/modules/security/rate-limit";
import { READER_AUTO_ACCEPT_KEY } from "../../../src/modules/worker/auto-accept";
import type { StatementReadingOutput } from "../../../src/modules/worker/contract";
import { createMemoryWorkerJobStore, createWorkerQueue } from "../../../src/modules/worker/queue";
import { createBankWorld } from "../../helpers/bank/world";

// LH-082 (AUT-4): a statement read by the local reader enters the books by itself only when the business turned
// auto-accept on and nothing about it is doubtful. The statement, the bank and the numbers are invented.
class MemoryStorage implements StorageAdapter {
  readonly values = new Map<string, Uint8Array>();
  async put(input: { objectKey: string; data: Uint8Array }) { this.values.set(input.objectKey, input.data.slice()); return { objectKey: input.objectKey, sizeBytes: input.data.byteLength }; }
  async get(objectKey: string) {
    const data = this.values.get(objectKey);
    if (!data) throw new Error("missing object");
    return new ReadableStream<Uint8Array>({ start(controller) { controller.enqueue(data.slice()); controller.close(); } });
  }
}

async function statementPdf(name = "november.pdf") {
  const pdf = new PDFDocument({ size: "A4" });
  const chunks: Uint8Array[] = [];
  const done = new Promise<void>((resolve) => pdf.on("end", () => resolve()));
  pdf.on("data", (chunk: Uint8Array) => { chunks.push(chunk); });
  pdf.text(`Invented statement ${name}`);
  pdf.end();
  await done;
  const data = new Uint8Array(Buffer.concat(chunks));
  return validateUpload({ name, mimeType: "application/pdf", sizeBytes: data.byteLength, data });
}

const NUMBER = "40001234567821";
// A PDF with text whose every value was found in it, unless a test says otherwise.
const output = (signals: Pick<StatementReadingOutput, "textEvidence" | "independentReading"> = { textEvidence: true }): StatementReadingOutput => ({ ...inventedReading(), warnings: [], ...signals });
const fact = (value: string): StoredFact => ({
  id: "fact-1", businessId: "unused" as StoredFact["businessId"], key: READER_AUTO_ACCEPT_KEY, value, effectiveFrom: "2026-01-01", answeredBy: null, createdAt: "2026-01-01T00:00:00.000Z",
} as StoredFact);

describe("a statement read by the local reader, with the business's auto-accept", () => {
  beforeEach(() => forgetRunningStatementReads());

  const setup = async (options: { autoAccept?: "on" | "off" | null; numbered?: boolean } = {}) => {
    const w = await createBankWorld("memory");
    const accountDetails = createMemoryAccountDetailsRepository();
    if (options.numbered !== false) await accountDetails.set(w.businessId, { accountId: w.bankId, bankName: "Banco Ejemplo", accountNumberEncrypted: encryptIdentifier(NUMBER) });
    const mode = options.autoAccept === undefined ? "on" : options.autoAccept;
    const dependencies: StatementPdfDependencies = {
      ...w.dependencies, ai: null, readings: createMemoryStatementReadingRepository(), accountDetails, documentRepository: w.documents, storage: new MemoryStorage(),
      readLimiter: new InMemoryRateLimiter({ maxRequests: 10, windowMs: 86_400_000 }),
      background: () => { throw new Error("nothing is read in process"); },
      readerSettings: { listFacts: async () => (mode === null ? [] : [fact(mode)]) },
    };
    const queue = createWorkerQueue(createMemoryWorkerJobStore(), { onEnd: (job, outcome) => settleStatementReading(job, outcome, dependencies) });
    dependencies.workerQueue = queue;
    /** Uploads a PDF and has the reader deliver `delivered` for it; the job must always end "ok". */
    const deliver = async (delivered: StatementReadingOutput, name?: string) => {
      const started = await startStatementReading(w.businessId, await statementPdf(name), w.identity, dependencies);
      const job = (await queue.claim({ workerId: "pc-1", kinds: ["statement_read"], waitMs: 0 }))!;
      expect(await queue.complete(job.id, "pc-1", delivered)).toBe("ok");
      return getStatementReading(w.businessId, started.id, w.identity, dependencies);
    };
    const confirmations = async () => (await w.tenancy.listAuditEvents(w.businessId)).filter((event) => event.type === "statement_reading_confirmed");
    return { w, dependencies, deliver, confirmations };
  };

  it.each<[string, Parameters<typeof output>[0]]>([
    ["every value was found in the PDF's own text", { textEvidence: true }],
    ["a second, different model found every value of a scan", { textEvidence: false, independentReading: true }],
    ["a second model found every value, from a reader that says nothing of the text", { independentReading: true }],
  ])("enters a statement when %s, and keeps what the reader said", async (_name, signals) => {
    const { w, deliver, dependencies } = await setup();
    const reading = await deliver(output(signals));
    expect(reading).toMatchObject({ status: "confirmed", confirmedBy: "reader" });
    expect((await dependencies.readings!.find(w.businessId, reading.id))!.reading).toMatchObject(signals!);
  });

  it.each<[string, Parameters<typeof output>[0]]>([
    ["an older reader says neither", {}],
    ["a value was not found in the text", { textEvidence: false }],
    ["a scan had no second reading that agreed", { textEvidence: false, independentReading: false }],
    ["the second model did not find a value", { independentReading: false }],
  ])("waits for the person and says why when %s", async (_name, signals) => {
    const { w, deliver, confirmations, dependencies } = await setup();
    const reading = await deliver(output(signals));
    expect(reading).toMatchObject({ status: "ready", failure: "not_proven", matchedAccountId: w.bankId, proposal: { ok: true } });
    expect(await confirmations()).toEqual([]);
    expect(await w.dependencies.money!.listMovements(w.businessId, w.yearId, w.bankId)).toEqual([]);
    // The person confirms it as always.
    expect(await confirmStatementReading(w.businessId, reading.id, { accountId: w.bankId }, w.identity, dependencies)).toMatchObject({ imported: 3 });
    // With the setting off there is nothing to explain.
    const off = await setup({ autoAccept: "off" });
    expect(await off.deliver(output(signals))).toMatchObject({ status: "ready", failure: null });
  });

  it("enters a statement with no doubt into the account that holds its number, in the uploader's name and marked as the reader's", async () => {
    const { w, deliver, confirmations, dependencies } = await setup();
    const reading = await deliver(output());
    expect(reading).toMatchObject({ status: "confirmed", confirmedBy: "reader" });
    const stored = (await dependencies.readings!.find(w.businessId, reading.id))!;
    expect(stored).toMatchObject({ moneyAccountId: w.bankId });
    const lines = (await w.dependencies.money!.listMovements(w.businessId, w.yearId, w.bankId)).map((movement) => [movement.movementDate, movement.amount, movement.origin]);
    expect(lines).toEqual([["2026-11-03", "-62.30", "statement"], ["2026-11-12", "98.10", "statement"], ["2026-11-28", "-7.50", "statement"]]);
    const period = (await w.bank.findStatementPeriod(w.businessId, stored.statementPeriodId!))!;
    expect(period.documentId).toBe(stored.documentId);
    const audit = await confirmations();
    expect(audit.map((event) => [event.metadata, event.actorId])).toEqual([[{ imported: 3, statementPeriodId: period.id, by: "reader", rejected: 0 }, stored.createdBy]]);
    // Nothing the reader did is left looking as if the owner had done it: every event is kept, all with its mark.
    const events = await w.tenancy.listAuditEvents(w.businessId);
    const from = events.findIndex((event) => event.type === "statement_read");
    expect(events.slice(from).map((event) => [event.type, event.metadata?.by])).toEqual([["statement_read", "reader"], ...lines.map(() => ["movement_created", "reader"]), ["statement_imported", "reader"], ["money_account_opening_balance_set", "reader"], ["statement_reading_confirmed", "reader"]]);
  });

  it("waits for the person only when the business turned it off", async () => {
    const never = await setup({ autoAccept: null });
    expect(await never.deliver(output())).toMatchObject({ status: "confirmed" });
    for (const autoAccept of ["off"] as const) {
      const { deliver, confirmations } = await setup({ autoAccept });
      expect(await deliver(output())).toMatchObject({ status: "ready" });
      expect(await confirmations()).toEqual([]);
    }
  });

  it("waits for the person when the reader flagged a line or a page", async () => {
    const { deliver, confirmations } = await setup();
    expect(await deliver({ ...output(), warnings: [{ page: 2, line: 0, code: "readers_disagree" }] }, "line.pdf")).toMatchObject({ status: "ready" });
    expect(await deliver({ ...output(), warnings: [{ page: 1, line: null, code: "balance_mismatch" }] }, "page.pdf")).toMatchObject({ status: "ready" });
    expect(await deliver({ ...output({ independentReading: true }), warnings: [{ page: 2, line: 0, code: "not_in_document" }] }, "scan.pdf")).toMatchObject({ status: "ready" });
    expect(await confirmations()).toEqual([]);
  });

  it("waits for the person when the statement does not tie", async () => {
    const { deliver, confirmations } = await setup();
    const misread = output({ textEvidence: true, independentReading: true });
    misread.pages[1].lines[0].amount = "89.10";
    expect(await deliver(misread)).toMatchObject({ status: "ready", proposal: { ok: false } });
    expect(await confirmations()).toEqual([]);
  });

  it("waits for the person when no account holds the number, or more than one active bank account does", async () => {
    const none = await setup({ numbered: false });
    expect(await none.deliver(output())).toMatchObject({ status: "ready", matchedAccountId: null });
    expect(await none.confirmations()).toEqual([]);

    const two = await setup();
    const other = await createMoneyAccount(two.w.businessId, { name: "Second bank", kind: "bank" }, two.w.identity, two.w.dependencies);
    await two.dependencies.accountDetails!.set(two.w.businessId, { accountId: other.id, bankName: "Banco Ejemplo", accountNumberEncrypted: encryptIdentifier(NUMBER) });
    expect(await two.deliver(output())).toMatchObject({ status: "ready" });
    expect(await two.confirmations()).toEqual([]);
  });

  it("waits for the person when the account that holds the number is no longer in use", async () => {
    const { w, deliver, confirmations } = await setup();
    const account = (await w.dependencies.money!.findAccount(w.bankId, w.businessId))!;
    await w.dependencies.money!.updateAccount({ ...account, isActive: false }, w.businessId);
    expect(await deliver(output())).toMatchObject({ status: "ready" });
    expect(await confirmations()).toEqual([]);
  });

  it("waits for the person when a line falls outside the open year, and the reader's job still ends well", async () => {
    const { w, deliver, confirmations, dependencies } = await setup();
    const later = output();
    later.periodStart = "2027-11-01";
    later.periodEnd = "2027-11-30";
    for (const page of later.pages) for (const line of page.lines) line.date = line.date.replace("2026", "2027");
    const reading = await deliver(later);
    expect(reading).toMatchObject({ status: "ready", failure: "outside_open_year", proposal: { ok: true } });
    expect(await confirmations()).toEqual([]);
    // The person's confirmation refuses it the same way: one set of checks.
    await expect(confirmStatementReading(w.businessId, reading.id, { accountId: w.bankId }, w.identity, dependencies)).rejects.toMatchObject({ code: "READING_OUTSIDE_OPEN_YEAR" });
  });

  it("says a line falls outside the open year whatever else keeps the statement waiting, until that year is open", async () => {
    const closed = async (options: Parameters<typeof setup>[0], signals?: Parameters<typeof output>[0]) => {
      const s = await setup(options);
      const year = (await s.w.dependencies.money!.listYears(s.w.businessId)).find((entry) => entry.id === s.w.yearId)!;
      await s.w.dependencies.money!.updateYear({ ...year, status: "closed" }, s.w.businessId);
      return { ...s, year, reading: await s.deliver(output(signals)) };
    };
    // Its confirmation would be refused for a person too, so it is said with the setting off, without an account and unproven.
    expect((await closed({ autoAccept: "off" })).reading).toMatchObject({ status: "ready", failure: "outside_open_year" });
    expect((await closed({ numbered: false })).reading).toMatchObject({ status: "ready", failure: "outside_open_year" });
    const s = await closed({}, { textEvidence: false });
    expect(s.reading).toMatchObject({ status: "ready", failure: "outside_open_year" });
    await s.w.dependencies.money!.updateYear({ ...s.year, status: "open" }, s.w.businessId);
    expect(await getStatementReading(s.w.businessId, s.reading.id, s.w.identity, s.dependencies)).toMatchObject({ status: "ready", failure: "not_proven" });
  });

  it("waits for the person, writing nothing, when a line falls in a locked period (LH-082)", async () => {
    const { w, deliver, confirmations, dependencies } = await setup();
    await w.ledger.lock(w.businessId, { from: "2026-11-01", to: "2026-11-10", kind: "month", reason: "Early November filed" }, w.actorId);
    const reading = await deliver(output());
    expect(reading).toMatchObject({ status: "ready", failure: "period_locked", proposal: { ok: true } });
    expect(await confirmations()).toEqual([]);
    expect(await w.dependencies.money!.listMovements(w.businessId, w.yearId, w.bankId)).toEqual([]);
    expect(await w.bank.listStatementPeriods(w.businessId, w.bankId)).toEqual([]);
    // The person may still confirm it, knowing a line is left out.
    const confirmed = await confirmStatementReading(w.businessId, reading.id, { accountId: w.bankId }, w.identity, dependencies);
    expect(confirmed).toMatchObject({ imported: 2, rejected: [{ date: "2026-11-03" }] });
  });

  const reworded = (change: (line: StatementReadingOutput["pages"][number]["lines"][number]) => void) => {
    const again = output();
    for (const page of again.pages) for (const line of page.lines) change(line);
    return again;
  };
  it("waits for the person when the same statement comes again with its lines worded a little differently (LH-082)", async () => {
    const { w, deliver, confirmations } = await setup();
    expect(await deliver(output(), "one.pdf")).toMatchObject({ status: "confirmed" });
    const again = await deliver(reworded((line) => { line.description += "."; }), "two.pdf");
    expect(again).toMatchObject({ status: "ready", failure: "may_be_in_books", proposal: { ok: true } });
    expect(await confirmations()).toHaveLength(1);
    expect(await w.dependencies.money!.listMovements(w.businessId, w.yearId, w.bankId)).toHaveLength(3);
    // With some lines word for word the same it says the same: the others are the ones that would go in twice.
    let first = true;
    const mixed = await deliver(reworded((line) => { if (!first) line.description += "."; first = false; }), "three.pdf");
    expect(mixed).toMatchObject({ status: "ready", failure: "may_be_in_books" });
    // Word for word the same, all of it: those are never added twice.
    expect(await deliver(output(), "four.pdf")).toMatchObject({ status: "ready", failure: "already_in_books" });
  });

  it("waits for the person when a statement already imported covers the day of a line, even one the bank dated a day apart (LH-082)", async () => {
    const { w, deliver } = await setup();
    await importStatement(w.businessId, { accountId: w.bankId, rows: [{ date: "2026-11-02", description: "Invented other line", amountPence: -100 }], period: { start: "2026-11-01", end: "2026-11-05" } }, w.identity, w.dependencies);
    expect(await deliver(output())).toMatchObject({ status: "ready", failure: "may_be_in_books" });
  });

  it("does not wait for lines of the same day and amount in another account, or for the month before (LH-082)", async () => {
    const { w, deliver } = await setup();
    await importStatement(w.businessId, { accountId: w.cashId, rows: [{ date: "2026-11-03", description: "Invented line", amountPence: -6230 }] }, w.identity, w.dependencies);
    await importStatement(w.businessId, { accountId: w.bankId, rows: [{ date: "2026-10-03", description: "Invented line", amountPence: -6230 }], period: { start: "2026-10-01", end: "2026-10-31" } }, w.identity, w.dependencies);
    expect(await deliver(output())).toMatchObject({ status: "confirmed" });
  });

  it("enters two equal payments of one day in the same statement: both are real (LH-082)", async () => {
    const { w, deliver } = await setup();
    const twice = output();
    const page = twice.pages[0];
    const line = page.lines[0];
    const pence = (text: string) => Math.round(Number(text.replace(/,/g, "")) * 100);
    const less = (text: string) => (text ? ((pence(text) + pence(line.amount)) / 100).toFixed(2) : text);
    page.lines.splice(1, 0, { ...line, balance: less(line.balance) });
    for (const [index, sheet] of twice.pages.entries()) {
      if (index > 0) sheet.openingBalance = less(sheet.openingBalance);
      sheet.closingBalance = less(sheet.closingBalance);
      sheet.lines.forEach((entry, at) => { if (index > 0 || at > 1) entry.balance = less(entry.balance); });
    }
    twice.closingBalance = less(twice.closingBalance);
    expect(await deliver(twice)).toMatchObject({ status: "confirmed" });
    expect((await w.dependencies.money!.listMovements(w.businessId, w.yearId, w.bankId)).filter((movement) => movement.amount === "-62.30")).toHaveLength(2);
  });

  it("leaves the person's own import as it was: the same statement worded differently goes in when they confirm it", async () => {
    const { w, deliver, dependencies } = await setup();
    await deliver(output(), "one.pdf");
    const again = await deliver(reworded((line) => { line.description += "."; }), "two.pdf");
    expect(await confirmStatementReading(w.businessId, again.id, { accountId: w.bankId }, w.identity, dependencies)).toMatchObject({ imported: 3 });
  });

  it("puts the lines it leaves in «Por revisar» to the reader by themselves, and so does a person's confirmation (LH-082)", async () => {
    const auto = await setup();
    auto.dependencies.classifier = new WorkerStatementAi(auto.dependencies.workerQueue!);
    await auto.deliver(output());
    const lines = await auto.w.dependencies.money!.listMovements(auto.w.businessId, auto.w.yearId, auto.w.bankId);
    for (const line of lines) expect(await auto.dependencies.workerQueue!.activeFor("line_proposal", `auto:${line.id}`)).not.toBeNull();

    const person = await setup({ autoAccept: "on", numbered: false });
    person.dependencies.classifier = new WorkerStatementAi(person.dependencies.workerQueue!);
    const reading = await person.deliver(output());
    await confirmStatementReading(person.w.businessId, reading.id, { accountId: person.w.bankId }, person.w.identity, person.dependencies);
    const theirs = await person.w.dependencies.money!.listMovements(person.w.businessId, person.w.yearId, person.w.bankId);
    expect(theirs).toHaveLength(3);
    for (const line of theirs) expect(await person.dependencies.workerQueue!.activeFor("line_proposal", `auto:${line.id}`)).not.toBeNull();
  });

  it("does not undo the person's path: a reading left ready is confirmed by hand as before, without the reader's mark", async () => {
    const { w, deliver, confirmations, dependencies } = await setup({ autoAccept: "off" });
    const reading = await deliver(output());
    const confirmed = await confirmStatementReading(w.businessId, reading.id, { accountId: w.bankId }, w.identity, dependencies);
    expect(confirmed).toMatchObject({ imported: 3, accountCreated: false });
    expect((await confirmations()).map((event) => event.metadata)).toEqual([{ imported: 3, statementPeriodId: confirmed.statementPeriodId }]);
    const own = (await w.tenancy.listAuditEvents(w.businessId)).filter((event) => event.type === "statement_imported" || event.type === "movement_created");
    expect(own).toHaveLength(4);
    for (const event of own) expect(event.metadata).not.toHaveProperty("by");
    expect(await getStatementReading(w.businessId, reading.id, w.identity, dependencies)).toMatchObject({ status: "confirmed", confirmedBy: null });
  });
});
