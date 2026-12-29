import type { Locator, Page } from "@playwright/test";

import { PHONE, expectNoOverflow, expectTargets, firstCompile, setUpBooks, shot } from "../capture/capture-helpers";
import { expect, test } from "../fixtures";
import { createApprovedBusiness } from "../helpers/business";
import { signIn } from "../helpers/session";

/** LH-096: the long forms on a phone, one step per screen, until each one is saved. Their fields and requests are tested in their own folders. */
let businessId = "";
let state = "";

test.beforeAll(async ({ browser }) => {
  test.setTimeout(300_000);
  const context = await browser.newContext({ viewport: PHONE });
  const page = await context.newPage();
  const suffix = Date.now();
  await signIn(page, `steps-${suffix}@example.com`);
  businessId = await createApprovedBusiness(browser, page, `Steps ${suffix}`);
  await setUpBooks(page, businessId);
  state = JSON.stringify(await context.storageState());
  await context.close();
});

test.use({ viewport: PHONE });
test.beforeEach(async ({ context }) => {
  test.setTimeout(240_000);
  await context.addCookies((JSON.parse(state) as { cookies: Parameters<typeof context.addCookies>[0] }).cookies);
});

const disclosure = (page: Page, name: string) => page.locator("details").filter({ has: page.locator("summary", { hasText: name }) });
const next = (form: Locator) => form.getByRole("button", { name: "Continue" }).click();

/** The step on screen: its question, how many there are, and nothing wider than the phone or too small to tap. */
async function expectStep(page: Page, form: Locator, n: number, of: number, question: string) {
  await expect(form.getByText(`Step ${n} of ${of}`, { exact: true })).toBeVisible();
  await expect(form.locator("[data-step-title]")).toHaveText(question);
  await expectNoOverflow(page, question);
  await expectTargets(page, question);
}

test("an employee: a wrong answer stays on its step, the phone's Back keeps what was typed, and it is saved", async ({ page }) => {
  await page.goto(`/business/${businessId}/payroll?locale=en`);
  const form = page.getByRole("form", { name: "Add an employee" });
  await expect(form).toBeVisible(firstCompile);
  await expectStep(page, form, 1, 4, "Who are you adding, and what do you pay them?");
  await shot(page, "steps-employee-1-390");
  await next(form);
  await expect(form.getByRole("alert").first()).toContainText("Enter the person's full name.");
  await expect(form.getByLabel("Full name")).toBeFocused();
  await form.getByLabel("Full name").fill("Robin Example");
  await form.getByLabel("Monthly salary").fill("2400");
  await expect(form.getByRole("alert")).toHaveCount(0);
  // Enter is "Continue" before the last step.
  await page.keyboard.press("Enter");

  await expectStep(page, form, 2, 4, "What are their official numbers?");
  await expect(form.getByLabel(/^Tax identification number/)).toBeFocused();
  await shot(page, "steps-employee-2-390");
  await next(form);
  await expectStep(page, form, 3, 4, "What does their tax notice say?");
  await page.goBack();
  await expectStep(page, form, 2, 4, "What are their official numbers?");
  await form.getByRole("button", { name: "Back" }).click();
  await expectStep(page, form, 1, 4, "Who are you adding, and what do you pay them?");
  await expect(form.getByLabel("Full name")).toHaveValue("Robin Example");
  await expect(form.getByLabel("Monthly salary")).toHaveValue("2400");
  await next(form);
  await next(form);

  await expectStep(page, form, 3, 4, "What does their tax notice say?");
  await form.getByLabel(/^Income tax rate/).fill("20,5");
  await expect(form.getByLabel(/^Income tax rate/), "a decimal comma is a point").toHaveValue("20.5");
  await next(form);
  await expect(form.getByRole("alert")).toContainText("Enter the rate and the date of the rate notice together");
  await form.getByLabel("Rate notice date").fill("2026-11-02");
  await form.locator("summary").filter({ visible: true }).click();
  await expect(form.getByText("On the effective rate notice", { exact: false })).toBeVisible();
  await shot(page, "steps-employee-3-390");
  await next(form);
  await expectStep(page, form, 4, 4, "How do they work and get paid?");
  await expect(form.getByRole("button", { name: "Continue" })).toHaveCount(0);
  await shot(page, "steps-employee-4-390");
  await form.getByRole("button", { name: "Save employee" }).click();
  await expect(page.locator("#main").getByText("Robin Example").first()).toBeVisible();

  // Saved: the form starts again, and Back leaves the page instead of walking through old steps.
  await page.locator("summary", { hasText: "Add an employee" }).click();
  await expectStep(page, form, 1, 4, "Who are you adding, and what do you pay them?");
  await expect(form.getByLabel("Full name")).toHaveValue("");
});

