import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import { messages } from "../../../src/i18n/config";
import { pendingAlerts } from "../../../src/modules/experience/pending";
import type { InboxItem } from "../../../src/modules/registry/contract";
import type { Dashboard } from "../../../src/modules/experience/dashboard";
import { DashboardSections, type DashboardSectionsProps } from "../../../src/modules/experience/ui/DashboardSections";
import type { TaxDate, TaxDates } from "../../../src/modules/filings/tax-dates";
import { ExplainLink } from "../../../src/modules/experience/ui/ExplainLink";
import { PendingAlertRow } from "../../../src/modules/experience/ui/PendingAlertRow";

// The rows of tax dates read the language from the address.
let search = "";
vi.mock("next/navigation", () => ({ usePathname: () => "/business/b1", useRouter: () => ({ replace: () => {}, push: () => {}, refresh: () => {} }), useSearchParams: () => new URLSearchParams(search) }));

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
    expect(messages.en.filings.dates.lateHint).toContain("penalty");
    expect(plain).not.toContain("It is due on");
    const spanish = text(renderToStaticMarkup(createElement(PendingAlertRow, { locale: "es", alert })));
    expect(spanish).toContain("Declaración de GST del 1 oct 2026 al 31 dic 2026");
    expect(spanish).toContain("Fuera de plazo Venció el 31 ene 2027");
    expect(spanish).not.toMatch(/GST return|penalty/);
    expect(markup).toContain('href="/business/b1/gst?from=2026-10-01&amp;to=2026-12-31&amp;locale=en"');
  });
});

/** Notices that are no tax date, so they stay in the count. */
const notices = (count: number) => Array.from({ length: count }, (_, index) => ({ id: `n${index}`, item: { id: `n${index}`, kind: "test", title: "x", why: "x", ifSkipped: "x", es: { title: "x", why: "x", ifSkipped: "x" }, href: "/x", urgency: 1 as const, dueDate: null }, count: 1, deadline: null, overdue: false, href: "/x" })) as Dashboard["pending"]["alerts"];
const date = (kind: string, periodKey: string, dueDate: string): TaxDate => ({ id: `${kind}:${periodKey}`, kind, periodKey, periodStart: null, periodEnd: null, dueDate, status: "not_started", authority: "revenue_jersey", feePence: null, filedReference: null, paidReference: null, filedOn: null, paidOn: null, left: "file", amountPence: null, readyOn: null, sheet: null } as TaxDate);

