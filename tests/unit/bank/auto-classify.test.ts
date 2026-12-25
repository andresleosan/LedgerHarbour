import { beforeEach, describe, expect, it, vi } from "vitest";

import type { HeadingGroup } from "../../../src/modules/accounting/heading-service";
import { codeStatementMovement, importStatement, listUncodedStatementMovements } from "../../../src/modules/accounting/statement-import-service";
import { WorkerStatementAi } from "../../../src/modules/ai/worker-statement-ai";
import { AUTO_CLASSIFY_PER_IMPORT, askAboutWaitingLines, queueAutoClassification, settleAutoProposal, type AutoClassifyDependencies } from "../../../src/modules/bank/auto-classify";
import { applyReviewChoice, confirmTogether, proposeForLine, reviewQueue, undoRuleCoding } from "../../../src/modules/bank/review";
import { createCodingRule } from "../../../src/modules/bank/rules";
import { suggestionsFor } from "../../../src/modules/bank/service";
import { CONTROL, SYSTEM, standardChart } from "../../../src/modules/ledger/standard-chart";
import type { StoredFact } from "../../../src/modules/profile/repository";
import { overrideEventHandlers } from "../../../src/modules/registry/contract";
import { InMemoryRateLimiter } from "../../../src/modules/security/rate-limit";
import { READER_AUTO_ACCEPT_KEY } from "../../../src/modules/worker/auto-accept";
import { autoProposalPayload, proposalInputOf } from "../../../src/modules/worker/auto-proposal";
import type { LineProposalInput, LineProposalOutput, ProposalAgreement } from "../../../src/modules/worker/contract";
import { createMemoryWorkerJobStore, createWorkerQueue, type WorkerJob, type WorkerJobStore } from "../../../src/modules/worker/queue";
import type { OpenItem } from "../../../src/modules/registry/contract";
import { createBankWorld, fakeSource, type BankWorld } from "../../helpers/bank/world";

// LH-082 (AUT-4): the lines an import leaves in «Por revisar» go to the local reader by themselves, and are filed only
// when it is sure and the answer is a category. Every line, name and amount here is invented.
const csv = (...lines: Array<[string, string, string]>) => `Date,Description,Amount\n${lines.map((line) => line.join(",")).join("\n")}`;
const fact = (value: string): StoredFact => ({
  id: "fact-1", businessId: "unused" as StoredFact["businessId"], key: READER_AUTO_ACCEPT_KEY, value, effectiveFrom: "2026-01-01", answeredBy: null, createdAt: "2026-01-01T00:00:00.000Z",
} as StoredFact);

interface Setup {
  w: BankWorld;
  store: WorkerJobStore;
  queue: ReturnType<typeof createWorkerQueue>;
  deps: AutoClassifyDependencies;
  setting: { mode: "on" | "off" };
}

async function setup(mode: "on" | "off" = "on", limiter = new InMemoryRateLimiter({ maxRequests: 300, windowMs: 86_400_000 })): Promise<Setup> {
  const w = await createBankWorld("memory");
  const setting = { mode };
  const store = createMemoryWorkerJobStore();
  const deps: AutoClassifyDependencies = { ...w.dependencies, readerSettings: { listFacts: async () => [fact(setting.mode)] }, autoLimiter: limiter };
  const queue = createWorkerQueue(store, { onEnd: (job, outcome) => (job.kind === "line_proposal" ? settleAutoProposal(job, outcome, deps).then((filed) => (filed ? "settled" as const : undefined)) : Promise.resolve()) });
  deps.classifier = new WorkerStatementAi(queue);
  return { w, store, queue, deps, setting };
}

/** Imports invented lines and queues what the import left waiting, as the routes do. */
async function importAndQueue(s: Setup, ...lines: Array<[string, string, string]>) {
  const imported = await importStatement(s.w.businessId, { accountId: s.w.bankId, csv: csv(...lines) }, s.w.identity, s.w.dependencies);
  const queued = await queueAutoClassification(s.w.businessId, imported.waitingMovementIds, s.w.identity, s.deps);
  return { imported, queued };
}

/** The reader takes the next job and answers it; the job always ends "ok" whatever the app does with the answer. */
async function answer(s: Setup, pick: (input: LineProposalInput) => string, agreement: ProposalAgreement | undefined, externalPending = false): Promise<WorkerJob> {
  const job = (await s.queue.claim({ workerId: "pc-1", kinds: ["line_proposal"], waitMs: 0 }))!;
  const input = proposalInputOf(job) as LineProposalInput;
  const output: LineProposalOutput = { optionId: pick(input), reason: "Invented reason.", ruleText: "", source: agreement === "table" ? "table" : "local", externalPending, ...(agreement ? { agreement } : {}) };
  expect(await s.queue.complete(job.id, "pc-1", output)).toBe("ok");
  return job;
}
const fuel = (input: LineProposalInput) => input.options.find((option) => option.label.startsWith("Fuel"))!.id;
const owner = (input: LineProposalInput) => input.options.find((option) => option.id === "owner")!.id;
const movementOf = async (s: Setup, id: string) => (await s.w.dependencies.money!.findMovement(id, s.w.businessId))!;
const readerAudits = async (s: Setup) => (await s.w.tenancy.listAuditEvents(s.w.businessId)).filter((event) => event.type === "review_proposal_accepted");

