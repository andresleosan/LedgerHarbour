import { expect, type Page } from "@playwright/test";

/**
 * The one sign-in every spec uses. Contract with the entry pages (group A): the login form is found by the label
 * "Work email", the button "Continue with email", and a status that contains "Signed in as".
 */
export async function signIn(page: Page, email: string): Promise<void> {
  await page.goto("/login");
  await page.getByLabel("Work email").fill(email);
  await page.getByRole("button", { name: "Continue with email" }).click();
  await expect(page.getByRole("status")).toContainText("Signed in as");
}
