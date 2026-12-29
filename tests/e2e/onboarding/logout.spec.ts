import { expect, test } from "../fixtures";

test("logs out from onboarding, clears the session, and redirects to login", async ({ page, context }) => {
  await page.goto("/login");
  await page.getByLabel("Email", { exact: true }).fill("logout-onboarding@example.com");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("Signed in as");

  await page.goto("/onboarding");
  await expect(page.getByRole("button", { name: "Sign out" })).toBeVisible();
  // The header shows which account is signed in.
  await expect(page.getByText("logout-onboarding@example.com")).toBeVisible();
  await page.getByRole("button", { name: "Sign out" }).click();

  await expect(page).toHaveURL(/\/login(?:\?|$)/);
  await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
  await expect.poll(async () =>
    (await context.cookies()).some(({ name }) => name === "ledgerharbour_firebase_session"),
  ).toBe(false);
});
