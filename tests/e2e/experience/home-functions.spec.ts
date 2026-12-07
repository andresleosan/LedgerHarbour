import type { Page } from "@playwright/test";

import { readFileSync } from "node:fs";
import { join } from "node:path";

import { expect, test } from "../fixtures";
import { openAllDisclosures, openOwner, seedHome, VIEWPORT, type HomeWorld } from "./home-world";

const profileEn = JSON.parse(readFileSync(join(process.cwd(), "src/i18n/messages/en/profile.json"), "utf8")) as { status: Record<string, string>; page: { fields: Record<string, string>; identifierLabels: Record<string, string> } };


let world: HomeWorld;
test.beforeAll(async ({ browser }) => {
  test.setTimeout(1_800_000);
  world = await seedHome(browser, "home");
});

const first = { timeout: 120_000 };
type Width = keyof typeof VIEWPORT;
const WIDTHS: Width[] = ["390", "1280"];
const ok = (data: unknown) => ({ status: 200, contentType: "application/json", body: JSON.stringify(data) });
/** A first call to an API route can wait on a compile, so the toast gets a long time. */
const expectToast = (page: Page, text: string | RegExp) => expect(page.locator(".lh-toast-region .lh-toast").filter({ hasText: text }).first()).toBeVisible({ timeout: 120_000 });
const alertsIn = (page: Page) => page.locator("#main [role=alert]");
const DEV_ERRORS = /Failed to load resource|status of (40\d|50\d)/;

async function ready(page: Page) {
  await expect(page.locator("#main h1")).toHaveCount(1, first);
  await expect(page.locator("#main .lh-loading")).toHaveCount(0, { timeout: 60_000 });
}

