import type { BrowserContext, BrowserContextOptions, Page, Request } from "@playwright/test";

import { formatDateRange } from "../../../src/ui/format";
import { expect, test } from "../fixtures";
import { apiCall, seed, type Actor, type Ids } from "../helpers/design-seed";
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

const firstCompile = { timeout: 120_000 };
const localToday = () => new Date().toLocaleDateString("en-CA");

let ids: Ids;
const states: Record<Actor, string> = { anon: "", owner: "", fresh: "", invitee: "", admin: "" };
let viewerState = "";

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
    page.goto(gstUrl(businessId, query), { timeout: 180_000 }),
  ]);
  expect(response.status()).toBe(200);
  return response.json() as Promise<ReturnsJson>;
}

async function expectNoOverflow(page: Page, width: number) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth), `horizontal overflow at ${width}px`).toBeLessThanOrEqual(width);
}

test.beforeAll(async ({ browser }) => {
  test.setTimeout(900_000);
  // The first sign-in compiles the login route on a cold dev server and can take longer than the 15 s of signIn.
  const warm = await browser.newPage();
  await warm.goto("/login", { timeout: 180_000 });
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try { await signIn(warm, `gst-warm-${attempt}@example.com`); break; } catch (error) { if (attempt === 2) throw error; }
  }
  await warm.close();
  ids = await seed(browser, states, `gst${Date.now().toString(36).slice(-5)}`);
  // A viewer of the seeded business, who accepts the invitation.
  const owner = await open(browser, states.owner, VIEWPORTS["1280"]);
  await owner.page.goto(`/business/${ids.A}/gst?locale=en`, { timeout: 180_000 });
  const email = `gst-viewer-${Date.now().toString(36)}@example.com`;
  const invite = await apiCall(owner.page, "viewer invitation", `/api/businesses/${ids.A}/invitations`, "POST", { email, role: "viewer" });
  const link = new URL(invite.json.link);
  const viewerContext = await browser.newContext();
  const viewerPage = await viewerContext.newPage();
  await signIn(viewerPage, email);
  await viewerPage.goto(`${link.pathname}${link.search}`);
  await viewerPage.getByRole("button", { name: "Accept" }).click();
  await expect(viewerPage.getByRole("status").filter({ hasText: "You now have access." })).toBeVisible({ timeout: 120_000 });
  viewerState = JSON.stringify(await viewerContext.storageState());
  await Promise.all([owner.context.close(), viewerContext.close()]);
});

