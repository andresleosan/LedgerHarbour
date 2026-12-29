import type { Page } from "@playwright/test";

import { buildSyntheticTemplate, SYNTHETIC_HEADINGS } from "../../fixtures/workbook/synthetic-template";
import { expect, test } from "../fixtures";
import { browserApiRequest } from "../helpers/browser-api";
import { createApprovedBusiness } from "../helpers/business";
import { moreAction, openMore } from "../helpers/more-menu";
import { signIn } from "../helpers/session";
import { expectToast } from "../helpers/ui-gates";

const XLSX_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
// The dev server compiles the template route and its reader on first use.
const firstCompile = { timeout: 90_000 };


// Chromium logs a real 4xx as a console error; the real status is asserted through the API first.
async function stubNextTemplateUpload(page: Page, status: number, code: string) {
  await page.evaluate(({ status, code }) => {
    const originalFetch = window.fetch.bind(window);
    let remaining = 1;
    window.fetch = async (input, init) => {
      const requestUrl = typeof input === "string" ? input : input instanceof Request ? input.url : input.toString();
      if (remaining > 0 && init?.method === "POST" && requestUrl.endsWith("/template")) {
        remaining -= 1;
        return new Response(JSON.stringify({ error: { code } }), { status, headers: { "Content-Type": "application/json" } });
      }
      return originalFetch(input, init);
    };
  }, { status, code });
}

// The button opens the file picker directly; when a workbook already exists the confirmation comes after the file is chosen.
async function pickTemplate(page: Page, file: { name: string; mimeType: string; buffer: Buffer }, replacing: boolean, confirmReplace = true) {
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: replacing ? "Replace workbook" : "Upload workbook" }).click();
  await (await chooser).setFiles(file);
  if (!replacing) return;
  const dialog = page.getByRole("dialog", { name: `Replace the workbook with ${file.name}?` });
  await expect(dialog).toContainText("Codes you have already used are kept");
  await dialog.getByRole("button", { name: confirmReplace ? "Replace workbook" : "Cancel" }).click();
}

async function expectNoHorizontalOverflow(page: Page) {
  for (const viewport of [{ width: 390, height: 844 }, { width: 1280, height: 800 }]) {
    await page.setViewportSize(viewport);
    const fits = await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);
    expect(fits, `no horizontal overflow at ${viewport.width}px`).toBe(true);
  }
}

