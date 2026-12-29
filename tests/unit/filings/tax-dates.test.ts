import { afterEach, describe, expect, it, vi } from "vitest";

import type { PendingAlert } from "../../../src/modules/experience/pending";
import { datesInOrder, reviewList } from "../../../src/modules/experience/review-list";
import { BEFORE_REFERENCE, canMark, canUndo, markBefore, undoMark } from "../../../src/modules/filings/mark-done";
import { dueWithin, leftToDo, splitTaxDates, taxDateHref, withoutTaxDates, type TaxDate, type TaxDates } from "../../../src/modules/filings/tax-dates";

vi.mock("next/navigation", () => ({ usePathname: () => "/", useRouter: () => ({}), useSearchParams: () => new URLSearchParams() }));
const { groupTitle, taxDateAmount, taxDateDetail } = await import("../../../src/modules/filings/ui/TaxDateRows");

const TODAY = "2027-02-10";
const row = (change: Partial<TaxDate> = {}): TaxDate => {
  const { kind = "gst_return", periodKey = "2026-Q4" } = change;
  return {
    id: `${kind}:${periodKey}`, kind, periodKey, periodStart: null, periodEnd: null, dueDate: "2027-01-31", status: "not_started", authority: "revenue_jersey", feePence: null,
    filedReference: null, paidReference: null, filedOn: null, paidOn: null, left: "file", amountPence: null, readyOn: null, sheet: null, ...change,
  } as TaxDate;
};
const lists = (rows: TaxDate[], joinedOn: string | null = "2026-01-01", setupDone = true): TaxDates => ({ today: TODAY, joinedOn, setup: { done: setupDone, dates: "known" } as TaxDates["setup"], canEdit: true, canApprove: true, ...splitTaxDates(rows, TODAY, joinedOn, setupDone) });
const ids = (rows: TaxDate[]) => rows.map(({ id }) => id);

describe("what is left of a return", () => {
  const left = (status: string, filedOn: string | null, amountPence: number | null, kind = "gst_return") => leftToDo({ kind, status, filedOn, amountPence });
  it("sending and paying are two things: it is over when both are", () => {
    for (const status of ["not_started", "ready_to_review", "approved"]) expect(left(status, null, 4_450), status).toBe("file");
    expect(left("filed", "2027-01-20", 4_450)).toBe("pay");
    expect(left("filed", "2027-01-20", 0)).toBeNull();
    expect(left("filed", "2027-01-20", null)).toBe("askPay");
    expect(left("paid", "2027-01-20", null)).toBeNull();
    // Paid and never said to be sent: it still has to be sent.
    expect(left("paid", null, 4_450)).toBe("file");
  });

  it("asks once for what is only paid, or done in one step, or has nothing to pay with it", () => {
    expect([left("filed", "2027-01-20", null, "class2_contribution"), left("paid", null, null, "class2_contribution")]).toEqual(["pay", null]);
    expect([left("not_started", null, null, "accounts_approval"), left("filed", "2027-01-20", null, "accounts_approval")]).toEqual(["file", null]);
    expect(left("filed", "2027-01-20", null, "personal_return")).toBeNull();
  });
});

describe("the four lists of dates", () => {
  it("tells overdue, next, done and from before the business joined; today is not late", () => {
    const rows = [
      row({ periodKey: "2027-Q1", dueDate: "2027-04-30" }), row({ periodKey: "today", dueDate: TODAY }), row({ periodKey: "late", dueDate: "2027-02-09" }), row({ periodKey: "joined", dueDate: "2026-06-01" }),
      row({ periodKey: "before", dueDate: "2026-05-31" }), row({ periodKey: "unpaid", dueDate: "2027-01-31", status: "filed", filedOn: "2027-01-20", left: "pay" }), row({ periodKey: "done", dueDate: "2026-04-30", left: null }),
    ];
    const split = lists(rows, "2026-06-01");
    expect(ids(split.overdue)).toEqual(["gst_return:joined", "gst_return:unpaid", "gst_return:late"]);
    expect(ids(split.next)).toEqual(["gst_return:today", "gst_return:2027-Q1"]);
    expect(ids(split.before)).toEqual(["gst_return:before"]);
    expect(ids(split.done)).toEqual(["gst_return:done"]);
    expect(ids(dueWithin(split, 60))).toEqual(["gst_return:today"]);
    expect(ids(dueWithin(split, 79))).toEqual(["gst_return:today", "gst_return:2027-Q1"]);
  });

  it("calls nothing late before the owner has said what kind of business it is", () => {
    const split = lists([row(), row({ periodKey: "2027-Q1", dueDate: "2027-04-30" })], null, false);
    expect([split.overdue, split.before]).toEqual([[], []]);
    expect(split.next).toHaveLength(1);
    expect(datesInOrder(split)).toBe(false);
  });

  it("leads each date to where it is dealt with", () => {
    expect(taxDateHref(row({ sheet: { kind: "gst_return", periodKey: "2026-Q4", packId: "p1", status: "draft" } }), "b1")).toBe("/business/b1/filings?pack=p1");
    expect(taxDateHref(row({ periodStart: "2026-10-01", periodEnd: "2026-12-31" }), "b1")).toBe("/business/b1/gst?from=2026-10-01&to=2026-12-31");
    expect(taxDateHref(row({ kind: "class2_contribution", periodKey: "2026-12" }), "b1")).toBe("/business/b1/calendar?open=class2_contribution%3A2026-12");
  });
});

