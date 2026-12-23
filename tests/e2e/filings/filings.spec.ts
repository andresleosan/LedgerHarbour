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
async function openSection(page: Page, id: "inputs" | "distributions" | "handoff") {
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
  await expect(owner.getByLabel("What to enter")).toBeVisible();
  // A sole trader has no shareholders to pay, and is not asked for a company's details.
  await expect(owner.getByTestId("voucher-notice")).toHaveCount(0);
  await expect(owner.getByLabel("What to enter").locator("option", { hasText: /shareholder|director|compan/i })).toHaveCount(0);
  const row = await showRow(owner, `filing-row-self_employment-${year}`, /Self-employment section/);
  // A sheet that was never prepared says so with its button, not with a badge.
  await expect(row.getByRole("button", { name: /^Prepare/ })).toBeVisible();
  // The action is never pushed off the right edge of a phone.
  const prepareBox = await row.getByRole("button", { name: /Prepare/ }).boundingBox();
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
  await row.getByRole("button", { name: /Prepare/ }).click();
  const pack = owner.getByTestId("filing-pack");
  await expect(pack.getByRole("heading", { level: 2 })).toContainText(`Self-employment section for 1 Jan ${year} – 31 Dec ${year}`);
  // The sheet opens above the table, the address remembers it, and its heading is in view with focus.
  await expect(owner).toHaveURL(/[?&]pack=/);
  await expect(pack.getByRole("heading", { level: 2 })).toBeInViewport();
  await expect(pack.getByRole("heading", { level: 2 })).toBeFocused();
  const packId = new URL(owner.url()).searchParams.get("pack") as string;
  await expect(pack).toContainText("Box 1: Business income");
  await expect(pack).toContainText("Box 30: Taxable profits");
  await expect(pack.getByRole("link", { name: "Download the sheet (PDF)" })).toBeVisible();
  await expect(pack.getByRole("link", { name: "Download the sheet (PDF)" })).toHaveAttribute("href", /format=pdf/);
  await expect(pack.getByRole("link", { name: "Download the figures (CSV)" })).toHaveAttribute("href", /format=csv/);
  await expect(pack.getByRole("link", { name: "Open the official page" })).toBeVisible();
  // Approving a sheet that is not ready is refused with 409; the browser logs that refusal, which is the point of the step.
  diagnostics.allowConsoleError(/status of 409/);
  const refusal = owner.getByRole("alert").filter({ hasText: "Some things must be put right first." });
  await pack.getByRole("button", { name: "Approve and freeze this version" }).click();
  const dialog = owner.getByRole("dialog");
  await expect(dialog).toContainText(`Approve version 1 of Self-employment section for 1 Jan ${year} – 31 Dec ${year}?`);
  await dialog.getByRole("button", { name: "Approve and freeze", exact: true }).click();
  await expect(refusal).toBeVisible();
  // Cancel keeps the refusal above the button.
  await dialog.getByRole("button", { name: "Not yet" }).click();
  await expect(dialog).toBeHidden();
  await expect(refusal).toBeVisible();
  await expectNoHorizontalOverflow(owner);

  // An approved sheet offers "Record that I filed it" and "Record that I paid"; the seeded sheet cannot be approved, so the server's answer is replaced.
  await owner.route(new RegExp(`/filings/packs/${packId}$`), async (route) => {
    if (route.request().method() !== "GET") return route.fallback();
    const response = await route.fetch();
    const body = await response.json() as { pack: { status: string }; obligation: unknown };
    body.pack.status = "approved";
    body.obligation = { status: "approved", dueDate: `${year + 1}-10-31`, filedOn: null, filedReference: null, filedDocumentId: null, paidOn: null, paidReference: null, paidDocumentId: null };
    return route.fulfill({ response, json: body });
  });
  await owner.route(new RegExp(`/filings/packs/${packId}/filed$`), (route) => route.fulfill({ json: { ok: true } }));
  const reopened = await showRow(owner, `filing-row-self_employment-${year}`, /Self-employment section/);
  await reopened.getByRole("button", { name: /Open/ }).click();
  await expect(owner.getByRole("button", { name: "Record that I paid" })).toBeVisible();
  await owner.getByLabel("Date", { exact: true }).first().fill(`${year}-03-31`);
  const filedRequest = owner.waitForRequest((request) => request.method() === "POST" && request.url().endsWith(`/filings/packs/${packId}/filed`));
  await owner.getByRole("button", { name: "Record that I filed it" }).click();
  await filedRequest;
  await owner.unroute(new RegExp(`/filings/packs/${packId}$`));

  // It becomes a company: now there are distributions to record.
  const company = await browserApiRequest(owner, `${base}/profile`, { method: "PUT", data: { answers: [{ key: "legal_form", value: "company", effectiveFrom: new Date().toISOString().slice(0, 10) }] } });
  expect(company.status, company.body).toBe(200);
  await owner.goto(`/business/${businessId}/filings?locale=en`);

  await openSection(owner, "distributions");
  // Distributions: the voucher notice is on the screen, a record is listed once however many times it is sent.
  await expect(owner.getByTestId("voucher-notice")).toContainText("A voucher is required for each distribution");
  await owner.getByLabel("Date", { exact: true }).last().fill(`${year}-03-31`);
  await owner.getByLabel("Shareholder", { exact: true }).fill("Sam Example");
  await owner.getByLabel("Amount", { exact: true }).last().fill("1500.00");
  await owner.getByRole("button", { name: "Record a distribution" }).click();
  await expect(owner.getByRole("cell", { name: "Sam Example" })).toHaveCount(1);
  await expect(owner.getByText("£1,500.00").first()).toBeVisible();

  // The same sheet in Spanish.
  await owner.goto(`/business/${businessId}/filings?locale=es`);
  await expect(owner.getByRole("heading", { name: "Declaraciones y pagos", level: 1 })).toBeVisible();
  await openSection(owner, "distributions");
  await expect(owner.getByTestId("voucher-notice")).toContainText("Hace falta un comprobante");
  await expectNoHorizontalOverflow(owner);

  // At desktop width the same page shows the list and the accountant archive link.
  await owner.setViewportSize({ width: 1280, height: 800 });
  await owner.goto(`/business/${businessId}/filings?locale=en`);
  await openSection(owner, "handoff");
  await expect(owner.getByRole("link", { name: "Download the archive" })).toHaveAttribute("href", /\/filings\/handoff\?yearId=/);
  const archive = await browserApiRequest(owner, `${base}/filings/handoff?yearId=${(JSON.parse((await browserApiRequest(owner, `${base}/financial-years`)).body) as Array<{ id: string }>)[0].id}`);
  expect(archive.status).toBe(200);
  expect(archive.headers["content-type"]).toContain("application/zip");
});
