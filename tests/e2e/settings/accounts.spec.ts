import type { Locator, Page } from "@playwright/test";

import { buildSyntheticTemplate } from "../../fixtures/workbook/synthetic-template";
import { expect, test } from "../fixtures";
import { browserApiRequest } from "../helpers/browser-api";
import { createApprovedBusiness } from "../helpers/business";
import { signIn } from "../helpers/session";
import { expectToast } from "../helpers/ui-gates";

const XLSX_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
// The dev server compiles the settings page and the money routes on first use.
const firstCompile = { timeout: 90_000 };


// Chromium logs a real 4xx as a console error; the real status is asserted through the API first.
async function stubNextAccountCreate(page: Page, status: number, code: string) {
  await page.evaluate(({ status, code }) => {
    const originalFetch = window.fetch.bind(window);
    let remaining = 1;
    window.fetch = async (input, init) => {
      const requestUrl = typeof input === "string" ? input : input instanceof Request ? input.url : input.toString();
      if (remaining > 0 && init?.method === "POST" && requestUrl.endsWith("/money-accounts")) {
        remaining -= 1;
        return new Response(JSON.stringify({ error: { code } }), { status, headers: { "Content-Type": "application/json" } });
      }
      return originalFetch(input, init);
    };
  }, { status, code });
}

async function expectNoHorizontalOverflow(page: Page) {
  for (const viewport of [{ width: 390, height: 844 }, { width: 1280, height: 800 }]) {
    await page.setViewportSize(viewport);
    const fits = await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);
    expect(fits, `no horizontal overflow at ${viewport.width}px`).toBe(true);
  }
}

