import { describe, expect, it } from "vitest";

import { reportToCsv } from "../../../src/modules/reports/export";
import type { ReportView } from "../../../src/modules/reports/view";

const drill = { accounts: ["income.sales"], to: "2026-12-31", sign: 1 as const };
const view = (labels: string[]): ReportView => ({
  title: "=Title",
  subtitle: "-1+1",
  columns: ["@col", "Amount"],
  rows: [
    ...labels.map((label) => ({ kind: "line" as const, label, cells: [{ text: "£1.00", figure: { pence: 100, entryIds: [], drill } }, { text: label }] })),
    { kind: "total" as const, label: "Net loss", cells: [{ text: "-£12.30", figure: { pence: -1230, entryIds: [], drill } }, { text: "" }] },
  ],
  notes: ["+note"],
});

describe("report CSV formula safety", () => {
  const labels = ["-1+1", "=SUM(A1)", "@x", "\tTabbed", "\rReturn", "+1", "-cmd|' /C calc'!A0", "Plain"];
  const lines = reportToCsv(view(labels)).trim().split("\r\n");

  it("prefixes a quote to every text that starts like a formula, including a minus before a digit", () => {
    for (const label of labels.slice(0, 7)) {
      expect(reportToCsv(view([label]))).toContain(`'${label.replace(/"/g, '""')}`);
    }
    expect(lines[0]).toBe("'=Title");
    expect(lines[1]).toBe("'-1+1");
    expect(lines[2]).toBe(",'@col,Amount");
    expect(lines.at(-1)).toBe("'+note");
    expect(lines[3]).toBe("'-1+1,1.00,'-1+1");
    expect(lines[labels.length + 3 - 1]).toContain("Plain,1.00,Plain");
  });

  it("leaves amounts numeric, including a negative one", () => {
    const net = lines.find((line) => line.startsWith("Net loss"))!;
    expect(net).toBe("Net loss,-12.30,");
    const amounts = lines.slice(3, -1).flatMap((line) => line.split(",").slice(1, 2));
    for (const amount of amounts) expect(amount).toMatch(/^-?\d+(\.\d{2})?$/);
  });
});