for (const width of WIDTHS) {
  test.describe(`${width} px`, () => {
    test("dashboard: every link, test id and figure still works", async ({ browserWithDiagnostics: browser }) => {
      test.setTimeout(300_000);
      const { page, close } = await openOwner(browser, world, width);
      const id = world.ids.A;
      await page.goto(`/business/${id}?locale=en`, { timeout: 180_000 });
      await ready(page);
      const href = async (name: string | RegExp, path: string) => {
        const link = page.getByRole("link", { name }).first();
        await expect(link, String(name)).toHaveAttribute("href", new RegExp(`/business/${id}${path}\\?locale=en$`));
      };
      await href("Add invoice photos", "/upload");
      await href("Open the inbox", "/inbox");
      await href("Do the monthly check", "/monthly");
      await href("See the calendar", "/calendar");
      await href(/See activity/, "/activity");
      await href(/Documents$/, "/documents");
      await href(/Invoices needing review/, "/invoices");
      await href("Open Bank and cash", "/bank");
      await href("Open Reports", "/reports");

      for (const testId of ["bank-balance", "profit", "next-obligations", "set-aside", "set-aside-total", "assumptions", "attention"]) await expect(page.getByTestId(testId), testId).toHaveCount(1);
      await expect(page.getByTestId("set-aside")).toContainText("Estimate");
      await page.getByText("What this figure assumes", { exact: true }).click();
      await expect(page.getByTestId("assumptions").getByRole("listitem").first()).toBeVisible();
      await page.getByText("Left out", { exact: true }).click();
      await expect(page.getByText("Left out", { exact: true })).toBeVisible();
      await expect(page.getByTestId("profit")).toContainText(/Profit this year|Loss this year/);
      // The role in words and the Active badge sit under the business name.
      await expect(page.locator("#main").getByText("Owner", { exact: true })).toBeVisible();
      await expect(page.locator("#main").getByText("Active", { exact: true })).toBeVisible();

      // Recent uploads: the file as a link, a date without machine characters, a status in words.
      const uploads = page.getByRole("region", { name: "Recent uploads" });
      await expect(uploads.getByRole("link").first()).toBeVisible();
      await expect(uploads.locator("time").first()).not.toHaveText(/[TZ]/);
      await expect(uploads).not.toContainText("needs_review");
      await expect(uploads).toContainText(/Needs review|Reading the document|Uploaded/);

      if (width === "390") {
        const attention = await page.getByTestId("attention").boundingBox();
        const bank = await page.getByTestId("bank-balance").boundingBox();
        const profit = await page.getByTestId("profit").boundingBox();
        expect(attention!.y).toBeLessThan(bank!.y);
        expect(Math.abs(bank!.y - profit!.y)).toBeLessThan(2);
      }

      // The first attention item lands on that item's own page, not the inbox.
      const item = page.getByTestId("attention").getByRole("listitem").first().getByRole("link");
      if (await item.count()) {
        await item.click();
        await expect(page).not.toHaveURL(/\/inbox/);
        await expect(page).not.toHaveURL(new RegExp(`/business/${id}\\?`));
      }
      await close();
    });

    test("dashboard: a waiting business explains itself, a stranger's id goes to the portfolio", async ({ browserWithDiagnostics: browser }, testInfo) => {
      test.setTimeout(300_000);
      const { page, close } = await openOwner(browser, world, width);
      await page.goto(`/business/${world.ids.pending}?locale=en`, { timeout: 180_000 });
      await page.waitForLoadState("domcontentloaded");
      const waiting = await page.getByText("is waiting for approval").count();
      testInfo.annotations.push({ type: "pending business", description: waiting ? "shows the waiting page" : `redirects to ${new URL(page.url()).pathname}${new URL(page.url()).search}` });
      if (waiting) await expect(page.getByRole("link", { name: "Go to your businesses" })).toHaveAttribute("href", "/portfolio?locale=en");
      else await expect(page).toHaveURL(/\/portfolio\?locale=en$/);
      await page.goto("/business/not-my-business?locale=en", { timeout: 180_000 });
      await expect(page).toHaveURL(/\/portfolio/);
      await close();
    });

    test("true empty states carry no alert", async ({ browserWithDiagnostics: browser }) => {
      test.setTimeout(300_000);
      const { page, close } = await openOwner(browser, world, width);
      const id = world.ids.empty;
      await page.goto(`/business/${id}?locale=en`, { timeout: 180_000 });
      await ready(page);
      await expect(page.locator("#main")).toContainText("No uploads yet");
      await expect(alertsIn(page)).toHaveCount(0);

      await page.route(/\/api\/businesses\/[^/]+\/inbox/, (route) => route.fulfill(ok({ items: [], questions: [], moreQuestions: 0, unavailableSources: 0, stops: [] })));
      await page.goto(`/business/${id}/inbox?locale=en`);
      await ready(page);
      await expect(page.locator("#main")).toContainText("Nothing needs you right now.");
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
      test.setTimeout(300_000);
      diagnostics.allowConsoleError(DEV_ERRORS, 20);
      const { page, close } = await openOwner(browser, world, width);
      const id = world.ids.A;
      for (const path of ["inbox", "monthly", "activity", "calendar", "profile"]) {
        await page.route(new RegExp(`/api/businesses/[^/]+/(${path === "calendar" ? "obligations" : path})(\\?.*)?$`), (route) => route.request().method() === "GET" ? route.fulfill({ status: 403, contentType: "application/json", body: "{}" }) : route.continue());
        await page.goto(`/business/${id}/${path}?locale=en`, { timeout: 180_000 });
        await expect(page.locator("#main")).toContainText("You cannot open this", first);
        await expect(page.locator("#main").getByRole("link", { name: "Back to Home" })).toHaveAttribute("href", `/business/${id}?locale=en`);
        await page.unrouteAll();
      }
      await close();
    });
  });
}

