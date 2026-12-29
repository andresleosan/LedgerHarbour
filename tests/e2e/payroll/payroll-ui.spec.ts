import type { BrowserContext, BrowserContextOptions, Page, Request } from "@playwright/test";

import { expect, test } from "../fixtures";
import { apiCall, seed, type Actor, type Ids } from "../helpers/design-seed";
import { signIn } from "../helpers/session";
import { stepTo } from "../helpers/form-steps";
import { expectToast, runUiGates } from "../helpers/ui-gates";
import { ceiling, upTo } from "../helpers/ceilings";

/**
 * Staff pay page of the UI redesign (plan D section 6): the browser gates at three widths, in Spanish, for the empty
 * business, and the function-preservation list of section 9.5 including the P0 path (a person added without numbers,
 * the warning before the employer return, the numbers added later). One seed for the whole file; the tests run in order
 * and the ones that add pay runs come after the ones that read the seeded runs.
 */
test.describe.configure({ mode: "serial" });

const VIEWPORTS = {
  "390": { width: 390, height: 844, mobile: true, userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/126.0.6478.153 Mobile/15E148 Safari/604.1" },
  "412": { width: 412, height: 915, mobile: true, userAgent: "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36" },
  "1280": { width: 1280, height: 800, mobile: false, userAgent: undefined },
} as const;
type Viewport = (typeof VIEWPORTS)[keyof typeof VIEWPORTS];

const firstCompile = { timeout: 90_000 };
const CLIENT_KEY = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

let ids: Ids;
const states: Record<Actor, string> = { anon: "", owner: "", fresh: "", invitee: "", admin: "" };
let administratorState = "";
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
  return { context, page: await context.newPage() };
}

const payrollUrl = (businessId: string, locale = "en") => `/business/${businessId}/payroll?locale=${locale}`;

/** Opens the page and waits until the sections are there (the first request of a run waits for the compile). */
async function openPayroll(page: Page, businessId: string, locale: "en" | "es" = "en") {
  await page.goto(payrollUrl(businessId, locale), { timeout: 90_000 });
  await expect(page.getByRole("heading", { level: 2, name: locale === "en" ? "Employees" : "Empleados" })).toBeVisible(firstCompile);
}

const card = (page: Page, titleId: "runs-title" | "employees-title" | "return-title") => page.locator(`section[aria-labelledby="${titleId}"]`);
const addForm = (page: Page) => page.getByRole("form", { name: "Add an employee" });
const runForm = (page: Page) => page.getByRole("form", { name: "New pay run" });
/** The new run is a closed row while another one waits to go into the books. */
async function openRunForm(page: Page) {
  if (!(await runForm(page).isVisible())) await card(page, "runs-title").locator("summary", { hasText: "New pay run" }).click();
  await expect(runForm(page)).toBeVisible();
}
async function openReturn(page: Page) {
  await card(page, "return-title").locator("summary").first().click();
  await expect(card(page, "return-title").getByLabel("Month", { exact: true })).toBeVisible();
}
const editForm = (page: Page, name: string) => page.getByRole("form", { name: `Edit ${name}` });
/** A run that is in the list, by its month: a line that opens. */
const runRow = (page: Page, month: string) => card(page, "runs-title").locator('li[id^="run-"]').filter({ hasText: month });
const openRun = async (page: Page, month: string) => {
  const line = runRow(page, month).first().locator(".lh-row-title").first();
  if (await line.getAttribute("aria-expanded") === "false") await line.click();
};
const employeeRow = (page: Page, name: string) => card(page, "employees-title").locator("li").filter({ hasText: name });

async function expectNoOverflow(page: Page, width: number) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth), `horizontal overflow at ${width}px`).toBeLessThanOrEqual(width);
}

const isPayrollCall = (method: string, tail: RegExp) => (request: Request) => request.method() === method && tail.test(new URL(request.url()).pathname);

