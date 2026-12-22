import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { createTestDatabase } from "../../../src/db/test-database";
import { confirmSuggestions } from "../../../src/modules/bank/confirm";
import { questionSentence, statementQuestions } from "../../../src/modules/experience/questions";
import type { OpenItem } from "../../../src/modules/registry/contract";
import { createBankWorld, fakeSource, importLine, type BankMode, type BankWorld } from "../../helpers/bank/world";

function describeQuestions(mode: BankMode) {
  describe(`statement-line questions (EXP-2): ${mode}`, () => {
    let database: Awaited<ReturnType<typeof createTestDatabase>> | undefined;
    // Its own time: on a loaded machine the migrations alone can take more than a test's 5 s.
    beforeAll(async () => { if (mode === "postgres") database = await createTestDatabase(); }, 120_000);
    afterAll(async () => { await database?.close(); });

    const deps = (world: BankWorld, items: OpenItem[] = []) => ({
      data: { money: world.dependencies.money!, bank: world.bank },
      tenancy: world.tenancy,
      headings: world.dependencies.headings!,
      sources: () => [fakeSource("purchase_invoice", items)],
    });

    it("asks about a line in a sentence with its amount, and offers the categories used before as answers", async () => {
      const world = await createBankWorld(mode, database);
      try {
        const earlier = await importLine(world, "2026-03-01", "SHELL FUEL", "-50.00");
        await confirmSuggestions(world.businessId, [{ movementId: earlier.id, heading: world.fuelId }], world.identity, world.dependencies);
        await importLine(world, "2026-03-05", "GARAGE LTD", "-240.00");

        const { questions, total } = await statementQuestions(world.businessId, deps(world), 5);
        expect(total).toBe(1);
        expect(questions).toHaveLength(1);
        const [question] = questions;
        expect(question).toMatchObject({ direction: "out", amountPence: 24000, narrative: "GARAGE LTD" });
        expect(questionSentence(question, "en")).toBe("What was this £240.00 to GARAGE LTD for?");
        expect(questionSentence(question, "es")).toBe("¿Para qué fueron estos £240.00 a GARAGE LTD?");
        // Sales is an income heading: a payment out is not offered it.
        expect(question.answers).toEqual([{ kind: "heading", label: "Fuel", headingId: world.fuelId }]);
      } finally {
        await world.close();
      }
    });

    it("answers an incoming line with income headings, offers an unpaid item the line probably pays, and shows nothing for a coded line", async () => {
      const world = await createBankWorld(mode, database);
      try {
        const sale = await importLine(world, "2026-04-01", "ACME LTD PAYMENT", "120.00");
        await confirmSuggestions(world.businessId, [{ movementId: sale.id, heading: world.salesId }], world.identity, world.dependencies);
        await importLine(world, "2026-04-09", "ACME LTD PAYMENT", "300.00");
        const items: OpenItem[] = [{ source: "purchase_invoice", id: "inv-1", account: "trade_debtors", contactName: "Acme Ltd", date: "2026-03-20", reference: "INV-77", outstandingPence: 30000 }];
        const { questions } = await statementQuestions(world.businessId, deps(world, items), 5);
        expect(questions).toHaveLength(1);
        expect(questionSentence(questions[0], "en")).toBe("What was this £300.00 from ACME LTD PAYMENT for?");
        expect(questions[0].answers[0]).toEqual({ kind: "item", source: "purchase_invoice", itemId: "inv-1", label: "Acme Ltd: INV-77" });
        expect(questions[0].answers.some((answer) => answer.kind === "heading" && answer.headingId === world.salesId)).toBe(true);
      } finally {
        await world.close();
      }
    });

    it("limits the questions to the number asked for and reports how many lines wait", async () => {
      const world = await createBankWorld(mode, database);
      try {
        for (const [index, name] of ["ONE", "TWO", "THREE"].entries()) await importLine(world, `2026-05-0${index + 1}`, name, "-10.00");
        const found = await statementQuestions(world.businessId, deps(world), 2);
        expect(found.questions.map((question) => question.narrative)).toEqual(["THREE", "TWO"]);
        expect(found.total).toBe(3);
      } finally {
        await world.close();
      }
    });
  });
}

describeQuestions("memory");
describeQuestions("postgres");
