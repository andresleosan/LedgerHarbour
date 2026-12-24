import { expect, test } from "../fixtures";
import { createApprovedBusiness } from "../helpers/business";
import { signIn } from "../helpers/session";

test("an address that is no page says so in both languages, with a way home, and inside a business keeps its menu", async ({ page, browserWithDiagnostics: browser }) => {
  await signIn(page, `not-found-${Date.now()}@example.com`);
  const businessId = await createApprovedBusiness(browser, page, `Not Found Books ${Date.now()}`);
  await page.goto(`/business/${businessId}/nothing-here?locale=es`);
  await expect(page.getByRole("heading", { level: 1, name: "No encontramos esta página" })).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Espacio de trabajo" })).toBeVisible();
  await page.locator("#main").getByRole("link", { name: "Ir a Inicio" }).click();
  await expect(page).toHaveURL(new RegExp(`/business/${businessId}(/setup)?\\?locale=es`));

  // Read without the page's console gate: a browser logs every 404 it meets.
  const outside = await page.request.get("/nothing-here?locale=en");
  expect(outside.status()).toBe(404);
  const text = await outside.text();
  expect(text).toContain("We could not find this page");
  expect(text).toContain("Go to Home");
});