function recordCalls(page: Page): Array<{ method: string; path: string; body: Record<string, unknown> | null }> {
  const calls: Array<{ method: string; path: string; body: Record<string, unknown> | null }> = [];
  page.on("request", (request) => {
    const path = new URL(request.url()).pathname;
    // Calls to the server's API only: the page's own script and style files have "payroll" in their paths too.
    if (!path.startsWith("/api/") || !path.includes("/payroll/")) return;
    let body: Record<string, unknown> | null = null;
    try { body = request.postDataJSON() as Record<string, unknown> | null; } catch { body = null; }
    calls.push({ method: request.method(), path, body });
  });
  return calls;
}

/** A viewer or an accountant is invited; an administrator asks to join and the owner approves (the invitation form does not offer that role). */
async function addMember(browser: { newContext(options?: BrowserContextOptions): Promise<BrowserContext> }, ownerPage: Page, role: "administrator" | "viewer"): Promise<string> {
  const email = `payroll-${role}-${Date.now().toString(36)}@example.com`;
  const context = await browser.newContext();
  const page = await context.newPage();
  await signIn(page, email);
  if (role === "administrator") {
    const request = await apiCall(page, "join request", `/api/businesses/${ids.A}/join-requests`, "POST", { requestedRole: "administrator" });
    expect(request.ok).toBe(true);
    const approved = await apiCall(ownerPage, "approve join request", `/api/businesses/${ids.A}/join-requests`, "PATCH", { joinRequestId: request.json.id, decision: "approved" });
    expect(approved.ok).toBe(true);
  } else {
    const invite = await apiCall(ownerPage, "viewer invitation", `/api/businesses/${ids.A}/invitations`, "POST", { email, role });
    const link = new URL(invite.json.link);
    await page.goto(`${link.pathname}${link.search}`);
    await page.getByRole("button", { name: "Accept" }).click();
    // Accepting opens the business.
    await expect(page).toHaveURL(new RegExp(`/business/${ids.A}\\?`), { timeout: 90_000 });
    await expect(page.locator("#main h1")).toBeAttached({ timeout: 90_000 });
  }
  const state = JSON.stringify(await context.storageState());
  await context.close();
  return state;
}

/** The first requests of a run wait for the dev server to compile the sign-in and the onboarding routes: retry until they answer. */
async function warmUp(browser: { newContext(options?: BrowserContextOptions): Promise<BrowserContext> }) {
  const context = await browser.newContext();
  const page = await context.newPage();
  for (let attempt = 0; attempt < 8; attempt += 1) {
    try { await signIn(page, `payroll-warm-${Date.now().toString(36)}@example.com`); break; } catch { /* compiling */ }
  }
  await page.goto("/onboarding/create-business", { timeout: 90_000 });
  await context.close();
}

test.beforeAll(async ({ browser }) => {
  test.setTimeout(upTo(ceiling.s300, ceiling.s150));
  await warmUp(browser);
  ids = await seed(browser, states, `pay${Date.now().toString(36).slice(-5)}`);
  const owner = await open(browser, states.owner, VIEWPORTS["1280"]);
  await owner.page.goto(`/business/${ids.A}/payroll?locale=en`, { timeout: 90_000 });
  administratorState = await addMember(browser, owner.page, "administrator");
  viewerState = await addMember(browser, owner.page, "viewer");
  await owner.context.close();
});

for (const [name, viewport] of Object.entries(VIEWPORTS)) {
  test(`gates: staff pay of the seeded and the empty business at ${name}`, async ({ browserWithDiagnostics: browser }) => {
    const { context, page } = await open(browser, states.owner, viewport);
    await openPayroll(page, ids.A);
    await expect(page.locator("main")).toHaveCount(1);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Staff pay");
    // The run list shows months as words, never as "2026-11".
    expect(await card(page, "runs-title").innerText()).not.toMatch(/\d{4}-\d{2}(?!-)/);
    // Nothing on the page moves money: no button starts with Pay.
    await expect(page.getByRole("button", { name: /^(Pay|Pagar)/ })).toHaveCount(0);

    if (name === "412") {
      await expectNoOverflow(page, viewport.width);
    } else {
      await runUiGates(page, viewport.width, { wholePage: true });
      // The disclosures and the in-place edit form are part of the page too.
      await page.locator("summary", { hasText: "Add an employee" }).click();
      await expect(addForm(page)).toBeVisible();
      await runUiGates(page, viewport.width, { wholePage: true });
      await page.getByRole("button", { name: "Edit Alex Example" }).click();
      await expect(editForm(page, "Alex Example")).toBeVisible();
      await runUiGates(page, viewport.width, { wholePage: true });
      await openRunForm(page);
      await openReturn(page);
      await page.locator("summary", { hasText: "Already run payroll somewhere else?" }).click();
      await runUiGates(page, viewport.width, { wholePage: true });
    }

    // The business with nobody on the payroll: the form to add the first person, and nothing about runs yet.
    await openPayroll(page, ids.empty);
    await expect(page.getByText("Add each person you pay.")).toBeVisible(firstCompile);
    await expect(addForm(page)).toBeVisible();
    await expect(card(page, "runs-title")).toHaveCount(0);
    if (name === "412") await expectNoOverflow(page, viewport.width);
    else await runUiGates(page, viewport.width, { wholePage: true });
    await context.close();
  });
}