test("owner sets up the financial year and the money accounts that fill the accountant's workbook", async ({ page, browserWithDiagnostics: browser }) => {
  const suffix = Date.now().toString();
  const year = new Date().getFullYear();
  await signIn(page, `accounts-${suffix}@example.com`);
  const businessId = await createApprovedBusiness(browser, page, `Accounts Books ${suffix}`);

  await page.goto(`/business/${businessId}/profile?locale=en`);
  await page.getByRole("navigation", { name: "Settings" }).getByRole("link", { name: "Bank and year" }).click();
  await expect(page).toHaveURL(`/business/${businessId}/settings/accounts?locale=en`, firstCompile);
  await expect(page.getByRole("heading", { level: 1, name: "Bank and year" })).toBeVisible();

  const yearSection = page.getByRole("region", { name: "Year", exact: true });
  const accountsSection = page.getByRole("region", { name: "Bank and cash accounts", exact: true });
  /** The rare actions of a year or an account are behind its More button. */
  const more = async (item: Locator, action: string) => {
    await item.getByRole("button", { name: /^More actions/ }).click();
    await page.getByRole("dialog").getByRole("button", { name: action, exact: true }).click();
  };
  const moreButton = (item: Locator) => item.getByRole("button", { name: /^More actions/ });
  const openAddForm = () => accountsSection.getByRole("button", { name: "Add account" }).click();
  // The year is proposed; only another one has dates to type.
  const chooseSheet = () => accountsSection.getByRole("button", { name: /^Change ?: Sheet in the workbook$/ }).click();
  await expect(yearSection).toContainText(`Your year: 1 Jan ${year} – 31 Dec ${year}`, firstCompile);
  await expect(yearSection).toContainText("Only one can be open at a time");
  await expect(yearSection.getByLabel("Start date")).toHaveCount(0);
  await yearSection.getByRole("button", { name: "Other dates" }).click();
  await expect(yearSection.getByLabel("Start date")).toHaveValue(`${year}-01-01`);
  await expect(yearSection.getByLabel("End date")).toHaveValue(`${year}-12-31`);
  // Since LH-079 an account needs no workbook: the form asks for no sheet.
  await openAddForm();
  await expect(accountsSection.getByLabel("Account name")).toBeVisible();
  await expect(accountsSection.getByLabel("Sheet in the workbook")).toHaveCount(0);
  await expect(accountsSection).not.toContainText("Add your accountant's workbook first");

  const upload = await browserApiRequest(page, `/api/businesses/${businessId}/template`, {
    method: "POST",
    multipart: { file: { name: "accounts.xlsx", mimeType: XLSX_TYPE, buffer: await buildSyntheticTemplate() } },
  });
  expect(upload.status).toBe(200);
  await page.reload();

  await yearSection.getByRole("button", { name: "Start this year" }).click();
  await expectToast(page, "Year created.");
  const currentYear = yearSection.getByRole("listitem").filter({ hasText: `1 Jan ${year} – 31 Dec ${year}` });
  await expect(currentYear).toBeVisible(firstCompile);
  await expect(currentYear).not.toContainText("Closed");

  await more(currentYear, "Change dates");
  await yearSection.getByLabel("Start date").fill(`${year}-04-06`);
  await yearSection.getByLabel("End date").fill(`${year + 1}-04-05`);
  await yearSection.getByRole("button", { name: "Save dates" }).click();
  await expectToast(page, "Dates saved.");
  const taxYear = yearSection.getByRole("listitem").filter({ hasText: `6 Apr ${year} – 5 Apr ${year + 1}` });
  await expect(taxYear).not.toContainText("Closed");
  await expect(moreButton(taxYear)).toBeFocused();

  const sheet = accountsSection.getByLabel("Sheet in the workbook");
  // The first free sheet is taken; another one can be chosen.
  await expect(accountsSection).toContainText("Fills the sheet “Current Account”");
  await chooseSheet();
  await expect(accountsSection).toContainText("Each account fills one sheet of your accountant's workbook");
  await expect(sheet.locator("option")).toHaveText(["No sheet yet", "Current Account", "Deposit Account", "Cash Float"]);
  await accountsSection.getByLabel("Account name").fill("Barclays Current");
  await expect(accountsSection.getByRole("radio", { name: "Bank" })).toBeChecked();
  await sheet.selectOption("Current Account");
  await accountsSection.getByRole("button", { name: "Add account" }).click();
  await expectToast(page, "Account added.");

  // The form closes after each account; the next one is asked for.
  await expect(accountsSection.getByLabel("Account name")).toHaveCount(0);
  await openAddForm();
  await accountsSection.getByLabel("Account name").fill("Petty cash");
  await accountsSection.getByRole("radio", { name: "Cash" }).check();
  await chooseSheet();
  await sheet.selectOption("Cash Float");
  await accountsSection.getByRole("button", { name: "Add account" }).click();
  const row = (name: string) => accountsSection.getByRole("listitem").filter({ has: page.getByText(name, { exact: true }) });
  await expect(row("Petty cash")).toBeVisible();
  await openAddForm();
  await chooseSheet();
  await expect(sheet.locator("option")).toHaveText(["No sheet yet", "Deposit Account"]);

  await expect(row("Barclays Current")).toContainText("Bank · sheet Current Account");
  await expect(row("Barclays Current")).toContainText("Opening balance: £0.00");
  await expect(row("Barclays Current")).not.toContainText("Not in use");
  await expect(row("Petty cash")).toContainText("Cash · sheet Cash Float");

  await more(row("Barclays Current"), "Rename");
  await accountsSection.getByLabel("New name for Barclays Current").fill("Barclays");
  await accountsSection.getByLabel("New name for Barclays Current").press("Enter");
  await expectToast(page, "Account renamed.");
  await expect(row("Barclays")).toBeVisible();
  await expect(moreButton(row("Barclays"))).toBeFocused();
  await more(row("Barclays"), "Rename");
  await accountsSection.getByLabel("New name for Barclays").fill("Discarded");
  await accountsSection.getByLabel("New name for Barclays").press("Escape");
  await expect(row("Barclays")).toBeVisible();
  await expect(row("Discarded")).toHaveCount(0);
  await expect(moreButton(row("Barclays"))).toBeFocused();

  // Opening balance: invalid text, then a plain amount.
  await more(row("Barclays"), "Opening balance");
  await expect(row("Barclays")).toContainText("The balance on the first day of the year");
  await accountsSection.getByLabel("Opening balance for Barclays").fill("abc");
  await accountsSection.getByLabel("Opening balance for Barclays").press("Enter");
  await expect(row("Barclays").getByRole("alert")).toContainText("Enter an amount in pounds with up to two decimals");
  await accountsSection.getByLabel("Opening balance for Barclays").fill("1250.5");
  await accountsSection.getByLabel("Opening balance for Barclays").press("Enter");
  await expectToast(page, "Opening balance saved.");
  await expect(row("Barclays")).toContainText("Opening balance: £1,250.50");

  // A typed minus selects Overdrawn.
  await more(row("Petty cash"), "Opening balance");
  await accountsSection.getByLabel("Opening balance for Petty cash").fill("-80.25");
  await expect(row("Petty cash").getByRole("radio", { name: "Overdrawn" })).toBeChecked();
  await row("Petty cash").getByRole("button", { name: "Save" }).click();
  await expect(row("Petty cash")).toContainText("Opening balance: -£80.25");

  // In credit, then Overdrawn chosen with the plain amount, give the same figures as the typed minus.
  await more(row("Petty cash"), "Opening balance");
  await expect(row("Petty cash").getByRole("radio", { name: "Overdrawn" })).toBeChecked();
  await row("Petty cash").getByRole("radio", { name: "In credit" }).check();
  await row("Petty cash").getByRole("button", { name: "Save" }).click();
  await expect(row("Petty cash")).toContainText("Opening balance: £80.25");
  await more(row("Petty cash"), "Opening balance");
  await row("Petty cash").getByRole("radio", { name: "Overdrawn" }).check();
  await accountsSection.getByLabel("Opening balance for Petty cash").fill("80.25");
  await row("Petty cash").getByRole("button", { name: "Save" }).click();
  await expect(row("Petty cash")).toContainText("Opening balance: -£80.25");

  // Stop using is behind More and a confirmation; Cancel changes nothing.
  await more(row("Petty cash"), "Stop using");
  const stopDialog = page.getByRole("dialog", { name: "Stop using Petty cash?" });
  await expect(stopDialog).toContainText("Its sheet in the workbook becomes free");
  await stopDialog.getByRole("button", { name: "Cancel" }).click();
  await expect(stopDialog).toBeHidden();
  await expect(row("Petty cash")).not.toContainText("Not in use");
  await expect(sheet.locator("option")).toHaveText(["No sheet yet", "Deposit Account"]);

  await more(row("Petty cash"), "Stop using");
  await stopDialog.getByRole("button", { name: "Stop using" }).click();
  await expectToast(page, "Petty cash is no longer in use.");
  await expect(row("Petty cash")).toContainText("Not in use");
  await expect(sheet.locator("option")).toHaveText(["No sheet yet", "Deposit Account", "Cash Float"]);

  await more(row("Petty cash"), "Use again");
  await expectToast(page, "Petty cash is in use again.");
  await expect(row("Petty cash")).not.toContainText("Not in use");
  await expect(sheet.locator("option")).toHaveText(["No sheet yet", "Deposit Account"]);

  await more(row("Petty cash"), "Stop using");
  await stopDialog.getByRole("button", { name: "Stop using" }).click();
  await expect(row("Petty cash")).toContainText("Not in use");
  await expect(sheet.locator("option")).toHaveText(["No sheet yet", "Deposit Account", "Cash Float"]);

  // One expected refusal: the name is already used by an active account.
  const refused = await browserApiRequest(page, `/api/businesses/${businessId}/money-accounts`, { method: "POST", data: { name: "barclays", kind: "bank", sheetName: "Deposit Account" } });
  expect(refused.status).toBe(409);
  expect(JSON.parse(refused.body).error.code).toBe("MONEY_ACCOUNT_NAME_TAKEN");
  await stubNextAccountCreate(page, 409, "MONEY_ACCOUNT_NAME_TAKEN");
  await accountsSection.getByLabel("Account name").fill("barclays");
  await sheet.selectOption("Deposit Account");
  await accountsSection.getByRole("button", { name: "Add account" }).click();
  await expect(accountsSection.getByRole("alert")).toContainText("Another active account already has this name.");
  await accountsSection.getByRole("button", { name: "Cancel" }).click();

  // Close year goes through the app dialog; Cancel first, then Confirm.
  await more(taxYear, "Close year");
  const closeDialog = page.getByRole("dialog", { name: "Close this financial year?" });
  await expect(closeDialog).toContainText("until you reopen it");
  await closeDialog.getByRole("button", { name: "Cancel" }).click();
  await expect(closeDialog).toBeHidden();
  await expect(taxYear).not.toContainText("Closed");
  await more(taxYear, "Close year");
  await closeDialog.getByRole("button", { name: "Close year" }).click();
  await expectToast(page, "Year closed.");
  await expect(taxYear).toContainText("Closed");
  await expect(yearSection.getByRole("button", { name: "Start next year" })).toBeVisible();
  await expect(yearSection).toContainText(`Your year: 6 Apr ${year + 1} – 5 Apr ${year + 2}`);
  await yearSection.getByRole("button", { name: "Other dates" }).click();
  await expect(yearSection.getByLabel("Start date")).toHaveValue(`${year + 1}-04-06`);
  await expect(yearSection.getByLabel("End date")).toHaveValue(`${year + 2}-04-05`);
  await expect(accountsSection).toContainText("Open a financial year to set opening balances.");
  await moreButton(row("Barclays")).click();
  await expect(page.getByRole("dialog").getByRole("button", { name: "Opening balance" })).toHaveCount(0);
  await page.keyboard.press("Escape");

  await more(taxYear, "Reopen year");
  await expectToast(page, "Year reopened.");
  await expect(taxYear).not.toContainText("Closed");
  await moreButton(row("Barclays")).click();
  await expect(page.getByRole("dialog").getByRole("button", { name: "Opening balance" })).toBeVisible();
  await page.keyboard.press("Escape");

  await page.reload();
  await expect(taxYear).toBeVisible(firstCompile);
  await expect(taxYear).not.toContainText("Closed");
  await expect(row("Barclays")).toContainText("Opening balance: £1,250.50");
  await expect(row("Petty cash")).toContainText("Opening balance: -£80.25");
  await expect(row("Petty cash")).toContainText("Not in use");
  await expectNoHorizontalOverflow(page);

  await page.goto(`/business/${businessId}/settings/accounts?locale=es`);
  await expect(page.getByRole("heading", { level: 1, name: "Banco y año" })).toBeVisible();
  const anio = page.getByRole("region", { name: "Año", exact: true });
  await anio.getByRole("button", { name: /^Más acciones/ }).click(firstCompile);
  await expect(page.getByRole("dialog").getByRole("button", { name: "Cerrar año" })).toBeVisible();
  await page.keyboard.press("Escape");
  const cuentas = page.getByRole("region", { name: "Cuentas de banco y efectivo", exact: true });
  await expect(cuentas.getByRole("listitem").filter({ hasText: "Barclays" })).toContainText("Banco · hoja Current Account");
  await expect(cuentas.getByRole("button", { name: "Añadir cuenta" })).toBeVisible();
  await expectNoHorizontalOverflow(page);
});
