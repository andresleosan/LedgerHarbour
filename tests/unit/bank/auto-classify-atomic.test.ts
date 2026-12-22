import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { createTestDatabase } from "../../../src/db/test-database";
import type { MoneyRepository } from "../../../src/modules/accounting/money-repository";
import { codeStatementMovement } from "../../../src/modules/accounting/statement-import-service";
import { WorkerStatementAi } from "../../../src/modules/ai/worker-statement-ai";
import { createAllocationWriter } from "../../../src/modules/bank/allocations";
import { queueAutoClassification, settleAutoProposal, type AutoClassifyDependencies } from "../../../src/modules/bank/auto-classify";
import { applyReviewChoice, reviewQueue, undoRuleCoding } from "../../../src/modules/bank/review";
import type { StoredFact } from "../../../src/modules/profile/repository";
import { overrideEventHandlers } from "../../../src/modules/registry/contract";
import { InMemoryRateLimiter } from "../../../src/modules/security/rate-limit";
import { READER_AUTO_ACCEPT_KEY } from "../../../src/modules/worker/auto-accept";
import { proposalInputOf } from "../../../src/modules/worker/auto-proposal";
import type { LineProposalInput } from "../../../src/modules/worker/contract";
import { createMemoryWorkerJobStore, createWorkerQueue } from "../../../src/modules/worker/queue";
import { interrupted, refusingAudit } from "../../helpers/interruptions";
import { createBankWorld, fakeSource, importLine, type BankMode } from "../../helpers/bank/world";

// LH-082 (AUT-4): a person's choice always stands over the reader's, and a line is never filed by the reader without its
// audit. Every line, name and amount here is invented.