test("Spanish at 390: no overflow, html lang and the h1", async ({ browserWithDiagnostics: browser }) => {
  const { context, page } = await open(browser, states.owner, VIEWPORTS["390"]);
  await openPayroll(page, ids.A, "es");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Nóminas");
  expect(await page.title()).toMatch(/^Nóminas/);
  await runUiGates(page, 390, { locale: "es", wholePage: true });
  await page.locator("summary", { hasText: "Añadir un empleado" }).click();
  await runUiGates(page, 390, { locale: "es", wholePage: true });
  await expect(page.getByRole("button", { name: /^(Pay|Pagar)/ })).toHaveCount(0);
  await context.close();
});

test("pay runs: five explain links, adding to the books with its way back, a different id for each calculation, payslips", async ({ browserWithDiagnostics: browser }) => {
  const { context, page } = await open(browser, states.owner, VIEWPORTS["390"]);
  const calls = recordCalls(page);
  await openPayroll(page, ids.A);

  // The newest run (November, not yet in the books) is shown in full with its five figures and five links.
  const figures = card(page, "runs-title").locator("dl").first();
  const links = figures.locator('a[href*="/explain/payroll."]');
  await expect(links).toHaveCount(5);
  const hrefs = await links.evaluateAll((anchors) => anchors.map((anchor) => decodeURIComponent((anchor as HTMLAnchorElement).getAttribute("href") ?? "")));
  for (const key of ["gross", "tax", "contributions", "employer", "net"]) expect(hrefs.some((href) => href.includes(`/explain/payroll.${key}`)), key).toBe(true);
  for (const link of await links.all()) expect((await link.boundingBox())!.height).toBeGreaterThanOrEqual(43.5);
  // Every run in the list has its five links once it is open.
  const closed = card(page, "runs-title").locator('li[id^="run-"] > .lh-row-head > button[aria-expanded="false"]');
  while (await closed.count() > 0) await closed.first().click();
  const runCount = (await apiCall(page, "runs", `/api/businesses/${ids.A}/payroll/runs`, "GET")).json.runs.length as number;
  await expect(page.locator('a[href*="/explain/payroll."]')).toHaveCount(5 * runCount);

  // Who pays, said on the page: not the app.
  await expect(page.getByText("You make the payments yourself.")).toBeVisible();

  // The payslip of a calculated run opens in a new tab.
  const payslip = page.getByRole("link", { name: /Payslip \(PDF\): Alex Example/ }).first();
  await expect(payslip).toHaveAttribute("target", "_blank");
  await expect(payslip).toHaveAttribute("href", /\/payslips\//);

  // Two calculations send two different ids. May and April are older than the seeded months: they stay below the newest run.
  const bodies: Array<Record<string, unknown>> = [];
  await openRunForm(page);
  // The month after the newest run and everybody on the payroll are already filled in.
  await expect(runForm(page).getByLabel("Month", { exact: true })).toHaveValue("2026-12");
  await expect(runForm(page).getByLabel("Include: Alex Example")).toBeChecked();
  for (const month of ["2026-05", "2026-04"]) {
    await runForm(page).getByLabel("Month", { exact: true }).fill(month);
    await runForm(page).getByLabel("Pay date").fill(`${month}-28`);
    const [request] = await Promise.all([
      page.waitForRequest(isPayrollCall("POST", /\/payroll\/runs$/)),
      runForm(page).getByRole("button", { name: "Calculate" }).click(),
    ]);
    bodies.push(request.postDataJSON() as Record<string, unknown>);
    await expectToast(page, "Pay run worked out. Check it, then add it to your books.");
    await expect(page.locator(".lh-toast").last()).not.toContainText(/in your books/i);
  }
  expect(bodies[0].payRunId).toMatch(CLIENT_KEY);
  expect(bodies[1].payRunId).toMatch(CLIENT_KEY);
  expect(bodies[0].payRunId).not.toBe(bodies[1].payRunId);
  expect(bodies[0]).toMatchObject({ period: "2026-05", runDate: "2026-05-28", lines: [{ employeeId: expect.any(String) }] });

  // Adding to the books asks nothing first, because it can be taken back: "Undo" asks, and Escape leaves the run where it is.
  const may = runRow(page, "May 2026");
  await openRun(page, "May 2026");
  await Promise.all([
    page.waitForRequest(isPayrollCall("POST", /\/runs\/[^/]+\/post$/)),
    may.getByRole("button", { name: "Add to my books" }).click(),
  ]);
  await expectToast(page, "The May 2026 pay run was added to your books.");
  await expect(may.getByRole("button", { name: /^May 2026 In your books/ })).toBeVisible();
  const undo = page.locator(".lh-toast").getByRole("button", { name: "Undo" });
  await undo.click();
  const undoing = page.getByRole("dialog");
  await expect(undoing.getByRole("heading", { name: "Cancel the May 2026 pay run?" })).toBeVisible();
  await expect(undoing).toContainText("It comes out of your books and stays in the list as cancelled.");
  await page.keyboard.press("Escape");
  await expect(undoing).toBeHidden();
  expect(calls.filter((call) => call.path.endsWith("/void"))).toEqual([]);
  await may.getByRole("button", { name: "Cancel this run" }).click();
  await undoing.getByRole("button", { name: "Cancel this run" }).click();
  await expectToast(page, "The May 2026 pay run is cancelled and out of your books.");
  await expect(may.getByText("Cancelled")).toBeVisible();
  const kept = (await apiCall(page, "runs", `/api/businesses/${ids.A}/payroll/runs`, "GET")).json.runs as Array<{ period: string; status: string }>;
  expect(kept.filter((run) => run.period === "2026-05").map((run) => run.status)).toEqual(["void"]);
  calls.length = 0;

  // Cancelling a run goes through a dialog too; keeping it sends nothing, cancelling sends the void request.
  const april = runRow(page, "April 2026");
  await openRun(page, "April 2026");
  await april.getByRole("button", { name: "Cancel this run" }).click();
  await expect(page.getByRole("dialog").getByRole("heading", { name: "Cancel the April 2026 pay run?" })).toBeVisible();
  await page.getByRole("dialog").getByRole("button", { name: "Keep it" }).click();
  expect(calls.filter((call) => call.path.endsWith("/void"))).toEqual([]);
  await april.getByRole("button", { name: "Cancel this run" }).click();
  const [voided] = await Promise.all([
    page.waitForRequest(isPayrollCall("POST", /\/runs\/[^/]+\/void$/)),
    page.getByRole("dialog").getByRole("button", { name: "Cancel this run" }).click(),
  ]);
  expect(voided.postDataJSON()).toEqual({});
  await expectToast(page, "The April 2026 pay run is cancelled.");
  await expect(april.getByText("Cancelled")).toBeVisible();
  await context.close();
});

test("calculate with nobody ticked says so, puts the cursor on the first person and sends nothing", async ({ browserWithDiagnostics: browser }) => {
  const { context, page } = await open(browser, states.owner, VIEWPORTS["390"]);
  const calls = recordCalls(page);
  await openPayroll(page, ids.A);
  await openRunForm(page);
  await runForm(page).getByLabel("Include: Alex Example").uncheck();
  await runForm(page).getByRole("button", { name: "Calculate" }).click();
  await expect(page.getByText("Tick at least one person.")).toBeVisible();
  await expect(runForm(page).getByLabel("Include: Alex Example")).toBeFocused();
  expect(calls.filter((call) => call.method === "POST")).toEqual([]);
  await context.close();
});

test("import: its own month and pay date, and the body is exactly period, runDate and csv", async ({ browserWithDiagnostics: browser }) => {
  const { context, page } = await open(browser, states.owner, VIEWPORTS["390"]);
  await openPayroll(page, ids.A);
  await page.locator("summary", { hasText: "Already run payroll somewhere else?" }).click();
  const form = page.getByRole("form", { name: "Already run payroll somewhere else?" });
  await form.getByRole("button", { name: "Add the summary" }).click();
  await expect(form.getByText("Paste the monthly summary first.")).toBeVisible();
  await form.getByLabel("Month", { exact: true }).fill("2026-03");
  await form.getByLabel("Pay date").fill("2026-03-28");
  const csv = "employee,gross,itis,primary,secondary,net\nAlex Example,3000.00,660.00,180.00,150.00,2160.00\n";
  await form.getByLabel("Monthly summary (CSV)").fill(csv);
  const [request] = await Promise.all([
    page.waitForRequest(isPayrollCall("POST", /\/payroll\/imports$/)),
    form.getByRole("button", { name: "Add the summary" }).click(),
  ]);
  const body = request.postDataJSON() as Record<string, unknown>;
  expect(Object.keys(body).sort()).toEqual(["csv", "period", "runDate"]);
  expect(body).toMatchObject({ period: "2026-03", runDate: "2026-03-28", csv });
  await expectToast(page, "The summary was added to your books.");
  const march = runRow(page, "March 2026");
  await openRun(page, "March 2026");
  await expect(march.getByText("Imported", { exact: true })).toBeVisible();
  // The same month corrected: it asks once, and a tap puts it in the place of the first.
  await form.getByLabel("Monthly summary (CSV)").fill(csv.replace("3000.00", "3100.00").replace("2160.00", "2260.00"));
  await form.getByRole("button", { name: "Add the summary" }).click();
  await expect(form.getByText("It pays someone in this summary: £2,160.00 on 28 Mar 2026. Does this summary correct it?")).toBeVisible();
  await form.getByRole("button", { name: "Yes, replace it" }).click();
  await expectToast(page, "The summary was added to your books.");
  await expect(march).toContainText("£2,260.00");
  await expect(march).not.toContainText("£2,160.00");
  await context.close();
});

test("a failing save shows the sentence in the form, not in the page header", async ({ browserWithDiagnostics: browser, diagnostics }) => {
  diagnostics.allowConsoleError(/Failed to load resource/, 1);
  const { context, page } = await open(browser, states.owner, VIEWPORTS["390"]);
  await openPayroll(page, ids.A);
  await page.route(/\/payroll\/employees$/, async (route) => {
    if (route.request().method() !== "POST") { await route.continue(); return; }
    await route.fulfill({ status: 409, contentType: "application/json", body: JSON.stringify({ error: { code: "PERIOD_LOCKED", message: "That period is locked." } }) });
  });
  await page.locator("summary", { hasText: "Add an employee" }).click();
  const form = addForm(page);
  await form.getByLabel("Full name").fill("Lock Example");
  await (await stepTo(form, form.getByLabel("Monthly salary"))).fill("1000");
  await (await stepTo(form, form.getByRole("button", { name: "Save employee" }))).click();
  await expect(form.getByRole("alert").filter({ hasText: "That month is closed." })).toBeVisible();
  await expect(page.locator(".lh-page-header")).not.toContainText("That month is closed.");
  await page.unroute(/\/payroll\/employees$/);
  await context.close();
});

test("edit: a change of name sends no number and keeps them; the owner can show the full numbers, an administrator cannot", async ({ browserWithDiagnostics: browser }) => {
  const { context, page } = await open(browser, states.owner, VIEWPORTS["390"]);
  const calls = recordCalls(page);
  await openPayroll(page, ids.A);

  await page.getByRole("button", { name: "Edit Alex Example" }).click();
  let form = editForm(page, "Alex Example");
  await expect(form.getByLabel("Full name")).toBeFocused();
  // Opening the form sends nothing to the identifiers route: every call there is written to the activity list.
  expect(calls.filter((call) => call.path.endsWith("/identifiers"))).toEqual([]);
  await expect(form.getByText("On file: ******56C")).toBeVisible();
  await form.getByRole("button", { name: "Show the full numbers" }).click();
  await expect(form.getByText("On file: JY123456C")).toBeVisible();
  await expect(form.getByText("On file: SS7654321")).toBeVisible();
  expect(calls.filter((call) => call.method === "POST" && call.path.endsWith("/identifiers"))).toHaveLength(1);
  await expect(form.getByRole("button", { name: "Show the full numbers" })).toHaveCount(0);
  // Cancel closes the form and puts the cursor back on the Edit button of that row.
  await form.getByRole("button", { name: "Cancel" }).click();
  await expect(page.getByRole("button", { name: "Edit Alex Example" })).toBeFocused();

  // An edit that changes only the name.
  await page.getByRole("button", { name: "Edit Alex Example" }).click();
  form = editForm(page, "Alex Example");
  await form.getByLabel("Full name").fill("Alex Exemplar");
  const [patch] = await Promise.all([
    page.waitForRequest(isPayrollCall("PATCH", /\/payroll\/employees\/[^/]+$/)),
    form.getByRole("button", { name: "Save changes" }).click(),
  ]);
  const body = patch.postDataJSON() as Record<string, unknown>;
  expect("tin" in body).toBe(false);
  expect("socialSecurityNumber" in body).toBe(false);
  expect("clientKey" in body).toBe(false);
  expect(body).toMatchObject({ fullName: "Alex Exemplar", payBasis: "salary", monthlySalary: "2400.00", isActive: true, employmentType: "employed" });
  await expectToast(page, "Alex Exemplar saved.");
  await expect(employeeRow(page, "Alex Exemplar")).toBeVisible();
  await expect(employeeRow(page, "Alex Exemplar").getByText("Numbers missing", { exact: true })).toHaveCount(0);
  // And back, so the later tests find the seeded name.
  await page.getByRole("button", { name: "Edit Alex Exemplar" }).click();
  await editForm(page, "Alex Exemplar").getByLabel("Full name").fill("Alex Example");
  await editForm(page, "Alex Exemplar").getByRole("button", { name: "Save changes" }).click();
  await expect(employeeRow(page, "Alex Example")).toBeVisible();
  await context.close();

  // An administrator can edit the person but never sees the button for the full numbers.
  const admin = await open(browser, administratorState, VIEWPORTS["390"]);
  await openPayroll(admin.page, ids.A);
  await admin.page.getByRole("button", { name: "Edit Alex Example" }).click();
  await expect(editForm(admin.page, "Alex Example").getByLabel("Full name")).toBeFocused();
  await expect(editForm(admin.page, "Alex Example").getByRole("button", { name: "Show the full numbers" })).toHaveCount(0);
  // The return is masked for the administrator and the note says so; the owner never sees that note.
  await openReturn(admin.page);
  const adminReturn = card(admin.page, "return-title");
  await adminReturn.getByLabel("Month", { exact: true }).fill("2026-10");
  await adminReturn.getByRole("button", { name: "Show the rows" }).click();
  await expect(adminReturn.getByText("Numbers are hidden for your role.")).toBeVisible();
  await expect(adminReturn.locator("dl").first()).not.toContainText("JY123456C");
  await admin.context.close();

  const owner = await open(browser, states.owner, VIEWPORTS["390"]);
  await openPayroll(owner.page, ids.A);
  await openReturn(owner.page);
  const ownerReturn = card(owner.page, "return-title");
  await ownerReturn.getByLabel("Month", { exact: true }).fill("2026-10");
  await ownerReturn.getByRole("button", { name: "Show the rows" }).click();
  await expect(ownerReturn.locator("dl").first()).toContainText("JY123456C");
  await expect(ownerReturn.getByText("Numbers are hidden for your role.")).toHaveCount(0);
  await owner.context.close();
});

test("a viewer is told at once that staff pay is not for them, and the page asks the server for nothing", async ({ browserWithDiagnostics: browser }) => {
  const { context, page } = await open(browser, viewerState, VIEWPORTS["390"]);
  const calls = recordCalls(page);
  await page.goto(payrollUrl(ids.A), { timeout: 90_000 });
  await expect(page.getByText("You do not have access to staff pay. Ask the business owner.")).toBeVisible(firstCompile);
  await expect(page.getByRole("heading", { level: 2, name: "Pay runs" })).toHaveCount(0);
  expect(calls).toEqual([]);
  await context.close();
});

test("server safety net: when the page's list is out of date, the 409 names the people from employeeIds", async ({ browserWithDiagnostics: browser, diagnostics }) => {
  diagnostics.allowConsoleError(/Failed to load resource/, 1);
  const { context, page } = await open(browser, states.owner, VIEWPORTS["390"]);
  await openPayroll(page, ids.A);
  // Nora has no numbers and is paid by a posted run of June.
  const base = `/api/businesses/${ids.A}/payroll`;
  const nora = await apiCall(page, "nora", `${base}/employees`, "POST", { fullName: "Nora Net", payBasis: "salary", monthlySalary: "1000.00" });
  const run = await apiCall(page, "nora run", `${base}/runs`, "POST", { period: "2026-06", runDate: "2026-06-28", lines: [{ employeeId: nora.json.id }] });
  await apiCall(page, "post nora run", `${base}/runs/${run.json.id}/post`, "POST", {});

  // The page's own list says everyone is complete.
  await page.route(/\/payroll\/employees$/, async (route) => {
    if (route.request().method() !== "GET") { await route.continue(); return; }
    const response = await route.fetch();
    const json = await response.json() as { employees: Array<Record<string, unknown>> };
    await route.fulfill({ status: response.status(), contentType: "application/json", body: JSON.stringify({ employees: json.employees.map((employee) => ({ ...employee, identifiersComplete: true, tin: employee.tin ?? "******000", socialSecurityNumber: employee.socialSecurityNumber ?? "******000" })) }) });
  });
  await openPayroll(page, ids.A);
  await openReturn(page);
  const section = card(page, "return-title");
  await section.getByLabel("Month", { exact: true }).fill("2026-06");
  const show = section.getByRole("button", { name: "Show the rows" });
  await expect(show).toBeEnabled();
  await show.click();
  await expect(section.getByRole("status").filter({ hasText: "Nora Net" })).toBeVisible();
  await expect(section.getByRole("status")).toContainText("Add these numbers before you prepare the June 2026 return");
  await page.unroute(/\/payroll\/employees$/);
  await context.close();
});

for (const name of ["390", "1280"] as const) {
  test(`P0: a person added without numbers blocks the return until the numbers are added, at ${name}`, async ({ browserWithDiagnostics: browser }) => {
    const viewport = VIEWPORTS[name];
    const person = name === "390" ? "Sam Sample" : "Sasha Sample";
    const tin = name === "390" ? "JY555111C" : "JY666222C";
    const ssn = name === "390" ? "SS9988776" : "SS1122334";
    const { context, page } = await open(browser, states.owner, viewport);
    const calls = recordCalls(page);
    await openPayroll(page, ids.A);

    // 1. Add the person with a name and a salary only: no number keys in the body, and the row says so.
    await page.locator("summary", { hasText: "Add an employee" }).click();
    await addForm(page).getByLabel("Full name").fill(person);
    await (await stepTo(addForm(page), addForm(page).getByLabel("Monthly salary"))).fill("3000");
    await stepTo(addForm(page), addForm(page).getByRole("button", { name: "Save employee" }));
    const [add] = await Promise.all([
      page.waitForRequest(isPayrollCall("POST", /\/payroll\/employees$/)),
      addForm(page).getByRole("button", { name: "Save employee" }).click(),
    ]);
    const addBody = add.postDataJSON() as Record<string, unknown>;
    expect(addBody.clientKey).toMatch(CLIENT_KEY);
    expect("tin" in addBody).toBe(false);
    expect("socialSecurityNumber" in addBody).toBe(false);
    await expectToast(page, "The tax and social security numbers are still missing.");
    await expect(employeeRow(page, person).getByText("Numbers missing", { exact: true })).toBeVisible();

    // 2. Include them, work the run out for December and add it to the books.
    await openRunForm(page);
    await runForm(page).getByLabel("Month", { exact: true }).fill("2026-12");
    await runForm(page).getByLabel("Pay date").fill("2026-12-28");
    // The form says the numbers are missing, and offers the shortcut.
    await expect(runForm(page).getByRole("button", { name: `Add the numbers ${person}` })).toBeVisible();
    // Everybody comes ticked: leave only this person.
    for (const box of await runForm(page).getByRole("checkbox").all()) await box.uncheck();
    await runForm(page).getByLabel(`Include: ${person}`).check();
    await runForm(page).getByRole("button", { name: "Calculate" }).click();
    await expectToast(page, "Pay run worked out. Check it, then add it to your books.");
    const runsCard = card(page, "runs-title");
    await expect(runsCard.getByRole("heading", { level: 2, name: "December 2026" }).first()).toBeVisible();
    await runsCard.getByRole("button", { name: "Add to my books" }).click();
    await expectToast(page, "The December 2026 pay run was added to your books.");
    // A toast never repeats a status badge's words.
    await expect(page.locator(".lh-toast").last()).not.toContainText(/in your books/i);
    const posted = runsCard.getByRole("button", { name: /^December 2026 In your books/ });
    await expect(posted.first()).toBeVisible();
    // The run stays open with what is left for the owner to do.
    await expect(runsCard.getByRole("heading", { name: "What you do now" }).first()).toBeVisible();

    // 3. The return for that month names the person and cannot be shown yet.
    await openReturn(page);
    const returnCard = card(page, "return-title");
    await returnCard.getByLabel("Month", { exact: true }).fill("2026-12");
    const warning = returnCard.getByRole("status").filter({ hasText: person });
    await expect(warning).toContainText("Add these numbers before you prepare the December 2026 return");
    await expect(warning).toContainText(`${person}: tax identification number and social security number missing`);
    const show = returnCard.getByRole("button", { name: "Show the rows" });
    await expect(show).toBeDisabled();
    await expect(show).toHaveAttribute("aria-describedby", "return-blocked");

    // 4. Add the numbers: the form opens with the cursor in the TIN field.
    await warning.getByRole("button", { name: `Add the numbers ${person}` }).click();
    const form = editForm(page, person);
    await expect(form.getByLabel("Tax identification number (TIN)")).toBeFocused();
    await form.getByLabel("Tax identification number (TIN)").fill(tin);
    await form.getByLabel("Social security number").fill(ssn);
    const [patch] = await Promise.all([
      page.waitForRequest(isPayrollCall("PATCH", /\/payroll\/employees\/[^/]+$/)),
      form.getByRole("button", { name: "Save changes" }).click(),
    ]);
    const patchBody = patch.postDataJSON() as Record<string, unknown>;
    expect(patchBody).toMatchObject({ fullName: person, payBasis: "salary", monthlySalary: "3000.00", tin, socialSecurityNumber: ssn, isActive: true });
    expect("clientKey" in patchBody).toBe(false);
    await expectToast(page, `${person} saved.`);

    // 5. The row no longer says that numbers are missing, the warning is gone and the rows can be shown, with the person in them.
    await expect(employeeRow(page, person)).toBeVisible();
    await expect(employeeRow(page, person).getByText("Numbers missing", { exact: true })).toHaveCount(0);
    await expect(returnCard.getByRole("status").filter({ hasText: person })).toHaveCount(0);
    await expect(show).toBeEnabled();
    await show.click();
    const rows = returnCard.locator("dl").filter({ hasText: person });
    await expect(rows).toHaveCount(1);
    await expect(rows.locator("dt", { hasText: /^Name$/ })).toBeVisible();
    await expect(rows.locator("dd", { hasText: person })).toBeVisible();
    // The two numbers appear in the return rows (the owner sees them in full) and nowhere else on the page.
    await expect(page.getByText(tin)).toHaveCount(1);
    await expect(rows.getByText(tin)).toHaveCount(1);
    await expect(page.getByText(ssn)).toHaveCount(1);
    await expect(returnCard.getByText("Numbers are hidden for your role.")).toHaveCount(0);

    expect(calls.filter((call) => call.path.endsWith("/identifiers"))).toEqual([]);
    await runUiGates(page, viewport.width, { wholePage: true });
    await context.close();
  });
}
