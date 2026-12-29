import { describe, expect, it } from "vitest";

import { linesToCheck, problemTone, rootProblems, shortNumber, statementDates } from "@/app/(app)/business/[businessId]/movements/import/import-shared";
import { matchingHeadings, payAtRisk, rowAnswers, saleAtRisk, sureTogether, withFiled, type FiledGroup, type LineGroup } from "@/app/(app)/business/[businessId]/movements/review/pending-lines-shared";
import { messages } from "@/i18n/config";
import type { AccountHeading, HeadingGroup } from "@/modules/accounting/heading-service";

const group = (id: string, proposal: { sure: boolean; together: boolean } | null) => ({ id, lines: [], proposal }) as unknown as LineGroup;
const heading = (displayName: string, of: HeadingGroup, templateValue = "") => ({ id: displayName, displayName, group: of, templateValue }) as AccountHeading;
const labels: Record<HeadingGroup, string> = { income: "Ingresos", cost_of_sales: "Coste de ventas", expenses: "Gastos", assets: "Lo que tienes", liabilities: "Lo que debes", equity: "Tu parte" };

describe("the bank lines' screens", () => {
  it("«Confirmar N seguras» never takes a doubtful answer, one that goes alone or a line without an answer", () => {
    const groups = [group("sure", { sure: true, together: true }), group("doubt", { sure: false, together: true }), group("alone", { sure: true, together: false }), group("none", null)];
    expect(sureTogether(groups).map(({ id }) => id)).toEqual(["sure"]);
  });

  it("finds a category by name or group without accents, the likely groups first", () => {
    const headings = [heading("Ventas", "income"), heading("Café y té", "expenses"), heading("Harina", "cost_of_sales")];
    const names = (text: string, direction: "in" | "out") => matchingHeadings(headings, text, direction, labels).map((item) => item.displayName);
    expect(names("cafe", "out")).toEqual(["Café y té"]);
    expect(names("venta", "in")).toEqual(["Ventas", "Harina"]);
    expect(names("", "out")).toEqual(["Harina", "Café y té", "Ventas"]);
    expect(names("zzz", "out")).toEqual([]);
    // The owner's words, in either language, and the everyday ones before the vehicle's.
    const standard = [heading("Vehículo: combustible", "expenses", "expense.motor_fuel"), heading("Teléfono y oficina", "expenses", "expense.office"), heading("Compras de mercancía", "cost_of_sales", "cos.purchases")];
    const found = (text: string) => matchingHeadings(standard, text, "out", labels).map((item) => item.displayName);
    expect([found("Leche"), found("petrol"), found("internet"), found("te")]).toEqual([["Compras de mercancía"], ["Vehículo: combustible"], ["Teléfono y oficina"], ["Compras de mercancía", "Teléfono y oficina"]]);
    expect(found("")).toEqual(["Compras de mercancía", "Teléfono y oficina", "Vehículo: combustible"]);
  });

  it("a row speaks of the balance only where the check finds it wrong, and one wrong amount is told once", () => {
    const rows = [1, 2, 3].map((line) => ({ page: 1, line, amountPence: 100 }));
    const doubt = { warnings: [{ page: 1, line: 2, code: "balance_mismatch" }], rows };
    // Everything adds up: the row asks for the amount instead of denying the notice above it.
    expect(linesToCheck({ ...doubt, problems: [] }, new Set()).get("1:2")).toEqual(["check_amount"]);
    // Line 2 is £1 off, so every balance after it is too, and the foot of the page.
    const off = (line: number) => ({ kind: "line_balance" as const, page: 1, line, printedPence: 1000 + line, computedPence: 900 + line });
    const problems = [off(2), off(3), { kind: "page_does_not_add_up" as const, page: 1, printedPence: 1003, computedPence: 903 }];
    expect(rootProblems(problems)).toEqual([off(2)]);
    expect([...linesToCheck({ ...doubt, problems }, new Set())]).toEqual([["1:2", ["balance_mismatch"]]]);
    expect(problemTone(problems)).toBe("balances");
    expect(problemTone([{ kind: "outside_period", page: 1, line: 1 }])).toBe("dates");
    expect(problemTone([{ kind: "not_pence", page: 1 }, { kind: "bad_date", page: 1, line: 1 }])).toBe("unread");
  });

  it("a category for exactly what a pay run is owed is asked about first, whichever run and line it is", () => {
    const line = (amountPence: number, date = "2026-04-10", direction: "in" | "out" = "out") => ({ amountPence, date, direction });
    const tax = { source: "itis_payment", itemId: "2026-03", label: "2026-03", date: "2026-03-20", leftPence: -34_500 };
    const owed = [{ ...tax, source: "purchase_invoice", itemId: "i1", label: "Café Ejemplo", leftPence: -5_000 }, tax];
    expect(payAtRisk(owed, [line(100), line(34_500)], messages.es.review)).toEqual([tax]);
    expect(payAtRisk(owed, [line(34_500, "2026-03-02")], messages.es.review)).toEqual([tax]);
    // The tax and the contributions of the month in one payment.
    const contributions = { ...tax, source: "contributions_payment", leftPence: -20_000 };
    expect(payAtRisk([...owed, contributions], [line(54_500)], messages.es.review)).toEqual([tax, contributions]);
    expect(payAtRisk([tax, { ...contributions, itemId: "2026-02", label: "2026-02" }], [line(54_500)], messages.es.review)).toEqual([]);
    // Another amount, money in, an invoice, or a payment from before the month began.
    for (const other of [line(34_499), line(34_500, "2026-04-10", "in"), line(5_000), line(34_500, "2026-02-27")]) expect(payAtRisk(owed, [other], messages.es.review)).toEqual([]);
  });

  it("money in for exactly what a customer owes offers no category on the closed row, where the sale would count twice", () => {
    const owed = [{ source: "sales_invoice", itemId: "s1", label: "Hotel Ejemplo", date: "2026-04-01", leftPence: 12_000 }];
    const line = (amountPence: number, direction: "in" | "out" = "in") => ({ amountPence, direction, answers: ["Ventas", "Otros", "Tres", "Cuatro"].map((label) => ({ kind: "heading", headingId: label, label })) });
    const row = (...lines: ReturnType<typeof line>[]) => ({ lines }) as unknown as LineGroup;
    expect(saleAtRisk(owed, row(line(500), line(12_000)).lines)).toEqual(owed[0]);
    expect(rowAnswers(row(line(12_000)), owed)).toEqual([]);
    for (const other of [line(11_999), line(12_000, "out")]) {
      expect(saleAtRisk(owed, row(other).lines)).toBeUndefined();
      expect(rowAnswers(row(other), owed).map(({ label }) => label)).toEqual(["Ventas", "Otros", "Tres"]);
    }
    // An answer that is no category has to be looked at first.
    const mixed = line(500);
    mixed.answers.push({ kind: "transfer" } as never);
    expect(rowAnswers(row(mixed), owed)).toEqual([]);
  });

  it("keeps a filed line at the place it had, also when the one after it is filed next", () => {
    const [a, b, c] = ["a", "b", "c"].map((id) => group(id, null));
    const filed = (of: LineGroup, before: string | null) => ({ group: of, before }) as FiledGroup;
    const ids = (rows: ReturnType<typeof withFiled>) => rows.map((row) => ("group" in row ? `(${row.group.id})` : row.id));
    expect(ids(withFiled([b, c], [filed(a, "b")]))).toEqual(["(a)", "b", "c"]);
    expect(ids(withFiled([c], [filed(a, "b"), filed(b, "c")]))).toEqual(["(a)", "(b)", "c"]);
    expect(ids(withFiled([a, b], [filed(c, null)]))).toEqual(["a", "b", "(c)"]);
  });

  it("lists the lines to look at: the reader's doubts not yet corrected and the ones a check points at", () => {
    const proposal = {
      warnings: [{ page: 1, line: 1, code: "balance_mismatch" }, { page: 1, line: 2, code: "readers_disagree" }, { page: 1, line: null, code: "other" }],
      problems: [{ kind: "bad_date", page: 2, line: 1 }, { kind: "missing_balances", page: 2 }] as never[],
      rows: [{ page: 1, line: 1, amountPence: 100 }, { page: 1, line: 3, amountPence: Number.NaN }],
    };
    expect([...linesToCheck(proposal, new Set(["1:2"]))]).toEqual([["1:3", ["bad_amount"]], ["2:1", ["bad_date"]], ["1:1", ["check_amount"]]]);
    expect(shortNumber("***********821")).toBe("···821");
    expect(statementDates("2026-11-01", "2026-11-30", "es")).toBe("1–30 nov 2026");
    expect(statementDates("2026-10-15", "2026-11-14", "en")).toBe("15 Oct 2026 – 14 Nov 2026");
  });
});