describe.each<BankMode>(["memory", "postgres"])("the reader files a line only while it waits, with its audit (LH-082, %s)", (mode) => {
  let database: Awaited<ReturnType<typeof createTestDatabase>> | undefined;
  beforeAll(async () => {
    if (mode === "postgres") database = await createTestDatabase();
  }, 120_000);
  afterAll(async () => {
    await database?.close();
  });
  beforeEach(() => {
    overrideEventHandlers([]);
    vi.spyOn(console, "warn").mockImplementation(() => {});
  });

  async function setup() {
    const w = await createBankWorld(mode, database);
    const setting = { mode: "on" };
    const deps: AutoClassifyDependencies = {
      ...w.dependencies, autoLimiter: new InMemoryRateLimiter({ maxRequests: 300, windowMs: 86_400_000 }),
      readerSettings: { listFacts: async () => [{ key: READER_AUTO_ACCEPT_KEY, value: setting.mode, effectiveFrom: "2026-01-01", createdAt: "2026-01-01T00:00:00.000Z" } as StoredFact] },
    };
    const store = createMemoryWorkerJobStore();
    /** What the settling runs with, changed by a test to make something happen in the middle of it. */
    const settling: { deps: AutoClassifyDependencies } = { deps };
    const queue = createWorkerQueue(store, { onEnd: async (job, outcome) => void (await settleAutoProposal(job, outcome, settling.deps)) });
    deps.classifier = new WorkerStatementAi(queue);
    const line = await importLine(w, "2026-02-03", "TPV ISLAND FUEL NORTH", "-62.30");
    expect(await queueAutoClassification(w.businessId, [line.id], w.identity, deps)).toBe(1);
    const settle = async () => {
      const job = (await queue.claim({ workerId: "pc-1", kinds: ["line_proposal"], waitMs: 0 }))!;
      const optionId = (proposalInputOf(job) as LineProposalInput).options.find((option) => option.label.startsWith("Fuel"))!.id;
      expect(await queue.complete(job.id, "pc-1", { optionId, reason: "Invented.", ruleText: "", source: "table", externalPending: false, agreement: "table" })).toBe("ok");
      return (await store.find(job.id))!;
    };
    const now = async () => (await w.dependencies.money!.findMovement(line.id, w.businessId))!;
    const audits = async () => (await w.tenancy.listAuditEvents(w.businessId)).filter((event) => event.type === "review_proposal_accepted");
    const meanwhile = (action: () => Promise<unknown>) => { settling.deps = { ...deps, money: interrupted<MoneyRepository>(w.dependencies.money!, "transaction", action) }; };
    return { w, deps, setting, settling, line, settle, now, audits, meanwhile };
  }

  it("keeps the category a person chose at the very moment the reader settles, and does not retry the job", async () => {
    const s = await setup();
    s.meanwhile(() => applyReviewChoice(s.w.businessId, s.line.id, { choice: { kind: "category", headingId: s.w.chargesId } }, s.w.identity, s.w.dependencies));
    expect(await s.settle()).toMatchObject({ status: "done", attempts: 1, failure: null });
    expect(await s.now()).toMatchObject({ headingId: s.w.chargesId });
    expect(await s.audits()).toEqual([]);
  });

  it("leaves a line a person filed and sent back, marked as owner money, or matched to an unpaid item meanwhile", async () => {
    const back = await setup();
    back.meanwhile(async () => {
      await codeStatementMovement(back.w.businessId, back.line.id, back.w.chargesId, back.w.identity, back.w.dependencies);
      await codeStatementMovement(back.w.businessId, back.line.id, null, back.w.identity, back.w.dependencies);
    });
    await back.settle();
    expect(await back.now()).toMatchObject({ headingId: null });

    const owner = await setup();
    owner.meanwhile(() => applyReviewChoice(owner.w.businessId, owner.line.id, { choice: { kind: "owner_out" } }, owner.w.identity, owner.w.dependencies));
    await owner.settle();
    expect(await owner.now()).toMatchObject({ headingId: null, kind: "owner_out" });

    // An allocation does not touch the movement itself.
    const matched = await setup();
    const source = fakeSource("purchase_invoices", [{ source: "purchase_invoices", id: "item-1", account: "liability.trade_creditors", contactName: "Invented Fuels", date: "2026-02-01", reference: null, outstandingPence: -6230 }]);
    const writer = createAllocationWriter(matched.w.bank, { money: matched.w.dependencies.money, ledger: matched.w.ledger, tenancy: matched.w.tenancy, sources: () => [source] });
    matched.meanwhile(() => writer.allocate(matched.w.businessId, matched.line.id, [{ source: "purchase_invoices", itemId: "item-1", amountPence: 6230 }], matched.w.actorId));
    await matched.settle();
    expect(await matched.now()).toMatchObject({ headingId: null });
    for (const s of [back, owner, matched]) expect(await s.audits()).toEqual([]);
  });

  it("leaves the line when a bill it may pay is approved while the job waits, even at the last moment", async () => {
    const s = await setup();
    const source = fakeSource("purchase_invoice", []);
    s.deps.sources = () => [source];
    s.meanwhile(async () => { source.items.push({ source: "purchase_invoice", id: "bill-1", account: "liability.trade_creditors", contactName: "Quayside Plumbing", date: "2026-02-01", reference: "Q-1", outstandingPence: -6230 }); });
    expect(await s.settle()).toMatchObject({ status: "done", attempts: 1, failure: null });
    expect(await s.now()).toMatchObject({ headingId: null });
    expect(await s.audits()).toEqual([]);
    expect(source.settledCalls).toEqual([]);
  });

  it("holds the business's books before it looks at what is open, as an approval does", async () => {
    const s = await setup();
    const calls: string[] = [];
    s.deps.sources = () => { calls.push("sources"); return []; };
    s.settling.deps = { ...s.deps, money: new Proxy(s.w.dependencies.money!, {
      get(object, property) {
        const value = Reflect.get(object, property, object) as unknown;
        return typeof value !== "function" ? value : (...args: unknown[]) => { calls.push(String(property)); return value.apply(object, args); };
      },
    }) };
    await s.settle();
    expect(calls).toContain("sources");
    expect(calls.indexOf("lockYears")).toBeGreaterThan(calls.indexOf("transaction"));
    expect(calls.indexOf("lockYears")).toBeLessThan(calls.indexOf("sources"));
    expect(await s.now()).toMatchObject({ headingId: s.w.fuelId });
  });

  it("leaves the line when the setting is turned off while it settles", async () => {
    const s = await setup();
    s.meanwhile(async () => { s.setting.mode = "off"; });
    await s.settle();
    expect(await s.now()).toMatchObject({ headingId: null });
  });

  it("does not file the line when its audit cannot be written", async () => {
    const s = await setup();
    const before = (await s.w.tenancy.listAuditEvents(s.w.businessId)).length;
    s.settling.deps = { ...s.deps, tenancyRepository: refusingAudit(s.w.tenancy, "review_proposal_accepted") };
    expect(await s.settle()).toMatchObject({ status: "done", attempts: 1 });
    expect(await s.now()).toMatchObject({ headingId: null, updatedAt: s.line.updatedAt });
    // Nor does it leave half of it behind, as if a person had filed the line.
    expect(await s.w.tenancy.listAuditEvents(s.w.businessId)).toHaveLength(before);
  });

  it("tells the reader's filing from a later one by the line's exact version, whatever the clocks say", async () => {
    const s = await setup();
    // The database's clock behind the app's, or ahead of it.
    let shift = -3_600_000;
    const tenancy = new Proxy(s.w.tenancy, {
      get(object, property) {
        if (property === "listAuditEvents") return async (businessId: typeof s.w.businessId) => (await object.listAuditEvents(businessId)).map((event) => ({ ...event, createdAt: new Date(Date.parse(event.createdAt) + shift).toISOString() }));
        const value = Reflect.get(object, property, object) as unknown;
        return typeof value === "function" ? value.bind(object) : value;
      },
    });
    const skewed = { ...s.w.dependencies, tenancyRepository: tenancy };
    const listed = async () => ((await reviewQueue(s.w.businessId, 25, s.w.identity, skewed)).byReader ?? []).map((entry) => entry.movementId);
    await s.settle();
    expect(await listed()).toEqual([s.line.id]);
    shift = 3_600_000;
    expect(await listed()).toEqual([s.line.id]);
    // A person sends it back and files it under the same category: it is theirs now.
    await undoRuleCoding(s.w.businessId, s.line.id, s.w.identity, skewed);
    await codeStatementMovement(s.w.businessId, s.line.id, s.w.fuelId, s.w.identity, s.w.dependencies);
    expect(await listed()).toEqual([]);
    await expect(undoRuleCoding(s.w.businessId, s.line.id, s.w.identity, skewed)).rejects.toMatchObject({ code: "INVALID_CHOICE" });
  });

  it("gives every change of a line its own version, even within one millisecond", async () => {
    const s = await setup();
    vi.useFakeTimers({ toFake: ["Date"], now: Date.parse(s.line.updatedAt) });
    try {
      const filed = await codeStatementMovement(s.w.businessId, s.line.id, s.w.fuelId, s.w.identity, s.w.dependencies);
      const back = await codeStatementMovement(s.w.businessId, s.line.id, null, s.w.identity, s.w.dependencies);
      expect(new Set([s.line.updatedAt, filed.updatedAt, back.updatedAt]).size).toBe(3);
    } finally {
      vi.useRealTimers();
    }
  });
});
