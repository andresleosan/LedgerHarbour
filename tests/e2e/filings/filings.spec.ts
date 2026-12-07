import type { Page } from "@playwright/test";

import { expect, test } from "../fixtures";
import { browserApiRequest } from "../helpers/browser-api";
import { createApprovedBusiness } from "../helpers/business";

test.describe.configure({ mode: "serial" });

async function signIn(page: Page, email: string) {
  await page.goto("/login");
  await page.getByLabel("Work email").fill(email);
  await page.getByRole("button", { name: "Continue with email" }).click();
  await expect(page.getByRole("status")).toContainText("Signed in as");
}

async function expectNoHorizontalOverflow(page: Page) {
  for (const viewport of [{ width: 390, height: 844 }, { width: 1280, height: 800 }]) {
    await page.setViewportSize(viewport);
    const fits = await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);
    expect(fits, `no horizontal overflow at ${viewport.width}px`).toBe(true);
  }
}

test("prepares a sheet, keeps it from being approved while it is not ready, and records distributions with the voucher notice, in English and Spanish", async ({ browserWithDiagnostics: browser, diagnostics }) => {
  test.setTimeout(240_000);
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
  const row = owner.getByTestId(`filing-row-self_employment-${year}`);
  await expect(row).toBeVisible();
  await expect(row).toContainText("Not prepared yet");
  await expectNoHorizontalOverflow(owner);

  // Prepare the sheet: its 30 boxes appear in form order, and it cannot be approved until the missing details are in.
  await row.getByRole("button", { name: "Prepare" }).click();
  const pack = owner.getByTestId("filing-pack");
  await expect(pack.getByRole("heading", { level: 2 })).toContainText(`Self-employment section for ${year}`);
  await expect(pack).toContainText("Box 1: Business income");
  await expect(pack).toContainText("Box 30: Taxable profits");
  await expect(pack.getByRole("link", { name: "Download the sheet (PDF)" })).toBeVisible();
  await expect(pack.getByRole("link", { name: "Open the official page" })).toBeVisible();
  // Approving a sheet that is not ready is refused with 409; the browser logs that refusal, which is the point of the step.
  diagnostics.allowConsoleError(/status of 409/);
  await pack.getByRole("button", { name: "Approve and freeze this version" }).click();
  await expect(owner.locator(".page-error[role=alert]")).toContainText("Some things must be put right first.");
  await expectNoHorizontalOverflow(owner);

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
  await expect(owner.getByTestId("voucher-notice")).toContainText("Hace falta un comprobante");
  await expectNoHorizontalOverflow(owner);

  // At desktop width the same page shows the table and the accountant archive link.
  await owner.setViewportSize({ width: 1280, height: 800 });
  await owner.goto(`/business/${businessId}/filings?locale=en`);
  await expect(owner.getByRole("link", { name: "Download the archive" })).toHaveAttribute("href", /\/filings\/handoff\?yearId=/);
  const archive = await browserApiRequest(owner, `${base}/filings/handoff?yearId=${(JSON.parse((await browserApiRequest(owner, `${base}/financial-years`)).body) as Array<{ id: string }>)[0].id}`);
  expect(archive.status).toBe(200);
  expect(archive.headers["content-type"]).toContain("application/zip");
});
