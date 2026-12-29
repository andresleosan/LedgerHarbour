import { expect, test } from "../fixtures";

test("renders the English login and completes the test email flow without demo copy", async ({ browserWithDiagnostics: browser }) => {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await context.newPage();

  await page.goto("/login");
  await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Go to home" })).toHaveAttribute("href", "/?locale=en");
  await expect(page.getByRole("button", { name: /Continue with Google/ })).toBeVisible();
  await expect(page.getByRole("button", { name: "Sign in", exact: true })).toBeVisible();
  await expect(page.getByText("Development simulation")).toHaveCount(0);
  await expect(page.getByText(/Demo account/i)).toHaveCount(0);

  await page.getByLabel("Email", { exact: true }).fill("admin@admin.com");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByRole("status")).toHaveCount(1);
  await expect(page.getByRole("status")).toContainText("Signed in as");
  await expect.poll(async () => {
    const sessionCookie = (await context.cookies()).find(
      ({ name }) => name === "ledgerharbour_firebase_session",
    );
    return sessionCookie
      ? {
          httpOnly: sessionCookie.httpOnly,
          sameSite: sessionCookie.sameSite,
          path: sessionCookie.path,
        }
      : null;
  }).toEqual({ httpOnly: true, sameSite: "Lax", path: "/" });

  await page.getByLabel("Email", { exact: true }).fill("not-an-email");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByRole("alert").filter({ hasText: "Enter a valid email address." })).toBeVisible();
  await expect(page.getByLabel("Email", { exact: true })).toHaveAttribute("aria-invalid", "true");

  // The password is never checked on the client: the same page signs in again with it left empty.
  await page.getByLabel("Email", { exact: true }).fill("second@example.com");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("second@example.com");

  await page.getByRole("link", { name: "Español" }).click();
  await expect(page.getByRole("heading", { name: "Inicia sesión" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Entrar", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Continuar con Google" })).toBeVisible();
  await expect(page.getByText("o", { exact: true })).toBeVisible();
  await page.getByRole("link", { name: "English" }).click();
  await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();

  // Show and hide the password; forgot-password with an empty email points at the email field.
  const password = page.getByLabel("Password", { exact: true });
  await expect(password).toHaveAttribute("type", "password");
  await page.getByRole("button", { name: "Show password" }).click();
  await expect(password).toHaveAttribute("type", "text");
  await page.getByLabel("Email", { exact: true }).fill("");
  await page.getByRole("button", { name: "Forgot your password?" }).click();
  await expect(page.getByLabel("Email", { exact: true })).toBeFocused();
  await expect(page.getByRole("alert").filter({ hasText: "Write your email here first." })).toBeVisible();
  await page.getByLabel("Email", { exact: true }).fill("reset@example.com");
  await page.getByRole("button", { name: "Forgot your password?" }).click();
  await expect(page.getByRole("status")).toContainText("If reset@example.com has an account");

  await context.close();
});

test("keeps the login usable without horizontal overflow on mobile", async ({ browserWithDiagnostics: browser }) => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page = await context.newPage();

  await page.goto("/login");
  await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
  await expect(page.locator("html")).toHaveJSProperty("scrollWidth", await page.evaluate(() => document.documentElement.clientWidth));

  await context.close();
});

test("renders register without demo status", async ({ browserWithDiagnostics: browser }) => {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await context.newPage();

  await page.goto("/register");
  await expect(page.getByRole("heading", { name: "Create your account" })).toBeVisible();
  await expect(page.getByText("Development mode only. No production account will be created.")).toHaveCount(0);
  await expect(page.getByLabel("Email", { exact: true })).toBeVisible();

  // A new address: the form is replaced by the result panel. The adapter marks every address verified, so no mail is sent.
  await page.getByLabel("Email", { exact: true }).fill("new-owner@example.com");
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page.getByRole("status")).toHaveCount(1);
  await expect(page.getByRole("status")).toContainText("Account ready for new-owner@example.com");
  await expect(page.getByRole("link", { name: "Go to sign in" })).toBeVisible();
  await expect(page.getByLabel("Email", { exact: true })).toHaveCount(0);

  await context.close();
});
