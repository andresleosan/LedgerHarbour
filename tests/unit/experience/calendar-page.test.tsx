import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import type { TaxDatesAnswer } from "../../../src/modules/filings/load-tax-dates";
import type { TaxDates } from "../../../src/modules/filings/tax-dates";
import type { WatchWarning } from "../../../src/modules/profile/watch";

vi.mock("next/navigation", () => ({
  usePathname: () => "/business/b1/calendar",
  useRouter: () => ({ push: () => undefined, replace: () => undefined, refresh: () => undefined }),
  useSearchParams: () => new URLSearchParams("locale=en"),
}));

const { default: CalendarClient } = await import("../../../src/app/(app)/business/[businessId]/calendar/CalendarClient");
const { ToastProvider } = await import("../../../src/ui/primitives");

const NOTHING: TaxDates = { today: "2026-12-07", joinedOn: "2026-01-01", setup: { done: true, answered: ["legal_form"], dates: "known", legalForms: ["sole_trader"] }, canEdit: true, canApprove: true, overdue: [], next: [], before: [], done: [] };
const page = (answer: TaxDatesAnswer, warnings: WatchWarning[] = []) => renderToStaticMarkup(createElement(ToastProvider, null, createElement(CalendarClient, { businessId: "b1", answer, warnings })));

/** Dates is read on the server, so a browser test cannot put these answers in its way. */
describe("the page of the dates", () => {
  it("with nothing to send it says so, without an alert, and leads to the profile", () => {
    const markup = page({ state: "ready", dates: NOTHING });
    expect(markup).toContain("Nothing falls due in the next 12 months");
    expect(markup).toMatch(/<a [^>]*href="\/business\/b1\/profile\?locale=en"[^>]*>Change the business profile/);
    expect(markup).not.toContain('role="alert"');
  });

  it("without access it shows a way back", () => {
    const markup = page({ state: "forbidden" });
    expect(markup).toContain("You cannot open this");
    expect(markup).toMatch(/<a [^>]*href="\/business\/b1\?locale=en"[^>]*>Go to Home/);
  });

  it("a limit warning shows its figures, its actions and the link to the accountant's page", () => {
    const markup = page({ state: "ready", dates: NOTHING }, [{ kind: "accountant_guidance", level: "reached", currentPence: 30_000_000, limitPence: 25_000_000, actions: ["continue", "export_handoff_pack"] } as WatchWarning]);
    for (const text of ["Your turnover is above the level", "£300,000.00", "£250,000.00", "What you can do"]) expect(markup).toContain(text);
    expect(markup).toMatch(/<a [^>]*href="\/business\/b1\/year\?locale=en"[^>]*>Go to “For your accountant”/);
  });
});
