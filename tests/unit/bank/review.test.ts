import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { createTestDatabase } from "../../../src/db/test-database";
import { FakeStatementAi } from "../../../src/modules/ai/fake-statement-ai";
import { StatementAiUnavailableError, type LineProposal, type LineProposalRequest } from "../../../src/modules/ai/statement-ai-contract";
import { linkStatementTransfer, updateTransfer } from "../../../src/modules/accounting/money-service";
import { codeStatementMovement, importStatement } from "../../../src/modules/accounting/statement-import-service";
import { createLoan } from "../../../src/modules/bank/loans";
import { setMovementKind } from "../../../src/modules/bank/owner-money";
import { acceptedRuleText, applyReviewChoice, changeReviewRuleText, confirmTogether, proposeForLine, reviewQueue, undoRuleCoding, undoTransfer, type ReviewDependencies } from "../../../src/modules/bank/review";
import { createCodingRule, listCodingRules } from "../../../src/modules/bank/rules";
import { suggestForMovement } from "../../../src/modules/bank/suggestions";
import { overrideEventHandlers } from "../../../src/modules/registry/contract";
import { InMemoryRateLimiter } from "../../../src/modules/security/rate-limit";
import { createBankWorld, fakeSource, importLine, type BankMode, type BankWorld } from "../../helpers/bank/world";

const csv = (...lines: Array<[string, string, string]>) => `Date,Description,Amount\n${lines.map((line) => line.join(",")).join("\n")}`;
const scripted = (answer: (request: LineProposalRequest) => LineProposal) => new FakeStatementAi(answer);
const optionFor = (request: LineProposalRequest, label: string) => request.options.find((option) => option.label.startsWith(label))!.id;

