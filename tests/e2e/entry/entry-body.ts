import type { BrowserContext } from "@playwright/test";

import { expect, test } from "../fixtures";
import type { DiagnosticBrowser } from "../fixtures";
import type { GateViewport } from "../foundation/shell-body";
import { runUiGates } from "../helpers/ui-gates";
import { signIn } from "../helpers/session";
import { seedEntry, type EntrySeed } from "./entry-seed";

export { VIEWPORTS } from "../foundation/shell-body";

const firstCompile = { timeout: 90_000 };

async function hideDevIndicatorEverywhere(context: BrowserContext) {
  await context.addInitScript(() => {
    document.addEventListener("DOMContentLoaded", () => {
      const style = document.createElement("style");
      style.textContent = "nextjs-portal { display: none !important; }";
      document.head.appendChild(style);
    });
  });
}

/** The entry pages at one viewport: the UI gates on every page, and every function of the pages still works. */
export function registerEntryGates(viewport: GateViewport) {
  const { width, height, mobile } = viewport;
  let seed: EntrySeed;

  test.beforeAll(async ({ browser }) => {
    test.setTimeout(400_000);
    seed = await seedEntry(browser as unknown as DiagnosticBrowser, `${width}${Date.now().toString(36).slice(-4)}`);
  });

  async function open(browser: DiagnosticBrowser, state?: string) {
    const context = await browser.newContext({
      storageState: state ? JSON.parse(state) : undefined,
      viewport: { width, height }, userAgent: viewport.userAgent, isMobile: mobile, hasTouch: mobile, deviceScaleFactor: 1,
    });
    await hideDevIndicatorEverywhere(context);
    return { context, page: await context.newPage() };
  }

  const locales: Array<"en" | "es"> = width === 390 ? ["en", "es"] : ["en"];
  for (const locale of locales) {
    test(`${viewport.name} ${locale}: every entry page passes the UI gates`, async ({ browserWithDiagnostics: browser }) => {
      test.setTimeout(480_000);
      const publicPages = ["/", "/login", "/register"];
      const signedInPages = ["/onboarding", "/onboarding/create-business", "/onboarding/join-business", "/portfolio", "/invitations/accept"];
      const anonymous = await open(browser);
      for (const route of publicPages) {
        await anonymous.page.goto(`${route}?locale=${locale}`, { timeout: 180_000 });
        await expect(anonymous.page.locator("main h1"), route).toHaveCount(1, firstCompile);
        // The h1 is in the server HTML; the page's own title is set after hydration.
        await expect(anonymous.page).not.toHaveTitle(/^LedgerHarbour$/, firstCompile);
        await runUiGates(anonymous.page, width, { locale, wholePage: true });
      }
      await anonymous.context.close();
      const owner = await open(browser, seed.ownerState);
      for (const route of signedInPages) {
        await owner.page.goto(`${route}?locale=${locale}`, { timeout: 180_000 });
        await expect(owner.page.locator("main h1"), route).toHaveCount(1, firstCompile);
        await expect(owner.page).not.toHaveTitle(/^LedgerHarbour$/, firstCompile);
        await runUiGates(owner.page, width, { locale, wholePage: true });
      }
      await owner.context.close();
    });
  }

  test(`${viewport.name}: login and register keep every function`, async ({ browserWithDiagnostics: browser }) => {
    test.setTimeout(480_000);
    const { context, page } = await open(browser);
    await page.goto("/login?locale=en", { timeout: 180_000 });
    await expect(page.getByLabel("Work email")).toBeVisible(firstCompile);
    await expect(page.getByRole("button", { name: "Continue with email" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Continue with Google" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Go to home" })).toHaveAttribute("href", "/?locale=en");
    await expect(page.getByRole("link", { name: "Create an account" })).toHaveAttribute("href", "/register?locale=en");

    await page.getByLabel("Work email").fill("not-an-email");
    await page.getByRole("button", { name: "Continue with email" }).click();
    await expect(page.getByRole("alert").filter({ hasText: "Enter a valid email address." })).toBeVisible();
    await expect(page.getByLabel("Work email")).toHaveAttribute("aria-invalid", "true");

    const password = page.getByLabel("Password", { exact: true });
    await expect(password).toHaveAttribute("type", "password");
    await page.getByRole("button", { name: "Show password" }).click();
    await expect(password).toHaveAttribute("type", "text");

    await page.getByLabel("Work email").fill("");
    await page.getByRole("button", { name: "Forgot your password?" }).click();
    await expect(page.getByLabel("Work email")).toBeFocused();
    await page.getByLabel("Work email").fill("gate-reset@example.com");
    await page.getByRole("button", { name: "Forgot your password?" }).click();
    await expect(page.getByRole("status")).toContainText("If gate-reset@example.com has an account");

    // The password stays empty: the adapter path signs in without one.
    await page.getByLabel("Work email").fill(`gate-login-${width}@example.com`);
    await page.getByRole("button", { name: "Continue with email" }).click();
    await expect(page.getByRole("status")).toHaveCount(1);
    await expect(page.getByRole("status")).toContainText("Signed in as");

    await page.goto("/register?locale=en");
    await page.getByLabel("Work email").fill(`gate-register-${width}@example.com`);
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.getByRole("status")).toHaveCount(1);
    await expect(page.getByRole("status")).toContainText("Account ready for");
    await expect(page.getByRole("link", { name: "Go to sign in" })).toBeVisible();
    await expect(page.getByLabel("Work email")).toHaveCount(0);
    await context.close();
  });

  test(`${viewport.name}: onboarding, create and join keep every function`, async ({ browserWithDiagnostics: browser }) => {
    test.setTimeout(480_000);
    const { context, page } = await open(browser);
    const email = `gate-onboarding-${width}${Date.now().toString(36).slice(-4)}@example.com`;
    await signIn(page, email);
    await page.goto("/onboarding?locale=en", { timeout: 180_000 });
    await expect(page.getByRole("link", { name: "Create a new business" })).toHaveAttribute("href", /locale=en/, firstCompile);
    await expect(page.getByRole("link", { name: "Request to join an existing business" })).toHaveAttribute("href", /locale=en/);
    await expect(page.getByText(email)).toBeVisible();

    // Create a business: the result panel replaces the form and the id is never shown.
    await page.getByRole("link", { name: "Create a new business" }).click();
    const name = `Gate Books ${width}${Date.now().toString(36).slice(-4)}`;
    await page.getByLabel("Business name").fill(name);
    await page.getByRole("button", { name: "Submit request" }).click();
    await expect(page.getByRole("status")).toContainText(name, firstCompile);
    await expect(page.getByRole("status")).toContainText("Request sent");
    await expect(page.getByLabel("Business name")).toHaveCount(0);
    expect(await page.locator("main").innerText()).not.toMatch(/business-/);
    await page.getByRole("link", { name: "Back to start" }).click();
    await expect(page).toHaveURL(/\/onboarding\?/);
    await expect(page.getByRole("heading", { name: "Your requests" })).toBeVisible();
    await expect(page.getByText(name)).toBeVisible();
    await expect(page.getByText("Waiting", { exact: true })).toBeVisible();
    await page.goto("/auth/continue?locale=en");
    await expect(page).toHaveURL(/\/onboarding\?/);

    // Join: typing alone shows nothing; a search with no match and one with a match.
    await page.goto("/onboarding/join-business?locale=en");
    await page.getByLabel("Search by business name").fill("zzz-no-such-business");
    await expect(page.getByText("No business with that name")).toHaveCount(0);
    await page.getByRole("button", { name: "Search businesses" }).click();
    await expect(page.getByText("No business with that name")).toBeVisible();
    await page.getByLabel("Search by business name").fill(seed.active.name);
    await page.getByRole("button", { name: "Search businesses" }).click();
    const row = page.getByRole("listitem").filter({ hasText: seed.active.name });
    await expect(row.getByRole("button", { name: "Request to join" })).toBeVisible();
    await row.getByRole("button", { name: "Request to join" }).click();
    await expect(page.getByRole("status")).toContainText("Request submitted");
    await expect(row.getByRole("button")).toHaveCount(0);

    // Sign out ends on the login page.
    await page.goto("/onboarding?locale=en");
    await page.getByRole("button", { name: "Sign out" }).click();
    await expect(page).toHaveURL(/\/login/);
    await context.close();
  });

  test(`${viewport.name}: portfolio, invitation and continuation keep every function`, async ({ browserWithDiagnostics: browser }) => {
    test.setTimeout(480_000);
    const owner = await open(browser, seed.ownerState);
    await owner.page.goto("/portfolio?locale=en", { timeout: 180_000 });
    const open_ = owner.page.getByRole("link", { name: new RegExp(`Open business\\s*:?\\s*${seed.active.name}`) });
    await expect(open_).toBeVisible(firstCompile);
    await expect(open_).toContainText("Open business");
    await expect(open_).toHaveAttribute("href", `/business/${seed.active.id}?locale=en`);
    expect((await open_.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(43.5);
    await expect(owner.page.getByText("Your role: Owner")).toBeVisible();
    await expect(owner.page.getByText(/owner admin|owner_admin/i)).toHaveCount(0);
    // The request that is still waiting is listed apart from the businesses.
    await expect(owner.page.getByRole("heading", { name: "Waiting for approval" })).toBeVisible();
    await expect(owner.page.getByText(seed.pending.name)).toBeVisible();

    // A next that is not on the allowlist is ignored, and never copied.
    await owner.page.goto("/auth/continue?locale=en&next=%2F%2Fevil.example");
    await expect(owner.page).toHaveURL(/\/portfolio\?locale=en$/, firstCompile);
    await owner.context.close();

    // No token: a plain message and no Accept button.
    const invitee = await open(browser);
    await signIn(invitee.page, seed.accept.email);
    await invitee.page.goto("/invitations/accept?locale=en");
    await expect(invitee.page.getByText("This link is incomplete")).toBeVisible(firstCompile);
    await expect(invitee.page.getByRole("button", { name: /Accept/ })).toHaveCount(0);

    // A valid token: business and role are shown before accepting; accepting opens the business.
    await invitee.page.goto(`${seed.accept.path}&locale=en`);
    await expect(invitee.page.getByText(new RegExp(`${seed.active.name} invites you as Accountant`))).toBeVisible(firstCompile);
    await invitee.page.getByRole("button", { name: /Accept/ }).click();
    const openLink = invitee.page.getByRole("link", { name: `Open ${seed.active.name}` });
    await expect(openLink).toBeVisible(firstCompile);
    await openLink.click();
    await expect(invitee.page).toHaveURL(new RegExp(`/business/${seed.active.id}`), firstCompile);
    await invitee.context.close();

    // /auth/continue with a valid next goes to the invitation page with its token.
    const follower = await open(browser);
    await signIn(follower.page, seed.next.email);
    const token = new URL(seed.next.path, "http://local").searchParams.get("token") as string;
    await follower.page.goto(`/auth/continue?locale=en&next=${encodeURIComponent(`/invitations/accept?token=${token}`)}`);
    await expect(follower.page).toHaveURL(`/invitations/accept?token=${token}&locale=en`, firstCompile);
    await follower.context.close();
  });
}
