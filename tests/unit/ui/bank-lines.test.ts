import { describe, expect, it } from "vitest";

import { linesToCheck, shortNumber, statementDates } from "@/app/(app)/business/[businessId]/movements/import/import-shared";
import { matchingHeadings, sureTogether, type LineGroup } from "@/app/(app)/business/[businessId]/movements/review/pending-lines-shared";
import type { AccountHeading, HeadingGroup } from "@/modules/accounting/heading-service";

const group = (id: string, proposal: { sure: boolean; together: boolean } | null) => ({ id, lines: [], proposal }) as unknown as LineGroup;
const heading = (displayName: string, of: HeadingGroup) => ({ id: displayName, displayName, group: of }) as AccountHeading;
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
    expect(names("", "out")).toEqual(["Café y té", "Harina", "Ventas"]);
    expect(names("zzz", "out")).toEqual([]);
  });

  it("lists the lines to look at: the reader's doubts not yet corrected and the ones a check points at", () => {
    const proposal = {
      warnings: [{ page: 1, line: 1, code: "balance_mismatch" }, { page: 1, line: 2, code: "readers_disagree" }, { page: 1, line: null, code: "other" }],
      problems: [{ kind: "bad_date", page: 2, line: 1 }, { kind: "missing_balances", page: 2 }] as never[],
    };
    expect([...linesToCheck(proposal, new Set(["1:2"]))]).toEqual([["1:1", ["balance_mismatch"]], ["2:1", []]]);
    expect(shortNumber("***********821")).toBe("···821");
    expect(statementDates("2026-11-01", "2026-11-30", "es")).toBe("1–30 nov 2026");
    expect(statementDates("2026-10-15", "2026-11-14", "en")).toBe("15 Oct 2026 – 14 Nov 2026");
  });
});