describe.each<BankMode>(["memory", "postgres"])("statement review: «Por revisar» (LH-081, %s)", (mode) => {
  let database: Awaited<ReturnType<typeof createTestDatabase>> | undefined;
  beforeAll(async () => {
    if (mode === "postgres") database = await createTestDatabase();
    overrideEventHandlers([]);
  }, 60_000);
  afterAll(async () => {
    overrideEventHandlers(null);
    await database?.close();
  });

  const world = () => createBankWorld(mode, database);
  const deps = (w: BankWorld, extra: ReviewDependencies = {}): ReviewDependencies => ({ ...w.dependencies, aiLimiter: new InMemoryRateLimiter({ maxRequests: 50, windowMs: 86_400_000 }), ...extra });

  it("takes a payment for sure only when it can pay one invoice and no other line can pay it", async () => {
    const w = await world();
    const bill = (id: string, contactName: string, reference: string, pence: number) => ({ source: "purchase_invoice", id, account: "control:trade_creditors" as const, contactName, date: "2026-02-01", reference, outstandingPence: pence });
    const items = [bill("milk", "Meadow Lane Dairy", "MLD-331", -8400), bill("rent", "Pier Properties", "RENT-12", -120000), bill("coffee", "Bean Quay Roasters", "BQ-1042", -18900), bill("bread-1", "Old Mill Bakery", "7781", -5000), bill("bread-2", "Old Mill Bakery", "7790", -5000), bill("phone", "Island Telecom", "IT-4490", -4725)];
    const own = deps(w, { sources: () => [fakeSource("purchase_invoice", items)] });
    const rows: Array<[string, string]> = [["MEADOW LANE DAIRY", "-84.00"], ["PIER PROPERTIES RENT", "-1200.00"], ["TFR 0029 BQ1042", "-189.00"], ["OLD MILL BAKERY", "-50.00"], ["ISLAND TELECOM DD", "-47.25"], ["ISLAND TELECOM DD FEB", "-47.25"]];
    const ids: string[] = [];
    for (const [narrative, amount] of rows) ids.push((await importLine(w, "2026-02-03", narrative, amount)).id);

    const { proposals } = await reviewQueue(w.businessId, 25, w.identity, own);
    expect(ids.map((id) => proposals?.[id]?.together ?? false)).toEqual([true, true, true, false, false, false]);

    const pay = (id: string, itemId: string) => ({ movementId: id, choice: { kind: "invoice" as const, source: "purchase_invoice", itemId } });
    const results = await confirmTogether(w.businessId, [pay(ids[0], "milk"), pay(ids[2], "coffee"), pay(ids[3], "bread-1"), pay(ids[4], "phone"), pay(ids[1], "milk")], w.identity, own);
    expect(results.map((result) => result.ok)).toEqual([true, true, false, false, false]);
  });

  it("asks the AI with only the line, the owner's words and option names, and maps its pick back on the server", async () => {
    const w = await world();
    const line = await importLine(w, "2026-02-03", "TPV 4471 ISLAND FUEL NORTH", "-62.30");
    const ai = new FakeStatementAi();
    const proposal = await proposeForLine(w.businessId, line.id, "  fuel   for the van ", "en", w.identity, deps(w, { ai }));

    expect(proposal).toEqual({ choice: { kind: "category", headingId: w.fuelId }, label: "Fuel", reason: "Test proposal.", ruleText: "ISLAND" });
    const sent = ai.requests[0];
    expect(sent.line).toEqual({ date: "2026-02-03", description: "TPV 4471 ISLAND FUEL NORTH", amountPence: -6230 });
    expect(sent.ownerText).toBe("fuel for the van");
    expect(sent.options.every((option) => /^(c\d+|i\d+|l\d+|t\d+|owner)$/.test(option.id))).toBe(true);
    expect(JSON.stringify(sent)).not.toContain(w.fuelId);
    expect(sent.options.find((option) => option.id === "owner")).toMatchObject({ kind: "owner_out" });
    expect(sent.options.filter((option) => option.kind === "transfer").map((option) => option.label)).toEqual(["Transfer to the owner's own account Till"]);
  });

  it("passes on who answered and whether an outside answer is still to come, when the local reader says so (LH-082)", async () => {
    const w = await world();
    const line = await importLine(w, "2026-02-03", "TPV 4471 ISLAND FUEL NORTH", "-62.30");
    const ai = scripted((request) => ({ optionId: request.options.find((option) => option.kind === "category" && option.label.startsWith("Fuel"))!.id, reason: "Fuel.", ruleText: "ISLAND", source: "external", externalPending: true }));
    const proposal = await proposeForLine(w.businessId, line.id, "fuel", "en", w.identity, deps(w, { ai }));
    expect(proposal).toMatchObject({ label: "Fuel", source: "external", externalPending: true });
  });

  it("tells a reader that took too long (AI_TIMEOUT, ask again) from one that gave no answer (LH-082)", async () => {
    const w = await world();
    const line = await importLine(w, "2026-02-04", "TPV 4471 ISLAND FUEL NORTH", "-20.00");
    const failing = (reason: string) => scripted(() => { throw new StatementAiUnavailableError(reason); });
    await expect(proposeForLine(w.businessId, line.id, "fuel", "en", w.identity, deps(w, { ai: failing("expired") }))).rejects.toMatchObject({ code: "AI_TIMEOUT" });
    await expect(proposeForLine(w.businessId, line.id, "fuel", "en", w.identity, deps(w, { ai: failing("worker_offline") }))).rejects.toMatchObject({ code: "AI_UNAVAILABLE" });
  });

  it("refuses whatever the AI answers outside the list: another business's category, an unsuggested invoice, an unknown id", async () => {
    const w = await world();
    const other = await world();
    const line = await importLine(w, "2026-03-15", "Harbour Timber Ltd card payment", "-105.00");
    const source = fakeSource("purchase_invoice", [{ source: "purchase_invoice", id: "a", account: "trade_creditors", contactName: "Harbour Timber Ltd", date: "2026-03-10", reference: "INV-a", outstandingPence: -10500 }]);
    for (const optionId of [other.fuelId, "i9", "c999", ""]) {
      await expect(proposeForLine(w.businessId, line.id, "timber", "en", w.identity, deps(w, { sources: () => [source], ai: scripted(() => ({ optionId, reason: "x", ruleText: "" })) })))
        .rejects.toMatchObject({ code: "AI_UNAVAILABLE" });
    }
    const ai = scripted((request) => ({ optionId: optionFor(request, "Unpaid item"), reason: "x", ruleText: "" }));
    const proposal = await proposeForLine(w.businessId, line.id, "timber", "en", w.identity, deps(w, { sources: () => [source], ai }));
    expect(proposal.choice).toEqual({ kind: "invoice", source: "purchase_invoice", itemId: "a" });
    expect(ai.requests[0].options.find((option) => option.kind === "invoice")!.label).not.toContain("INV-a");

    await expect(applyReviewChoice(w.businessId, line.id, { choice: { kind: "category", headingId: other.fuelId } }, w.identity, deps(w))).rejects.toMatchObject({ code: "HEADING_NOT_FOUND" });
    await expect(applyReviewChoice(w.businessId, line.id, { choice: { kind: "invoice", source: "purchase_invoice", itemId: "not-suggested" } }, w.identity, deps(w, { sources: () => [source] }))).rejects.toMatchObject({ code: "INVALID_CHOICE" });
  });

  it("offers only usable categories", async () => {
    const w = await world();
    const charges = (await w.dependencies.headings!.findById(w.chargesId, w.businessId))!;
    await w.dependencies.headings!.update({ ...charges, isActive: false }, w.businessId);
    const line = await importLine(w, "2026-02-05", "Card fee", "-1.00");
    const ai = new FakeStatementAi();
    await proposeForLine(w.businessId, line.id, "fee", "en", w.identity, deps(w, { ai }));
    expect(ai.requests[0].options.map((option) => option.label)).not.toContain("Bank charges (expenses)");
  });

  it("keeps a rule text only if it is in the description and has at least 5 letters or digits", () => {
    expect(acceptedRuleText("island   fuel", "TPV 4471 ISLAND FUEL NORTH")).toBe("island fuel");
    expect(acceptedRuleText("TPV", "TPV 4471 ISLAND FUEL NORTH")).toBeNull();
    expect(acceptedRuleText("TPV 4", "TPV 4471 ISLAND FUEL NORTH")).toBeNull();
    expect(acceptedRuleText("OCEAN FUEL", "TPV 4471 ISLAND FUEL NORTH")).toBeNull();
    expect(acceptedRuleText(42, "TPV 4471 ISLAND FUEL NORTH")).toBeNull();
  });

  it("drops an AI rule text that does not fit, and the AI is never asked without a cap", async () => {
    const w = await world();
    const line = await importLine(w, "2026-02-03", "TPV 4471 ISLAND FUEL NORTH", "-62.30");
    const ai = scripted((request) => ({ optionId: optionFor(request, "Fuel"), reason: "x", ruleText: "TPV" }));
    expect((await proposeForLine(w.businessId, line.id, "fuel", "en", w.identity, deps(w, { ai }))).ruleText).toBeNull();

    const capped = deps(w, { ai, aiLimiter: new InMemoryRateLimiter({ maxRequests: 2, windowMs: 86_400_000 }) });
    await proposeForLine(w.businessId, line.id, "fuel", "en", w.identity, capped);
    await proposeForLine(w.businessId, line.id, "fuel", "en", w.identity, capped);
    await expect(proposeForLine(w.businessId, line.id, "fuel", "en", w.identity, capped)).rejects.toMatchObject({ code: "AI_LIMIT" });
    expect(ai.requests).toHaveLength(3);
  });

  it("says when the AI is off, the words are missing or the line no longer waits", async () => {
    const w = await world();
    const line = await importLine(w, "2026-02-03", "Island Fuel stop", "-40.00");
    await expect(proposeForLine(w.businessId, line.id, "fuel", "en", w.identity, deps(w))).rejects.toMatchObject({ code: "AI_OFF" });
    await expect(proposeForLine(w.businessId, line.id, " ", "en", w.identity, deps(w, { ai: new FakeStatementAi() }))).rejects.toMatchObject({ code: "INVALID_TEXT" });
    await expect(proposeForLine(w.businessId, line.id, "x".repeat(201), "en", w.identity, deps(w, { ai: new FakeStatementAi() }))).rejects.toMatchObject({ code: "INVALID_TEXT" });
    await applyReviewChoice(w.businessId, line.id, { choice: { kind: "category", headingId: w.fuelId } }, w.identity, deps(w));
    await expect(proposeForLine(w.businessId, line.id, "fuel", "en", w.identity, deps(w, { ai: new FakeStatementAi() }))).rejects.toMatchObject({ code: "LINE_NOT_WAITING" });
  });

  it("files the line on confirm, keeps the rule, codes the next equal line by rule, and undo puts it back to stay", async () => {
    const w = await world();
    const line = await importLine(w, "2026-02-03", "TPV 4471 ISLAND FUEL NORTH", "-62.30");
    const applied = await applyReviewChoice(w.businessId, line.id, { choice: { kind: "category", headingId: w.fuelId }, ruleText: "ISLAND FUEL", proposal: "accepted" }, w.identity, deps(w));
    expect(applied.rule).toMatchObject({ descriptionContains: "ISLAND FUEL", headingId: w.fuelId });
    expect((await reviewQueue(w.businessId, 10, w.identity, deps(w))).total).toBe(0);

    const later = csv(["2026-02-20", "TPV 9120 ISLAND FUEL NORTH", "-58.10"]);
    expect((await importStatement(w.businessId, { accountId: w.bankId, csv: later }, w.identity, w.dependencies)).codedByRules).toBe(1);
    const queue = await reviewQueue(w.businessId, 10, w.identity, deps(w));
    expect(queue.byRule).toHaveLength(1);
    expect(queue.byRule[0]).toMatchObject({ narrative: "TPV 9120 ISLAND FUEL NORTH", headingName: "Fuel", ruleText: "ISLAND FUEL", amountPence: -5810 });

    await undoRuleCoding(w.businessId, queue.byRule[0].movementId, w.identity, deps(w));
    expect((await reviewQueue(w.businessId, 10, w.identity, deps(w))).lines.map((question) => question.movementId)).toEqual([queue.byRule[0].movementId]);
    expect((await importStatement(w.businessId, { accountId: w.bankId, csv: later }, w.identity, w.dependencies)).codedByRules).toBe(0);
    const again = await reviewQueue(w.businessId, 10, w.identity, deps(w));
    expect(again.total).toBe(1);
    expect(again.byRule).toEqual([]);
  });

  it("keeps the whole description as the rule when there is no AI, and one rule per text", async () => {
    const w = await world();
    const first = await importLine(w, "2026-02-03", "Island Fuel stop", "-40.00");
    const second = await importLine(w, "2026-02-04", "Island Fuel stop", "-41.00");
    expect((await applyReviewChoice(w.businessId, first.id, { choice: { kind: "category", headingId: w.fuelId } }, w.identity, deps(w))).rule).toMatchObject({ descriptionContains: "Island Fuel stop" });
    await applyReviewChoice(w.businessId, second.id, { choice: { kind: "category", headingId: w.fuelId } }, w.identity, deps(w));
    expect((await listCodingRules(w.businessId, w.identity, w.dependencies)).filter((rule) => rule.isActive)).toHaveLength(1);
    await expect(applyReviewChoice(w.businessId, (await importLine(w, "2026-02-05", "Harbour Cafe", "-9.00")).id, { choice: { kind: "category", headingId: w.fuelId }, ruleText: "OCEAN" }, w.identity, deps(w)))
      .rejects.toMatchObject({ code: "INVALID_RULE" });
  });

  it("lets the owner change the kept rule's text under the same checks", async () => {
    const w = await world();
    const line = await importLine(w, "2026-02-03", "TPV 4471 ISLAND FUEL NORTH", "-62.30");
    const { rule } = await applyReviewChoice(w.businessId, line.id, { choice: { kind: "category", headingId: w.fuelId }, ruleText: "ISLAND FUEL NORTH" }, w.identity, deps(w));
    expect(await changeReviewRuleText(w.businessId, rule!.id, line.id, "island fuel", w.identity, deps(w))).toMatchObject({ id: rule!.id, descriptionContains: "island fuel" });
    await expect(changeReviewRuleText(w.businessId, rule!.id, line.id, "TPV", w.identity, deps(w))).rejects.toMatchObject({ code: "INVALID_RULE" });
    await expect(changeReviewRuleText(w.businessId, "no-such-rule", line.id, "island fuel", w.identity, deps(w))).rejects.toMatchObject({ code: "RULE_NOT_FOUND" });
  });

  it("makes the owner's latest choice outrank an older rule that would also file the line", async () => {
    const w = await world();
    await createCodingRule(w.businessId, { descriptionContains: "ISLAND", headingId: w.fuelId }, w.identity, w.dependencies);
    await importStatement(w.businessId, { accountId: w.bankId, csv: csv(["2026-02-03", "ISLAND HARDWARE NORTH", "-20.00"]) }, w.identity, w.dependencies);
    const filed = (await reviewQueue(w.businessId, 10, w.identity, deps(w))).byRule[0];
    await undoRuleCoding(w.businessId, filed.movementId, w.identity, deps(w));
    const applied = await applyReviewChoice(w.businessId, filed.movementId, { choice: { kind: "category", headingId: w.chargesId }, ruleText: "ISLAND HARDWARE" }, w.identity, deps(w));
    expect(applied.rule).toMatchObject({ descriptionContains: "ISLAND HARDWARE", headingId: w.chargesId });
    await importStatement(w.businessId, { accountId: w.bankId, csv: csv(["2026-02-20", "ISLAND HARDWARE NORTH", "-31.00"]) }, w.identity, w.dependencies);
    expect((await reviewQueue(w.businessId, 10, w.identity, deps(w))).byRule.find((line) => line.amountPence === -3100)).toMatchObject({ headingName: "Bank charges", ruleText: "ISLAND HARDWARE" });
  });

  it("keeps no rule for a line the bank gave no description, whatever rule text comes with it", async () => {
    const w = await world();
    await importStatement(w.businessId, { accountId: w.bankId, csv: csv(["2026-02-03", "", "-5.00"]) }, w.identity, w.dependencies);
    const [line] = (await reviewQueue(w.businessId, 10, w.identity, deps(w))).lines;
    const ai = scripted((request) => ({ optionId: optionFor(request, "Fuel"), reason: "x", ruleText: "Bank statement line" }));
    expect((await proposeForLine(w.businessId, line.movementId, "fuel", "en", w.identity, deps(w, { ai }))).ruleText).toBeNull();
    expect((await applyReviewChoice(w.businessId, line.movementId, { choice: { kind: "category", headingId: w.fuelId }, ruleText: "Bank statement line" }, w.identity, deps(w))).rule).toBeNull();
  });

  it("puts what is still owed on a loan to capital and the rest to interest when the owner gives no interest", async () => {
    const w = await world();
    const loan = await createLoan(w.businessId, { lender: "Island Bank", principalPence: 10_000, drawnOn: "2026-01-10" }, w.identity, w.dependencies);
    const last = await importLine(w, "2026-02-10", "ISLAND BANK LOAN", "-105.00");
    await applyReviewChoice(w.businessId, last.id, { choice: { kind: "loan", loanId: loan.id } }, w.identity, deps(w));
    expect((await w.dependencies.money!.findMovement(last.id, w.businessId))!.kind).toBe("loan_repayment");
    const split = await import("../../../src/modules/bank/loans").then((module) => module.loanSplitOf({ money: w.dependencies.money!, bank: w.bank }, w.businessId, last.id));
    expect(split).toMatchObject({ loanId: loan.id, capitalPence: 10_000, interestPence: 500 });
  });

  it("files owner money and a loan repayment through the existing paths", async () => {
    const w = await world();
    const drawing = await importLine(w, "2026-02-03", "Transfer to J Smith", "-300.00");
    await expect(applyReviewChoice(w.businessId, drawing.id, { choice: { kind: "owner_in" } }, w.identity, deps(w))).rejects.toMatchObject({ code: "INVALID_KIND" });
    await applyReviewChoice(w.businessId, drawing.id, { choice: { kind: "owner_out" }, proposal: "changed" }, w.identity, deps(w));
    expect((await w.dependencies.money!.findMovement(drawing.id, w.businessId))!.kind).toBe("owner_out");

    const loan = await createLoan(w.businessId, { lender: "Island Bank", principalPence: 500_000, drawnOn: "2026-01-10" }, w.identity, w.dependencies);
    const repayment = await importLine(w, "2026-02-10", "ISLAND BANK LOAN", "-105.00");
    await applyReviewChoice(w.businessId, repayment.id, { choice: { kind: "loan", loanId: loan.id, interestPence: 500 } }, w.identity, deps(w));
    expect((await w.dependencies.money!.findMovement(repayment.id, w.businessId))!.kind).toBe("loan_repayment");
    await expect(applyReviewChoice(w.businessId, (await importLine(w, "2026-02-11", "ISLAND BANK LOAN", "-105.00")).id, { choice: { kind: "loan", loanId: loan.id, interestPence: 20_000 } }, w.identity, deps(w)))
      .rejects.toMatchObject({ code: "INVALID_CHOICE" });
  });

  it("files a transfer to the till: the other side is added there, the line cannot be filed another way, and undoing it sends it back to wait", async () => {
    const w = await world();
    const line = await importLine(w, "2026-04-02", "CASH TO TILL", "-50.00");
    const pick = scripted((request) => ({ optionId: request.options.find((option) => option.kind === "transfer")!.id, reason: "x", ruleText: "" }));
    const proposal = await proposeForLine(w.businessId, line.id, "cash for the till", "en", w.identity, deps(w, { ai: pick }));
    // No transfer yet, so no category to suggest: the owner chooses one before confirming.
    expect(proposal).toMatchObject({ choice: { kind: "transfer", accountId: w.cashId, headingId: null }, label: "Till", ruleText: null });

    const result = await applyReviewChoice(w.businessId, line.id, { choice: { kind: "transfer", accountId: w.cashId, headingId: w.chargesId }, proposal: "accepted" }, w.identity, deps(w));
    const group = result.transferGroupId!;
    const legs = (await w.dependencies.money!.listMovements(w.businessId, w.yearId)).filter((movement) => movement.transferGroupId === group);
    expect(legs.map((leg) => `${leg.moneyAccountId === w.bankId ? "bank" : "till"} ${leg.amount} ${leg.origin} ${leg.headingId === w.chargesId}`).sort()).toEqual(["bank -50.00 statement true", "till 50.00 manual true"]);
    expect(legs.find((leg) => leg.origin === "manual")!.movementDate).toBe("2026-04-02");

    await expect(codeStatementMovement(w.businessId, line.id, w.fuelId, w.identity, w.dependencies)).rejects.toMatchObject({ code: "MOVEMENT_ORIGIN_NOT_EDITABLE" });
    await expect(setMovementKind(w.businessId, line.id, "owner_out", w.identity, w.dependencies)).rejects.toMatchObject({ code: "MOVEMENT_ORIGIN_NOT_EDITABLE" });
    await expect(updateTransfer(w.businessId, group, { amount: "40.00" }, w.identity, w.dependencies)).rejects.toMatchObject({ code: "MOVEMENT_ORIGIN_NOT_EDITABLE" });

    // The next transfer is offered the category of this one.
    const next = await importLine(w, "2026-04-03", "MORE TO TILL", "-20.00");
    expect((await proposeForLine(w.businessId, next.id, "till", "en", w.identity, deps(w, { ai: pick }))).choice).toEqual({ kind: "transfer", accountId: w.cashId, headingId: w.chargesId });

    // A transfer's category teaches no answer for the next line with the same text.
    expect((await suggestForMovement(w.businessId, next.id, w.dependencies)).filter((suggestion) => suggestion.type === "category")).toEqual([]);

    await undoTransfer(w.businessId, group, w.identity, w.dependencies);
    const back = (await w.dependencies.money!.findMovement(line.id, w.businessId))!;
    expect([back.deletedAt, back.headingId, back.transferGroupId]).toEqual([null, null, null]);
    expect((await w.dependencies.money!.listMovements(w.businessId, w.yearId)).filter((movement) => movement.moneyAccountId === w.cashId)).toHaveLength(0);
    expect((await reviewQueue(w.businessId, 25, w.identity, deps(w))).lines.map((question) => question.movementId)).toContain(line.id);
  });

  it("links the other account's waiting line of the same day instead of adding one, and invents nothing in an account whose statement covers the day", async () => {
    const w = await world();
    const out = await importLine(w, "2026-04-02", "TO TILL", "-50.00");
    const into = await importLine(w, "2026-04-02", "FROM BANK", "50.00", w.cashId);
    const result = await applyReviewChoice(w.businessId, out.id, { choice: { kind: "transfer", accountId: w.cashId, headingId: w.chargesId } }, w.identity, deps(w));
    const legs = (await w.dependencies.money!.listMovements(w.businessId, w.yearId)).filter((movement) => movement.transferGroupId === result.transferGroupId);
    expect(legs.map((leg) => leg.id).sort()).toEqual([out.id, into.id].sort());

    // The till's statement covers 2026-04-02 and no line there waits with 60.00: the app adds nothing to it.
    const other = await importLine(w, "2026-04-02", "TO TILL AGAIN", "-60.00");
    await expect(applyReviewChoice(w.businessId, other.id, { choice: { kind: "transfer", accountId: w.cashId, headingId: w.chargesId } }, w.identity, deps(w))).rejects.toMatchObject({ code: "TRANSFER_NO_MATCH" });
    await expect(applyReviewChoice(w.businessId, other.id, { choice: { kind: "transfer", accountId: w.bankId, headingId: w.chargesId } }, w.identity, deps(w))).rejects.toMatchObject({ code: "INVALID_CHOICE" });

    // Undoing a transfer of two bank lines sends both back to wait.
    await undoTransfer(w.businessId, result.transferGroupId!, w.identity, w.dependencies);
    const waiting = (await reviewQueue(w.businessId, 25, w.identity, deps(w))).lines.map((question) => question.movementId);
    expect(waiting).toEqual(expect.arrayContaining([out.id, into.id]));
  });

  it("refuses, and adds nothing, when the other account has a movement of the opposite amount near the day but not on it", async () => {
    const w = await world();
    const out = await importLine(w, "2026-04-02", "TO TILL", "-50.00");
    await importLine(w, "2026-04-04", "FROM BANK", "50.00", w.cashId);
    await expect(applyReviewChoice(w.businessId, out.id, { choice: { kind: "transfer", accountId: w.cashId, headingId: w.chargesId } }, w.identity, deps(w))).rejects.toMatchObject({ code: "TRANSFER_NO_MATCH" });
    expect((await w.dependencies.money!.listMovements(w.businessId, w.yearId, w.cashId)).filter((movement) => movement.origin === "manual")).toEqual([]);
    expect((await w.dependencies.money!.findMovement(out.id, w.businessId))!.transferGroupId).toBeNull();
  });

  it("will not undo a transfer once the other account's statement for the day stands on the movement the app added", async () => {
    const w = await world();
    const line = await importLine(w, "2026-04-02", "CASH TO TILL", "-50.00");
    const { transferGroupId } = await applyReviewChoice(w.businessId, line.id, { choice: { kind: "transfer", accountId: w.cashId, headingId: w.chargesId } }, w.identity, deps(w));
    const imported = await importStatement(w.businessId, { accountId: w.cashId, csv: csv(["2026-04-02", "CASH FROM BANK", "50.00"]) }, w.identity, w.dependencies);
    expect([imported.imported, imported.counts.alreadyRecorded]).toEqual([0, 1]);
    await expect(undoTransfer(w.businessId, transferGroupId!, w.identity, w.dependencies)).rejects.toMatchObject({ code: "TRANSFER_UNDO_COVERED" });
    expect((await w.dependencies.money!.findMovement(line.id, w.businessId))!.transferGroupId).toBe(transferGroupId);
  });

  it("links a waiting line only once, even when two requests reach the database together", async () => {
    const w = await world();
    const line = await importLine(w, "2026-04-02", "CASH TO TILL", "-50.00");
    const link = { headingId: w.chargesId, transferGroupId: crypto.randomUUID(), updatedAt: new Date().toISOString() };
    const [first, second] = await Promise.all([w.dependencies.money!.linkWaitingStatementLine(line.id, w.businessId, link), w.dependencies.money!.linkWaitingStatementLine(line.id, w.businessId, { ...link, transferGroupId: crypto.randomUUID() })]);
    expect([first, second].filter((linked) => linked !== null)).toHaveLength(1);
  });

  // LH-088: two tabs file the same line at the same moment.
  it.each([["category", "invoice"], ["invoice", "category"], ["invoice", "transfer"], ["transfer", "invoice"], ["category", "transfer"], ["category", "owner_out"], ["owner_out", "invoice"], ["transfer", "owner_out"], ["category", "category"]] as const)("files a line once when %s and %s are chosen together", async (one, two) => {
    const w = await world();
    const line = await importLine(w, "2026-04-02", "HARBOUR TIMBER", "-50.00");
    const source = fakeSource("purchase_invoice", [{ source: "purchase_invoice", id: "a", account: "control:trade_creditors", contactName: "Harbour Timber", date: "2026-04-01", reference: "INV-a", outstandingPence: -5000 }]);
    const choices = {
      category: { kind: "category" as const, headingId: w.fuelId },
      invoice: { kind: "invoice" as const, source: "purchase_invoice", itemId: "a" },
      transfer: { kind: "transfer" as const, accountId: w.cashId, headingId: w.chargesId },
      owner_out: { kind: "owner_out" as const },
    };
    const own = deps(w, { sources: () => [source] });
    const results = await Promise.allSettled([one, two].map((kind) => applyReviewChoice(w.businessId, line.id, { choice: choices[kind], keepRule: false }, w.identity, own)));
    expect(results.map((result) => result.status).sort()).toEqual(["fulfilled", "rejected"]);
    expect(results.find((result) => result.status === "rejected")).toMatchObject({ reason: { code: "LINE_NOT_WAITING" } });
    const saved = (await w.dependencies.money!.findMovement(line.id, w.businessId))!;
    const parts = await w.bank.listAllocationsForMovement(w.businessId, line.id);
    const places = [saved.transferGroupId !== null, saved.transferGroupId === null && saved.headingId !== null, (saved.kind ?? "ordinary") !== "ordinary", parts.length > 0];
    expect(places.filter(Boolean)).toHaveLength(1);
  });

  it("does not file under a category a line that an invoice already took whole, from any screen", async () => {
    const w = await world();
    const line = await importLine(w, "2026-04-02", "HARBOUR TIMBER", "-50.00");
    const source = fakeSource("purchase_invoice", [{ source: "purchase_invoice", id: "a", account: "control:trade_creditors", contactName: "Harbour Timber", date: "2026-04-01", reference: "INV-a", outstandingPence: -5000 }]);
    await applyReviewChoice(w.businessId, line.id, { choice: { kind: "invoice", source: "purchase_invoice", itemId: "a" } }, w.identity, deps(w, { sources: () => [source] }));
    await expect(codeStatementMovement(w.businessId, line.id, w.fuelId, w.identity, w.dependencies)).rejects.toMatchObject({ code: "MONEY_REPOSITORY_CONFLICT" });
    await expect(linkStatementTransfer(w.businessId, { movementId: line.id, accountId: w.cashId, headingId: w.chargesId, counterpartId: null }, w.identity, w.dependencies)).rejects.toMatchObject({ code: "MOVEMENT_ORIGIN_NOT_EDITABLE" });
  });
});
