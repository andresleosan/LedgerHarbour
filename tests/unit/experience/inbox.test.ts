import { describe, expect, it } from "vitest";

import { compareInboxItems, loadInbox, MOST_URGENT } from "../../../src/modules/experience/inbox";
import { pendingAlerts } from "../../../src/modules/experience/pending";
import { composeRegistrations } from "../../../src/modules/registry";
import { emptyRegistration, type InboxItem, type InboxSource } from "../../../src/modules/registry/contract";
import type { BusinessId, UserId } from "../../../src/modules/tenancy/types";

const business = "business-1" as BusinessId;
const actor = "user-1" as UserId;

const item = (id: string, urgency: 1 | 2 | 3, dueDate: string | null, kind = "test"): InboxItem => ({
  id,
  kind,
  title: `Title ${id}`,
  why: `Why ${id}`,
  ifSkipped: `If skipped ${id}`,
  es: { title: `Título ${id}`, why: `Por qué ${id}`, ifSkipped: `Si no ${id}` },
  href: `/business/${business}/${id}`,
  urgency,
  dueDate,
});

const source = (...items: InboxItem[]): InboxSource => ({ list: async () => items });

/** A fake registry of three sources, composed the way the real one is. */
const registry = composeRegistrations([
  { ...emptyRegistration(), inboxSources: [source(item("a-late", 2, "2026-12-20"), item("a-undated", 3, null))] },
  { ...emptyRegistration(), inboxSources: [source(item("b-early", 2, "2026-12-10"), item("b-low", 1, "2026-12-01"))] },
  { ...emptyRegistration(), inboxSources: [source(item("c-top-late", 3, "2026-12-30"), item("c-top-early", 3, "2026-12-05"))] },
]);

describe("inbox (EXP-1)", () => {
  it("pins the direction: 3 is the most urgent item and 1 the least", () => {
    expect(MOST_URGENT).toBe(3);
    expect(compareInboxItems(item("x", 3, null), item("y", 1, "2026-01-01"))).toBeLessThan(0);
    expect(compareInboxItems(item("x", 1, "2026-01-01"), item("y", 3, null))).toBeGreaterThan(0);
  });

  it("lists the items of three sources by urgency, then due date, with undated items last in their urgency", async () => {
    const view = await loadInbox(business, actor, { sources: () => registry.inboxSources });
    expect(view.items.map((entry) => entry.id)).toEqual(["c-top-early", "c-top-late", "a-undated", "b-early", "a-late", "b-low"]);
    expect(view.unavailableSources).toBe(0);
  });

  it("gives every item what is asked, why, and what happens if it is skipped", async () => {
    const view = await loadInbox(business, actor, { sources: () => registry.inboxSources });
    for (const entry of view.items) {
      expect(entry.title).not.toBe("");
      expect(entry.why).not.toBe("");
      expect(entry.ifSkipped).not.toBe("");
    }
  });

  it("keeps one copy of an item two sources both report, and says when a source failed instead of hiding it", async () => {
    const failing: InboxSource = { list: async () => { throw new Error("boom"); } };
    const view = await loadInbox(business, actor, { sources: () => [source(item("same", 2, null)), failing, source(item("same", 3, null), item("other", 1, null))] });
    expect(view.items.map((entry) => entry.id)).toEqual(["same", "other"]);
    expect(view.items[0].urgency).toBe(2);
    expect(view.unavailableSources).toBe(1);
  });

  it("replaces the bank's one 'lines need a category' item with the questions when there are questions", async () => {
    const bank = item("bank-lines-to-code", 2, null, "bank_lines_to_code");
    const question = { movementId: "m1", accountId: "a1", date: "2026-12-01", direction: "out" as const, amountPence: 24000, narrative: "GARAGE", answers: [], suggested: null, updatedAt: "2026-12-01T00:00:00.000Z" };
    const withQuestions = await loadInbox(business, actor, { sources: () => [source(bank, item("other", 1, null))], questions: async () => ({ questions: [question], total: 3 }) });
    expect(withQuestions.items.map((entry) => entry.id)).toEqual(["other"]);
    expect(withQuestions.questions).toHaveLength(1);
    expect(withQuestions.moreQuestions).toBe(2);
    const without = await loadInbox(business, actor, { sources: () => [source(bank)], questions: async () => ({ questions: [], total: 0 }) });
    expect(without.items.map((entry) => entry.id)).toEqual(["bank-lines-to-code"]);
  });
});

describe("notices of «Por revisar»", () => {
  const deadline = (kind: string, period: string, due: string) => ({ ...item(`deadline:${kind}:${period}`, 2, due, "deadline") });
  const rows = (...items: InboxItem[]) => pendingAlerts(items, business, "2026-12-22").map((row) => [row.id, row.count, row.overdue, row.href]);

  it("leaves out invoices, bank lines and dates more than 14 days away, and puts late rows first", () => {
    expect(rows(item("inv", 3, "2026-12-01", "purchase_document_to_confirm"), item("bank", 2, null, "bank_lines_to_code"), item("far", 1, "2027-01-06"), item("undated", 2, null), item("soon", 1, "2027-01-05"), item("late", 1, "2026-12-21")))
      .toEqual([["late", 1, true, `/business/${business}/late`], ["undated", 1, false, `/business/${business}/undated`], ["soon", 1, false, `/business/${business}/soon`]]);
  });

  it("joins late notices of one kind in one row and drops a deadline another area already tells", () => {
    expect(rows(deadline("employer_return", "2026-09", "2026-10-15"), deadline("employer_return", "2026-10", "2026-11-15"), deadline("gst_return", "2026-Q3", "2026-10-31"), item("gst", 3, "2026-10-31", "gst_return")))
      .toEqual([["group:employer_return", 2, true, `/business/${business}/filings`], ["gst", 1, true, `/business/${business}/gst`]]);
  });
});
