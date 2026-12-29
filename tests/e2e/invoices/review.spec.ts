import { buildSyntheticTemplate } from "../../fixtures/workbook/synthetic-template";
import { expect, test } from "../fixtures";
import { createApprovedBusiness } from "../helpers/business";
import { browserApiRequest } from "../helpers/browser-api";
import { moreAction, openMore } from "../helpers/more-menu";
import { signIn as signInAs } from "../helpers/session";
import { expectToast } from "../helpers/ui-gates";

async function signIn(page: import("@playwright/test").Page) {
  await signInAs(page, "invoice-review-shell@example.com");
}

async function stubFetchResponse(page: import("@playwright/test").Page, path: string, status: number, body: unknown) {
  await page.evaluate(({ path, status, body }) => {
    const originalFetch = window.fetch.bind(window);
    let remaining = 1;
    window.fetch = async (input, init) => {
      const requestUrl = typeof input === "string" ? input : input instanceof Request ? input.url : input.toString();
      if (remaining > 0 && requestUrl.includes(path)) {
        remaining -= 1;
        return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
      }
      return originalFetch(input, init);
    };
  }, { path, status, body });
}

test.describe("invoice review workspace", () => {
  test("invoice list exposes filters, language controls, and responsive focus states", async ({ page }) => {
    await signIn(page);
    await page.goto("/business/demo-business/invoices");

    await expect(page.getByRole("heading", { level: 1, name: /invoices|facturas/i })).toBeVisible();
    await expect(page.getByRole("button", { name: /to review|por revisar/i })).toBeVisible();
    await expect(page.getByRole("button", { name: /not paid|sin pagar/i })).toBeVisible();
    await expect(page.getByRole("button", { name: /^(all|todas)( \(\d+\))?$/i })).toBeVisible();
    await page.locator(".shell-account-menu summary").click();
    await expect(page.getByRole("link", { name: /español|english/i }).first()).toBeVisible();
    await page.keyboard.press("Escape");

    await page.keyboard.press("Tab");
    await expect(page.locator(":focus")).toBeVisible();
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(page.getByRole("heading", { level: 1, name: "Supplier invoices" })).toBeVisible();
  });

  test("a load error on the review follows a later language change", async ({ page }) => {
    await signIn(page);
    // Answered inside the page, so the expected 404 is not a browser network error.
    await page.addInitScript(() => {
      const originalFetch = window.fetch.bind(window);
      window.fetch = async (input, init) => {
        const url = typeof input === "string" ? input : input instanceof Request ? input.url : input.toString();
        if (url.includes("/api/invoices/missing-invoice/review")) return new Response(JSON.stringify({ error: { code: "INVOICE_NOT_FOUND" } }), { status: 404, headers: { "Content-Type": "application/json" } });
        if (url.includes("/api/businesses/demo-business/")) return new Response("[]", { status: 200, headers: { "Content-Type": "application/json" } });
        return originalFetch(input, init);
      };
    });
    await page.goto("/business/demo-business/invoices/missing-invoice?locale=en");
    const loadError = page.locator(".lh-error");
    await expect(loadError).toContainText("This invoice is no longer available.");
    await page.locator(".shell-account-menu summary").click();
    await page.getByRole("link", { name: "Español" }).first().click();
    await expect(page).toHaveURL(/locale=es/);
    await expect(loadError).toContainText("Esta factura ya no está disponible.");
  });

  test("settings routes expose category and currency controls", async ({ page }) => {
    await signIn(page);
    await page.route("**/api/businesses/demo-business/categories", (route) => route.fulfill({ status: 200, contentType: "application/json", body: "[]" }));
    await page.route("**/api/businesses/demo-business/currencies", (route) => route.fulfill({ status: 200, contentType: "application/json", body: "[]" }));
    await page.route("**/api/businesses/demo-business/headings", (route) => route.fulfill({ status: 200, contentType: "application/json", body: "[]" }));
    await page.goto("/business/demo-business/settings/categories");
    await expect(page.getByRole("heading", { name: /categories|categorías/i, level: 1 })).toBeVisible();
    await expect(page.getByRole("button", { name: "Add category" })).toBeVisible();
    // The labels invoices used before are folded underneath, with everything that can be done to them.
    await page.locator("summary").filter({ hasText: "Old invoice labels" }).click();
    await expect(page.getByLabel(/category name|nombre de categoría/i)).toBeVisible();
    await expect(page.getByRole("button", { name: "Add category" })).toHaveCount(2);

    await page.goto("/business/demo-business/settings/currencies");
    await expect(page.getByRole("heading", { name: /currencies|monedas/i, level: 1 })).toBeVisible();
    await page.getByRole("button", { name: "Add currency" }).click();
    await expect(page.getByLabel(/currency name|nombre de moneda/i)).toBeVisible();
    await expect(page.getByLabel(/symbol|símbolo/i)).toBeVisible();
    await expect(page.getByLabel(/decimal places|decimales/i)).toBeVisible();
    await expect(page.getByLabel(/iso code|código ISO/i)).toBeVisible();
    await expect(page.getByRole("button", { name: "Add currency" })).toBeVisible();
  });

  test("settings pages support real category and currency mutations with localized conflicts", async ({ page, browserWithDiagnostics: browser }) => {
    await signIn(page);
    const suffix = Date.now().toString();
    await signInAs(page, `settings-${suffix}@example.com`);

    const createdBusinessId = await createApprovedBusiness(browser, page, `Settings Books ${suffix}`);

    await page.goto(`/business/${createdBusinessId}/settings/categories`);
    const categoryName = `E2E Category ${suffix}`;
    const oldLabels = page.locator("details").filter({ hasText: "Old invoice labels" });
    await oldLabels.locator("summary").click();
    await page.getByLabel(/category name|nombre de categoría/i).fill(categoryName);
    await oldLabels.getByRole("button", { name: /add category|añadir categoría/i }).click();
    const categoryList = page.getByRole("list", { name: "Old invoice labels" });
    await expect(categoryList.getByRole("listitem").filter({ hasText: categoryName })).toBeVisible();
    const duplicateCategory = await browserApiRequest(page, `/api/businesses/${createdBusinessId}/categories`, {
      method: "POST",
      data: { name: categoryName },
    });
    expect(duplicateCategory.status).toBe(409);
    await stubFetchResponse(page, `/api/businesses/${createdBusinessId}/categories`, 409, { error: { code: "CATEGORY_NAME_CONFLICT" } });
    await page.getByLabel(/category name|nombre de categoría/i).fill(categoryName);
    await oldLabels.getByRole("button", { name: /add category|añadir categoría/i }).click();
    // The duplicate message is the name field's own error, not a banner or a toast.
    await expect(page.getByLabel(/category name|nombre de categoría/i)).toHaveAttribute("aria-invalid", "true");
    await expect(page.getByRole("alert").filter({ hasText: /already exists|ya existe/i })).toBeVisible();
    const categoryItem = categoryList.getByRole("listitem").filter({ hasText: categoryName });
    await moreAction(categoryItem, /rename|renombrar/i);
    await page.getByLabel(/new name for|nuevo nombre para/i).fill("Renamed Category");
    await page.keyboard.press("Enter");
    const renamedCategoryItem = categoryList.getByRole("listitem").filter({ hasText: "Renamed Category" });
    await expect(renamedCategoryItem).toBeVisible();
    await expect(renamedCategoryItem.getByRole("button", { name: "More actions for Renamed Category" })).toBeFocused();
    // Stopping does not ask: it can be undone, from the toast that names the category or from its own «⋯».
    const stop = async () => {
      const sheet = await openMore(renamedCategoryItem);
      await expect(sheet).toContainText("Renamed Category");
      await sheet.getByRole("button", { name: /^(stop using|dejar de usar)$/i }).click();
    };
    await stop();
    await expect(renamedCategoryItem).toContainText(/not in use|sin uso/i);
    const stopped = page.locator(".lh-toast").filter({ hasText: "Renamed Category" });
    await stopped.getByRole("button", { name: "Undo" }).click();
    await expect(renamedCategoryItem).not.toContainText(/not in use|sin uso/i);
    await stop();
    await expect(renamedCategoryItem).toContainText(/not in use|sin uso/i);
    await moreAction(renamedCategoryItem, /use again|volver a usar/i);
    await expect(renamedCategoryItem).not.toContainText(/not in use|sin uso/i);
    await expect((await openMore(renamedCategoryItem)).getByRole("button", { name: /^(stop using|dejar de usar)$/i })).toBeVisible();

    await page.goto(`/business/${createdBusinessId}/settings/currencies`);
    const currencyName = `E2E Currency ${suffix}`;
    await page.getByRole("button", { name: /add currency|añadir moneda/i }).click();
    await page.getByLabel(/currency name|nombre de moneda/i).fill(currencyName);
    await page.getByLabel(/symbol|símbolo/i).fill("EC");
    await page.getByLabel(/decimal places|decimales/i).selectOption("2");
    await page.getByLabel(/iso code|código ISO/i).fill("EAB");
    await page.getByRole("button", { name: /add currency|añadir moneda/i }).click();
    const currencyItem = page.getByRole("list", { name: /your currencies|tus monedas/i }).getByRole("listitem").filter({ hasText: currencyName });
    await expect(currencyItem).toBeVisible();
    await expect(currencyItem).toContainText(/EAB/);
    await moreAction(currencyItem, /stop using|dejar de usar/i);
    const currencyDialog = page.getByRole("dialog");
    await expect(currencyDialog).toContainText(currencyName);
    await currencyDialog.getByRole("button", { name: /^(stop using|dejar de usar)$/i }).click();
    await expect(currencyItem).toContainText(/not in use|sin uso/i);
  });

  test("review saves and approves through the real review API without errors", async ({ page, browserWithDiagnostics: browser }) => {
    const suffix = Date.now().toString();
    await signInAs(page, `review-${suffix}@example.com`);
    const businessId = await createApprovedBusiness(browser, page, `Review Books ${suffix}`);
    // Approval needs a category from the business's chart of accounts, which comes from its template.
    const template = await browserApiRequest(page, `/api/businesses/${businessId}/template`, {
      method: "POST",
      multipart: { file: { name: "accounts.xlsx", mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", buffer: await buildSyntheticTemplate() } },
    });
    expect(template.status).toBeLessThan(300);

    await page.goto(`/business/${businessId}/upload?locale=en`);
    await page.locator('input[type="file"][multiple]').setInputFiles({
      name: "review-invoice.pdf",
      mimeType: "application/pdf",
      buffer: Buffer.from("%PDF-1.7\n1 0 obj\n<<>>\nendobj\nstartxref\n0\n%%EOF\n"),
    });
    await expect(page.getByRole("listitem").filter({ hasText: "review-invoice.pdf" })).toHaveAttribute("data-group", "review", { timeout: 90_000 });
    await page.getByRole("link", { name: /Review this invoice$/ }).click();
    await expect(page).toHaveURL(new RegExp(`/business/${businessId}/invoices/[^/?]+\\?locale=en$`));
    // The simple screen first (LH-082); this check is of the full form.
    await expect(page.getByTestId("simple-review")).toBeVisible();
    await page.goto(`${page.url()}&view=form`);
    await expect(page.getByRole("heading", { name: "What we read" })).toBeVisible();
    await expect(page.getByText("We are not sure we read this right.").first()).toBeVisible();

    await page.getByLabel(/supplier/i).fill("Corrected Supplier");
    await page.getByLabel(/invoice number/i).fill("REVIEW-001");
    await page.getByLabel(/notes/i).fill("Checked by finance");
    await page.getByLabel("Category", { exact: true }).selectOption({ label: "Premises" });
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expectToast(page, "Saved.");
    await expect(page.locator("#main").getByRole("alert")).toHaveCount(0);
    await expect(page.getByLabel(/supplier/i)).toHaveValue("Corrected Supplier");

    await page.getByRole("button", { name: "Approve invoice" }).click();
    await page.getByLabel("Not paid yet").check();
    await page.getByRole("button", { name: "Approve", exact: true }).click();
    await expectToast(page, "Invoice approved.");
    await expect(page.locator("#main").getByRole("alert")).toHaveCount(0);
    await expect(page.getByTestId("invoice-summary")).toContainText("REVIEW-001");
    await expect(page.getByRole("button", { name: "Approve invoice" })).toHaveCount(0);

    await page.reload();
    await expect(page.getByTestId("invoice-summary")).toContainText("Checked by finance");
    await expect(page.getByLabel(/notes/i)).toHaveCount(0);
  });
});
