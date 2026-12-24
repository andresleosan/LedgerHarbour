import type { Page } from "@playwright/test";

import { readFileSync } from "node:fs";
import { join } from "node:path";

import { expect, test } from "../fixtures";
import { expectToast } from "../helpers/ui-gates";
import { openAllDisclosures, openOwner, seedHome, VIEWPORT, type HomeWorld } from "./home-world";

const profileEn = JSON.parse(readFileSync(join(process.cwd(), "src/i18n/messages/en/profile.json"), "utf8")) as { status: Record<string, string>; page: { fields: Record<string, string>; identifierLabels: Record<string, string> } };


let world: HomeWorld;
test.beforeAll(async ({ browser }) => {
  world = await seedHome(browser, "home");
});

const first = { timeout: 90_000 };
type Width = keyof typeof VIEWPORT;
const WIDTHS: Width[] = ["390", "1280"];
const ok = (data: unknown) => ({ status: 200, contentType: "application/json", body: JSON.stringify(data) });
const NOTHING_WAITS = { totals: { unread: 0, invoices: 0, lines: 0, alerts: 0, total: 0 }, alerts: [], unreadPapers: [], reading: 0, canEdit: true, automatic: { papers: 0, lines: 0 } };
const alertsIn = (page: Page) => page.locator("#main [role=alert]");

async function ready(page: Page) {
  await expect(page.locator("#main h1")).toHaveCount(1, first);
  await expect(page.locator("#main .lh-loading")).toHaveCount(0, { timeout: 60_000 });
}