test("a sales invoice: two questions and a check before it takes its number", async ({ page }) => {
  await page.goto(`/business/${businessId}/sales?locale=en`);
  const form = page.locator("#new-invoice");
  await expect(form.getByLabel("Customer name")).toBeVisible(firstCompile);
  await form.getByLabel("Customer name").fill("Harbour Cafe");
  await expectStep(page, form, 1, 3, "Who is the invoice for?");
  await form.getByLabel("Invoice date").fill("2026-12-01");
  await form.getByLabel(/^Payment due by/).fill("2026-11-01");
  await next(form);
  await expect(form.getByRole("alert")).toBeVisible();
  await form.getByLabel(/^Payment due by/).fill("2026-12-31");
  await next(form);
  await expectStep(page, form, 2, 3, "What are you charging for?");
  await form.getByLabel("Description").fill("Two days of work");
  await form.getByLabel("Amount before GST").fill("240");
  await form.getByRole("button", { name: "Add another line" }).click();
  await form.getByLabel("Description").nth(1).fill("Materials");
  await next(form);
  await expect(form.getByLabel("Amount before GST").nth(1)).toBeFocused();
  await form.getByLabel("Amount before GST").nth(1).fill("6");
  await expect(form.getByRole("alert"), "a corrected field stops being an error").toHaveCount(0);
  await form.getByLabel("Amount before GST").nth(1).fill("60");
  await shot(page, "steps-invoice-2-390");
  await next(form);
  await expectStep(page, form, 3, 3, "Check it before you create it");
  await expect(form.locator("dl")).toContainText("Harbour Cafe");
  await expect(form.locator("dl")).toContainText("£300.00");
  await shot(page, "steps-invoice-3-390");
  await form.getByRole("button", { name: "Create invoice" }).click();
  // Made, it opens on its own page: it still has to be sent.
  await expect(page).toHaveURL(/\/sales\/invoices\/[^/?]+\?/);
  await expect(page.getByText(/^Invoice INV-\d{4} is ready\./)).toContainText("Harbour Cafe");
  // With an invoice in the list the form is closed: opened again, it is empty and at its first question.
  await page.goto(`/business/${businessId}/sales?locale=en`);
  await expect(page.getByRole("row").filter({ hasText: "Harbour Cafe" })).toBeVisible(firstCompile);
  await expect(form).toHaveJSProperty("open", false);
  await form.locator("summary").press("Enter");
  await expectStep(page, form, 1, 3, "Who is the invoice for?");
  await expect(form.getByLabel("Customer name")).toHaveValue("");
});

test("a day's takings: the cash account is only asked when there is cash", async ({ page }) => {
  await page.goto(`/business/${businessId}/sales?locale=en&tab=takings`);
  const form = disclosure(page, "Record takings");
  // One screen: the day, and what came in by card and in cash.
  await form.getByLabel("Date of the takings").fill("2026-12-05", firstCompile);
  await form.getByLabel("Card, GST included").fill("10");
  await expect(form.getByLabel("Cash account")).toHaveCount(0);
  await expect(form.getByLabel("File the cash under")).toHaveCount(0);
  await form.getByLabel("Card, GST included").fill("");
  await form.getByLabel("Cash, GST included").fill("85.50");
  // The only cash account comes chosen.
  await expect(form.getByLabel("Cash account").locator("option:checked")).toHaveText("Cash float");
  await form.getByLabel("File the cash under").selectOption({ index: 1 });
  await expectNoOverflow(page, "takings");
  await expectTargets(page, "takings");
  await shot(page, "steps-takings-390");
  await form.getByRole("button", { name: "Record £85.50" }).click();
  await expect(page.locator(".lh-toast").filter({ hasText: /^Takings of .* recorded: £85\.50\./ })).toBeVisible();
  await expect(form.getByLabel("Cash, GST included")).toHaveValue("");
});