describe("the dashboard sections (REP-7)", () => {
  const dashboard: Dashboard = {
    today: "2026-12-07",
    bankBalancePence: 380_000,
    hasAccounts: true,
    hasBank: true,
    profit: { from: "2026-01-01", to: "2026-12-07", pence: 388_000, monthPence: 41_200, incomplete: null },
    setup: { done: true, dates: "known" },
    setAside: { totalPence: 48_500, parts: [{ key: "class2", pence: 48_500 }], assumptions: [{ key: "class2", excluded: false, params: { standard: "12.5", upper: "2.5" }, sourceUrl: "https://www.gov.je/class2" }, { key: "income_tax_not_included", excluded: true, params: {}, sourceUrl: null }, { key: "left_out", excluded: true, params: {}, sourceUrl: null }] },
    pending: { totals: { unread: 0, invoices: 2, lines: 3, alerts: 1, total: 6 }, alerts: notices(1), unavailableSources: 0, reading: 0 },
    automatic: { papers: 4, lines: 1 },
  };
  const dates: TaxDates = {
    today: "2026-12-07", joinedOn: "2026-01-01", setup: { done: true, dates: "known" } as TaxDates["setup"], canEdit: true, canApprove: true, overdue: [], before: [], done: [],
    next: [date("class2_contribution", "2027-01", "2027-01-15"), date("gst_return", "2026-Q4", "2027-01-31"), date("personal_return", "2026", "2027-07-31")],
  };
  const markupOf = (change: Partial<Omit<DashboardSectionsProps, "dates">> & { dates?: Partial<TaxDates> | "failed" } = {}) => {
    const { dates: given, ...props } = change;
    search = props.locale === "es" ? "locale=es" : "";
    return renderToStaticMarkup(createElement(DashboardSections, { dashboard, businessId: "b1", locale: "en", ...props, dates: given === "failed" ? { state: "failed" } : { state: "ready", dates: { ...dates, ...given } } }));
  };

  it("shows the bank balance, the profit, the next three obligations, and a set-aside figure labelled estimate with its assumptions", () => {
    const markup = markupOf();
    const plain = text(markup);
    expect(plain).toContain("In the bank £3,800.00");
    expect(plain).toContain("Profit this year This month: £412.00 profit £3,880.00");
    expect(markup.match(/data-testid="next-obligations"[\s\S]*?<\/aside>/)![0].match(/<li /g)).toHaveLength(3);
    expect(plain).toContain("To set aside Income tax not included Estimate £485.00");
    expect(markup).toContain('data-testid="set-aside-total">£485.00');
    expect(plain).toContain("Class 2 is worked out at 12.5% of profit up to the standard limit and 2.5%");
    expect(plain).toContain("Income tax is not included: the rate is not in the rules yet.");
    expect(markup).toContain('href="https://www.gov.je/class2"');
    expect(plain).not.toMatch(BANNED);
  });

  it("gives no bank figure to a business with no bank account", () => {
    const plain = text(markupOf({ dashboard: { ...dashboard, hasBank: false, bankBalancePence: 0 } }));
    expect(plain).toContain("In the bank No bank statement yet");
    expect(plain).not.toContain("In the bank £");
  });

  it("shows a loss with its word and no minus sign", () => {
    const plain = text(markupOf({ dashboard: { ...dashboard, profit: { ...dashboard.profit, pence: -55_219, monthPence: -1_000 } } }));
    expect(plain).toContain("Loss this year This month: £10.00 loss £552.19");
    expect(plain).not.toMatch(/£-|-£/);
  });

  it("says beside the profit that it is incomplete, why, and where that is put right", () => {
    const render = (fix?: "link_headings" | "books_behind") => markupOf({ dashboard: { ...dashboard, profit: { ...dashboard.profit, incomplete: { detail: "The cause.", es: "La causa.", ...(fix ? { fix, count: 12 } : {}) } } }, locale: "es" });
    expect(text(render("link_headings"))).toContain("Resultado hasta ahora Incompleto");
    expect(text(render("link_headings"))).not.toContain("Beneficio de este año");
    expect(text(render("link_headings"))).toContain("Faltan por enlazar 12 categorías");
    expect(text(render("link_headings"))).toContain("Lo que anotaste antes de enlazar sigue fuera.");
    expect(render("link_headings")).toContain('href="/business/b1/settings/chart?locale=es"');
    expect(text(render())).toContain("Hay pagos sin categoría");
    expect(render()).toContain('href="/business/b1/movements/review?locale=es"');
    expect(text(render("books_behind"))).toContain("Aquí faltan apuntes.");
    expect(render("books_behind")).not.toContain("/movements/review");
  });

  it("never says nothing is due when the app does not know the dates", () => {
    const render = (setup: Dashboard["setup"], canSetUp = true) => text(markupOf({ dashboard: { ...dashboard, setup }, dates: { next: [], setup: setup as TaxDates["setup"] }, canSetUp }));
    expect(render({ done: true, dates: "known" })).toContain("Nothing is due in the coming year");
    for (const known of ["partnership", "unsupported"] as const) {
      expect(render({ done: true, dates: known })).not.toContain("Nothing is due in the coming year");
      expect(render({ done: true, dates: known })).toContain("Ask Revenue Jersey or your accountant");
    }
    expect(render({ done: false, dates: "known" })).toContain("Set up your business");
    expect(render({ done: false, dates: "known" }, false)).toContain("The owner has not said yet");
    expect(text(markupOf({ dates: "failed" }))).not.toContain("Nothing is due in the coming year");
  });

  const waiting = (total: number, unavailableSources = 0): Dashboard => ({ ...dashboard, pending: { totals: { unread: 0, invoices: 0, lines: 0, alerts: total, total }, alerts: notices(total), unavailableSources, reading: 0 } });

  it("never says all is up to date when a source could not be read", () => {
    const render = (total: number, unavailableSources: number) => text(markupOf({ dashboard: waiting(total, unavailableSources) }));
    expect(render(0, 1)).not.toContain("All up to date");
    expect(render(0, 1)).toContain("We could not check what is left to review");
    expect(render(0, 0)).toContain("All up to date");
    expect(render(4, 1)).toContain("You have 4 things to review");
    expect(render(4, 1)).toContain("We could not check everything");
  });

  it("never says all is up to date with something late, unknown, short or still to be asked", () => {
    const late = date("gst_return", "2026-Q3", "2026-10-31");
    const overdue = text(markupOf({ dashboard: waiting(0), dates: { overdue: [late] } }));
    expect(overdue).toContain("1 thing is overdue GST return, Jul to Sept 2026 Overdue since 31 Oct");
    const before = text(markupOf({ dashboard: waiting(0), dates: { before: [late] } }));
    expect(before).toContain("One question about your earlier returns");
    expect(before).not.toMatch(/overdue/i);
    const failed = text(markupOf({ dashboard: waiting(0), dates: "failed" }));
    expect(failed).toContain("We could not check your tax dates.");
    const short = text(markupOf({ dashboard: { ...waiting(0), profit: { ...dashboard.profit, incomplete: { detail: "x", es: "x" } } } }));
    // Only the owner can answer about the past, and the others are not told that all is done.
    const helper = text(markupOf({ dashboard: waiting(0), dates: { before: [late], canApprove: false } }));
    const partner = text(markupOf({ dashboard: waiting(0), dates: { setup: { done: true, dates: "partnership" } as TaxDates["setup"] } }));
    for (const plain of [overdue, before, failed, short, helper, partner]) expect(plain).not.toContain("All up to date");
  });

  it("gives no number when it is not the one in the menu", () => {
    const soon = date("gst_return", "2026-Q3", "2026-12-15");
    const plain = text(markupOf({ dashboard: waiting(1), dates: { next: [soon] } }));
    expect(plain).toContain("You have something to review 2 notices");
    expect(text(markupOf({ dashboard: waiting(0), requests: 1 }))).toContain("You have something to review 1 person asking to join");
  });

  it("counts the papers nobody could read and only tells the ones being read", () => {
    const render = (unread: number, reading: number, locale: "en" | "es") => text(markupOf({ dashboard: { ...dashboard, pending: { totals: { unread, invoices: 0, lines: 0, alerts: 0, total: unread }, alerts: [], unavailableSources: 0, reading } }, locale }));
    expect(render(1, 2, "es")).toContain("Tienes 1 cosa por revisar 1 papel sin leer Leyendo 2 papeles…");
    expect(render(0, 1, "en")).toMatch(/All up to date Next: [^.]+\. Reading 1 paper…/);
  });

  it("tells a business that brought nothing how to start, instead of three zeros and all done", () => {
    const zero: Dashboard = { ...dashboard, hasAccounts: false, hasBank: false, bankBalancePence: 0, profit: { ...dashboard.profit, pence: 0, monthPence: 0 }, setAside: { ...dashboard.setAside, totalPence: 0, parts: [] } };
    const render = (missing?: { paper: boolean; account: boolean }, invoices = 0) => {
      const empty = Boolean(missing?.paper && missing.account);
      const pending = { totals: { unread: 0, invoices, lines: 0, alerts: 0, total: invoices }, alerts: [], unavailableSources: 0, reading: 0 };
      return markupOf({ dashboard: { ...(empty ? zero : dashboard), pending }, locale: "es", missing, empty });
    };
    const first = render({ paper: true, account: true });
    expect(text(first)).toContain("Empieza por aquí");
    expect(text(first)).not.toMatch(/Todo al día|En el banco/);
    expect(first).toContain('href="/business/b1/upload?locale=es"');
    expect(first).toContain('href="/business/b1/movements/import?locale=es"');
    // With one thing left the figures come back, and what waits always goes first.
    expect(text(render({ paper: false, account: true }))).toMatch(/Nada te espera.*Te falta una cosa para empezar.*Trae un extracto.*En el banco/);
    expect(text(render({ paper: false, account: true }))).not.toContain("Todo al día");
    expect(text(render({ paper: true, account: true }, 1))).toContain("Tienes 1 cosa por revisar");
    expect(text(render())).not.toContain("para empezar");
  });

  it("does not ask who only reads the books to review", () => {
    const plain = text(markupOf({ canEdit: false }));
    expect(plain).toContain("6 things are left to review");
    expect(plain).toContain("See what is left");
    expect(plain).not.toContain("You have 6");
  });

  it("links what waits to its page and names the deadlines in words", () => {
    const markup = markupOf();
    expect(markup).toContain('href="/business/b1/inbox?locale=en"');
    const plain = text(markup);
    expect(plain).toContain("GST return, Oct to Dec 2026");
    expect(plain).toContain("Personal tax return, 2026");
    expect(plain).toContain("Class 2 contribution, January 2027");
    expect(plain).not.toContain("2026-Q4");
    expect(plain).not.toContain("2027-01");
  });

  it("reads in Spanish too, with the same figures", () => {
    const plain = text(markupOf({ locale: "es" }));
    expect(plain).toContain("En el banco £3,800.00");
    expect(plain).toContain("Tienes 6 cosas por revisar 2 facturas · 3 líneas del banco · 1 aviso");
    expect(plain).toContain("Este mes la app registró sola 4 papeles y 1 línea del banco.");
    expect(plain).toMatch(/Para apartar [^£]*Estimación £485\.00/);
  });
});

describe("the explain link", () => {
  it("links a known figure and renders nothing for an unknown one", () => {
    expect(renderToStaticMarkup(createElement(ExplainLink, { businessId: "b1", figureKey: "gst.box.6", locale: "en" }))).toContain('href="/business/b1/explain/gst.box.6?locale=en"');
    expect(renderToStaticMarkup(createElement(ExplainLink, { businessId: "b1", figureKey: "nope", locale: "en" }))).toBe("");
  });
});