for (const [name, viewport] of Object.entries(VIEWPORTS)) {
  test(`gates: the GST page of a registered business and of the empty business at ${name}`, async ({ browserWithDiagnostics: browser }) => {
    test.setTimeout(600_000);
    const { context, page } = await open(browser, states.owner, viewport);
    await openGst(page, ids.A);
    await expect(page.getByRole("heading", { name: "The eight boxes" })).toBeVisible(firstCompile);
    await expect(page.locator("main")).toHaveCount(1);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("GST return");
    expect(await page.title()).toMatch(/^GST return/);

    if (name === "412") {
      await expectNoOverflow(page, viewport.width);
    } else {
      await runUiGates(page, viewport.width, { wholePage: true });
      // The validation errors are part of the page too: submit the empty correction form and look again.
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
  test.setTimeout(600_000);
  const { context, page } = await open(browser, states.owner, VIEWPORTS["390"]);
  await page.goto(`/business/${ids.A}/gst?locale=es`, { timeout: 180_000 });
  await expect(page.getByRole("heading", { name: "Las ocho casillas" })).toBeVisible(firstCompile);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Declaración de GST");
  expect(await page.title()).toMatch(/^Declaración de GST/);
  await runUiGates(page, 390, { locale: "es", wholePage: true });
  await page.getByRole("button", { name: "Añadir corrección" }).click();
  await expect(page.getByText("Elige el inicio del periodo.")).toBeVisible();
  await runUiGates(page, 390, { locale: "es", wholePage: true });
  await context.close();
});

test("figures: nine explain links, the decision before the boxes, derived boxes, one blocker sentence, the period in the address", async ({ browserWithDiagnostics: browser }) => {
  test.setTimeout(600_000);
  const { context, page } = await open(browser, states.owner, VIEWPORTS["390"]);
  const requests: string[] = [];
  page.on("request", (request) => { if (isReturnsGet(request)) requests.push(request.url()); });
  const current = await openGst(page, ids.A);
  await expect(page.getByRole("heading", { name: "The eight boxes" })).toBeVisible(firstCompile);

  // Nine explain links: the settlement and boxes 1 to 8, each at least 44 px high.
  const links = page.locator('a[href*="/explain/gst."]');
  await expect(links).toHaveCount(9);
  const hrefs = await links.evaluateAll((anchors) => anchors.map((anchor) => decodeURIComponent((anchor as HTMLAnchorElement).getAttribute("href") ?? "")));
  for (const key of ["gst.settlement", ...[1, 2, 3, 4, 5, 6, 7, 8].map((box) => `gst.box.${box}`)]) expect(hrefs.some((href) => href.includes(`/explain/${key}`)), key).toBe(true);
  for (const box of await links.all()) expect((await box.boundingBox())!.height).toBeGreaterThanOrEqual(43.5);

  // "Can you go ahead?" comes before "The eight boxes", and the period card says how many things to fix.
  const order = await page.evaluate(() => {
    const review = document.getElementById("gst-review-title")!;
    const boxes = document.getElementById("gst-boxes-title")!;
    return Boolean(review.compareDocumentPosition(boxes) & Node.DOCUMENT_POSITION_FOLLOWING);
  });
  expect(order).toBe(true);
  const blockers = current.checks.blockers;
  const badge = blockers.length === 0 ? "Ready to review" : blockers.length === 1 ? "Not ready: 1 thing to fix" : `Not ready: ${blockers.length} things to fix`;
  await expect(page.locator(".lh-badge").filter({ hasText: badge })).toBeVisible();

  // Boxes 3 and 8 are worked out from other boxes: they say so and do not claim "0 entries".
  const box3 = page.getByRole("row").filter({ hasText: "Box 1 less box 2" });
  const box8 = page.getByRole("row").filter({ hasText: "Box 6 less box 7" });
  await expect(box3).toHaveCount(1);
  await expect(box8).toHaveCount(1);
  await expect(box3).not.toContainText("0 entries");
  await expect(box8).not.toContainText("0 entries");

  // The sentence of the uncategorised-lines blocker is shown once (the label), not again as its detail.
  const uncoded = blockers.some((blocker) => blocker.key === "uncoded_lines");
  await expect(page.getByText("Some money in this period has no category yet.", { exact: true })).toHaveCount(uncoded ? 1 : 0);
  if (blockers.some((blocker) => blocker.key === "bank_not_reconciled")) await expect(page.getByRole("link", { name: "Open Bank and cash" })).toBeVisible();
  if (uncoded) await expect(page.getByRole("link", { name: "Open the import tray" }).first()).toBeVisible();

  // The period that has not ended: the next period is off and says why.
  await expect(page.getByRole("button", { name: "Next period" })).toBeDisabled();
  await expect(page.getByText("The next period has not ended yet.")).toBeVisible();

  // Deep link: the period in the address is the period on screen and in the request.
  const earlier = previousPeriod(current.period);
  requests.length = 0;
  await page.goto(gstUrl(ids.A, `&from=${earlier.from}&to=${earlier.to}`), { timeout: 180_000 });
  await expect(page.getByText(formatDateRange(earlier.from, earlier.to, "en"))).toBeVisible(firstCompile);
  expect(requests.some((url) => url.includes(`from=${earlier.from}`) && url.includes(`to=${earlier.to}`))).toBe(true);
  await expect(page.getByRole("button", { name: "Next period" })).toBeEnabled();

  // Previous period moves the address; a reload keeps the period.
  const before = previousPeriod(earlier);
  await page.getByRole("button", { name: "Previous period" }).click();
  await expect(page).toHaveURL(new RegExp(`from=${before.from}&to=${before.to}|to=${before.to}&from=${before.from}`));
  await expect(page.getByText(formatDateRange(before.from, before.to, "en"))).toBeVisible();
  await page.reload();
  await expect(page.getByText(formatDateRange(before.from, before.to, "en"))).toBeVisible(firstCompile);
  expect(new URL(page.url()).searchParams.get("locale")).toBe("en");

  // The links to other pages leave the period behind.
  const href = await page.getByRole("link", { name: /Open (the import tray|Bank and cash)/ }).first().getAttribute("href");
  if (href) expect(href).not.toMatch(/from=|to=/);
  await context.close();
});

test("corrections: the sign comes from the choice, the key is renewed after a save, the end date must be over, a waiting one is marked after a confirmation", async ({ browserWithDiagnostics: browser }) => {
  test.setTimeout(600_000);
  const { context, page } = await open(browser, states.owner, VIEWPORTS["390"]);
  const current = await openGst(page, ids.A);
  const earlier = previousPeriod(current.period);
  await expect(page.getByRole("heading", { name: "Add a correction" })).toBeVisible(firstCompile);

  const posts: Array<Record<string, unknown>> = [];
  page.on("request", (request) => { if (request.method() === "POST" && request.url().endsWith("/gst/corrections")) posts.push(request.postDataJSON() as Record<string, unknown>); });
  const fillPeriod = async (to = earlier.to) => {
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

test("a refused write does not hide the page", async ({ browserWithDiagnostics: browser, diagnostics }) => {
  test.setTimeout(600_000);
  diagnostics.allowConsoleError(/Failed to load resource/, 1);
  const { context, page } = await open(browser, states.owner, VIEWPORTS["1280"]);
  const current = await openGst(page, ids.A);
  const earlier = previousPeriod(current.period);
  await expect(page.getByRole("heading", { name: "Add a correction" })).toBeVisible(firstCompile);
  await page.route("**/gst/corrections", (route) => route.request().method() === "POST"
    ? route.fulfill({ status: 403, contentType: "application/json", body: JSON.stringify({ error: { code: "INSUFFICIENT_CAPABILITY", message: "no" } }) })
    : route.continue());
  await page.getByLabel("Period start").fill(earlier.from);
  await page.getByLabel("Period end").fill(earlier.to);
  await page.getByLabel("What was wrong").fill("Refused for a role change");
  await page.getByLabel("GST difference").fill("5");
  await page.getByRole("button", { name: "Add correction" }).click();
  await expect(page.getByText("You can look at the GST figures, but you cannot add corrections.")).toBeVisible();
  await expect(page.getByRole("heading", { name: "The eight boxes" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Add a correction" })).toHaveCount(0);
  await context.close();
});

test("a viewer sees the figures, the read-only notice and no way to write", async ({ browserWithDiagnostics: browser }) => {
  test.setTimeout(600_000);
  const { context, page } = await open(browser, viewerState, VIEWPORTS["390"]);
  const writes: string[] = [];
  page.on("request", (request) => { if (request.method() !== "GET") writes.push(`${request.method()} ${request.url()}`); });
  await openGst(page, ids.A);
  await expect(page.getByText("You can look at the GST figures, but you cannot add corrections.")).toBeVisible();
  await expect(page.getByRole("heading", { name: "The eight boxes" })).toBeVisible(firstCompile);
  await expect(page.getByRole("heading", { name: "Corrections to earlier returns" })).toBeVisible();
  await expect(page.getByText("Large unreported sale")).toBeVisible();
  await expect(page.getByRole("button", { name: "Add correction" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Mark as reported" })).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Add a correction" })).toHaveCount(0);
  await runUiGates(page, 390, { wholePage: true });
  expect(writes).toEqual([]);
  await context.close();
});