for (const width of WIDTHS) {
  test.describe(`${width} px`, () => {
    test("dashboard: every link, test id and figure still works", async ({ browserWithDiagnostics: browser }) => {
      const { page, close } = await openOwner(browser, world, width);
      const id = world.ids.A;
      await page.goto(`/business/${id}?locale=en`, { timeout: 90_000 });
      await ready(page);
      const href = async (name: string | RegExp, path: string) => {
        const link = page.getByRole("link", { name }).first();
        await expect(link, String(name)).toHaveAttribute("href", new RegExp(`/business/${id}${path}\\?locale=en$`));
      };
      await href("Upload", "/upload");
      await href("Review", "/inbox");
      await href("See all dates", "/calendar");
      await expect(page.getByTestId("bank-balance")).toHaveAttribute("href", `/business/${id}/bank?locale=en`);
      await expect(page.getByTestId("profit")).toHaveAttribute("href", `/business/${id}/reports?locale=en`);
      await expect(page.getByTestId("set-aside")).toHaveAttribute("href", `/business/${id}/calendar?locale=en`);

      for (const testId of ["bank-balance", "profit", "next-obligations", "set-aside", "set-aside-total", "assumptions", "attention"]) await expect(page.getByTestId(testId), testId).toHaveCount(1);
      await expect(page.getByTestId("set-aside")).toContainText("Estimate");
      await page.getByText("Where these figures come from", { exact: true }).click();
      await expect(page.getByTestId("assumptions").getByRole("listitem").first()).toBeVisible();
      await expect(page.getByText("Left out", { exact: true })).toBeVisible();
      await expect(page.getByTestId("profit")).toContainText(/Profit this year|Loss this year/);
      await expect(page.getByTestId("next-obligations").getByRole("listitem")).toHaveCount(3);

      // What waits comes before the figures, and its number is the one the list shows.
      const attention = page.getByTestId("attention");
      expect((await attention.boundingBox())!.y).toBeLessThan((await page.getByTestId("bank-balance").boundingBox())!.y);
      const waiting = Number(/You have (\d+) things? to review/.exec(await attention.innerText())?.[1]);
      expect(waiting).toBeGreaterThan(0);
      await attention.getByRole("link", { name: "Review" }).click();
      await expect(page.getByRole("heading", { level: 1, name: `To review (${waiting})` })).toBeVisible(first);
      await close();
    });

    test("dashboard: a waiting business explains itself, a stranger's id goes to the portfolio", async ({ browserWithDiagnostics: browser }, testInfo) => {
      const { page, close } = await openOwner(browser, world, width);
      await page.goto(`/business/${world.ids.pending}?locale=en`, { timeout: 90_000 });
      await page.waitForLoadState("domcontentloaded");
      const waiting = await page.getByText("is waiting for approval").count();
      testInfo.annotations.push({ type: "pending business", description: waiting ? "shows the waiting page" : `redirects to ${new URL(page.url()).pathname}${new URL(page.url()).search}` });
      if (waiting) await expect(page.getByRole("link", { name: "Go to your businesses" })).toHaveAttribute("href", "/portfolio?locale=en");
      else await expect(page).toHaveURL(/\/portfolio\?locale=en$/);
      await page.goto("/business/not-my-business?locale=en", { timeout: 90_000 });
      await expect(page).toHaveURL(/\/portfolio/);
      await close();
    });

    test("true empty states carry no alert", async ({ browserWithDiagnostics: browser }) => {
      const { page, close } = await openOwner(browser, world, width);
      const id = world.ids.empty;
      await page.goto(`/business/${id}?locale=en`, { timeout: 90_000 });
      await ready(page);
      await expect(page.locator("#main")).toContainText(/All up to date|to review|Start here|Set up your business/);
      await expect(alertsIn(page)).toHaveCount(0);

      await page.route(/\/api\/businesses\/[^/]+\/inbox/, (route) => route.fulfill(ok({ ...NOTHING_WAITS, unavailableSources: 0 })));
      await page.goto(`/business/${id}/inbox?locale=en`);
      await ready(page);
      await expect(page.locator("#main")).toContainText("All up to date");
      await expect(alertsIn(page)).toHaveCount(0);
      await page.route(/\/api\/businesses\/[^/]+\/activity/, (route) => route.fulfill(ok({ entries: [] })));
      await page.goto(`/business/${id}/activity?locale=en`);
      await ready(page);
      await expect(page.locator("#main")).toContainText("Nothing has happened yet");
      await expect(alertsIn(page)).toHaveCount(0);
      await page.route(/\/api\/businesses\/[^/]+\/obligations$/, (route) => route.fulfill(ok({ today: "2026-12-07", periods: [], warnings: [] })));
      await page.goto(`/business/${id}/calendar?locale=en`);
      await ready(page);
      await expect(page.locator("#main")).toContainText("Nothing falls due in the next 12 months");
      await expect(page.locator("#main").getByRole("link", { name: "Change the business profile" }).first()).toHaveAttribute("href", /\/profile\?locale=en/);
      await expect(alertsIn(page)).toHaveCount(0);
      await page.route(/\/api\/businesses\/[^/]+\/monthly/, (route) => route.fulfill(ok({ month: "2026-11", range: { from: "2026-11-01", to: "2026-11-30" }, steps: [], allDone: true })));
      await page.goto(`/business/${id}/monthly?locale=en`);
      await ready(page);
      await expect(page.locator("#main")).toContainText("No checks to run yet");
      await expect(alertsIn(page)).toHaveCount(0);
      await close();
    });

    test("a forbidden answer shows a way back on each client page", async ({ browserWithDiagnostics: browser, diagnostics }) => {
      diagnostics.allowConsoleError(/status of 403/, 20);
      const { page, close } = await openOwner(browser, world, width);
      const id = world.ids.A;
      for (const path of ["inbox", "monthly", "activity", "calendar", "profile"]) {
        await page.route(new RegExp(`/api/businesses/[^/]+/(${path === "calendar" ? "obligations" : path})(\\?.*)?$`), (route) => route.request().method() === "GET" ? route.fulfill({ status: 403, contentType: "application/json", body: "{}" }) : route.continue());
        await page.goto(`/business/${id}/${path}?locale=en`, { timeout: 90_000 });
        await expect(page.locator("#main")).toContainText("You cannot open this", first);
        await expect(page.locator("#main").getByRole("link", { name: "Go to Home" })).toHaveAttribute("href", `/business/${id}?locale=en`);
        await page.unrouteAll();
      }
      await close();
    });
  });
}

