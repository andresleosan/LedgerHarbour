import type { Page } from "@playwright/test";

import { buildSyntheticTemplate } from "../../fixtures/workbook/synthetic-template";
import { expect, test } from "../fixtures";
import { browserApiRequest } from "../helpers/browser-api";
import { createApprovedBusiness } from "../helpers/business";
import { signIn } from "../helpers/session";
import { expectToast, hideDevIndicator, runUiGates } from "../helpers/ui-gates";

const XLSX_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
// The dev server compiles the template route and the ledger routes on first use.
const firstCompile = { timeout: 90_000 };

type Chart = { accounts: Array<{ key: string; name: string; type: string; isActive: boolean }>; headingMap: Record<string, string> };

async function readChart(page: Page, businessId: string): Promise<Chart> {
  const response = await browserApiRequest(page, `/api/businesses/${businessId}/ledger/accounts`);
  expect(response.status).toBe(200);
  return JSON.parse(response.body) as Chart;
}

test("owner connects, disconnects, renames and adds book categories; only the saving control is busy", async ({ page, browserWithDiagnostics: browser }) => {
  const suffix = Date.now().toString();
  await signIn(page, `chart-${suffix}@example.com`);
  const businessId = await createApprovedBusiness(browser, page, `Chart Books ${suffix}`);

  const upload = await browserApiRequest(page, `/api/businesses/${businessId}/template`, {
    method: "POST",
    multipart: { file: { name: "accounts-2026.xlsx", mimeType: XLSX_TYPE, buffer: await buildSyntheticTemplate() } },
  });
  expect(upload.status).toBe(200);

  const chart = await readChart(page, businessId);
  const expenses = chart.accounts.filter((account) => account.type === "expense" && account.isActive && !account.key.startsWith("bank:"));
  expect(expenses.length).toBeGreaterThan(2);
  const [first, second] = expenses;

  await page.goto(`/business/${businessId}/settings/chart?locale=en`);
  await expect(page.getByRole("heading", { level: 1, name: "Where categories add up" })).toBeVisible(firstCompile);
  await expect(page.getByRole("link", { name: /back/i })).toHaveCount(0);

  // The headings card: the summary counts what is left, and the add form and the groups start closed.
  const headingsCard = page.getByRole("region", { name: "Link your categories" });
  await expect(headingsCard).toContainText(/\d+ of \d+ categories are not linked yet\./, firstCompile);
  await expect(page.locator("details.lh-disclosure[open]")).toHaveCount(0);
  const costsGroup = page.locator("details.lh-disclosure").filter({ has: page.locator("summary", { hasText: /^Costs \(\d+\)$/ }) });
  await expect(costsGroup).toHaveCount(1);

  const selects = headingsCard.getByRole("combobox");
  const premises = headingsCard.getByLabel("Premises", { exact: true });
  const phone = headingsCard.getByLabel("Phone", { exact: true });
  await expect(premises).toHaveValue("");
  await expect(phone).toHaveValue("");
  const labelsBefore = await headingsCard.locator("label.lh-field-label").allTextContents();
  const unconnectedBefore = Number(/(\d+) of \d+ categories are not linked/.exec(await headingsCard.innerText())![1]);

  // Connect a heading: the toast names both, the count goes down, the order does not change.
  await premises.selectOption(first.key);
  await expectToast(page, `Premises now adds up into ${first.name}.`);
  await expect(premises).toHaveValue(first.key);
  await expect(headingsCard).toContainText(unconnectedBefore > 1 ? `${unconnectedBefore - 1} of ` : "Every category is linked.");
  await expect(headingsCard.locator("label.lh-field-label")).toHaveText(labelsBefore);
  expect(Object.values((await readChart(page, businessId)).headingMap)).toContain(first.key);

  // Disconnect it again: another toast, the count is back, still no reordering.
  await premises.selectOption("");
  await expectToast(page, "Premises is no longer linked.");
  await expect(headingsCard).toContainText(`${unconnectedBefore} of `);
  await expect(headingsCard.locator("label.lh-field-label")).toHaveText(labelsBefore);
  await expect(premises).toHaveValue("");

  // Per-control busy: while one heading saves (route held for 500 ms), another select stays usable.
  await page.route("**/ledger/headings/*", async (route) => {
    if (route.request().method() === "PUT") await new Promise((resolve) => setTimeout(resolve, 500));
    await route.continue();
  });
  await premises.selectOption(first.key);
  await expect(premises).toBeDisabled();
  await expect(phone).toBeEnabled();
  expect(await selects.count()).toBeGreaterThan(2);
  await expectToast(page, `Premises now adds up into ${first.name}.`);
  await expect(premises).toBeEnabled();
  await page.unroute("**/ledger/headings/*");

  // Rename a category inline; it is also what the heading select now shows.
  await costsGroup.locator("summary").click();
  await costsGroup.getByRole("button", { name: `More actions for ${first.name}`, exact: true }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Rename" }).click();
  const renameInput = page.getByLabel(`New name for ${first.name}`);
  await expect(renameInput).toBeFocused();
  await renameInput.fill(`Shop premises ${suffix}`);
  await page.getByRole("button", { name: "Save" }).click();
  await expectToast(page, `Renamed to Shop premises ${suffix}.`);
  await expect(costsGroup.locator(".lh-row-title", { hasText: `Shop premises ${suffix}` })).toBeVisible();
  await expect(page.getByRole("button", { name: `More actions for Shop premises ${suffix}` })).toBeFocused();
  await expect(premises.locator("option", { hasText: `Shop premises ${suffix}` })).toHaveCount(1);

  // Add your own category: both validation messages first, then a real save.
  const addForm = page.locator("details.lh-disclosure").filter({ has: page.locator("summary", { hasText: "Add your own category" }) });
  await addForm.locator("summary").click();
  await addForm.getByRole("button", { name: "Add category" }).click();
  await expect(addForm).toContainText("Write a name for the category.");
  await expect(addForm).toContainText("Choose the category it goes under.");
  await addForm.getByLabel("Name").fill(`Van wash ${suffix}`);
  await addForm.getByLabel("Goes under").selectOption(second.key);
  await addForm.getByRole("button", { name: "Add category" }).click();
  await expectToast(page, `Added: Van wash ${suffix}.`);
  await expect(premises.locator("option", { hasText: `Van wash ${suffix}` })).toHaveCount(1);
  await expect(costsGroup.locator(".lh-row-title", { hasText: `Van wash ${suffix}` })).toBeVisible();
  await expect(costsGroup.getByText("Your own", { exact: true })).toBeVisible();

  // The UI gate at both widths, with the Costs group open.
  await hideDevIndicator(page);
  for (const width of [390, 1280]) {
    await page.setViewportSize({ width, height: 844 });
    await runUiGates(page, width, { wholePage: false });
  }
});

test("a business without a workbook shows the empty state with a link to the workbook page", async ({ page, browserWithDiagnostics: browser }) => {
  const suffix = Date.now().toString();
  await signIn(page, `chart-empty-${suffix}@example.com`);
  const businessId = await createApprovedBusiness(browser, page, `Chart Empty ${suffix}`);
  await page.goto(`/business/${businessId}/settings/chart?locale=en`);
  await expect(page.getByRole("heading", { name: "No categories to link yet" })).toBeVisible(firstCompile);
  await page.getByRole("link", { name: "Your accountant's workbook" }).click();
  await expect(page).toHaveURL(`/business/${businessId}/settings/workbook?locale=en`, firstCompile);
});