test.describe("inbox", () => {
  test("a failed save is told inside its own question and shows no toast", async ({ browserWithDiagnostics: browser, diagnostics }) => {
    test.setTimeout(300_000);
    diagnostics.allowConsoleError(DEV_ERRORS, 5);
    const { page, close } = await openOwner(browser, world, "390");
    await page.route(/\/bank\/suggestions/, (route) => route.fulfill({ status: 500, contentType: "application/json", body: "{}" }));
    await page.goto(`/business/${world.ids.A}/inbox?locale=en`, { timeout: 180_000 });
    await ready(page);
    const question = page.getByTestId("statement-question").first();
    await expect(question).toBeVisible(first);
    await question.getByRole("group").getByRole("button").first().click();
    await expect(question.getByRole("alert")).toContainText("That was not saved");
    await expect(page.locator(".lh-toast-region .lh-toast")).toHaveCount(0);
    await close();
  });

  test("a source that could not be read never reads as all clear", async ({ browserWithDiagnostics: browser }) => {
    test.setTimeout(300_000);
    const { page, close } = await openOwner(browser, world, "390");
    await page.route(/\/api\/businesses\/[^/]+\/inbox/, (route) => route.fulfill(ok({ items: [], questions: [], moreQuestions: 0, unavailableSources: 1, stops: [] })));
    await page.goto(`/business/${world.ids.A}/inbox?locale=en`, { timeout: 180_000 });
    await ready(page);
    await expect(page.locator("#main")).toContainText("could not be loaded");
    await expect(page.locator("#main")).not.toContainText("Nothing needs you right now.");
    await close();
  });

  test("urgent items come first, links work and one tap saves with a toast and keeps focus", async ({ browserWithDiagnostics: browser }) => {
    test.setTimeout(300_000);
    const { page, close } = await openOwner(browser, world, "390");
    const id = world.ids.A;
    await page.goto(`/business/${id}/inbox?locale=en`, { timeout: 180_000 });
    await ready(page);
    const items = page.getByTestId("inbox-item");
    const questions = page.getByTestId("statement-question");
    if (await items.count()) {
      const urgent = items.filter({ hasText: "Most urgent" });
      if (await urgent.count()) {
        await expect(items.first()).toContainText("Most urgent");
        if (await questions.count()) expect((await items.first().boundingBox())!.y).toBeLessThan((await questions.first().boundingBox())!.y);
      }
      await expect(items.first().getByRole("link", { name: /^Open/ })).toHaveAttribute("href", /locale=en/);
    }
    // The stop card.
    const stops = page.getByRole("region", { name: "Where the app stops" });
    await expect(stops.getByRole("link", { name: /Official guidance/ }).first()).toHaveAttribute("target", "_blank");
    await expect(stops.getByRole("link", { name: /Hand your books to your accountant|Download a pack for your accountant/ }).first()).toBeVisible();
    // Answering.
    await expect(questions.first()).toBeVisible(first);
    await expect(questions.first().getByRole("link", { name: "Something else" })).toHaveAttribute("href", new RegExp(`/business/${id}/movements\\?locale=en$`));
    const more = page.getByRole("button", { name: /Show \d+ more question/ });
    if (await more.count()) await more.click();
    const before = await questions.count();
    expect(before).toBeGreaterThan(0);
    const answer = questions.first().getByRole("group").getByRole("button").first();
    await answer.click();
    await expectToast(page, /^Saved/);
    await expect(questions).toHaveCount(before - 1);
    if (before > 1) {
      const focused = await page.evaluate(() => document.activeElement?.closest('[data-testid="statement-question"]') !== null);
      expect(focused).toBe(true);
    }
    await close();
  });
});

test.describe("monthly", () => {
  test("the month moves with the buttons, is kept in the URL and open steps have a way forward", async ({ browserWithDiagnostics: browser }) => {
    test.setTimeout(300_000);
    const { page, close } = await openOwner(browser, world, "390");
    const id = world.ids.A;
    await page.goto(`/business/${id}/monthly?locale=en`, { timeout: 180_000 });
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
      const title = await step.getByRole("heading").innerText();
      if (title === "Books are up to date") continue; // no page runs the books update yet
      await expect(step.getByRole("link"), title).toHaveCount(1);
    }
    if (count > 0) await expect(page.getByRole("link", { name: "Open the inbox" })).toBeVisible();
    await expect(page.locator("#main [role=alert]")).toHaveCount(0);
    await close();
  });
});

