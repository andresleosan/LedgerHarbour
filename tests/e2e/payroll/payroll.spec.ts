import type { Page } from "@playwright/test";

import { expect, test } from "../fixtures";
import { createApprovedBusiness } from "../helpers/business";

test.describe.configure({ mode: "serial" });

async function signIn(page: Page, email: string) {
  await page.goto("/login");
  await page.getByLabel("Work email").fill(email);
  await page.getByRole("button", { name: "Continue with email" }).click();
  await expect(page.getByRole("status")).toContainText("Signed in as");
}

test("adds an employee, calculates a pay run and puts it in the books, in English and Spanish", async ({ browserWithDiagnostics: browser }) => {
  test.setTimeout(240_000);
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const owner = await context.newPage();
  await signIn(owner, "payroll-owner@example.com");
  const businessId = await createApprovedBusiness(browser, owner, "E2E Payroll Harbour");

  await owner.goto(`/business/${businessId}/payroll?locale=en`);
  await expect(owner.getByRole("heading", { name: "Staff pay", level: 1 })).toBeVisible();
  await expect(owner.getByText("No employees yet.")).toBeVisible();

  await owner.getByLabel("Full name").fill("Alex Example");
  await owner.getByLabel("Tax identification number (TIN)").fill("JY123456C");
  await owner.getByLabel("Social security number").fill("SS7654321");
  await owner.getByLabel("Monthly salary").fill("3000.00");
  await owner.getByLabel("Income tax rate (%) on the rate notice").fill("22");
  await owner.getByLabel("Rate notice date").fill(new Date().toISOString().slice(0, 4) + "-01-15");
  await owner.getByRole("button", { name: "Save employee" }).click();
  await expect(owner.getByText("Alex Example").first()).toBeVisible();
  await expect(owner.getByText("Numbers on file")).toBeVisible();
  // The numbers themselves are never shown.
  await expect(owner.getByText("JY123456C")).toHaveCount(0);

  await owner.getByLabel("Include: Alex Example").check();
  await owner.getByRole("button", { name: "Calculate" }).click();
  await expect(owner.getByText("Not yet in your books")).toBeVisible();
  await expect(owner.getByText("£3000.00").first()).toBeVisible();
  await expect(owner.getByText("£2160.00")).toBeVisible();

  await owner.getByRole("button", { name: "Add to my books" }).click();
  await expect(owner.getByText("In your books")).toBeVisible();
  await expect(owner.getByRole("link", { name: /Payslip \(PDF\): Alex Example/ })).toBeVisible();

  await owner.goto(`/business/${businessId}/payroll?locale=es`);
  await expect(owner.getByRole("heading", { name: "Nóminas", level: 1 })).toBeVisible();
  await expect(owner.getByText("En sus libros")).toBeVisible();
  // Nothing on the page moves money: there is no pay button.
  await expect(owner.getByRole("button", { name: /^(Pay|Pagar)/ })).toHaveCount(0);
});