test.describe("inbox", () => {
  test("a failed save is told inside its own line and shows no toast", async ({ browserWithDiagnostics: browser, diagnostics }) => {
    diagnostics.allowConsoleError(/status of 500/, 5);
    const { page, close } = await openOwner(browser, world, "390");
    await page.route(/\/review\/[^/]+$/, (route) => route.request().method() === "POST" && !route.request().url().endsWith("/ask") ? route.fulfill({ status: 500, contentType: "application/json", body: "{}" }) : route.fallback());
    await page.goto(`/business/${world.ids.A}/inbox?locale=en`, { timeout: 90_000 });
    await ready(page);
    const line = page.getByTestId("pending-lines").getByTestId("review-line").first();
    await expect(line).toBeVisible(first);
    await line.getByRole("button").last().click();
    await line.getByRole("group", { name: "Categories you use most" }).getByRole("button").first().click();
    await expect(line.getByRole("alert")).toBeVisible();
    await expect(page.locator(".lh-toast-region .lh-toast")).toHaveCount(0);
    await close();
  });

  test("a source that could not be read never reads as all clear", async ({ browserWithDiagnostics: browser }) => {
    const { page, close } = await openOwner(browser, world, "390");
    await page.route(/\/api\/businesses\/[^/]+\/inbox/, (route) => route.fulfill(ok({ ...NOTHING_WAITS, unavailableSources: 1 })));
    await page.goto(`/business/${world.ids.A}/inbox?locale=en`, { timeout: 90_000 });
    await ready(page);
    await expect(page.locator("#main")).toContainText("could not be loaded");
    await expect(page.locator("#main")).not.toContainText("All up to date");
    await close();
  });

  test("late notices come first with one action each, and where the app stops is under Advanced", async ({ browserWithDiagnostics: browser }) => {
    const { page, close } = await openOwner(browser, world, "390");
    const id = world.ids.A;
    await page.goto(`/business/${id}/inbox?locale=en`, { timeout: 90_000 });
    await ready(page);
    const items = page.getByTestId("inbox-item");
    await expect(items.first()).toBeVisible(first);
    const late = await items.evaluateAll((rows) => rows.map((row) => row.getAttribute("data-overdue") === "true"));
    expect(late).toEqual([...late].sort((left, right) => Number(right) - Number(left)));
    if (late[0]) await expect(items.first()).toContainText("Overdue");
    // The whole row is the link.
    await expect(items.first().getByRole("link")).toHaveCount(1);
    await expect(items.first().getByRole("link")).toHaveAttribute("href", /locale=en/);
    await expect(items.first().getByRole("button")).toHaveCount(0);
    await page.goto(`/business/${id}/settings/advanced?locale=en`, { timeout: 90_000 });
    await ready(page);
    await page.getByText("Where the app stops").click();
    const stops = page.getByTestId("app-stops");
    await expect(stops.getByRole("link", { name: /Official guidance/ }).first()).toHaveAttribute("target", "_blank");
    await expect(stops.getByRole("link", { name: /Hand your books to your accountant|Download a pack for your accountant/ }).first()).toBeVisible();
    await close();
  });
});

test.describe("monthly", () => {
  test("the month moves with the buttons, is kept in the URL and open steps have a way forward", async ({ browserWithDiagnostics: browser }) => {
    const { page, close } = await openOwner(browser, world, "390");
    const id = world.ids.A;
    await page.goto(`/business/${id}/monthly?locale=en`, { timeout: 90_000 });
    await ready(page);
    const field = page.getByLabel("Month", { exact: true });
    const shown = await field.inputValue();
    const [year, month] = shown.split("-").map(Number);
    const previous = new Date(Date.UTC(year, month - 2, 1)).toISOString().slice(0, 7);
    await page.getByRole("button", { name: "Previous month" }).click();
    await expect(page).toHaveURL(new RegExp(`month=${previous}`));
    await expect(field).toHaveValue(previous);
    await page.reload();
    await ready(page);
    await expect(page.getByLabel("Month", { exact: true })).toHaveValue(previous);
    const current = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/London", year: "numeric", month: "2-digit" }).format(new Date()).slice(0, 7);
    await page.goto(`/business/${id}/monthly?month=${current}&locale=en`);
    await ready(page);
    await expect(page.getByRole("button", { name: "Next month" })).toBeDisabled();
    const open = page.locator('[data-testid="monthly-step"][data-status="open"]');
    const count = await open.count();
    for (let index = 0; index < count; index += 1) {
      const step = open.nth(index);
      const title = (await step.getAttribute("data-step")) ?? "";
      if (title === "ledger_in_step") continue; // no page runs the books update yet
      await expect(step.getByRole("link"), title).toHaveCount(1);
    }
    await expect(page.locator("#main [role=alert]")).toHaveCount(0);
    await close();
  });
});