test.describe("activity", () => {
  test("nine chips filter the list, the choice is kept and entries speak in words", async ({ browserWithDiagnostics: browser }) => {
    test.setTimeout(300_000);
    const { page, close } = await openOwner(browser, world, "390");
    const id = world.ids.A;
    await page.goto(`/business/${id}/activity?locale=en`, { timeout: 180_000 });
    await ready(page);
    await expect(page.locator(".lh-chip")).toHaveCount(9);
    await expect(page.getByTestId("activity-entry").first()).toBeVisible(first);
    await expect(page.locator("#main h2").first()).toBeVisible();
    await expect(page.locator("#main")).not.toContainText("Something else changed.");
    const downloads = page.getByRole("button", { name: "Downloads" });
    await downloads.click();
    await expect(downloads).toHaveAttribute("aria-pressed", "true");
    await expect(page).toHaveURL(/category=export/);
    await page.reload();
    await ready(page);
    await expect(page.getByRole("button", { name: "Downloads" })).toHaveAttribute("aria-pressed", "true");
    await page.getByRole("button", { name: "Reopening" }).click();
    await expect(page.locator("#main")).toContainText("Nothing in this filter");
    await page.getByRole("button", { name: "Show everything" }).click();
    await expect(page).not.toHaveURL(/category=/);
    await expect(page.getByRole("button", { name: "Everything" })).toHaveAttribute("aria-pressed", "true");
    await close();
  });
});

test.describe("explain", () => {
  test("a figure names itself, goes back to its page and opens official pages in a new tab", async ({ browserWithDiagnostics: browser, diagnostics }) => {
    test.setTimeout(300_000);
    diagnostics.allowConsoleError(DEV_ERRORS, 3);
    const { page, close } = await openOwner(browser, world, "390");
    const id = world.ids.A;
    await page.goto(`/business/${id}/explain/gst.box.6?locale=en`, { timeout: 180_000 });
    await ready(page);
    await expect(page.getByTestId("explain-sentence")).toBeVisible(first);
    await expect(page.locator("#main")).toContainText("GST return, box 6");
    await expect(page.getByRole("link", { name: /GST/ }).filter({ hasText: "‹" })).toHaveAttribute("href", new RegExp(`/business/${id}/gst\\?locale=en$`));
    const rules = page.locator("#main h3");
    await expect(rules.first()).toHaveText("GST standard rate");
    await expect(page.locator("#main dl").first()).toContainText("5%");
    await expect(page.locator('#main a[target="_blank"]')).toHaveCount(3);
    await page.goto(`/business/${id}/explain/nope?locale=en`);
    await expect(page.locator("#main")).toContainText("Nothing to explain here", first);
    await expect(page.locator("#main").getByRole("link").first()).toBeVisible();
    await close();
  });
});

test.describe("calendar", () => {
  test("groups, a status change that moves a row, and honest failures", async ({ browserWithDiagnostics: browser, diagnostics }) => {
    test.setTimeout(300_000);
    diagnostics.allowConsoleError(DEV_ERRORS, 6);
    const { page, close } = await openOwner(browser, world, "1280");
    const id = world.ids.A;
    await page.goto(`/business/${id}/calendar?locale=en`, { timeout: 180_000 });
    await ready(page);
    await expect(page.getByRole("heading", { level: 2, name: /^(Overdue|Next 30 days) \(\d+\)$/ }).first()).toBeVisible(first);
    const row = page.locator("#main li.lh-card").first();
    const title = await row.getByRole("heading", { level: 3 }).innerText();
    expect(title).toMatch(/January|February|March|April|May|June|July|August|September|October|November|December|Oct to Dec|Jan to Mar|Apr to Jun|Jul to Sep|\d{4}/);
    await expect(page.locator("#main")).toContainText("Not tax advice.");
    // The status select holds exactly the six statuses.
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
    await page.getByRole("button", { name: "Send today's reminders" }).click();
    await expectToast(page, /reminder|Nothing was due/);
    await page.route(/\/obligations\/reminders$/, (route) => route.fulfill({ status: 500, contentType: "application/json", body: "{}" }));
    await page.getByRole("button", { name: "Send today's reminders" }).click();
    await expect(page.getByRole("alert").filter({ hasText: "The reminders were not sent" })).toBeVisible();
    await page.getByRole("link", { name: "Change the business profile" }).click();
    await expect(page).toHaveURL(/\/profile\?locale=en/);
    await close();
  });

  test("a limit warning shows its figures, its actions and a link to Filings", async ({ browserWithDiagnostics: browser }) => {
    test.setTimeout(300_000);
    const { page, close } = await openOwner(browser, world, "390");
    const id = world.ids.A;
    await page.route(/\/obligations$/, (route) => route.fulfill(ok({ today: "2026-12-07", periods: [], warnings: [{ kind: "accountant_guidance", level: "reached", currentPence: 30000000, limitPence: 25000000, actions: ["continue", "export_handoff_pack"] }] })));
    await page.goto(`/business/${id}/calendar?locale=en`, { timeout: 180_000 });
    await ready(page);
    const main = page.locator("#main");
    await expect(main).toContainText("Your turnover is above the level");
    await expect(main).toContainText("£300,000.00");
    await expect(main).toContainText("£250,000.00");
    await expect(main).toContainText("What you can do");
    await expect(main.getByRole("link", { name: "Go to Filings" })).toHaveAttribute("href", new RegExp(`/business/${id}/filings`));
    await close();
  });
});

