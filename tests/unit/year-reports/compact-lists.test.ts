import { describe, expect, it } from "vitest";

import { relativeDay } from "@/app/(app)/business/[businessId]/calendar/relative";
import { groupByKind } from "@/app/(app)/business/[businessId]/filings/rows";
import { pendingSteps } from "@/app/(app)/business/[businessId]/gst/blockers";
import { monthToDo } from "@/app/(app)/business/[businessId]/payroll/employee-form";
import { screenView } from "@/app/(app)/business/[businessId]/reports/sections";
import { openSteps } from "@/app/(app)/business/[businessId]/year-end/checks";
import type { FilingRow } from "@/modules/filings/service";
import type { ReportData } from "@/modules/reports/view";

describe("the short lists of the tax and report screens", () => {
  it("says how far a day is in words", () => {
    const from = (day: string) => relativeDay(day, "2026-12-22", "es");
    expect([from("2027-01-15"), from("2026-12-22"), from("2026-12-23"), from("2026-12-21"), from("2026-09-22")]).toEqual(["en 24 días", "hoy", "mañana", "ayer", "hace 3 meses"]);
    expect(relativeDay("2027-01-15", "2026-12-22", "en")).toBe("in 24 days");
  });

  it("puts the periods of a repeated return under its oldest one, losing none", () => {
    const row = (kind: string, periodKey: string) => ({ kind, periodKey }) as unknown as FilingRow;
    const rows = [row("employer_return", "2026-01"), row("gst_return", "2026-Q1"), row("employer_return", "2026-02")];
    const groups = groupByKind(rows);
    expect(groups.map((group) => [group.kind, group.rows.map((item) => item.periodKey)])).toEqual([["employer_return", ["2026-01", "2026-02"]], ["gst_return", ["2026-Q1"]]]);
  });

  it("counts what is settled in one place as one thing", () => {
    const blocker = (key: "uncoded_lines" | "tray_not_empty" | "bank_not_reconciled") => ({ key, detail: key, es: key });
    expect(pendingSteps([blocker("uncoded_lines"), blocker("bank_not_reconciled"), blocker("tray_not_empty")]).map((step) => [step.key, step.blockers.length])).toEqual([["uncoded_lines", 2], ["bank_not_reconciled", 1]]);
    const check = (key: string, status = "open") => ({ key, status });
    expect(openSteps([check("unpaid_suppliers_confirmed"), check("stock_entered"), check("tray_empty", "done"), check("unpaid_lists_confirmed")]).map((step) => step.checks.map((item) => item.key))).toEqual([["unpaid_suppliers_confirmed", "unpaid_lists_confirmed"], ["stock_entered"]]);
    // The three bank checks are one errand; lines of the workbook to link are not payments to sort.
    expect(openSteps([check("bank_covered"), check("bank_reconciled"), check("loans_split")])).toHaveLength(1);
    expect(openSteps([{ ...check("suspense_nil"), fix: "link_headings" }, check("tray_empty")]).map((step) => step.key)).toEqual(["link_headings", "tray_empty"]);
  });

  it("offers the month after the newest pay run that counts", () => {
    const run = (period: string, status: "draft" | "posted" | "void") => ({ period, status });
    expect(monthToDo([], "2026-12-22")).toEqual({ period: "2026-12", due: true });
    expect(monthToDo([run("2026-11", "posted"), run("2026-12", "void")], "2026-12-22")).toEqual({ period: "2026-12", due: true });
    expect(monthToDo([run("2026-12", "posted")], "2026-12-22")).toEqual({ period: "2027-01", due: false });
  });

  it("writes report amounts as the rest of the app does, in both languages", () => {
    const figure = (pence: number) => ({ pence }) as never;
    const data = { kind: "gst", report: { range: { from: "2026-01-01", to: "2026-12-31" }, opening: figure(0), charged: figure(200381), reclaimed: figure(-55219), paid: figure(0), adjustments: figure(0), owed: figure(145162) } } as unknown as ReportData;
    for (const locale of ["en", "es"] as const) expect(screenView(data, locale).rows.map((row) => row.cells[0].text)).toEqual(["£0.00", "£2,003.81", "-£552.19", "£0.00", "£0.00", "£1,451.62"]);
  });
});
