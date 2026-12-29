import { expect, type Page } from "@playwright/test";

/**
 * The one sign-in every spec uses. Contract with the entry pages (group A): the login form is found by the label
 * "Email", the button "Sign in", and a status that contains "Signed in as".
 */
export async function signIn(page: Page, email: string): Promise<void> {
  await page.goto("/login");
  await page.getByLabel("Email", { exact: true }).fill(email);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("Signed in as");
}