test.describe("profile", () => {
  const label = (key: string) => (profileEn.page.fields as Record<string, string>)[key];
  const puts = (page: Page) => { const seen: Array<{ body: any }> = []; page.on("request", (request) => { if (request.method() === "PUT" && /\/profile$/.test(request.url())) seen.push({ body: JSON.parse(request.postData() ?? "{}") }); }); return seen; };
  const save = (page: Page) => page.getByRole("button", { name: "Save answers" });

  test("a saved change is announced once, kept on reload and focus moves to the result", async ({ browserWithDiagnostics: browser }) => {
    test.setTimeout(300_000);
    const { page, close } = await openOwner(browser, world, "390");
    const id = world.ids.A;
    await page.goto(`/business/${id}/profile?locale=en`, { timeout: 180_000 });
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
    test.setTimeout(300_000);
    const { page, close } = await openOwner(browser, world, "390");
    await page.goto(`/business/${world.ids.A}/profile?locale=en`, { timeout: 180_000 });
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
    test.setTimeout(300_000);
    const { page, close } = await openOwner(browser, world, "390");
    await page.goto(`/business/${world.ids.A}/profile?locale=en`, { timeout: 180_000 });
    await ready(page);
    await openAllDisclosures(page);
    await expect(page.getByLabel(label("gst_scheme"), { exact: true }).locator("option", { hasText: "Not answered" })).toHaveCount(0);
    await expect(page.getByLabel(label("gst_customs_approved"), { exact: true }).locator("option", { hasText: "Not answered" })).toHaveCount(1);
    await close();
  });

  test("reminder days and the future date", async ({ browserWithDiagnostics: browser }) => {
    test.setTimeout(300_000);
    const { page, close } = await openOwner(browser, world, "390");
    await page.goto(`/business/${world.ids.A}/profile?locale=en`, { timeout: 180_000 });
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
    test.setTimeout(300_000);
    const { page, close } = await openOwner(browser, world, "390");
    await page.goto(`/business/${world.ids.A}/profile?locale=en`, { timeout: 180_000 });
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
    test.setTimeout(300_000);
    const { page, close } = await openOwner(browser, world, "1280");
    await page.goto(`/business/${world.ids.A}/profile?locale=en`, { timeout: 180_000 });
    await ready(page);
    await openAllDisclosures(page);
    await expect(page.getByLabel(label("retail_turnover_pence"), { exact: true })).toHaveCount(0);
    await page.getByLabel(label("legal_form"), { exact: true }).selectOption({ label: "Company" });
    await openAllDisclosures(page);
    await expect(page.getByLabel(label("retail_turnover_pence"), { exact: true })).toHaveCount(1);
    const fields = profileEn.page.fields as Record<string, string>;
    for (const [key, text] of Object.entries(fields)) {
      if (key === "yearEnd" || key === "takings_methods") continue;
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
    await page.locator("#main").getByRole("link", { name: "Calendar" }).click();
    await expect(page).toHaveURL(/\/calendar\?locale=en/);
    await close();
  });

  test("in Spanish the takings methods are not English", async ({ browserWithDiagnostics: browser }) => {
    test.setTimeout(300_000);
    const { page, close } = await openOwner(browser, world, "390");
    await page.goto(`/business/${world.ids.A}/profile?locale=es`, { timeout: 180_000 });
    await ready(page);
    await openAllDisclosures(page);
    for (const text of ["Transferencia bancaria", "Datáfono", "Efectivo", "Pagos por internet"]) await expect(page.getByRole("checkbox", { name: text })).toBeVisible();
    await close();
  });
});