test("a card payout: a figure that cannot be right goes back to where it was typed", async ({ page }) => {
  await page.goto(`/business/${businessId}/sales?locale=en&tab=payouts`);
  const form = disclosure(page, "Record a payout");
  await expect(form.getByLabel("Card provider")).toBeVisible(firstCompile);
  await form.getByLabel("Card provider").fill("Example Cards");
  await form.getByLabel("Card sales before fees").fill("10");
  await next(form);
  await expectStep(page, form, 2, 2, "What did the card company take off?");
  await form.getByLabel("Fees taken").fill("25");
  // The fees are more than the takings: the server would refuse it, and the figure to correct is one step back.
  await form.getByRole("button", { name: "Record payout" }).click();
  await expectStep(page, form, 1, 2, "Which payout is it?");
  await expect(form.getByLabel("Card sales before fees")).toBeFocused();
  await form.getByLabel("Card sales before fees").fill("100");
  await next(form);
  await expectStep(page, form, 2, 2, "What did the card company take off?");
  await expect(form.getByText("You should receive: £75.00")).toBeVisible();
  await shot(page, "steps-payout-2-390");
  await form.getByRole("button", { name: "Record payout" }).click();
  await expect(page.locator(".lh-toast").filter({ hasText: "Example Cards payout recorded. You should receive £75.00." })).toBeVisible();
});

test("the year end: something the business owns, and the opening position", async ({ page }) => {
  await page.goto(`/business/${businessId}/year-end?locale=en`);
  const asset = page.locator("form").filter({ has: page.getByText("Add the asset", { exact: true }) });
  await page.locator("#assets > details > summary").click(firstCompile);
  await page.locator("#assets").getByText("Add something you bought").click();
  await expectStep(page, asset, 1, 3, "What did you buy?");
  await asset.getByLabel("What it is").fill("Oven");
  await next(asset);
  await asset.getByLabel("Bought on").fill("2026-05-10");
  await asset.getByLabel("Cost", { exact: true }).fill("1200");
  await shot(page, "steps-asset-2-390");
  await next(asset);
  await expectStep(page, asset, 3, 3, "How do you use it?");
  await asset.getByRole("button", { name: "Add the asset" }).click();
  await expect(page.locator("#assets").getByRole("cell", { name: "Oven", exact: true })).toBeVisible();
  // The list has moved, open, to what is left to confirm; the form starts again when it is opened.
  await page.locator("#assets").getByText("Add something you bought").click();
  await expectStep(page, asset, 1, 3, "What did you buy?");

  // It is for a business that traded before, among what is only for some.
  const openOpening = async () => {
    await page.locator("#only-if > details > summary").click();
    await page.locator("#opening > details > summary").click();
  };
  await openOpening();
  const opening = page.locator("form").filter({ has: page.getByText("Save the opening position", { exact: true }) });
  await expectStep(page, opening, 1, 3, "How much was in each account?");
  await opening.getByLabel(/^Balance of Main bank/).fill("500");
  await next(opening);
  await expectStep(page, opening, 2, 3, "How much stock did you have?");
  await next(opening);
  await expectStep(page, opening, 3, 3, "Did you owe a supplier?");
  await shot(page, "steps-opening-3-390");
  await opening.getByRole("button", { name: "Save the opening position" }).click();
  await expect(opening.getByText(/^Saved\. Your capital is/)).toBeVisible();
  // Saving again replaces the whole position: after a reload the form still holds what was saved.
  await page.reload();
  await openOpening();
  await expect(opening.getByLabel(/^Balance of Main bank/)).toHaveValue("500.00");
});