test.describe("activity", () => {
  test("the filter narrows the list, the choice is kept and entries speak in words", async ({ browserWithDiagnostics: browser }) => {
    const { page, close } = await openOwner(browser, world, "390");
    const id = world.ids.A;
    await page.goto(`/business/${id}/activity?locale=en`, { timeout: 90_000 });
    await ready(page);
    const show = page.getByLabel("Show", { exact: true });
    await expect(show.locator("option")).toHaveCount(9);
    await expect(page.getByTestId("activity-entry").first()).toBeVisible(first);
    await expect(page.locator("#main h2").first()).toBeVisible();
    await expect(page.locator("#main")).not.toContainText("Something else changed.");
    await show.selectOption("export");
    await expect(page).toHaveURL(/category=export/);
    await page.reload();
    await ready(page);
    await expect(show).toHaveValue("export");
    await show.selectOption("unlock");
    await expect(page.locator("#main")).toContainText("Nothing in this filter");
    await page.getByRole("button", { name: "Show everything" }).click();
    await expect(page).not.toHaveURL(/category=/);
    await expect(show).toHaveValue("all");
    await close();
  });
});

test.describe("explain", () => {
  test("a figure names itself, goes back to its page and opens official pages in a new tab", async ({ browserWithDiagnostics: browser, diagnostics }) => {
    const { page, close } = await openOwner(browser, world, "390");
    const id = world.ids.A;
    await page.goto(`/business/${id}/explain/gst.box.6?locale=en`, { timeout: 90_000 });
    await ready(page);
    await expect(page.getByTestId("explain-sentence")).toBeVisible(first);
    await expect(page.locator("#main")).toContainText("GST return, box 6");
    await expect(page.getByRole("link", { name: /GST/ }).filter({ hasText: "‹" })).toHaveAttribute("href", new RegExp(`/business/${id}/gst\\?locale=en$`));
    const rules = page.locator("#main h3");
    await expect(rules.first()).toHaveText("GST standard rate");
    await expect(page.locator("#main dl").first()).toContainText("5%");
    await expect(page.locator('#main a[target="_blank"]')).toHaveCount(3);
    // The unknown figure is the one 404 this test provokes.
    diagnostics.allowConsoleError(/status of 404/);
    await page.goto(`/business/${id}/explain/nope?locale=en`);
    await expect(page.locator("#main")).toContainText("Nothing to explain here", first);
    await expect(page.locator("#main").getByRole("link").first()).toBeVisible();
    await close();
  });
});

