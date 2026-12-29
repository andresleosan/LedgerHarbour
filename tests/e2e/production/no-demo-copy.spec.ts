import { expect, test } from "../fixtures";

const forbiddenCopy = /open demo|demo account|development simulation|simulated google|fake ocr/i;

test("public landing and auth pages contain no demo copy", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Know what you owe, and when." })).toBeVisible();
  await expect(page.locator("body")).not.toContainText(forbiddenCopy);
  await page.getByRole("link", { name: "Español", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Ten claro qué debes y cuándo." })).toBeVisible();
  await expect(page.locator("body")).not.toContainText(forbiddenCopy);
  await page.getByRole("link", { name: "English", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Know what you owe, and when." })).toBeVisible();
  await expect(page.locator("body")).not.toContainText(forbiddenCopy);

  await page.goto("/login");
  await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
  await expect(page.locator("body")).not.toContainText(forbiddenCopy);
  await page.getByRole("link", { name: "Español", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Inicia sesión" })).toBeVisible();
  await expect(page.locator("body")).not.toContainText(forbiddenCopy);
  await page.getByRole("link", { name: "English", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
  await expect(page.locator("body")).not.toContainText(forbiddenCopy);

  await page.goto("/register");
  await expect(page.getByRole("heading", { name: "Create your account" })).toBeVisible();
  await expect(page.locator("body")).not.toContainText(forbiddenCopy);
  await page.getByRole("link", { name: "Español", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Crea tu cuenta" })).toBeVisible();
  await expect(page.locator("body")).not.toContainText(forbiddenCopy);
  await page.getByRole("link", { name: "English", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Create your account" })).toBeVisible();
  await expect(page.locator("body")).not.toContainText(forbiddenCopy);
});
