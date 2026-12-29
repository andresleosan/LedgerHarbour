import type { BrowserContext, BrowserContextOptions, Page, Request } from "@playwright/test";

import { formatDateRange } from "../../../src/ui/format";
import { expect, test } from "../fixtures";
import { buildSyntheticTemplate } from "../../fixtures/workbook/synthetic-template";
import { apiCall, approve, createBusiness, L, NAV_TIMEOUT } from "../helpers/design-seed";
import { signIn } from "../helpers/session";
import { expectToast, runUiGates } from "../helpers/ui-gates";

/**
 * GST page of the UI redesign (plan D section 7): the browser gates at three widths, in Spanish, for the empty
 * business, and the function-preservation list of section 9.4. One seed for the whole file; the tests run in order
 * and the ones that change the books (corrections) come after the ones that read the figures.
 */
test.describe.configure({ mode: "serial" });

const VIEWPORTS = {
  "390": { width: 390, height: 844, mobile: true, userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/126.0.6478.153 Mobile/15E148 Safari/604.1" },
  "412": { width: 412, height: 915, mobile: true, userAgent: "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36" },
  "1280": { width: 1280, height: 800, mobile: false, userAgent: undefined },
} as const;
type Viewport = (typeof VIEWPORTS)[keyof typeof VIEWPORTS];

const firstCompile = { timeout: 90_000 };
const localToday = () => new Date().toLocaleDateString("en-CA");

const ids = { A: "", empty: "" };
const states = { owner: "" };
let viewerState = "";

/**
 * A smaller version of the design seed (same helpers, same business shape): the GST page needs a registered business
 * with books, a statement waiting in the tray and a second, empty business. Uploads, filings and payroll are left out
 * because a cold dev server compiles every route the seed touches.
 */
async function seedGst(browser: import("@playwright/test").Browser, suffix: string) {
  const year = 2026;
  const adminContext = await browser.newContext();
  const admin = await adminContext.newPage();
  await signIn(admin, "platform-admin@example.com");
  const ownerContext = await browser.newContext();
  const owner = await ownerContext.newPage();
  await signIn(owner, `gst-owner-${suffix}@example.com`);
  ids.A = await createBusiness(owner, `Harbour Bakes ${suffix}`);
  ids.empty = await createBusiness(owner, `Quiet Corner Books ${suffix}`);
  await approve(admin, ids.A);
  await approve(admin, ids.empty);
  const base = `/api/businesses/${ids.A}`;
  await owner.goto(`/business/${ids.A}/movements?${L}`, { timeout: NAV_TIMEOUT });
  await apiCall(owner, "template", `${base}/template`, "POST", undefined, { file: { name: "accounts.xlsx", mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", buffer: await buildSyntheticTemplate() } });
  await apiCall(owner, "financial year", `${base}/financial-years`, "POST", { startDate: `${year}-01-01`, endDate: `${year}-12-31` });
  await apiCall(owner, "profile", `${base}/profile`, "PUT", { answers: [
    { key: "legal_form", value: "sole_trader", effectiveFrom: `${year}-01-01` },
    { key: "gst_registered", value: "true", effectiveFrom: `${year}-01-01` },
    { key: "gst_scheme", value: "invoice", effectiveFrom: `${year}-01-01` },
    { key: "gst_frequency", value: "quarterly", effectiveFrom: `${year}-01-01` },
    { key: "employer", value: "true", effectiveFrom: `${year}-01-01` },
  ], identifiers: { gstNumber: "GST 000123", tin: "JY123456C", employerReference: "EMP-4471" } });
  const bank = await apiCall(owner, "bank account", `${base}/money-accounts`, "POST", { name: "Barclays", kind: "bank", sheetName: "Current Account" });
  const headings = (await apiCall(owner, "headings", `${base}/headings`, "GET")).json as Array<{ id: string; displayName: string }> | null;
  const heading = (name: string) => headings?.find((h) => h.displayName === name)?.id;
  const bankId = bank.json?.id as string | undefined;
  if (bankId && headings) {
    const rows: Array<[string, string, string, string]> = [
      ["07-04", "Card takings week 27", "Sales", "1710.25"], ["08-09", "Oven repair", "Premises", "-320.00"],
      ["09-12", "Card takings week 37", "Sales", "1590.00"], ["10-05", "Packaging order", "Stock bought", "-146.80"], ["11-03", "Card takings week 44", "Sales", "1822.10"],
    ];
    for (const [md, narrative, h, amount] of rows) await apiCall(owner, `movement ${narrative}`, `${base}/movements`, "POST", { accountId: bankId, date: `${year}-${md}`, narrative, headingId: heading(h), amount });
    const csv = ["Date,Description,Amount", "02/11/2026,TESCO STORES 4421,-23.45", "03/11/2026,JERSEY ELECTRICITY DD,-118.20", "04/11/2026,CARD SALES SETTLEMENT,640.80"].join("\r\n");
    await apiCall(owner, "statement import", `${base}/statement-imports`, "POST", { accountId: bankId, csv, period: { start: `${year}-11-01`, end: `${year}-11-30`, openingPence: 250000, closingPence: 310000, fileName: "november.csv" } });
  }
  await apiCall(owner, "sales invoice", `${base}/sales/invoices`, "POST", { customerName: "Seaview Hotel Ltd", issueDate: `${year}-09-10`, dueDate: `${year}-10-10`, lines: [{ description: "Wedding cake", quantity: "1", netPence: 85000, gstTreatment: "standard" }] });
  states.owner = JSON.stringify(await ownerContext.storageState());
  await Promise.all([adminContext.close()]);
  return owner;
}

async function open(browser: { newContext(options?: BrowserContextOptions): Promise<BrowserContext> }, state: string, viewport: Viewport): Promise<{ context: BrowserContext; page: Page }> {
  const context = await browser.newContext({
    storageState: JSON.parse(state),
    viewport: { width: viewport.width, height: viewport.height },
    userAgent: viewport.userAgent,
    isMobile: viewport.mobile,
    hasTouch: viewport.mobile,
    deviceScaleFactor: 1,
  });
  // The Next.js dev indicator is a round button that can sit on top of what a test taps.
  await context.addInitScript(() => {
    document.addEventListener("DOMContentLoaded", () => {
      const style = document.createElement("style");
      style.textContent = "nextjs-portal { display: none !important; }";
      document.head.appendChild(style);
    });
  });
  const page = await context.newPage();
  return { context, page };
}

const gstUrl = (businessId: string, query = "") => `/business/${businessId}/gst?locale=en${query}`;
const isReturnsGet = (request: Request) => request.method() === "GET" && /\/gst\/returns(\?|$)/.test(request.url());

/** The period of the same length before this one, by whole calendar months (as the page computes it). */
function previousPeriod(period: { from: string; to: string }): { from: string; to: string } {
  const [fromYear, fromMonth] = period.from.split("-").map(Number);
  const [toYear, toMonth] = period.to.split("-").map(Number);
  const months = toYear * 12 + toMonth - (fromYear * 12 + fromMonth) + 1;
  const start = fromYear * 12 + (fromMonth - 1) - months;
  const end = start + months - 1;
  const iso = (index: number, day: number) => `${String(Math.floor(index / 12)).padStart(4, "0")}-${String((index % 12) + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  return { from: iso(start, 1), to: iso(end, new Date(Date.UTC(Math.floor(end / 12), (end % 12) + 1, 0)).getUTCDate()) };
}

interface ReturnsJson { period: { from: string; to: string }; registered: boolean; checks: { blockers: Array<{ key: string }>; canApprove: boolean } }

/** Opens the page and returns the first GET /gst/returns answer, so a test can compare the screen with the API. */
async function openGst(page: Page, businessId: string, query = ""): Promise<ReturnsJson> {
  const [response] = await Promise.all([
    page.waitForResponse((candidate) => candidate.request().method() === "GET" && /\/gst\/returns(\?|$)/.test(candidate.url()), firstCompile),
    page.goto(gstUrl(businessId, query), { timeout: 90_000 }),
  ]);
  expect(response.status()).toBe(200);
  return response.json() as Promise<ReturnsJson>;
}

async function expectNoOverflow(page: Page, width: number) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth), `horizontal overflow at ${width}px`).toBeLessThanOrEqual(width);
}

/** The corrections are a closed row of the page, and the form to add one is closed inside it. */
async function openCorrections(page: Page) {
  await page.locator("#gst-corrections > details > summary").click();
  await expect(page.locator("#gst-corrections > details")).toHaveAttribute("open", "");
}
async function openCorrectionForm(page: Page) {
  await openCorrections(page);
  await page.locator("#gst-corrections details details > summary").click();
  // The finished returns are offered by name; the dates are for any other period.
  await page.locator("#gst-corrections form select").first().selectOption("other");
}
/** On a phone the boxes are a closed row under the figure they add up to. */
async function openBoxes(page: Page) {
  const boxes = page.locator("#gst-boxes > details");
  if (await boxes.getAttribute("open") === null) await boxes.locator("summary").first().click();
  await expect(boxes).toHaveAttribute("open", "");
  await expect(boxes.getByRole("row").filter({ hasText: /^8\. |Box 6 less box 7|Casilla 6 menos/ }).first()).toBeVisible();
}

test.beforeAll(async ({ browser }) => {
  // The first sign-in compiles the login route on a cold dev server and can take longer than the 15 s of signIn.
  const warm = await browser.newPage();
  await warm.goto("/login", { timeout: 90_000 });
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try { await signIn(warm, `gst-warm-${attempt}@example.com`); break; } catch (error) { if (attempt === 2) throw error; }
  }
  await warm.close();
  const seeded = await seedGst(browser, `gst${Date.now().toString(36).slice(-5)}`);
  // A viewer of the seeded business, who accepts the invitation.
  const owner = { page: seeded, context: seeded.context() };
  const email = `gst-viewer-${Date.now().toString(36)}@example.com`;
  const invite = await apiCall(owner.page, "viewer invitation", `/api/businesses/${ids.A}/invitations`, "POST", { email, role: "viewer" });
  const link = new URL(invite.json.link);
  const viewerContext = await browser.newContext();
  const viewerPage = await viewerContext.newPage();
  await signIn(viewerPage, email);
  await viewerPage.goto(`${link.pathname}${link.search}`);
  await viewerPage.getByRole("button", { name: "Accept" }).click();
  // Accepting opens the business.
  await expect(viewerPage).toHaveURL(new RegExp(`/business/${ids.A}\\?`), { timeout: 90_000 });
  await expect(viewerPage.locator("#main h1")).toBeAttached({ timeout: 90_000 });
  viewerState = JSON.stringify(await viewerContext.storageState());
  await Promise.all([owner.context.close(), viewerContext.close()]);
});

for (const [name, viewport] of Object.entries(VIEWPORTS)) {
  test(`gates: the GST page of a registered business and of the empty business at ${name}`, async ({ browserWithDiagnostics: browser }) => {
    const { context, page } = await open(browser, states.owner, viewport);
    await openGst(page, ids.A);
    await expect(page.getByRole("heading", { name: "The eight boxes" })).toBeVisible(firstCompile);
    await expect(page.locator("main")).toHaveCount(1);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("GST return");
    expect(await page.title()).toMatch(/^GST return/);

    await openBoxes(page);
    if (name === "412") {
      await expectNoOverflow(page, viewport.width);
    } else {
      await runUiGates(page, viewport.width, { wholePage: true });
      // The validation errors are part of the page too: submit the empty correction form and look again.
      await openCorrectionForm(page);
      await page.getByRole("button", { name: "Add correction" }).click();
      await expect(page.getByText("Choose the start of the period.")).toBeVisible();
      await runUiGates(page, viewport.width, { wholePage: true });
    }

    if (name !== "412") {
      await openGst(page, ids.empty);
      await expect(page.getByText("Not registered for GST in this period")).toBeVisible(firstCompile);
      await runUiGates(page, viewport.width, { wholePage: true });
      await page.getByText("Show what the books hold for this period").click();
      await expect(page.getByRole("heading", { name: "The eight boxes" })).toBeVisible();
      await openBoxes(page);
      await runUiGates(page, viewport.width, { wholePage: true });
    } else {
      await openGst(page, ids.empty);
      await expect(page.getByText("Not registered for GST in this period")).toBeVisible(firstCompile);
      await expectNoOverflow(page, viewport.width);
    }
    await context.close();
  });
}

test("Spanish at 390: no overflow, html lang and the h1", async ({ browserWithDiagnostics: browser }) => {
  const { context, page } = await open(browser, states.owner, VIEWPORTS["390"]);
  await page.goto(`/business/${ids.A}/gst?locale=es`, { timeout: 90_000 });
  await expect(page.getByRole("heading", { name: "Las ocho casillas" })).toBeVisible(firstCompile);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Declaración de GST");
  expect(await page.title()).toMatch(/^Declaración de GST/);
  await openBoxes(page);
  await runUiGates(page, 390, { locale: "es", wholePage: true });
  await openCorrectionForm(page);
  await page.getByRole("button", { name: "Añadir corrección" }).click();
  await expect(page.getByText("Elige el inicio del periodo.")).toBeVisible();
  await runUiGates(page, 390, { locale: "es", wholePage: true });
  await context.close();
});

test("figures: eleven amounts that explain themselves, one state, derived boxes, one blocker sentence, the period in the address", async ({ browserWithDiagnostics: browser, diagnostics }) => {
  const { context, page } = await open(browser, states.owner, VIEWPORTS["390"]);
  const requests: string[] = [];
  page.on("request", (request) => { if (isReturnsGet(request)) requests.push(request.url()); });
  const current = await openGst(page, ids.A);
  await expect(page.getByRole("heading", { name: "The eight boxes" })).toBeVisible(firstCompile);

  // The settlement, its two halves (boxes 6 and 7) and the eight boxes are links to how they were worked out, each at least 44 px high.
  await openBoxes(page);
  const links = page.locator('a[href*="/explain/gst."]');
  await expect(links).toHaveCount(11);
  const hrefs = await links.evaluateAll((anchors) => anchors.map((anchor) => decodeURIComponent((anchor as HTMLAnchorElement).getAttribute("href") ?? "")));
  for (const key of ["gst.settlement", ...[1, 2, 3, 4, 5, 6, 7, 8].map((box) => `gst.box.${box}`)]) expect(hrefs.some((href) => href.includes(`/explain/${key}`)), key).toBe(true);
  for (const box of await links.all()) expect((await box.boundingBox())!.height).toBeGreaterThanOrEqual(43.5);

  // One state for the period. The seed's categories are not linked, so the money with no category is not settled where the
  // lines are: they are two things, each with its own page.
  const blockers = current.checks.blockers;
  const left = new Set(blockers.map((blocker) => blocker.key)).size;
  const ended = current.period.to < localToday();
  const card = page.locator('section[aria-labelledby="gst-period-title"]');
  // "Ready" is only for a period that is over and has nothing left; until then the figure is "so far".
  await expect(card.locator(".lh-badge").filter({ hasText: "Ready" })).toHaveCount(ended && left === 0 ? 1 : 0);
  if (!ended || left > 0) await expect(card.getByText(/^So far /).first()).toBeVisible();
  if (ended && left > 0) await expect(card.getByText(left === 1 ? "It can change: 1 thing left." : `It can change: ${left} things left.`)).toBeVisible();
  await expect(card.getByRole("listitem")).toHaveCount(left);
  // The state comes before the boxes.
  expect((await card.boundingBox())!.y).toBeLessThan((await page.getByRole("heading", { name: "The eight boxes" }).boundingBox())!.y);

  // Boxes 3 and 8 are worked out from other boxes: they say so and do not claim "0 entries".
  const box3 = page.getByRole("row").filter({ hasText: "Box 1 less box 2" });
  const box8 = page.getByRole("row").filter({ hasText: "Box 6 less box 7" });
  await expect(box3).toHaveCount(1);
  await expect(box8).toHaveCount(1);
  await expect(box3).not.toContainText("0 entries");
  await expect(box8).not.toContainText("0 entries");

  // Lines with no category are one row that says how many and goes to them, not also the sentence of the check.
  const uncoded = blockers.some((blocker) => blocker.key === "uncoded_lines");
  const tray = blockers.some((blocker) => blocker.key === "tray_not_empty");
  await expect(page.getByText("Some money in this period has no category yet.", { exact: true })).toHaveCount(0);
  expect(uncoded).toBe(true);
  await expect(card.getByRole("link", { name: /^\d+ categories from your accountant's workbook are not linked, so some money is missing here$/ })).toHaveAttribute("href", /\/settings\/chart\?/);
  if (blockers.some((blocker) => blocker.key === "bank_not_reconciled")) await expect(card.getByRole("link", { name: "A bank account does not match its statement yet." })).toHaveAttribute("href", /\/bank\?/);
  // The seed leaves three statement lines in this quarter.
  expect(tray).toBe(true);
  await expect(card.getByRole("link", { name: /^\d+ bank lines? needs? a category$/ })).toHaveAttribute("href", /\/movements\/review\?/);

  // The period that has not ended: the next period is off and says why.
  await expect(page.getByRole("button", { name: "Next period" })).toBeDisabled();
  await expect(page.getByRole("button", { name: "Next period" })).toHaveAccessibleDescription("The next period has not ended yet.");

  // Deep link: the period in the address is the period on screen and in the request.
  const earlier = previousPeriod(current.period);
  requests.length = 0;
  await page.goto(gstUrl(ids.A, `&from=${earlier.from}&to=${earlier.to}`), { timeout: 90_000 });
  await expect(page.locator("#gst-period-title")).toHaveText(formatDateRange(earlier.from, earlier.to, "en"), firstCompile);
  expect(requests.some((url) => url.includes(`from=${earlier.from}`) && url.includes(`to=${earlier.to}`))).toBe(true);
  await expect(page.getByRole("button", { name: "Next period" })).toBeEnabled();

  // Previous period moves the address; a reload keeps the period.
  const before = previousPeriod(earlier);
  await page.getByRole("button", { name: "Previous period" }).click();
  await expect(page).toHaveURL(new RegExp(`from=${before.from}&to=${before.to}|to=${before.to}&from=${before.from}`));
  await expect(page.locator("#gst-period-title")).toHaveText(formatDateRange(before.from, before.to, "en"));
  // The arrows are off while it loads: the keyboard is back on the one that was pressed.
  await expect(page.getByRole("button", { name: "Previous period" })).toBeFocused();
  await page.reload();
  await expect(page.locator("#gst-period-title")).toHaveText(formatDateRange(before.from, before.to, "en"), firstCompile);
  expect(new URL(page.url()).searchParams.get("locale")).toBe("en");

  // Into a period with no rates in the app the arrows go away, and out of it they come back: the keyboard is never left nowhere.
  diagnostics.allowConsoleError(/422/, 1);
  await page.goto(gstUrl(ids.A, "&from=2026-01-01&to=2026-03-31"), { timeout: 90_000 });
  await page.getByRole("button", { name: "Previous period" }).click(firstCompile);
  await expect(page.getByText("The app does not have the GST rates for these dates")).toBeVisible();
  await expect(page.getByRole("button", { name: "Next period" })).toBeFocused();
  await page.getByRole("button", { name: "Next period" }).click();
  await expect(page.getByRole("button", { name: "Previous period" })).toBeFocused();

  // The links to other pages leave the period behind: checked on the current period opened by its dates, where the seed leaves lines to fix.
  await page.goto(gstUrl(ids.A, `&from=${current.period.from}&to=${current.period.to}`), { timeout: 90_000 });
  const outward = page.locator('section[aria-labelledby="gst-period-title"] li a[href]');
  await expect(outward.first()).toBeVisible(firstCompile);
  for (const href of await outward.evaluateAll((links) => links.map((link) => link.getAttribute("href") ?? ""))) expect(href).not.toMatch(/from=|to=/);
  await context.close();
});

test("corrections: the sign comes from the choice, the key is renewed after a save, the end date must be over, a waiting one is marked after a confirmation", async ({ browserWithDiagnostics: browser }) => {
  const { context, page } = await open(browser, states.owner, VIEWPORTS["390"]);
  const current = await openGst(page, ids.A);
  const earlier = previousPeriod(current.period);
  await openCorrectionForm(page);
  await expect(page.getByRole("heading", { name: "Add a correction" })).toBeVisible(firstCompile);

  const posts: Array<Record<string, unknown>> = [];
  page.on("request", (request) => { if (request.method() === "POST" && request.url().endsWith("/gst/corrections")) posts.push(request.postDataJSON() as Record<string, unknown>); });
  const fillPeriod = async (to = earlier.to) => {
    // After a save the form is back on the latest finished return.
    await page.getByLabel("Which return was wrong?").selectOption("other");
    await page.getByLabel("Period start").fill(earlier.from);
    await page.getByLabel("Period end").fill(to);
  };

  // The amount box is a decimal keypad box at 16 px; a pasted minus becomes the "less" option.
  const amount = page.getByLabel("GST difference");
  await expect(amount).toHaveAttribute("inputmode", "decimal");
  expect(await amount.evaluate((element) => getComputedStyle(element).fontSize)).toBe("16px");
  await amount.fill("-12.50");
  await expect(amount).toHaveValue("12.50");
  await expect(page.getByLabel("I owed less GST")).toBeChecked();
  await amount.fill("");
  await page.getByLabel("I owed more GST").check();

  // An end date of today is not a period that is over: the end field says so and nothing is sent.
  await fillPeriod(localToday());
  await page.getByLabel("What was wrong").fill("Sale entered twice");
  await amount.fill("250");
  await page.getByRole("button", { name: "Add correction" }).click();
  await expect(page.getByText("That period is not over yet.")).toBeVisible();
  await expect(page.getByLabel("Period end")).toHaveAttribute("aria-invalid", "true");
  expect(posts).toHaveLength(0);

  // Less GST: 250.00 with "I owed less GST" is sent as -25000, in box 6, with today's date and a key.
  await fillPeriod();
  await page.getByLabel("I owed less GST").check();
  await page.getByRole("button", { name: "Add correction" }).click();
  await expectToast(page, /Saved\./);
  // On a phone the toast sits over this button and waits while the pointer rests on it: close it, as a person would.
  await page.getByRole("button", { name: "Dismiss" }).click();
  expect(posts).toHaveLength(1);
  expect(posts[0]).toMatchObject({ gstEffectPence: -25000, box: 6, date: localToday(), originalFrom: earlier.from, originalTo: earlier.to });
  expect(typeof posts[0].clientKey).toBe("string");
  // The form starts over, with the sign back on its default.
  await expect(page.getByLabel("What was wrong")).toHaveValue("");
  await expect(page.getByLabel("I owed more GST")).toBeChecked();

  // More GST: 12.50 is sent as 1250, with another key.
  await fillPeriod();
  await page.getByLabel("What was wrong").fill("Delivery not charged");
  await amount.fill("12.50");
  await page.getByRole("button", { name: "Add correction" }).click();
  await expect.poll(() => posts.length).toBe(2);
  expect(posts[1]).toMatchObject({ gstEffectPence: 1250, box: 6 });
  expect(posts[1].clientKey).not.toBe(posts[0].clientKey);
  await expect(page.getByText("Delivery not charged")).toBeVisible();

  // A correction above the small-error limit waits for the owner to report it to Revenue Jersey.
  const waiting = await page.evaluate(async ({ url, body }) => {
    const response = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    return response.json() as Promise<{ id: string; route: string }>;
  }, {
    url: `/api/businesses/${ids.A}/gst/corrections`,
    body: { clientKey: crypto.randomUUID(), originalFrom: earlier.from, originalTo: earlier.to, description: "Large unreported sale", gstEffectPence: 5_000_000, box: 6, date: localToday() },
  });
  expect(waiting.route).toBe("revenue_jersey");
  await page.reload();
  await openCorrections(page);
  await expect(page.getByText("Large unreported sale")).toBeVisible(firstCompile);
  const patches: Array<Record<string, unknown>> = [];
  page.on("request", (request) => { if (request.method() === "PATCH" && /\/gst\/corrections\//.test(request.url())) patches.push(request.postDataJSON() as Record<string, unknown>); });
  await page.getByRole("button", { name: "Mark as reported" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText("Record this correction as reported to Revenue Jersey today");
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  expect(patches).toHaveLength(0);
  await page.getByRole("button", { name: "Mark as reported" }).click();
  await dialog.getByRole("button", { name: "Mark as reported" }).click();
  await expect.poll(() => patches.length).toBe(1);
  expect(patches[0]).toEqual({ reportedOn: localToday() });
  await expectToast(page, "Recorded as reported.");
  await expect(page.getByText(/Reported to Revenue Jersey on/)).toBeVisible();
  await context.close();
});

test("a filed return that changed says so, and one tap carries the difference", async ({ browserWithDiagnostics: browser }) => {
  const { context, page } = await open(browser, states.owner, VIEWPORTS["390"]);
  const period = { from: "2026-07-01", to: "2026-09-30" };
  // What the server says of a filed return is checked in tests/acceptance/books-guards; here, what the page does with it.
  await page.route(/\/gst\/returns(\?|$)/, async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, json: {
      ...await response.json(), filedChange: { period, corrections: [{ box: 6, gstEffectPence: 10_000 }, { box: 7, gstEffectPence: -1_000 }], gstEffectPence: 9_000 },
      withoutGst: [{ entryId: "entry-1", date: "2026-08-21", side: "sale", name: "Invoice 1 Harbour Cafe" }],
    } });
  });
  const sent: Array<Record<string, unknown>> = [];
  page.on("request", (request) => { if (request.method() === "POST" && request.url().endsWith("/gst/corrections")) sent.push(request.postDataJSON()); });
  await openGst(page, ids.A, `&from=${period.from}&to=${period.to}`);
  await expect(page.getByText("Your books have £90.00 more GST than you filed.")).toBeVisible(firstCompile);
  await expect(page.getByText("Entries with no GST (1)")).toBeVisible();
  await expectNoOverflow(page, 390);
  await page.getByRole("button", { name: "Carry to the current return" }).click();
  await expect.poll(() => sent.length).toBe(2);
  expect(sent).toMatchObject([
    { originalFrom: period.from, originalTo: period.to, box: 6, gstEffectPence: 10_000, counterAccount: "gst_control" },
    { box: 7, gstEffectPence: -1_000, counterAccount: "gst_control" },
  ]);
  await expect(page.getByRole("button", { name: "Carry to the current return" })).toBeEnabled();
  await context.close();
});

test("a refused write does not hide the page", async ({ browserWithDiagnostics: browser, diagnostics }) => {
  diagnostics.allowConsoleError(/Failed to load resource/, 1);
  const { context, page } = await open(browser, states.owner, VIEWPORTS["1280"]);
  const current = await openGst(page, ids.A);
  const earlier = previousPeriod(current.period);
  await openCorrectionForm(page);
  await expect(page.getByRole("heading", { name: "Add a correction" })).toBeVisible(firstCompile);
  await page.route("**/gst/corrections", (route) => route.request().method() === "POST"
    ? route.fulfill({ status: 403, contentType: "application/json", body: JSON.stringify({ error: { code: "INSUFFICIENT_CAPABILITY", message: "no" } }) })
    : route.continue());
  await page.getByLabel("Period start").fill(earlier.from);
  await page.getByLabel("Period end").fill(earlier.to);
  await page.getByLabel("What was wrong").fill("Refused for a role change");
  await page.getByLabel("GST difference").fill("5");
  await page.getByRole("button", { name: "Add correction" }).click();
  await expect(page.getByText("You can look at this, but not change it.")).toBeVisible();
  await expect(page.getByRole("heading", { name: "The eight boxes" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Add a correction" })).toHaveCount(0);
  await context.close();
});

test("a viewer sees the figures, the read-only notice and no way to write", async ({ browserWithDiagnostics: browser }) => {
  const { context, page } = await open(browser, viewerState, VIEWPORTS["390"]);
  const writes: string[] = [];
  page.on("request", (request) => { if (request.method() !== "GET") writes.push(`${request.method()} ${request.url()}`); });
  await openGst(page, ids.A);
  await expect(page.getByText("You can look at this, but not change it.")).toBeVisible();
  await expect(page.getByRole("heading", { name: "The eight boxes" })).toBeVisible(firstCompile);
  await expect(page.getByRole("heading", { name: "Corrections to earlier returns" })).toBeVisible();
  await openCorrections(page);
  await expect(page.getByText("Large unreported sale")).toBeVisible();
  await expect(page.getByRole("button", { name: "Add correction" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Mark as reported" })).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Add a correction" })).toHaveCount(0);
  await runUiGates(page, 390, { wholePage: true });
  expect(writes).toEqual([]);
  await context.close();
});