describe("the notices beside the dates", () => {
  const notice = (kind: string, href = "/x") => ({ id: kind + href, count: 1, deadline: null, overdue: false, href, item: { id: kind, kind, title: "", why: "", ifSkipped: "", es: {}, href, urgency: 1, dueDate: null } }) as unknown as PendingAlert;
  const pending = (alerts: PendingAlert[]) => ({ alerts, totals: { unread: 0, invoices: 0, lines: 0, alerts: alerts.length, total: alerts.length } });

  it("do not tell a date or its sheet twice, and keep the sheets no list has", () => {
    const dates = lists([row({ sheet: { kind: "gst_return", periodKey: "2026-Q4", packId: "p1", status: "draft" } })]);
    const alerts = [notice("deadline"), notice("gst_return"), notice("filing_draft", "/filings?pack=p1"), notice("filing_draft", "/filings?pack=p2"), notice("payroll_run_due"), notice("sales_invoice_overdue")];
    expect(withoutTaxDates(alerts, dates).map(({ item }) => item.kind + item.href)).toEqual(["filing_draft/filings?pack=p2", "payroll_run_due/x", "sales_invoice_overdue/x"]);
  });

  it("give a number only when it is the one of the menu, and keep every notice when the dates are not known", () => {
    const dates = lists([row()]);
    expect(reviewList(pending([notice("gst_return"), notice("payroll_run_due")]), dates)).toMatchObject({ rest: 1, sameAsMenu: true });
    expect(reviewList(pending([notice("payroll_run_due")]), dates)).toMatchObject({ rest: 1, sameAsMenu: false });
    expect(reviewList(pending([notice("gst_return")]), null)).toMatchObject({ rest: 1, sameAsMenu: true, soon: [] });
    expect([datesInOrder(null), datesInOrder(dates), datesInOrder(lists([]))]).toEqual([false, false, true]);
  });
});

describe("the line of a date", () => {
  const say = (change: Partial<TaxDate>) => taxDateDetail(row(change), TODAY, "en").text;
  it("tells what was done and what is left, not one for the other", () => {
    expect(say({})).toBe("Overdue since 31 Jan");
    const sent = say({ status: "filed", filedOn: "2027-01-20", left: "pay", amountPence: 4_450 });
    expect(sent).toMatch(/20 Jan.*31 Jan/);
    expect(say({ status: "filed", filedOn: "2027-01-20", left: "askPay" })).not.toBe(sent);
    expect(say({ status: "paid", paidOn: "2027-01-25", left: "file" })).toMatch(/25 Jan.*31 Jan/);
    // What was answered about the past is not given a sending date nobody said.
    expect(say({ status: "paid", filedOn: "2027-02-10", paidOn: "2027-02-10", filedReference: BEFORE_REFERENCE, paidReference: BEFORE_REFERENCE, left: null })).not.toContain("10 Feb");
  });

  it("gives an amount only while its sheet stands and there is something to pay", () => {
    const sheet = { kind: "gst_return", periodKey: "2026-Q4", packId: "p1", status: "approved" } as const;
    expect(taxDateAmount(row({ amountPence: 4_450, sheet }))).toBe("£44.50");
    expect([taxDateAmount(row({ amountPence: 4_450, sheet: { ...sheet, status: "invalid" } })), taxDateAmount(row({ amountPence: 0, sheet })), taxDateAmount(row())]).toEqual([undefined, undefined, undefined]);
    expect(groupTitle("class2_contribution", [row({ periodKey: "2026-01" }), row({ periodKey: "2026-02" })], "en")).toMatch(/2 months/);
  });
});

describe("marking a date as done", () => {
  afterEach(() => vi.unstubAllGlobals());
  /** Answers each request in turn and keeps what was sent. */
  const server = (...answers: Array<{ status: number; body?: unknown }>) => {
    const sent: Array<Record<string, unknown>> = [];
    vi.stubGlobal("fetch", async (path: string, init: RequestInit) => {
      sent.push({ path, method: init.method, ...JSON.parse(String(init.body)) as object });
      const { status, body } = answers.shift()!;
      return Response.json(body ?? {}, { status });
    });
    return sent;
  };

  it("«sent and paid» records both, and says so when the second one fails", async () => {
    const sent = server({ status: 200 }, { status: 409, body: { error: { code: "INVALID_TRANSITION" } } });
    expect(await markBefore("b1", row(), TODAY)).toEqual({ ok: false, code: "INVALID_TRANSITION" });
    expect(sent).toMatchObject([{ path: "/api/businesses/b1/obligations", method: "PATCH", status: "filed", filedReference: BEFORE_REFERENCE }, { status: "paid", paidReference: BEFORE_REFERENCE }]);
    // A return with nothing to pay with it is only sent.
    const once = server({ status: 200 });
    expect(await markBefore("b1", row({ kind: "manpower_return" }), TODAY)).toEqual({ ok: true });
    expect(once.map(({ status }) => status)).toEqual(["filed"]);
  });

  it("undoes a payment in two steps, keeping the day it was sent", async () => {
    const sent = server({ status: 200 }, { status: 200 });
    await undoMark("b1", row({ status: "filed", filedOn: "2027-01-20", filedReference: "R1" }));
    expect(sent).toMatchObject([{ status: "approved" }, { status: "filed", filedOn: "2027-01-20", filedReference: "R1" }]);
  });

  it("is offered only to who the server would let", () => {
    const helper = { ...lists([]), canApprove: false };
    expect([canMark(helper, row()), canMark(helper, row({ status: "approved" })), canUndo(helper, row())]).toEqual([false, true, false]);
    expect(canMark({ ...helper, canEdit: false }, row({ status: "approved" }))).toBe(false);
    expect([canUndo(lists([]), row()), canUndo(lists([]), row({ status: "paid" }))]).toEqual([true, false]);
  });
});
