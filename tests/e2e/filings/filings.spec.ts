import type { Page } from "@playwright/test";

import { expect, test } from "../fixtures";
import { browserApiRequest } from "../helpers/browser-api";
import { createApprovedBusiness } from "../helpers/business";
import { signIn } from "../helpers/session";
import { runUiGates } from "../helpers/ui-gates";

test.describe.configure({ mode: "serial" });


async function expectNoHorizontalOverflow(page: Page) {
  for (const viewport of [{ width: 390, height: 844 }, { width: 1280, height: 800 }]) {
    await page.setViewportSize(viewport);
    const fits = await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);
    expect(fits, `no horizontal overflow at ${viewport.width}px`).toBe(true);
  }
}

/** "Later", "Done" and the other periods of a repeated return are closed: open what holds this row, then hand back the row. */
async function showRow(page: Page, testId: string, name: RegExp) {
  await expect(page.getByTestId(testId)).toHaveCount(1, { timeout: 90_000 });
  const closed = page.locator("details.lh-disclosure:not([open])", { has: page.getByTestId(testId) });
  while (await closed.count() > 0) await closed.first().locator("summary").first().click();
  const row = page.getByTestId(testId);
  await expect(row).toBeVisible();
  await expect(row).toContainText(name);
  return row;
}

/** The sections used once a year are closed rows at the end of the page. */
async function openSection(page: Page, id: "inputs" | "distributions") {
  await page.locator(`#${id} > details > summary`).click({ timeout: 90_000 });
  await expect(page.locator(`#${id} > details`)).toHaveAttribute("open", "");
}