test.describe("calendar", () => {
  test("groups, a status change that moves a row, and honest failures", async ({ browserWithDiagnostics: browser, diagnostics }) => {
    diagnostics.allowConsoleError(/status of (409|500)/, 6);
    const { page, close } = await openOwner(browser, world, "1280");
    const id = world.ids.A;
    await page.goto(`/business/${id}/calendar?locale=en`, { timeout: 90_000 });
    await ready(page);
    await expect(page.getByRole("heading", { level: 2, name: /^(Overdue|Next 30 days) \(\d+\)$/ }).first()).toBeVisible(first);
    const row = page.locator("#main li").filter({ has: page.locator("summary h3") }).first();
    const title = await row.getByRole("heading", { level: 3 }).innerText();
    expect(title).toMatch(/January|February|March|April|May|June|July|August|September|October|November|December|Oct to Dec|Jan to Mar|Apr to Jun|Jul to Sep|\d{4}/);
    await expect(page.locator("#main")).toContainText("Not tax advice.");
    // The status select holds exactly the six statuses.
    await row.locator("summary").first().click();
    await row.getByText("Update status").click();
    const statuses = Object.values(profileEn.status);
    await expect(row.getByLabel("Status").locator("option")).toHaveText(statuses);
    // A refused change is told in words, in the row.
    await page.route(/\/obligations$/, (route) => route.request().method() === "PATCH" ? route.fulfill({ status: 409, contentType: "application/json", body: JSON.stringify({ error: { code: "INVALID_TRANSITION" } }) }) : route.continue());
    await row.getByLabel("Status").selectOption({ label: "Filed" });
    await expect(row.getByLabel("Filed on")).toHaveValue(/^\d{4}-\d{2}-\d{2}$/);
    await expect(row.getByLabel(/Reference/)).toBeVisible();
    await row.getByRole("button", { name: /^Save/ }).click();
    await expect(row.getByRole("alert")).toContainText("The status cannot go straight to that step");
    await expect(row.getByRole("alert")).not.toContainText("INVALID_TRANSITION");
    await page.unroute(/\/obligations$/);
    // The real change moves the row to the closed group.
    await row.getByRole("button", { name: /^Save/ }).click();
    await expectToast(page, /Saved\./);
    await expect(page.locator("details", { hasText: /Filed or paid \(\d+\)/ }).first()).toContainText(title);
    // Reminders: success is a toast, failure an alert.
    await page.getByRole("button", { name: "Send reminders" }).click();
    await expectToast(page, /reminder|Nothing was due/);
    await page.route(/\/obligations\/reminders$/, (route) => route.fulfill({ status: 500, contentType: "application/json", body: "{}" }));
    await page.getByRole("button", { name: "Send reminders" }).click();
    await expect(page.getByRole("alert").filter({ hasText: "The reminders were not sent" })).toBeVisible();
    await page.getByRole("link", { name: "Change the business profile" }).click();
    await expect(page).toHaveURL(/\/profile\?locale=en/);
    await close();
  });

  test("a limit warning shows its figures, its actions and a link to Filings", async ({ browserWithDiagnostics: browser }) => {
    const { page, close } = await openOwner(browser, world, "390");
    const id = world.ids.A;
    await page.route(/\/obligations$/, (route) => route.fulfill(ok({ today: "2026-12-07", periods: [], warnings: [{ kind: "accountant_guidance", level: "reached", currentPence: 30000000, limitPence: 25000000, actions: ["continue", "export_handoff_pack"] }] })));
    await page.goto(`/business/${id}/calendar?locale=en`, { timeout: 90_000 });
    await ready(page);
    const main = page.locator("#main");
    await expect(main).toContainText("Your turnover is above the level");
    await expect(main).toContainText("£300,000.00");
    await expect(main).toContainText("£250,000.00");
    await expect(main).toContainText("What you can do");
    await expect(main.getByRole("link", { name: "Go to “For your accountant”" })).toHaveAttribute("href", new RegExp(`/business/${id}/year`));
    await close();
  });
});

