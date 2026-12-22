import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import type { InboxItem } from "../../../src/modules/registry/contract";
import type { Dashboard } from "../../../src/modules/experience/dashboard";
import { DashboardSections } from "../../../src/modules/experience/ui/DashboardSections";
import { ExplainLink } from "../../../src/modules/experience/ui/ExplainLink";
import { InboxItemCard } from "../../../src/modules/experience/ui/InboxItemCard";
import { QuestionCard } from "../../../src/modules/experience/ui/QuestionCard";

const BANNED = /debit|credit|journal|nominal/i;
const text = (markup: string) => markup.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();

describe("a statement-line question (EXP-2)", () => {
  const question = { movementId: "m1", accountId: "a1", date: "2026-12-01", direction: "out" as const, amountPence: 24000, narrative: "GARAGE LTD", answers: [{ kind: "heading" as const, label: "Motor costs", headingId: "h1" }, { kind: "item" as const, label: "Acme: INV-7", source: "purchase_invoice", itemId: "i1" }] };

  it("is a sentence with the amount, and the answers are buttons", () => {
    const markup = renderToStaticMarkup(createElement(QuestionCard, { question, locale: "en", businessId: "b1", busy: false, onAnswer: () => {} }));
    expect(text(markup)).toContain("What was this £240.00 to GARAGE LTD for?");
    expect([...markup.matchAll(/<button[^>]*>(.*?)<\/button>/g)].map((match) => text(match[1]))).toEqual(["Motor costs", "Acme: INV-7"]);
    expect(markup).toContain('href="/business/b1/movements?locale=en"');
    expect(markup).not.toMatch(/<select|<input|<textarea/);
    expect(text(markup)).not.toMatch(BANNED);
    expect(text(renderToStaticMarkup(createElement(QuestionCard, { question, locale: "es", businessId: "b1", busy: false, onAnswer: () => {} })))).toContain("¿Para qué fueron estos £240.00 a GARAGE LTD?");
  });

  it("disables the answers while one is being saved", () => {
    expect(renderToStaticMarkup(createElement(QuestionCard, { question, locale: "en", businessId: "b1", busy: true, onAnswer: () => {} })).match(/disabled=""/g)).toHaveLength(2);
  });
});

describe("an inbox item (EXP-1)", () => {
  it("shows what is asked, why, what happens if it is skipped, and when it is due", () => {
    const item: InboxItem = { id: "x", kind: "gst_return", title: "GST return for 2026-10-01 to 2026-12-31", why: "It is due on 2027-01-31.", ifSkipped: "A late GST return can cost a penalty.", es: { title: "Declaración de GST del 2026-10-01 al 2026-12-31", why: "Vence el 2027-01-31.", ifSkipped: "Puede costar una multa." }, href: "/business/b1/gst?from=2026-10-01&to=2026-12-31", urgency: 3, dueDate: "2027-01-31" };
    const markup = renderToStaticMarkup(createElement(InboxItemCard, { locale: "en", item }));
    const plain = text(markup);
    expect(plain).toContain("GST return for 1 Oct 2026 to 31 Dec 2026");
    expect(plain).toContain("Why we ask It is due on 31 Jan 2027.");
    expect(plain).toContain("If you leave it A late GST return can cost a penalty.");
    expect(plain).toContain("Most urgent");
    const spanish = text(renderToStaticMarkup(createElement(InboxItemCard, { locale: "es", item })));
    expect(spanish).toContain("Declaración de GST del 1 oct 2026 al 31 dic 2026");
    expect(spanish).toContain("Vence el 31 ene 2027.");
    expect(spanish).not.toMatch(/GST return|penalty/);
    expect(markup).toContain('href="/business/b1/gst?from=2026-10-01&amp;to=2026-12-31&amp;locale=en"');
  });
});