test("prepares a sheet, keeps it from being approved while it is not ready, and records distributions with the voucher notice, in English and Spanish", async ({ browserWithDiagnostics: browser, diagnostics }) => {
  const year = new Date().getFullYear();
  const suffix = Date.now().toString(36);
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const owner = await context.newPage();
  await signIn(owner, `filings-owner-${suffix}@example.com`);
  const businessId = await createApprovedBusiness(browser, owner, `E2E Filings Harbour ${suffix}`);
  const base = `/api/businesses/${businessId}`;

  await owner.goto(`/business/${businessId}/invoices?locale=en`);
  const created = await browserApiRequest(owner, `${base}/financial-years`, { method: "POST", data: { startDate: `${year}-01-01`, endDate: `${year}-12-31` } });
  expect(created.status, created.body).toBeLessThan(300);

  await owner.goto(`/business/${businessId}/filings?locale=en`);
  await expect(owner.getByRole("heading", { name: "Returns and payments", level: 1 })).toBeVisible();
  await expect(owner.getByText("You file it yourself")).toBeVisible();
  await openSection(owner, "inputs");
  const forms = owner.locator("#inputs").getByRole("list", { name: "What the sheets ask you for" }).getByRole("listitem");
  await expect(forms.filter({ hasText: "Trading details" })).toBeVisible();
  // A sole trader has no shareholders to pay, and is not asked for a company's details.
  await expect(owner.getByTestId("voucher-notice")).toHaveCount(0);
  await expect(forms.filter({ hasText: /shareholder|director|compan/i })).toHaveCount(0);
  const row = await showRow(owner, `filing-row-self_employment-${year}`, /Personal tax return/);
  // The year is not over: the whole line opens how the sheet is going, and there is no badge.
  const prepare = row.getByRole("button", { name: /See it so far/ });
  await expect(prepare).toBeVisible();
  await expect(row.locator(".lh-badge")).toHaveCount(0);
  // The action is never pushed off the right edge of a phone.
  const prepareBox = await prepare.boundingBox();
  expect((prepareBox?.x ?? 999) + (prepareBox?.width ?? 999)).toBeLessThanOrEqual(390);
  await expect(owner.locator("main")).not.toContainText(/\b\d{4}-(Q\d|\d{2})\b/);
  const wide = await owner.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    past: [...document.querySelectorAll("*")].filter((el) => el.getBoundingClientRect().right > 390.5).slice(0, 12).map((el) => `${el.tagName.toLowerCase()}.${String((el as HTMLElement).className).slice(0, 40)} ${getComputedStyle(el).position} ${Math.round(el.getBoundingClientRect().right)}`),
  }));
  // Soft, so one run shows every problem: the gates report the same horizontal overflow as a number.
  expect.soft(wide, "elements past the right edge at 390").toEqual({ scrollWidth: 390, past: [] });
  await runUiGates(owner, 390).catch((problem: Error) => expect.soft(problem.message.slice(0, 600), "ui gates at 390").toBe(""));
  await expectNoHorizontalOverflow(owner);

  // Prepare the sheet: its 30 boxes appear in form order, and it cannot be approved until the missing details are in.
  await prepare.click();
  const pack = owner.getByTestId("filing-pack");
  await expect(pack.getByRole("heading", { level: 2 })).toHaveText(`Personal tax return, ${year}`);
  // The sheet takes the place of the list, the address remembers it, and its heading is in view with focus.
  await expect(owner).toHaveURL(/[?&]pack=/);
  await expect(pack.getByRole("heading", { level: 2 })).toBeInViewport();
  await expect(pack.getByRole("heading", { level: 2 })).toBeFocused();
  const packId = new URL(owner.url()).searchParams.get("pack") as string;
  await expect(pack).toContainText("Box 1: Business income");
  await expect(pack).toContainText("Box 30: Taxable profits");
  await pack.locator("summary").filter({ hasText: /^More$/ }).click();
  await expect(pack.getByRole("link", { name: "Download the sheet (PDF)" })).toBeVisible();
  await expect(pack.getByRole("link", { name: "Download the sheet (PDF)" })).toHaveAttribute("href", /format=pdf/);
  await expect(pack.getByRole("link", { name: "Download the figures (CSV)" })).toHaveAttribute("href", /format=csv/);
  await expect(pack.getByRole("link", { name: "Open the official page" })).toBeVisible();
  // While something is missing the button leads to it, and nothing is asked or sent.
  const approvals: string[] = [];
  owner.on("request", (request) => { if (request.url().endsWith("/approve")) approvals.push(request.url()); });
  await pack.getByRole("button", { name: "The figures are right" }).click();
  await expect(pack.getByText("Put these right first").first()).toBeInViewport();
  await expect(pack.getByRole("list", { name: "Put these right first" }).getByRole("listitem").first()).toBeVisible();
  await expect(owner.getByRole("dialog")).toHaveCount(0);
  expect(approvals).toEqual([]);
  // The server refuses it too; the browser logs that refusal, which is the point of the step.
  diagnostics.allowConsoleError(/status of 409/);
  const refused = await browserApiRequest(owner, `${base}/filings/packs/${packId}/approve`, { method: "POST", data: {} });
  expect(refused.status, refused.body).toBe(409);
  await expectNoHorizontalOverflow(owner);
  await owner.setViewportSize({ width: 390, height: 844 });

  // Back on the list, the sheet is there to open again.
  await owner.getByRole("button", { name: "All returns" }).click();
  await expect(owner).not.toHaveURL(/[?&]pack=/);
  const reopened = await showRow(owner, `filing-row-self_employment-${year}`, /Personal tax return/);
  await expect(reopened).toContainText("To check");
  await reopened.getByRole("button").first().click();
  await expect(pack.getByRole("heading", { level: 2 })).toHaveText(`Personal tax return, ${year}`);

  // A sheet that is ready is approved after a question, and then asks to be told that it was sent and that it was paid.
  const month = new Date().toISOString().slice(0, 7);
  const employer = await browserApiRequest(owner, `${base}/profile`, { method: "PUT", data: { answers: [{ key: "employer", value: "true", effectiveFrom: `${month}-01` }] } });
  expect(employer.status, employer.body).toBe(200);
  const made = await browserApiRequest(owner, `${base}/filings/packs`, { method: "POST", data: { kind: "employer_return", periodKey: month } });
  expect(made.status, made.body).toBeLessThan(300);
  const employerPack = (JSON.parse(made.body) as { pack: { id: string } }).pack.id;
  await owner.goto(`/business/${businessId}/filings?locale=en&pack=${employerPack}`);
  await pack.getByRole("button", { name: "The figures are right" }).click();
  const dialog = owner.getByRole("dialog");
  await expect(dialog).toContainText(/Approve version 1 of Employer return/);
  await dialog.getByRole("button", { name: "Not yet" }).click();
  await expect(dialog).toBeHidden();
  await pack.getByRole("button", { name: "The figures are right" }).click();
  await dialog.getByRole("button", { name: "Approve and freeze", exact: true }).click();
  await pack.getByRole("button", { name: /^I've sent it/ }).click();
  const today = new Date().toLocaleDateString("en-CA");
  await pack.getByLabel("Sent on").fill(today);
  const [filed] = await Promise.all([
    owner.waitForResponse((response) => response.request().method() === "POST" && response.url().endsWith(`/filings/packs/${employerPack}/filed`)),
    pack.getByRole("button", { name: "Save", exact: true }).click(),
  ]);
  expect(filed.status()).toBeLessThan(300);
  expect(filed.request().postDataJSON()).toMatchObject({ filedOn: today });
  await pack.getByRole("button", { name: /^I've paid it/ }).click();
  await pack.getByLabel("Paid on").fill(today);
  const [paid] = await Promise.all([
    owner.waitForResponse((response) => response.request().method() === "POST" && response.url().endsWith(`/filings/packs/${employerPack}/paid`)),
    pack.getByRole("button", { name: "Save", exact: true }).click(),
  ]);
  expect(paid.status()).toBeLessThan(300);
  await expect(pack.getByText("All done.")).toBeVisible();

  // It becomes a company: now there are distributions to record.
  const company = await browserApiRequest(owner, `${base}/profile`, { method: "PUT", data: { answers: [{ key: "legal_form", value: "company", effectiveFrom: new Date().toISOString().slice(0, 10) }] } });
  expect(company.status, company.body).toBe(200);
  await owner.goto(`/business/${businessId}/filings?locale=en`);

  await openSection(owner, "distributions");
  // Distributions: the voucher notice is on the screen, a record is listed once however many times it is sent.
  await expect(owner.getByTestId("voucher-notice")).toContainText("A voucher is required for each distribution");
  await owner.locator("#distributions summary").filter({ hasText: "Record a distribution" }).click();
  await owner.locator("#distributions").getByLabel("Date", { exact: true }).fill(`${year}-03-31`);
  await owner.getByLabel("Shareholder", { exact: true }).fill("Sam Example");
  await owner.locator("#distributions").getByLabel("Amount", { exact: true }).fill("1500.00");
  await owner.locator("#distributions").getByRole("button", { name: "Save", exact: true }).click();
  await expect(owner.getByRole("cell", { name: "Sam Example" })).toHaveCount(1);
  await expect(owner.getByText("£1,500.00").first()).toBeVisible();

  // The same sheet in Spanish.
  await owner.goto(`/business/${businessId}/filings?locale=es`);
  await expect(owner.getByRole("heading", { name: "Declaraciones y pagos", level: 1 })).toBeVisible();
  await openSection(owner, "distributions");
  await expect(owner.getByTestId("voucher-notice")).toContainText("Hace falta un comprobante");
  await expectNoHorizontalOverflow(owner);

  // At desktop width the same page shows the list; the archive for the accountant has its own page.
  await owner.setViewportSize({ width: 1280, height: 800 });
  await owner.goto(`/business/${businessId}/year?locale=en`);
  await expect(owner.getByRole("link", { name: "Download everything" })).toHaveAttribute("href", /\/filings\/handoff\?yearId=/, { timeout: 90_000 });
  const archive = await browserApiRequest(owner, `${base}/filings/handoff?yearId=${(JSON.parse((await browserApiRequest(owner, `${base}/financial-years`)).body) as Array<{ id: string }>)[0].id}`);
  expect(archive.status).toBe(200);
  expect(archive.headers["content-type"]).toContain("application/zip");
});