describe("automatic classification of imported lines (LH-082)", () => {
  beforeEach(() => {
    overrideEventHandlers([]);
    vi.spyOn(console, "warn").mockImplementation(() => {});
  });

  it("queues a job whatever the setting, only for the lines no rule filed", async () => {
    const off = await setup("off");
    expect((await importAndQueue(off, ["2026-02-03", "TPV ISLAND FUEL NORTH", "-62.30"])).queued).toBe(1);
    // With the setting off the surest answer is only proposed.
    await answer(off, fuel, "table");
    const [waiting] = (await reviewQueue(off.w.businessId, 25, off.w.identity, { ...off.deps, workerQueue: off.queue })).lines;
    expect(await movementOf(off, waiting.movementId)).toMatchObject({ headingId: null });
    expect((await reviewQueue(off.w.businessId, 25, off.w.identity, { ...off.deps, workerQueue: off.queue })).proposals).toEqual({
      [waiting.movementId]: expect.objectContaining({ choice: { kind: "category", headingId: off.w.fuelId }, label: "Fuel", basis: "reader", sure: true, together: true }),
    });

    const s = await setup("on");
    await createCodingRule(s.w.businessId, { descriptionContains: "card fee", direction: "out", moneyAccountId: null, headingId: s.w.chargesId, priority: 0 }, s.w.identity, s.w.dependencies);
    const { imported, queued } = await importAndQueue(s, ["2026-02-03", "TPV ISLAND FUEL NORTH", "-62.30"], ["2026-02-04", "Card fee", "-1.00"]);
    expect(imported.codedByRules).toBe(1);
    expect(imported.waitingMovementIds).toHaveLength(1);
    expect(queued).toBe(1);
    const job = (await s.queue.claim({ workerId: "pc-1", kinds: ["line_proposal"], waitMs: 0 }))!;
    expect(job.subjectId).toBe(`auto:${imported.waitingMovementIds[0]}`);
    // The reader gets the input only, with no words from the owner; the app's notes stay in the app.
    const input = proposalInputOf(job) as LineProposalInput;
    expect(input).toMatchObject({ ownerText: "", line: { date: "2026-02-03", description: "TPV ISLAND FUEL NORTH", amountPence: -6230 }, privacy: "local" });
    expect(JSON.stringify(input)).not.toContain(s.w.fuelId);
    expect(autoProposalPayload(job.payload)?.auto).toMatchObject({ movementId: imported.waitingMovementIds[0], actorId: s.w.actorId });
    // One job per line: queuing it again adds nothing.
    expect(await queueAutoClassification(s.w.businessId, imported.waitingMovementIds, s.w.identity, s.deps)).toBe(0);
  });

  it.each<ProposalAgreement>(["table", "external"])("files the line when the reader is sure (%s), in the importer's name, keeping no rule", async (agreement) => {
    const s = await setup();
    const { imported } = await importAndQueue(s, ["2026-02-03", "TPV ISLAND FUEL NORTH", "-62.30"]);
    const job = await answer(s, fuel, agreement);
    const movement = await movementOf(s, imported.waitingMovementIds[0]);
    expect(movement).toMatchObject({ headingId: s.w.fuelId, codedByRuleId: null });
    expect((await readerAudits(s)).map((event) => [event.entityId, event.actorId, event.metadata])).toEqual([[movement.id, s.w.actorId, { kind: "category", by: "reader", agreement, headingId: s.w.fuelId, lineUpdatedAt: movement.updatedAt }]]);
    expect(await s.w.bank.listRules(s.w.businessId)).toEqual([]);
    expect(await s.store.find(job.id)).toMatchObject({ status: "done", payload: null, result: null });

    // The person sees it as classified automatically, and can send it back to choose another category.
    const view = await reviewQueue(s.w.businessId, 25, s.w.identity, s.deps);
    expect(view.byReader).toEqual([{ movementId: movement.id, date: "2026-02-03", narrative: "TPV ISLAND FUEL NORTH", amountPence: -6230, headingName: "Fuel" }]);
    await undoRuleCoding(s.w.businessId, movement.id, s.w.identity, s.deps);
    expect(await movementOf(s, movement.id)).toMatchObject({ headingId: null });
    await applyReviewChoice(s.w.businessId, movement.id, { choice: { kind: "category", headingId: s.w.chargesId } }, s.w.identity, s.deps);
    expect((await reviewQueue(s.w.businessId, 25, s.w.identity, s.deps)).byReader).toEqual([]);
  });

  it("does not learn suggestions from what the reader filed by itself, until a person files it", async () => {
    const s = await setup();
    const { imported } = await importAndQueue(s, ["2026-02-03", "TPV ISLAND FUEL NORTH", "-62.30"]);
    const [filed] = imported.waitingMovementIds;
    await answer(s, fuel, "table");
    expect(await movementOf(s, filed)).toMatchObject({ headingId: s.w.fuelId });
    // Two more lines, not put to the reader: one of the same shop, one that has nothing to do with it.
    const later = await importStatement(s.w.businessId, { accountId: s.w.bankId, csv: csv(["2026-03-03", "TPV ISLAND FUEL NORTH", "-40.00"], ["2026-03-04", "QUAYSIDE OFFICE SUPPLIES", "-20.00"]) }, s.w.identity, s.w.dependencies);
    const [same, other] = later.waitingMovementIds;
    const offered = async () => {
      const lines = (await reviewQueue(s.w.businessId, 25, s.w.identity, s.deps)).lines;
      const tray = await listUncodedStatementMovements(s.w.businessId, s.w.yearId, s.w.identity, s.w.dependencies);
      return {
        same: lines.find((line) => line.movementId === same)!.answers.map((item) => item.label),
        other: lines.find((line) => line.movementId === other)!.answers.map((item) => item.label),
        tray: tray.find((line) => line.id === same)!.suggestedHeadingId,
        single: (await suggestionsFor(s.w.businessId, same, s.w.identity, s.w.dependencies)).map((item) => item.headingId),
      };
    };
    expect(await offered()).toEqual({ same: [], other: [], tray: null, single: [] });

    // «Cambiar», and the person files it there themselves: now it is their decision, and it is offered as always.
    await undoRuleCoding(s.w.businessId, filed, s.w.identity, s.deps);
    await codeStatementMovement(s.w.businessId, filed, s.w.fuelId, s.w.identity, s.w.dependencies);
    expect(await offered()).toEqual({ same: ["Fuel"], other: ["Fuel"], tray: s.w.fuelId, single: [s.w.fuelId] });
  });

  it("marks every audit of the filing as the reader's, and a person's own as theirs", async () => {
    const s = await setup();
    const { imported } = await importAndQueue(s, ["2026-02-03", "TPV ISLAND FUEL NORTH", "-62.30"]);
    const before = (await s.w.tenancy.listAuditEvents(s.w.businessId)).length;
    await answer(s, fuel, "table");
    const filing = (await s.w.tenancy.listAuditEvents(s.w.businessId)).slice(before);
    expect(filing.map((event) => [event.type, event.metadata?.by])).toEqual([["statement_movement_coded", "reader"], ["review_proposal_accepted", "reader"]]);
    await undoRuleCoding(s.w.businessId, imported.waitingMovementIds[0], s.w.identity, s.deps);
    const undone = (await s.w.tenancy.listAuditEvents(s.w.businessId)).slice(before + filing.length);
    expect(undone.map((event) => [event.type, event.metadata?.by])).toEqual([["statement_movement_coded", undefined]]);
  });

  it.each<[string, ProposalAgreement | undefined, boolean]>([
    ["no agreement", "none", false],
    ["an older reader that says nothing", undefined, false],
    ["the same model agreeing with itself", "two_pass", false],
    ["two passes while an outside answer is still to come", "two_pass", true],
  ])("leaves the line waiting with %s", async (_name, agreement, pending) => {
    const s = await setup();
    const { imported } = await importAndQueue(s, ["2026-02-03", "TPV ISLAND FUEL NORTH", "-62.30"]);
    const job = await answer(s, fuel, agreement, pending);
    expect(await movementOf(s, imported.waitingMovementIds[0])).toMatchObject({ headingId: null });
    expect(await readerAudits(s)).toEqual([]);
    expect(await s.store.find(job.id)).toMatchObject({ status: "done" });
  });

  it("never files anything but a category: owner money waits for the person", async () => {
    const s = await setup();
    const { imported } = await importAndQueue(s, ["2026-02-03", "Transfer to savings", "-500.00"]);
    await answer(s, owner, "table");
    expect(await movementOf(s, imported.waitingMovementIds[0])).toMatchObject({ headingId: null });
    expect(await s.w.bank.listAllocationsForMovement(s.w.businessId, imported.waitingMovementIds[0])).toEqual([]);
    expect(await readerAudits(s)).toEqual([]);
  });

  it("leaves a line of more than £1,000, in or out, to the person: the answer is only proposed, and the screen says why", async () => {
    const s = await setup();
    const { imported, queued } = await importAndQueue(s, ["2026-02-03", "INVENTED HOUSE LAWYERS", "-15000.00"], ["2026-02-04", "INVENTED BIG RECEIPT", "1000.01"], ["2026-02-05", "TPV ISLAND FUEL NORTH", "-1000.00"]);
    expect(queued).toBe(3);
    const [lawyers, receipt, limit] = imported.waitingMovementIds;
    const screen = { ...s.deps, workerQueue: s.queue };
    const view = await reviewQueue(s.w.businessId, 25, s.w.identity, screen);
    expect([...view.tooBig!].sort()).toEqual([lawyers, receipt].sort());
    expect([...view.classifying!].sort()).toEqual([lawyers, receipt, limit].sort());
    // Exactly £1,000 is still filed; the others wait with the answer marked, to be confirmed one by one.
    for (let index = 0; index < 3; index += 1) await answer(s, fuel, "table");
    expect(await movementOf(s, limit)).toMatchObject({ headingId: s.w.fuelId });
    const after = await reviewQueue(s.w.businessId, 25, s.w.identity, screen);
    for (const id of [lawyers, receipt]) {
      expect(await movementOf(s, id)).toMatchObject({ headingId: null });
      expect(after.proposals![id]).toMatchObject({ choice: { kind: "category", headingId: s.w.fuelId }, together: false });
    }
    expect(await confirmTogether(s.w.businessId, [{ movementId: lawyers, choice: { kind: "category", headingId: s.w.fuelId } }], s.w.identity, screen)).toEqual([{ movementId: lawyers, ok: false, code: "INVALID_CHOICE" }]);
    expect(await movementOf(s, lawyers)).toMatchObject({ headingId: null });
  });

  it("refuses a big amount also when the answer arrives, for a question asked before the limit", async () => {
    const s = await setup();
    const { imported } = await importAndQueue(s, ["2026-02-03", "TPV ISLAND FUEL NORTH", "-62.30"]);
    const job = (await s.queue.claim({ workerId: "pc-1", kinds: ["line_proposal"], waitMs: 0 }))!;
    const payload = autoProposalPayload(job.payload)!;
    const big = { ...job, payload: { ...payload, input: { ...payload.input, line: { ...payload.input.line, amountPence: -100_001 } } } };
    expect(await settleAutoProposal(big, { ok: true, output: { optionId: fuel(payload.input), agreement: "table" } }, s.deps)).toBe(false);
    expect(await movementOf(s, imported.waitingMovementIds[0])).toMatchObject({ headingId: null });
  });

  it.each<HeadingGroup>(["assets", "liabilities", "equity"])("leaves a line to the person when the category is one of %s, however sure the reader is", async (group) => {
    const s = await setup();
    const headings = s.w.dependencies.headings!;
    const like = (await headings.findById(s.w.fuelId, s.w.businessId))!;
    await headings.create({ ...like, id: `owner-${group}-${s.w.businessId}`, position: 90, templateValue: "Invented owner category", group, sortOrder: 90, displayName: "Invented owner category" });
    const { imported } = await importAndQueue(s, ["2026-02-03", "INVENTED PAYEE", "-62.30"]);
    await answer(s, (input) => input.options.find((option) => option.label.startsWith("Invented owner category"))!.id, "table");
    expect(await movementOf(s, imported.waitingMovementIds[0])).toMatchObject({ headingId: null });
    expect(await readerAudits(s)).toEqual([]);
  });

  it.each<[string, string, boolean]>([
    ["the owner's drawings", CONTROL.ownerDrawings, false],
    ["loans", CONTROL.loans, false],
    ["fixed assets", CONTROL.fixedAssets, false],
    ["loan interest", SYSTEM.loanInterest, false],
    ["fuel", "expense.motor_fuel", true],
  ])("looks at the account behind an expenses category: one that goes to %s", async (_name, key, files) => {
    const s = await setup();
    s.deps.chart = { listAccounts: async () => standardChart("sole_trader"), accountForHeading: async () => key };
    const { imported } = await importAndQueue(s, ["2026-02-03", "TPV ISLAND FUEL NORTH", "-62.30"]);
    await answer(s, fuel, "table");
    expect(await movementOf(s, imported.waitingMovementIds[0])).toMatchObject({ headingId: files ? s.w.fuelId : null });
  });

  const bill = (changes: Partial<OpenItem> = {}): OpenItem => ({ source: "purchase_invoice", id: "bill-1", account: CONTROL.tradeCreditors, contactName: "Invented Electricity Ltd", date: "2026-02-01", reference: "E-1", outstandingPence: -12000, ...changes });
  it.each<[string, Partial<OpenItem>, [string, string, string]]>([
    ["the same amount, named as the bank abbreviates it", {}, ["2026-02-10", "DD INV ELEC 0042", "-120.00"]],
    ["the same amount, with no name in common", { contactName: "Quayside Plumbing" }, ["2026-02-10", "TPV 4471", "-120.00"]],
    ["the same amount, paid before the bill's date", { contactName: "Quayside Plumbing", date: "2026-03-01" }, ["2026-02-10", "TPV 4471", "-120.00"]],
    ["the same amount, paid ten months late", { contactName: "Quayside Plumbing", date: "2025-04-10" }, ["2026-02-10", "TPV 4471", "-120.00"]],
    ["part of the bill, by the supplier's name", {}, ["2026-02-10", "INVENTED ELECTRICITY", "-50.00"]],
    ["several bills in one payment, by the supplier's name", {}, ["2026-02-10", "INV ELECTRIC DD", "-240.00"]],
    ["money in for an unpaid sale", { source: "sales_invoice", account: CONTROL.tradeDebtors, contactName: "Invented Customer", outstandingPence: 12000 }, ["2026-02-10", "FPI 4471", "120.00"]],
    ["something open with no name, like pay", { source: "net_pay", contactName: null }, ["2026-02-10", "TPV 4471", "-120.00"]],
  ])("only proposes for a line that may pay something still open, and the screen says so: %s", async (_name, item, line) => {
    const s = await setup();
    s.deps.sources = () => [fakeSource("open", [bill(item)])];
    const { imported, queued } = await importAndQueue(s, line, ["2026-02-11", "TPV ISLAND FUEL NORTH", "-62.30"]);
    expect(queued).toBe(2);
    await answer(s, fuel, "table");
    await answer(s, fuel, "table");
    const [open, plain] = imported.waitingMovementIds;
    expect(await movementOf(s, open)).toMatchObject({ headingId: null });
    expect(await movementOf(s, plain)).toMatchObject({ headingId: s.w.fuelId });
    const view = await reviewQueue(s.w.businessId, 25, s.w.identity, { ...s.deps, workerQueue: s.queue });
    expect(view.mayPay).toEqual([open]);
    expect(view.proposals![open]?.together ?? false).toBe(false);
    expect(await confirmTogether(s.w.businessId, [{ movementId: open, choice: { kind: "category", headingId: s.w.fuelId } }], s.w.identity, s.deps)).toEqual([{ movementId: open, ok: false, code: "INVALID_CHOICE" }]);
  });

  it("leaves a line that names somebody with an unpaid invoice of another amount to the owner: the invoice, or what the reader says", async () => {
    const s = await setup();
    s.deps.sources = () => [fakeSource("purchase_invoice", [bill(), bill({ id: "bill-euros", abroad: true })])];
    const { imported } = await importAndQueue(s, ["2026-02-10", "INVENTED ELECTRICITY", "-50.00"]);
    await answer(s, fuel, "table");
    const view = await reviewQueue(s.w.businessId, 25, s.w.identity, { ...s.deps, workerQueue: s.queue });
    expect(view.proposals![imported.waitingMovementIds[0]]).toBeUndefined();
    expect(view.lines[0].answers).toEqual([{ kind: "item", source: "purchase_invoice", itemId: "bill-1", label: "Invented Electricity Ltd: E-1" }, { kind: "heading", label: "Fuel", headingId: s.w.fuelId }]);
    // One in another currency is paid on the invoice: the bank's pounds say nothing of what is left of its euros.
    expect(view.owed!.map((item) => item.itemId)).toEqual(["bill-1"]);
  });

  it("proposes the pay of a run in the books, and files no wages, when the reader is sure that a line is wages", async () => {
    const s = await setup();
    s.deps.chart = { listAccounts: async () => standardChart("sole_trader"), accountForHeading: async () => SYSTEM.wages };
    s.deps.sources = () => [fakeSource("net_pay", [bill({ source: "net_pay", id: "run-1", account: CONTROL.wagesPayable, contactName: null, reference: "Pay run 2026-02", outstandingPence: -115_200 })])];
    const { imported } = await importAndQueue(s, ["2026-02-10", "M LOPEZ", "-640.00"]);
    const [line] = imported.waitingMovementIds;
    await answer(s, fuel, "table");
    expect(await movementOf(s, line)).toMatchObject({ headingId: null });
    const view = await reviewQueue(s.w.businessId, 25, s.w.identity, { ...s.deps, workerQueue: s.queue });
    expect(view.proposals![line]).toMatchObject({ choice: { kind: "invoice", source: "net_pay", itemId: "run-1" }, label: "2026-02", sure: false, together: false });
    expect(await confirmTogether(s.w.businessId, [{ movementId: line, choice: { kind: "category", headingId: s.w.fuelId } }], s.w.identity, s.deps)).toEqual([{ movementId: line, ok: false, code: "INVALID_CHOICE" }]);
  });

  it.each<[string, Partial<OpenItem>]>([
    ["another amount from another supplier", { outstandingPence: -6231, contactName: "Quayside Plumbing" }],
    ["the same amount the other way round", { outstandingPence: 6230, contactName: "Quayside Plumbing" }],
    ["the same amount more than a year before", { outstandingPence: -6230, contactName: "Quayside Plumbing", date: "2025-01-10" }],
    ["a name that shares only a word anybody has", { outstandingPence: -6231, contactName: "Island Card Services Ltd" }],
  ])("still files a line when what is open is %s", async (_name, item) => {
    const s = await setup();
    s.deps.sources = () => [fakeSource("open", [bill(item)])];
    const { imported } = await importAndQueue(s, ["2026-02-11", "TPV ISLAND FUEL NORTH", "-62.30"]);
    await answer(s, fuel, "table");
    expect(await movementOf(s, imported.waitingMovementIds[0])).toMatchObject({ headingId: s.w.fuelId });
  });

  it("leaves the line when the setting was turned off meanwhile", async () => {
    const s = await setup();
    const { imported } = await importAndQueue(s, ["2026-02-03", "TPV ISLAND FUEL NORTH", "-62.30"]);
    s.setting.mode = "off";
    await answer(s, fuel, "table");
    expect(await movementOf(s, imported.waitingMovementIds[0])).toMatchObject({ headingId: null });
  });

  it("leaves a line the person already filed, or sent back since, and the reader's job still ends well", async () => {
    const s = await setup();
    const { imported } = await importAndQueue(s, ["2026-02-03", "TPV ISLAND FUEL NORTH", "-62.30"], ["2026-02-05", "ISLAND FUEL SOUTH", "-20.00"]);
    const [filed, touched] = imported.waitingMovementIds;
    await applyReviewChoice(s.w.businessId, filed, { choice: { kind: "category", headingId: s.w.chargesId } }, s.w.identity, s.deps);
    // Filed and sent back: it waits again, but it is not the line the reader was asked about.
    await codeStatementMovement(s.w.businessId, touched, s.w.chargesId, s.w.identity, s.w.dependencies);
    await codeStatementMovement(s.w.businessId, touched, null, s.w.identity, s.w.dependencies);
    const first = await answer(s, fuel, "table");
    const second = await answer(s, fuel, "table");
    expect(await movementOf(s, filed)).toMatchObject({ headingId: s.w.chargesId });
    expect(await movementOf(s, touched)).toMatchObject({ headingId: null });
    expect(await readerAudits(s)).toEqual([]);
    for (const job of [first, second]) expect(await s.store.find(job.id)).toMatchObject({ status: "done", attempts: 1 });
  });

  it("leaves a line whose period was locked meanwhile, without failing or retrying the job", async () => {
    const s = await setup();
    const { imported } = await importAndQueue(s, ["2026-02-03", "TPV ISLAND FUEL NORTH", "-62.30"]);
    await s.w.ledger.lock(s.w.businessId, { from: "2026-02-01", to: "2026-02-28", kind: "month", reason: "February filed" }, s.w.actorId);
    const job = await answer(s, fuel, "table");
    expect(await movementOf(s, imported.waitingMovementIds[0])).toMatchObject({ headingId: null });
    expect(await s.store.find(job.id)).toMatchObject({ status: "done", attempts: 1, failure: null });
  });

  it("ends an unanswered job without touching anything: the reader off, the job expires", async () => {
    const s = await setup();
    const { imported } = await importAndQueue(s, ["2026-02-03", "TPV ISLAND FUEL NORTH", "-62.30"]);
    const job = (await s.queue.activeFor("line_proposal", `auto:${imported.waitingMovementIds[0]}`))!;
    expect(Date.parse(job.expiresAt) - Date.parse(job.createdAt)).toBe(24 * 60 * 60 * 1000);
    expect(await settleAutoProposal(job, { ok: false, failure: "worker_offline" }, s.deps)).toBe(false);
    expect(await movementOf(s, imported.waitingMovementIds[0])).toMatchObject({ headingId: null });
  });

  it("keeps the answer it could not file as the line's proposal, and drops it when the line changes or stops waiting", async () => {
    const s = await setup();
    const screen = { ...s.deps, workerQueue: s.queue };
    const { imported } = await importAndQueue(s, ["2026-02-03", "INVENTED PAYEE ONE", "-62.30"], ["2026-02-04", "INVENTED PAYEE ONE", "-20.00"]);
    const [first, second] = imported.waitingMovementIds;
    await answer(s, fuel, "none");
    await answer(s, fuel, "none");
    const view = await reviewQueue(s.w.businessId, 25, s.w.identity, screen);
    expect(view.proposals![first]).toMatchObject({ label: "Fuel", basis: "reader", sure: false, together: true, reason: "Invented reason." });
    // Same description, same answer: one row.
    expect(view.alike![first]).toBe(view.alike![second]);
    expect(await confirmTogether(s.w.businessId, [{ movementId: first, choice: view.proposals![first].choice }], s.w.identity, screen)).toEqual([{ movementId: first, ok: true }]);
    expect(await movementOf(s, first)).toMatchObject({ headingId: s.w.fuelId });
    // A batch teaches no rule.
    expect(await s.w.bank.listRules(s.w.businessId)).toEqual([]);
    // Filed and sent back by a person: the answer was about the line as it was.
    await codeStatementMovement(s.w.businessId, second, s.w.chargesId, s.w.identity, s.w.dependencies);
    await codeStatementMovement(s.w.businessId, second, null, s.w.identity, s.w.dependencies);
    expect((await reviewQueue(s.w.businessId, 25, s.w.identity, screen)).proposals![second]?.basis).not.toBe("reader");
    expect(await askAboutWaitingLines(s.w.businessId, s.w.identity, s.deps)).toBe(0);
    const jobs = await s.queue.autoProposals(s.w.businessId);
    expect(jobs.filter((job) => job.result !== null).map((job) => job.subjectId)).toEqual([`auto:${second}`]);
  });

  it("asks once about the lines that were already waiting, and only proposes for one a person had touched", async () => {
    const s = await setup();
    const imported = await importStatement(s.w.businessId, { accountId: s.w.bankId, csv: csv(["2026-02-03", "TPV ISLAND FUEL NORTH", "-62.30"], ["2026-02-05", "TPV ISLAND FUEL SOUTH", "-20.00"]) }, s.w.identity, s.w.dependencies);
    const [untouched, touched] = imported.waitingMovementIds;
    await codeStatementMovement(s.w.businessId, touched, s.w.chargesId, s.w.identity, s.w.dependencies);
    await codeStatementMovement(s.w.businessId, touched, null, s.w.identity, s.w.dependencies);
    expect(await askAboutWaitingLines(s.w.businessId, s.w.identity, s.deps)).toBe(2);
    expect(await askAboutWaitingLines(s.w.businessId, s.w.identity, s.deps)).toBe(0);
    await answer(s, fuel, "table");
    await answer(s, fuel, "table");
    expect(await movementOf(s, untouched)).toMatchObject({ headingId: s.w.fuelId });
    expect(await movementOf(s, touched)).toMatchObject({ headingId: null });
    expect((await reviewQueue(s.w.businessId, 25, s.w.identity, { ...s.deps, workerQueue: s.queue })).proposals![touched]).toMatchObject({ basis: "reader", label: "Fuel" });
    expect(await askAboutWaitingLines(s.w.businessId, s.w.identity, s.deps)).toBe(0);
  });

  it("keeps its own bounds: per import and per day, apart from the person's 200 questions", async () => {
    const s = await setup("on", new InMemoryRateLimiter({ maxRequests: 2, windowMs: 86_400_000 }));
    const { queued } = await importAndQueue(s, ["2026-03-01", "Invented line one", "-1.00"], ["2026-03-02", "Invented line two", "-2.00"], ["2026-03-03", "Invented line three", "-3.00"]);
    expect(queued).toBe(2);

    const big = await setup();
    const { imported } = await importAndQueue(big, ["2026-03-04", "Invented line four", "-4.00"]);
    // Only the first AUTO_CLASSIFY_PER_IMPORT lines of one import are looked at.
    const ids = [...Array.from({ length: AUTO_CLASSIFY_PER_IMPORT }, (_, index) => `missing-${index}`), imported.waitingMovementIds[0]];
    expect(await queueAutoClassification(big.w.businessId, ids, big.w.identity, big.deps)).toBe(0);
  });

  it("asks nothing, by itself or for the person, about a line with more options than the reader takes, and leaves it to be filed by hand", async () => {
    const limiter = new InMemoryRateLimiter({ maxRequests: 1, windowMs: 86_400_000 });
    const s = await setup("on", limiter);
    const headings = s.w.dependencies.headings!;
    const like = (await headings.findById(s.w.fuelId, s.w.businessId))!;
    for (let index = 0; index < 200; index += 1) {
      await headings.create({ ...like, id: `many-${index}-${s.w.businessId}`, position: 100 + index, templateValue: `Invented category ${index}`, sortOrder: 100 + index, displayName: `Invented category ${index}` });
    }
    const { imported, queued } = await importAndQueue(s, ["2026-02-03", "TPV ISLAND FUEL NORTH", "-62.30"]);
    expect(queued).toBe(0);
    expect(console.warn).toHaveBeenCalledWith("imported line left for the owner", "too_many_options");
    // It spent none of the day's automatic questions.
    expect((await limiter.limit(s.w.businessId)).success).toBe(true);
    const [line] = imported.waitingMovementIds;
    expect((await reviewQueue(s.w.businessId, 25, s.w.identity, { ...s.deps, workerQueue: s.queue })).classifying).toEqual([]);

    // The reader is on, and the person asks: they are told why there is no proposal.
    expect(await s.queue.claim({ workerId: "pc-1", kinds: ["line_proposal"], waitMs: 0 })).toBeNull();
    await expect(proposeForLine(s.w.businessId, line, "fuel", "en", s.w.identity, { ...s.deps, ai: s.deps.classifier, aiLimiter: new InMemoryRateLimiter({ maxRequests: 5, windowMs: 86_400_000 }) }))
      .rejects.toMatchObject({ code: "AI_TOO_MANY_OPTIONS" });
    expect(await s.queue.claim({ workerId: "pc-1", kinds: ["line_proposal"], waitMs: 0 })).toBeNull();
    await applyReviewChoice(s.w.businessId, line, { choice: { kind: "category", headingId: s.w.fuelId } }, s.w.identity, s.deps);
    expect(await movementOf(s, line)).toMatchObject({ headingId: s.w.fuelId });
  });

  it("does not hold up a person's question: it is taken first and still answered to the request that waits", async () => {
    const s = await setup();
    const { imported } = await importAndQueue(s, ["2026-02-03", "TPV ISLAND FUEL NORTH", "-62.30"], ["2026-02-04", "Invented line", "-9.00"]);
    await s.queue.claim({ workerId: "pc-1", kinds: ["line_proposal"], waitMs: 0 }).then((job) => s.queue.fail(job!.id, "pc-1", "refused"));
    const inserted = vi.spyOn(s.store, "insert");
    const waiting = proposeForLine(s.w.businessId, imported.waitingMovementIds[1], "invented words", "en", s.w.identity, {
      ...s.deps, ai: s.deps.classifier, aiLimiter: new InMemoryRateLimiter({ maxRequests: 5, windowMs: 86_400_000 }),
    });
    // The reader is online (it just spoke), so the person's question is queued; it is claimed before the automatic one left.
    await vi.waitFor(() => expect(inserted).toHaveBeenCalled());
    const person = (await s.queue.claim({ workerId: "pc-1", kinds: ["line_proposal"], waitMs: 0 }))!;
    expect(person.subjectId.startsWith("auto:")).toBe(false);
    const input = proposalInputOf(person) as LineProposalInput;
    expect(await s.queue.complete(person.id, "pc-1", { optionId: fuel(input), reason: "Invented.", ruleText: "", source: "local", externalPending: false, agreement: "two_pass" })).toBe("ok");
    expect(await waiting).toMatchObject({ choice: { kind: "category", headingId: s.w.fuelId } });
    // Nothing is filed for the person: their answer is a proposal, as before.
    expect(await movementOf(s, imported.waitingMovementIds[1])).toMatchObject({ headingId: null });
  });

  it("an all-or-nothing import refuses a line in a locked period inside its transaction and writes nothing", async () => {
    const s = await setup();
    await s.w.ledger.lock(s.w.businessId, { from: "2026-02-01", to: "2026-02-28", kind: "month", reason: "February filed" }, s.w.actorId);
    const file = { accountId: s.w.bankId, csv: csv(["2026-02-03", "Invented locked line", "-1.00"], ["2026-03-03", "Invented open line", "-2.00"]) };
    await expect(importStatement(s.w.businessId, { ...file, wholeOrNothing: true }, s.w.identity, s.w.dependencies))
      .rejects.toMatchObject({ code: "STATEMENT_HAS_ERRORS", errors: [{ line: 2, reason: "PERIOD_LOCKED" }] });
    expect(await s.w.dependencies.money!.listMovements(s.w.businessId, s.w.yearId, s.w.bankId)).toEqual([]);
    expect(await s.w.bank.listStatementPeriods(s.w.businessId, s.w.bankId)).toEqual([]);
    // Without it, as before: the locked line is left out and the rest goes in.
    expect(await importStatement(s.w.businessId, file, s.w.identity, s.w.dependencies)).toMatchObject({ imported: 1, rejected: [{ line: 2, reason: "PERIOD_LOCKED" }] });
  });

  it("says in «Por revisar» which lines the reader is still classifying", async () => {
    const s = await setup();
    const { imported } = await importAndQueue(s, ["2026-02-03", "TPV ISLAND FUEL NORTH", "-62.30"]);
    expect((await reviewQueue(s.w.businessId, 25, s.w.identity, { ...s.deps, workerQueue: s.queue })).classifying).toEqual(imported.waitingMovementIds);
    await answer(s, fuel, "none");
    expect((await reviewQueue(s.w.businessId, 25, s.w.identity, { ...s.deps, workerQueue: s.queue })).classifying).toEqual([]);
  });
});
