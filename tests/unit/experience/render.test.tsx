import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { messages } from "../../../src/i18n/config";
import { pendingAlerts } from "../../../src/modules/experience/pending";
import type { InboxItem } from "../../../src/modules/registry/contract";
import type { Dashboard } from "../../../src/modules/experience/dashboard";
import { DashboardSections } from "../../../src/modules/experience/ui/DashboardSections";
import { ExplainLink } from "../../../src/modules/experience/ui/ExplainLink";
import { PendingAlertRow } from "../../../src/modules/experience/ui/PendingAlertRow";

const BANNED = /debit|credit|journal|nominal/i;
const text = (markup: string) => markup.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();

describe("an inbox item (EXP-1)", () => {
  it("is one row: what is asked, when it was due and its page; the page itself says what being late can cost", () => {
    const item: InboxItem = { id: "x", kind: "gst_return", title: "GST return for 2026-10-01 to 2026-12-31", why: "It is due on 2027-01-31.", ifSkipped: "A late GST return can cost a penalty.", es: { title: "Declaración de GST del 2026-10-01 al 2026-12-31", why: "Vence el 2027-01-31.", ifSkipped: "Puede costar una multa." }, href: "/business/b1/gst?from=2026-10-01&to=2026-12-31", urgency: 3, dueDate: "2027-01-31" };
    const [alert] = pendingAlerts([item], "b1", "2027-02-03");
    const markup = renderToStaticMarkup(createElement(PendingAlertRow, { locale: "en", alert }));
    const plain = text(markup);
    expect(plain).toContain("GST return for 1 Oct 2026 to 31 Dec 2026");
    expect(plain).toContain("Overdue Was due 31 Jan 2027");
    expect(plain).not.toContain("penalty");
    expect(markup).not.toContain("<button");
    expect(messages.en.gst.period.late).toContain("penalty");
    expect(messages.en.profile.calendar.lateHint).toContain("penalty");
    expect(plain).not.toContain("It is due on");
    const spanish = text(renderToStaticMarkup(createElement(PendingAlertRow, { locale: "es", alert })));
    expect(spanish).toContain("Declaración de GST del 1 oct 2026 al 31 dic 2026");
    expect(spanish).toContain("Fuera de plazo Venció el 31 ene 2027");
    expect(spanish).not.toMatch(/GST return|penalty/);
    expect(markup).toContain('href="/business/b1/gst?from=2026-10-01&amp;to=2026-12-31&amp;locale=en"');
  });
});