test("owner uploads the accountant template, sees what to tell the accountant and manages the chart of accounts", async ({ page, browserWithDiagnostics: browser }) => {
  const suffix = Date.now().toString();
  await signIn(page, `workbook-${suffix}@example.com`);
  const businessId = await createApprovedBusiness(browser, page, `Workbook Books ${suffix}`);
  const template = {
    name: "accounts-2026.xlsx",
    mimeType: XLSX_TYPE,
    buffer: await buildSyntheticTemplate({
      brokenReferenceCells: 3,
      truncate: [{ sheet: "deposit", position: 6, lastFormulaRow: 20 }, { sheet: "cash", position: 6, lastFormulaRow: 20 }],
      staleClosingBalanceRow: 20,
      readTwicePosition: 10,
      notReadPosition: 14,
    }),
  };

  await page.goto(`/business/${businessId}/settings/advanced?locale=en`);
  await page.locator("#main").getByRole("link", { name: "Your accountant's workbook" }).click();
  await expect(page).toHaveURL(`/business/${businessId}/settings/workbook?locale=en`);
  await expect(page.getByRole("heading", { level: 1, name: "Your accountant's workbook" })).toBeVisible();
  const templateSection = page.getByRole("region", { name: "The file", exact: true });
  await expect(templateSection).toContainText("No workbook yet", firstCompile);

  await pickTemplate(page, template, false);
  await expectToast(page, "Workbook read.");
  await expect(templateSection).toContainText("accounts-2026.xlsx");
  await templateSection.getByText("3 account sheets read").click();
  await expect(templateSection.getByText("Current Account: room for 30 lines")).toBeVisible();
  await expect(templateSection.getByText("Deposit Account: room for 14 lines")).toBeVisible();
  await expect(templateSection.getByText("Cash Float: room for 14 lines")).toBeVisible();
  await expect(templateSection).toContainText("Categories: 16 added, 0 updated, 0 no longer in the workbook.");

  const advice = page.getByRole("region", { name: "What to tell your accountant" });
  await expect(advice).toContainText("3 formulas in the workbook point at something that was deleted");
  await expect(advice).toContainText("Deposit Account (14 rows) and Cash Float (14 rows)");
  await expect(advice).toContainText("The closing balance at the bottom of Current Account can be wrong once the sheet gets long");
  await expect(advice).toContainText("Cash Float is not added into the accounts");
  await expect(advice).toContainText("The app will not let you use Phone and Tax owed");
  await expect(advice).toContainText("The workbook has a heading with no name");
  await expect(advice).not.toContainText("space");
  await expect(advice.getByRole("listitem")).toHaveCount(6);

  await expect(page.getByRole("button", { name: "Copy for my accountant" })).toBeVisible();

  // What the workbook brought is on the page of categories, a tap away.
  await page.locator("#main").getByRole("link", { name: /^Categories/ }).click();
  await expect(page).toHaveURL(`/business/${businessId}/settings/categories?locale=en`, firstCompile);
  const chart = page.getByRole("region", { name: "Your categories", exact: true });
  await expect(chart).toContainText("A line that shows only a number is spare");
  const row = (name: string) => chart.getByRole("listitem").filter({ has: page.getByText(name, { exact: true }) });
  const group = (name: string | RegExp) => chart.locator("details").filter({ has: page.locator("summary", { hasText: name }) });

  // The costs are open by default; the others open on a tap.
  await expect(group(/^Costs/)).toHaveAttribute("open", "");
  await expect(group("Income")).not.toHaveAttribute("open", "");
  await group("Income").locator("summary").click();
  await expect(group("Income")).toHaveAttribute("open", "");
  await group("Income").locator("summary").click();
  await expect(group("Income")).not.toHaveAttribute("open", "");
  await group("Income").locator("summary").click();

  await expect(row("Sundry income")).toContainText("In the workbook: Sundry income");
  await expect(row("Sundry income")).toContainText("(ends with a space)");

  await moreAction(row("Sales"), "Rename");
  await chart.getByLabel("New name for Sales").fill("Shop sales");
  await chart.getByLabel("New name for Sales").press("Enter");
  await expectToast(page, "Renamed to Shop sales.");
  await expect(row("Shop sales")).toContainText("In the workbook: Sales");
  await expect(row("Shop sales").getByRole("button", { name: "More actions for Shop sales" })).toBeFocused();
  await moreAction(row("Shop sales"), "Rename");
  await chart.getByLabel("New name for Shop sales").fill("Discarded");
  await chart.getByLabel("New name for Shop sales").press("Escape");
  await expect(row("Shop sales")).toBeVisible();
  await expect(row("Discarded")).toHaveCount(0);
  await expect(row("Shop sales").getByRole("button", { name: "More actions for Shop sales" })).toBeFocused();

  const idle = group(/^Not in use/);
  const unused = (name: string) => idle.getByRole("listitem").filter({ has: page.getByText(name, { exact: true }) });
  await idle.locator("summary").click();
  await moreAction(unused("17"), "Use again");
  await expectToast(page, "17 is in use again.");
  await expect(unused("17")).toHaveCount(0);

  // Stop using does not ask: the toast takes it back, and so does its own menu.
  await moreAction(row("17"), "Stop using");
  await expectToast(page, "17 is no longer in use.");
  await expect(unused("17")).toHaveCount(1);
  await page.locator(".lh-toast").filter({ hasText: "17 is no longer in use." }).getByRole("button", { name: "Undo" }).click();
  await expect(unused("17")).toHaveCount(0);
  await expect(row("17")).toBeVisible();
  await moreAction(row("17"), "Stop using");
  await expect(unused("17")).toHaveCount(1);
  await moreAction(unused("17"), "Use again");
  await expect(unused("17")).toHaveCount(0);
  await expect(row("17")).toBeVisible();

  await expect(row("Motor - do not use")).toContainText("Blocked");
  await expect(row("Motor - do not use")).toContainText("The workbook marks it as not to be used.");
  const blocked = await openMore(row("Motor - do not use"));
  await expect(blocked.getByRole("button", { name: "Rename" })).toBeVisible();
  await expect(blocked.getByRole("button", { name: /^(Use again|Stop using)$/ })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(row("Phone")).toContainText("Blocked");
  await expect(row("Phone")).toContainText("Its total is added into the accounts twice.");

  await page.reload();
  await expect(group(/^Costs/)).toHaveAttribute("open", "", firstCompile);
  await group("Income").locator("summary").click();
  await expect(row("Shop sales")).toBeVisible();
  await expect(row("17")).toBeVisible();
  await expect(unused("17")).toHaveCount(0);
  await idle.locator("summary").click();
  await expect(unused("Motor - do not use")).toContainText("Blocked");
  await expectNoHorizontalOverflow(page);

  await page.goto(`/business/${businessId}/settings/workbook?locale=en`);
  await expect(templateSection).toContainText("accounts-2026.xlsx", firstCompile);
  // Replace: the picker opens first, then a dialog names the file; Cancel discards it.
  await pickTemplate(page, template, true, false);
  await expect(page.getByRole("dialog")).toBeHidden();
  await expect(templateSection).not.toContainText("Categories: 0 added");
  await pickTemplate(page, template, true);
  await expectToast(page, "Workbook read.");
  await expect(templateSection).toContainText("Categories: 0 added, 0 updated, 16 unchanged, 0 no longer in the workbook.");
  await expectNoHorizontalOverflow(page);
  await page.goto(`/business/${businessId}/settings/categories?locale=en`);
  await group("Income").locator("summary").click(firstCompile);
  await expect(row("Shop sales")).toBeVisible();

  await page.goto(`/business/${businessId}/settings/workbook?locale=es`);
  await expect(page.getByRole("heading", { level: 1, name: "El libro de tu contable" })).toBeVisible();
  const consejo = page.getByRole("region", { name: "Qué decirle a tu contable" });
  await expect(consejo).toContainText(/3 fórmulas de(l| el) libro apuntan a algo que se borró/);
  await expect(consejo).toContainText("Cash Float no se suma a las cuentas");
  await expect(page.getByRole("button", { name: "Reemplazar libro" })).toBeVisible();
  await expectNoHorizontalOverflow(page);
  await page.goto(`/business/${businessId}/settings/categories?locale=es`);
  const plan = page.getByRole("region", { name: "Tus categorías", exact: true });
  await expect(plan.locator("summary").filter({ hasText: "Ingresos" })).toBeVisible();
  await plan.locator("summary").filter({ hasText: /^Sin uso/ }).click();
  await expect(plan.getByRole("listitem").filter({ has: page.getByText("Motor - do not use", { exact: true }) })).toContainText("El libro indica que no se use.");
  await expect(plan.getByRole("listitem").filter({ has: page.getByText("Motor - do not use", { exact: true }) })).toContainText("Bloqueada");
  await expectNoHorizontalOverflow(page);

  await page.goto(`/business/${businessId}/settings/workbook?locale=en`);
  await expect(templateSection).toContainText("accounts-2026.xlsx");
  const notes = { name: "notes.txt", mimeType: "text/plain", buffer: Buffer.from("not a workbook") };
  const realResponse = await browserApiRequest(page, `/api/businesses/${businessId}/template`, { method: "POST", multipart: { file: notes } });
  expect(realResponse.status).toBe(415);
  expect(JSON.parse(realResponse.body).error.code).toBe("UNSUPPORTED_TEMPLATE_TYPE");
  await stubNextTemplateUpload(page, 415, "UNSUPPORTED_TEMPLATE_TYPE");
  await pickTemplate(page, notes, true);
  await expect(templateSection.getByRole("alert")).toContainText("This file is not an Excel workbook (.xlsx).");
});

test("a renamed heading in use is asked about once, with the answer already chosen", async ({ page, browserWithDiagnostics: browser }) => {
  const suffix = Date.now().toString();
  await signIn(page, `workbook-renamed-${suffix}@example.com`);
  const businessId = await createApprovedBusiness(browser, page, `Renamed Books ${suffix}`);
  await page.goto(`/business/${businessId}/settings/workbook?locale=en`);
  await pickTemplate(page, { name: "accounts.xlsx", mimeType: XLSX_TYPE, buffer: await buildSyntheticTemplate() }, false);
  await expectToast(page, "Workbook read.");
  await page.goto(`/business/${businessId}/settings/categories?locale=en`);
  await moreAction(page.getByRole("region", { name: "Your categories", exact: true }).getByRole("listitem").filter({ has: page.getByText("Premises", { exact: true }) }), "Rename");
  await page.getByLabel("New name for Premises").fill("Shop rent");
  await page.getByLabel("New name for Premises").press("Enter");
  await expectToast(page, "Renamed to Shop rent.");
  await page.goto(`/business/${businessId}/settings/workbook?locale=en`);

  const headings = SYNTHETIC_HEADINGS.map((heading) => (heading.value === "Premises" ? { ...heading, value: "Rent and rates" } : heading));
  await pickTemplate(page, { name: "accounts-new.xlsx", mimeType: XLSX_TYPE, buffer: await buildSyntheticTemplate({ headings }) }, true);
  const form = page.getByRole("form", { name: "What are they called now?" });
  await expect(form.getByLabel("Shop rent").locator("option:checked")).toHaveText("Rent and rates");
  await expectNoHorizontalOverflow(page);
  await form.getByRole("button", { name: "Continue" }).click();
  await expect(page.getByRole("region", { name: "The file", exact: true })).toContainText("accounts-new.xlsx");
  await expect(form).toHaveCount(0);
  await page.goto(`/business/${businessId}/settings/categories?locale=en`);
  await expect(page.getByRole("region", { name: "Your categories", exact: true })).toContainText("In the workbook: Rent and rates");
});