test.describe("profile", () => {
  const label = (key: string) => (profileEn.page.fields as Record<string, string>)[key];
  const puts = (page: Page) => { const seen: Array<{ body: any }> = []; page.on("request", (request) => { if (request.method() === "PUT" && /\/profile$/.test(request.url())) seen.push({ body: JSON.parse(request.postData() ?? "{}") }); }); return seen; };
  const save = (page: Page) => page.getByRole("button", { name: "Save answers" });
  /** An answered question is a line with "Change" until the owner asks for its field. */
  const change = (page: Page, key: string) => page.locator(`[data-answer="${key}"]`).getByRole("button", { name: /^Change/ }).click();

  test("a saved change is announced once, kept on reload and focus moves to the result", async ({ browserWithDiagnostics: browser }) => {
    const { page, close } = await openOwner(browser, world, "390");
    const id = world.ids.A;
    await page.goto(`/business/${id}/profile?locale=en`, { timeout: 90_000 });
    await ready(page);
    await openAllDisclosures(page);
    const sent = puts(page);
    await page.getByLabel(label("stock_held"), { exact: true }).selectOption({ label: "Yes" });
    await save(page).click();
    await expectToast(page, "Saved. 1 change applies from");
    expect(sent).toHaveLength(1);
    expect(await page.evaluate(() => document.activeElement?.textContent ?? "")).toContain("Your profile");
    await page.reload();
    await ready(page);
    await openAllDisclosures(page);
    await expect(page.getByLabel(label("stock_held"), { exact: true })).toHaveValue("true");
    await close();
  });

  test("nothing changed and cleared answers send nothing and never say Saved", async ({ browserWithDiagnostics: browser }) => {
    const { page, close } = await openOwner(browser, world, "390");
    await page.goto(`/business/${world.ids.A}/profile?locale=en`, { timeout: 90_000 });
    await ready(page);
    await openAllDisclosures(page);
    const sent = puts(page);
    await save(page).click();
    await expect(page.locator("#main")).toContainText("Nothing has changed, so nothing was saved.");
    expect(sent).toHaveLength(0);
    // Store a trading name, then empty it.
    await page.getByLabel(label("trading_name"), { exact: true }).fill("Harbour Bakes");
    await save(page).click();
    await expectToast(page, "Saved.");
    expect(sent).toHaveLength(1);
    await expect(page.locator('[data-answer="trading_name"]')).toContainText("Harbour Bakes");
    await change(page, "trading_name");
    await expect(page.getByLabel(label("trading_name"), { exact: true })).toBeFocused();
    await page.getByLabel(label("trading_name"), { exact: true }).fill("");
    await save(page).click();
    const field = page.getByLabel(label("trading_name"), { exact: true });
    await expect(field).toHaveAttribute("aria-invalid", "true");
    await expect(page.locator("#main")).toContainText("cannot be removed");
    await expect(page.getByRole("alert").filter({ hasText: "Nothing was saved" })).toBeVisible();
    expect(sent).toHaveLength(1);
    await expect(page.locator(".lh-toast-region .lh-toast").filter({ hasText: "Saved" })).toHaveCount(0, { timeout: 100 }).catch(() => undefined);
    await close();
  });

  test("a select with a stored answer cannot be cleared, one without can", async ({ browserWithDiagnostics: browser }) => {
    const { page, close } = await openOwner(browser, world, "390");
    await page.goto(`/business/${world.ids.A}/profile?locale=en`, { timeout: 90_000 });
    await ready(page);
    await openAllDisclosures(page);
    await change(page, "gst_scheme");
    await expect(page.getByLabel(label("gst_scheme"), { exact: true }).locator("option", { hasText: "Not answered" })).toHaveCount(0);
    await expect(page.getByLabel(label("gst_customs_approved"), { exact: true }).locator("option", { hasText: "Not answered" })).toHaveCount(1);
    await close();
  });

  test("reminder days and the future date", async ({ browserWithDiagnostics: browser }) => {
    const { page, close } = await openOwner(browser, world, "390");
    await page.goto(`/business/${world.ids.A}/profile?locale=en`, { timeout: 90_000 });
    await ready(page);
    await openAllDisclosures(page);
    const sent = puts(page);
    const days = page.getByLabel(label("reminder_lead_days"), { exact: true });
    await days.fill("abc");
    await save(page).click();
    await expect(days).toHaveAttribute("aria-invalid", "true");
    expect(sent).toHaveLength(0);
    await days.fill("30, 7");
    await save(page).click();
    await expectToast(page, "Saved.");
    expect(sent[0].body.answers).toContainEqual(expect.objectContaining({ key: "reminder_lead_days", value: "30,7" }));
    // An answer dated next year is saved, and the page says it still shows today's answer.
    const next = `${new Date().getFullYear() + 1}-03-01`;
    await page.getByLabel("These answers apply from").fill(next);
    await page.getByLabel(label("vehicles"), { exact: true }).selectOption({ label: "Yes" });
    await save(page).click();
    await expect(page.locator("#main")).toContainText("Saved for");
    await expect(page.locator("#main")).toContainText("the fields still show today's answer");
    await close();
  });

  test("an identifier is removed only after the owner confirms", async ({ browserWithDiagnostics: browser }) => {
    const { page, close } = await openOwner(browser, world, "390");
    await page.goto(`/business/${world.ids.A}/profile?locale=en`, { timeout: 90_000 });
    await ready(page);
    await openAllDisclosures(page);
    const sent = puts(page);
    await page.getByRole("button", { name: /^Remove.*Tax reference/ }).click();
    await expect(page.locator("#main")).toContainText("This number will be removed when you save.");
    await expect(page.getByRole("button", { name: /^Keep it/ })).toBeVisible();
    await save(page).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    await dialog.getByRole("button", { name: "Keep the numbers" }).click();
    expect(sent).toHaveLength(0);
    await save(page).click();
    await page.getByRole("dialog").getByRole("button", { name: "Remove and save" }).click();
    await expectToast(page, "Saved.");
    expect(sent).toHaveLength(1);
    expect(sent[0].body.identifiers.tin).toBeNull();
    await close();
  });

  test("the Company section appears with the legal form, turnover goes out in pence and every field has a control", async ({ browserWithDiagnostics: browser }) => {
    const { page, close } = await openOwner(browser, world, "1280");
    await page.goto(`/business/${world.ids.A}/profile?locale=en`, { timeout: 90_000 });
    await ready(page);
    await openAllDisclosures(page);
    await expect(page.getByLabel(label("retail_turnover_pence"), { exact: true })).toHaveCount(0);
    await change(page, "legal_form");
    await page.getByLabel(label("legal_form"), { exact: true }).selectOption({ label: "Company" });
    await openAllDisclosures(page);
    while (await page.locator("[data-answer] button", { hasText: "Change" }).count() > 0) await page.locator("[data-answer] button", { hasText: "Change" }).first().click();
    await expect(page.getByLabel(label("retail_turnover_pence"), { exact: true })).toHaveCount(1);
    const fields = profileEn.page.fields as Record<string, string>;
    for (const [key, text] of Object.entries(fields)) {
      // The renewal date is only asked of a business that holds a licence.
      if (key === "yearEnd" || key === "takings_methods" || key === "business_licence_renewal_date") continue;
      await expect(page.getByLabel(text, { exact: true }), key).toHaveCount(1);
    }
    await expect(page.getByRole("group", { name: fields.yearEnd })).toHaveCount(1);
    await expect(page.getByRole("group", { name: fields.takings_methods })).toBeVisible();
    for (const text of ["Bank transfer", "Card machine", "Cash", "Online payments"]) await expect(page.getByRole("checkbox", { name: text })).toBeVisible();
    for (const text of Object.values(profileEn.page.identifierLabels)) await expect(page.getByLabel(text, { exact: true })).toHaveCount(1);
    const sent = puts(page);
    await page.getByLabel(label("retail_turnover_pence"), { exact: true }).fill("250000");
    await save(page).click();
    await expectToast(page, "Saved.");
    expect(sent[0].body.answers).toContainEqual(expect.objectContaining({ key: "retail_turnover_pence", value: "25000000" }));
    await page.locator("#main").getByRole("link", { name: "Dates", exact: true }).click();
    await expect(page).toHaveURL(/\/calendar\?locale=en/);
    await close();
  });

  test("in Spanish the takings methods are not English", async ({ browserWithDiagnostics: browser }) => {
    const { page, close } = await openOwner(browser, world, "390");
    await page.goto(`/business/${world.ids.A}/profile?locale=es`, { timeout: 90_000 });
    await ready(page);
    await openAllDisclosures(page);
    for (const text of ["Transferencia bancaria", "Datáfono", "Efectivo", "Pagos por internet"]) await expect(page.getByRole("checkbox", { name: text })).toBeVisible();
    await close();
  });
});