describe("the dashboard sections (REP-7)", () => {
  const dashboard: Dashboard = {
    today: "2026-12-07",
    bankBalancePence: 380_000,
    hasAccounts: true,
    profit: { from: "2026-01-01", to: "2026-12-07", pence: 388_000, monthPence: 41_200, incomplete: null },
    setup: { done: true, dates: "known" },
    nextObligations: [{ kind: "gst_return", periodKey: "2026-Q4", dueDate: "2027-01-31", status: "not_started" }, { kind: "personal_return", periodKey: "2026", dueDate: "2027-07-31", status: "not_started" }, { kind: "class2_contribution", periodKey: "2027-01", dueDate: "2027-01-15", status: "not_started" }],
    setAside: { totalPence: 48_500, parts: [{ key: "class2", pence: 48_500 }], assumptions: [{ key: "class2", excluded: false, params: { standard: "12.5", upper: "2.5" }, sourceUrl: "https://www.gov.je/class2" }, { key: "income_tax_not_included", excluded: true, params: {}, sourceUrl: null }, { key: "left_out", excluded: true, params: {}, sourceUrl: null }] },
    pending: { totals: { unread: 0, invoices: 2, lines: 3, alerts: 1, total: 6 }, unavailableSources: 0, reading: 0 },
    automatic: { papers: 4, lines: 1 },
  };

  it("shows the bank balance, the profit, the next three obligations, and a set-aside figure labelled estimate with its assumptions", () => {
    const markup = renderToStaticMarkup(createElement(DashboardSections, { dashboard, businessId: "b1", locale: "en" }));
    const plain = text(markup);
    expect(plain).toContain("In the bank £3,800.00");
    expect(plain).toContain("Profit this year £3,880.00");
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
    expect(plain).toContain("Loss this year £552.19");
    expect(plain).not.toMatch(/£-|-£/);
  });

  it("says beside the profit that it is incomplete, why, and where that is put right", () => {
    const render = (fix?: "link_headings" | "books_behind") => renderToStaticMarkup(createElement(DashboardSections, { dashboard: { ...dashboard, profit: { ...dashboard.profit, incomplete: { detail: "The cause.", es: "La causa.", ...(fix ? { fix, count: 12 } : {}) } } }, businessId: "b1", locale: "es" }));
    expect(text(render("link_headings"))).toContain("Beneficio de este año Incompleto");
    expect(text(render("link_headings"))).toContain("Faltan 12 partidas por enlazar");
    expect(text(render("link_headings"))).toContain("La causa.");
    expect(render("link_headings")).toContain('href="/business/b1/settings/chart?locale=es"');
    expect(render()).toContain('href="/business/b1/movements/review?locale=es"');
    expect(render("books_behind")).not.toContain("/movements/review");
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

  it("never says all is up to date when a source could not be read", () => {
    const render = (total: number, unavailableSources: number) => text(renderToStaticMarkup(createElement(DashboardSections, { dashboard: { ...dashboard, pending: { totals: { unread: 0, invoices: 0, lines: 0, alerts: total, total }, unavailableSources, reading: 0 } }, businessId: "b1", locale: "en" })));
    expect(render(0, 1)).not.toContain("All up to date");
    expect(render(0, 1)).toContain("We could not check what is left to review");
    expect(render(0, 0)).toContain("All up to date");
    expect(render(4, 1)).toContain("You have 4 things to review");
    expect(render(4, 1)).toContain("We could not check everything");
  });

  it("counts the papers nobody could read and only tells the ones being read", () => {
    const render = (unread: number, reading: number, locale: "en" | "es") => text(renderToStaticMarkup(createElement(DashboardSections, { dashboard: { ...dashboard, pending: { totals: { unread, invoices: 0, lines: 0, alerts: 0, total: unread }, unavailableSources: 0, reading } }, businessId: "b1", locale })));
    expect(render(1, 2, "es")).toContain("Tienes 1 cosa por revisar 1 papel sin leer Leyendo 2 papeles…");
    expect(render(0, 1, "en")).toContain("All up to date Reading 1 paper…");
  });

  it("tells a business that brought nothing how to start, instead of three zeros and all done", () => {
    const render = (missing?: { paper: boolean; account: boolean }, invoices = 0) => {
      const empty = { ...dashboard, pending: { totals: { unread: 0, invoices, lines: 0, alerts: 0, total: invoices }, unavailableSources: 0, reading: 0 } };
      return renderToStaticMarkup(createElement(DashboardSections, { dashboard: empty, businessId: "b1", locale: "es", missing }));
    };
    const first = render({ paper: true, account: true });
    expect(text(first)).toContain("Empieza por aquí");
    expect(text(first)).not.toMatch(/Todo al día|En el banco/);
    expect(first).toContain('href="/business/b1/upload?locale=es"');
    expect(first).toContain('href="/business/b1/movements/import?locale=es"');
    // With one thing left the figures come back, and what waits always goes first.
    expect(text(render({ paper: false, account: true }))).toMatch(/Todo al día.*Te falta una cosa para empezar.*Trae un extracto.*En el banco/);
    expect(text(render({ paper: true, account: true }, 1))).toContain("Tienes 1 cosa por revisar");
    expect(text(render())).not.toContain("para empezar");
  });

  it("does not ask who only reads the books to review", () => {
    const plain = text(renderToStaticMarkup(createElement(DashboardSections, { dashboard, businessId: "b1", locale: "en", canEdit: false })));
    expect(plain).toContain("6 things are left to review");
    expect(plain).toContain("See what is left");
    expect(plain).not.toContain("You have 6");
  });

  it("links what waits to its page and names the deadlines in words", () => {
    const markup = renderToStaticMarkup(createElement(DashboardSections, { dashboard, businessId: "b1", locale: "en" }));
    expect(markup).toContain('href="/business/b1/inbox?locale=en"');
    const plain = text(markup);
    expect(plain).toContain("GST return, Oct to Dec 2026");
    expect(plain).toContain("Personal tax return, 2026");
    expect(plain).toContain("Class 2 contribution, January 2027");
    expect(plain).not.toContain("2026-Q4");
    expect(plain).not.toContain("2027-01");
  });

  it("reads in Spanish too, with the same figures", () => {
    const plain = text(renderToStaticMarkup(createElement(DashboardSections, { dashboard, businessId: "b1", locale: "es" })));
    expect(plain).toContain("En el banco £3,800.00");
    expect(plain).toContain("Tienes 6 cosas por revisar 2 facturas y tickets · 3 líneas del banco · 1 fecha o aviso");
    expect(plain).toContain("Este mes la app registró sola 4 papeles y 1 línea del banco.");
    expect(plain).toContain("Para apartar Estimación");
  });
});

describe("the explain link", () => {
  it("links a known figure and renders nothing for an unknown one", () => {
    expect(renderToStaticMarkup(createElement(ExplainLink, { businessId: "b1", figureKey: "gst.box.6", locale: "en" }))).toContain('href="/business/b1/explain/gst.box.6?locale=en"');
    expect(renderToStaticMarkup(createElement(ExplainLink, { businessId: "b1", figureKey: "nope", locale: "en" }))).toBe("");
  });
});