describe("the dashboard sections (REP-7)", () => {
  const dashboard: Dashboard = {
    today: "2026-12-07",
    bankBalancePence: 380_000,
    profit: { from: "2026-01-01", to: "2026-12-07", pence: 388_000 },
    setup: { done: true, dates: "known" },
    nextObligations: [{ kind: "gst_return", periodKey: "2026-Q4", dueDate: "2027-01-31", status: "not_started" }, { kind: "personal_return", periodKey: "2026", dueDate: "2027-07-31", status: "not_started" }, { kind: "class2_contribution", periodKey: "2027-01", dueDate: "2027-01-15", status: "not_started" }],
    setAside: { totalPence: 48_500, parts: [{ key: "class2", pence: 48_500 }], assumptions: [{ key: "class2", excluded: false, params: { standard: "12.5", upper: "2.5" }, sourceUrl: "https://www.gov.je/class2" }, { key: "income_tax_not_included", excluded: true, params: {}, sourceUrl: null }, { key: "left_out", excluded: true, params: {}, sourceUrl: null }] },
    attention: { total: 4, top: [{ id: "a", kind: "k", title: "Check the invoice from Acme", why: "w", ifSkipped: "s", es: { title: "Revisar la factura de Acme", why: "m", ifSkipped: "s" }, href: "/x", urgency: 2, dueDate: null }], unavailableSources: 0 },
  };

  it("shows the bank balance, the profit, the next three obligations, and a set-aside figure labelled estimate with its assumptions", () => {
    const markup = renderToStaticMarkup(createElement(DashboardSections, { dashboard, businessId: "b1", locale: "en" }));
    const plain = text(markup);
    expect(plain).toContain("£3,800.00 In the bank");
    expect(plain).toContain("£3,880.00 Profit this year");
    expect(markup.match(/data-testid="next-obligations"[\s\S]*?<\/section>/)![0].match(/<li /g)).toHaveLength(3);
    expect(plain).toContain("To set aside Estimate");
    expect(markup).toContain('data-testid="set-aside-total">£485.00');
    expect(plain).toContain("Class 2 is worked out at 12.5% of profit up to the standard limit and 2.5%");
    expect(plain).toContain("Income tax is not included: the rate is not in the rules yet.");
    expect(markup).toContain('href="https://www.gov.je/class2"');
    expect(plain).not.toMatch(BANNED);
  });

  it("shows a loss with its word and no minus sign", () => {
    const plain = text(renderToStaticMarkup(createElement(DashboardSections, { dashboard: { ...dashboard, profit: { ...dashboard.profit, pence: -55_219 } }, businessId: "b1", locale: "en" })));
    expect(plain).toContain("£552.19 Loss this year");
    expect(plain).not.toMatch(/£-|-£/);
  });

  it("never says nothing is due when the app does not know the dates", () => {
    const render = (setup: Dashboard["setup"], canSetUp = true) => text(renderToStaticMarkup(createElement(DashboardSections, { dashboard: { ...dashboard, nextObligations: [], setup }, businessId: "b1", locale: "en", canSetUp })));
    expect(render({ done: true, dates: "known" })).toContain("Nothing is due in the coming year");
    for (const dates of ["partnership", "unsupported"] as const) {
      expect(render({ done: true, dates })).not.toContain("Nothing is due in the coming year");
      expect(render({ done: true, dates })).toContain("Ask Revenue Jersey or your accountant");
    }
    expect(render({ done: false, dates: "known" })).toContain("Set up your business");
    expect(render({ done: false, dates: "known" }, false)).toContain("The owner has not said yet");
  });

  it("never says nothing needs you when a source could not be read", () => {
    const render = (attention: Dashboard["attention"]) => text(renderToStaticMarkup(createElement(DashboardSections, { dashboard: { ...dashboard, attention }, businessId: "b1", locale: "en" })));
    const unknown = render({ total: 0, top: [], unavailableSources: 1 });
    expect(unknown).not.toContain("Nothing needs you right now.");
    expect(unknown).toContain("We could not check what needs you.");
    expect(render({ total: 0, top: [], unavailableSources: 0 })).toContain("Nothing needs you right now.");
    const partial = render({ ...dashboard.attention, total: 4, unavailableSources: 1 });
    expect(partial).toContain("4 in your inbox");
    expect(partial).toContain("We could not check everything");
  });

  it("links each attention item to its own page and names the deadlines in words", () => {
    const markup = renderToStaticMarkup(createElement(DashboardSections, { dashboard, businessId: "b1", locale: "en" }));
    expect(markup).toMatch(/<a[^>]*href="\/x\?locale=en"[^>]*>[\s\S]*Check the invoice from Acme/);
    const plain = text(markup);
    expect(plain).toContain("GST return, Oct to Dec 2026");
    expect(plain).toContain("Personal tax return, 2026");
    expect(plain).toContain("Class 2 contribution, January 2027");
    expect(markup).not.toContain("2026-Q4");
    expect(markup).not.toContain("2027-01");
  });

  it("reads in Spanish too, with the same figures", () => {
    const plain = text(renderToStaticMarkup(createElement(DashboardSections, { dashboard, businessId: "b1", locale: "es" })));
    expect(plain).toContain("£3,800.00 En el banco");
    expect(plain).toContain("Para apartar Estimación");
  });
});

describe("the explain link", () => {
  it("links a known figure and renders nothing for an unknown one", () => {
    expect(renderToStaticMarkup(createElement(ExplainLink, { businessId: "b1", figureKey: "gst.box.6", locale: "en" }))).toContain('href="/business/b1/explain/gst.box.6?locale=en"');
    expect(renderToStaticMarkup(createElement(ExplainLink, { businessId: "b1", figureKey: "nope", locale: "en" }))).toBe("");
  });
});
