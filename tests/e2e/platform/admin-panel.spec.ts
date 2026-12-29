import { expect, test } from "../fixtures";
import { signIn } from "../helpers/session";
import { createBusiness } from "../helpers/design-seed";
import { expectToast } from "../helpers/ui-gates";
import { seedAdminData } from "./admin-seed";


test("allows only active platform administrators into the global panel", async ({ browserWithDiagnostics: browser }) => {
  const seed = await seedAdminData(browser, `panel${Date.now().toString(36)}`);
  const ordinary = await browser.newPage();
  await signIn(ordinary, "task6-ordinary@example.com");
  await ordinary.goto("/admin");
  await expect(ordinary).toHaveURL(/\/portfolio/);
  await ordinary.close();

  const platformAdmin = await browser.newPage();
  await signIn(platformAdmin, "platform-admin-panel@example.com");
  await platformAdmin.goto("/admin");

  await expect(platformAdmin.getByRole("heading", { level: 1, name: "Platform administration" })).toBeVisible();
  for (const name of ["Businesses", "Projects", "Administrators"]) {
    await expect(platformAdmin.getByRole("link", { name, exact: true })).toBeVisible();
  }
  // The overview: four summary links and only what is waiting for a decision.
  const summaryLinks = platformAdmin.locator("main ul a");
  await expect(summaryLinks).toHaveCount(4);
  await expect(summaryLinks.nth(0)).toHaveAttribute("href", "/admin/businesses?status=pending&locale=en");
  await expect(platformAdmin.getByRole("heading", { level: 2, name: "Waiting for a decision" })).toBeVisible();
  await expect(platformAdmin.getByRole("table", { name: "Businesses", exact: true }).getByRole("row").filter({ hasText: seed.pendingBusiness.name })).toBeVisible();
  await expect(platformAdmin.getByRole("table", { name: "Projects", exact: true }).getByRole("row").filter({ hasText: seed.projectName })).toBeVisible();
  await expect(platformAdmin.getByRole("table", { name: "Businesses", exact: true }).getByRole("row").filter({ hasText: seed.activeBusiness.name })).toHaveCount(0);

  // Every record, with every status, is on its own section route.
  await platformAdmin.goto("/admin/businesses");
  await expect(platformAdmin.getByRole("heading", { level: 1, name: "Businesses", exact: true })).toBeVisible();
  const businesses = platformAdmin.getByRole("table", { name: "Businesses", exact: true });
  await expect(businesses.getByRole("row").filter({ hasText: seed.pendingBusiness.name })).toBeVisible();
  await expect(businesses.getByRole("row").filter({ hasText: seed.activeBusiness.name })).toContainText(seed.ownerEmail);
  await expect(platformAdmin.getByRole("button", { name: /^All \d/ })).toHaveAttribute("aria-pressed", "true");

  await platformAdmin.goto("/admin/projects");
  await expect(platformAdmin.getByRole("heading", { level: 1, name: "Projects", exact: true })).toBeVisible();
  await expect(platformAdmin.getByRole("table", { name: "Projects", exact: true }).getByRole("row").filter({ hasText: seed.projectName })).toContainText(seed.activeBusiness.name);

  await platformAdmin.goto("/admin/administrators");
  await expect(platformAdmin.getByRole("heading", { level: 1, name: "Administrators", exact: true })).toBeVisible();
  await expect(platformAdmin.getByRole("heading", { level: 2, name: "Platform administrators", exact: true })).toBeVisible();
  await expect(platformAdmin.getByRole("heading", { level: 2, name: "Business administrators", exact: true })).toBeVisible();
  await expect(platformAdmin.getByRole("list", { name: "Platform administrators", exact: true })).toBeVisible();
  const businessAdministrators = platformAdmin.getByRole("table", { name: "Administrators", exact: true });
  await expect(businessAdministrators.getByRole("row").filter({ hasText: seed.administratorEmail })).toContainText(seed.activeBusiness.name);

  // The overview links open the section already filtered, and the chips filter the table.
  await platformAdmin.goto("/admin/businesses?status=pending&locale=en");
  await expect(platformAdmin.getByRole("button", { name: /^Pending \d/ })).toHaveAttribute("aria-pressed", "true");
  await expect(businesses.getByRole("row").filter({ hasText: seed.activeBusiness.name })).toHaveCount(0);
  await platformAdmin.getByRole("button", { name: /^All \d/ }).click();
  await expect(businesses.getByRole("row").filter({ hasText: seed.activeBusiness.name })).toBeVisible();
  await platformAdmin.goto("/admin/businesses?status=nonsense");
  await expect(platformAdmin.getByRole("button", { name: /^All \d/ })).toHaveAttribute("aria-pressed", "true");
  await platformAdmin.close();
});

test("redirects an anonymous continuation request to login", async ({ browserWithDiagnostics: browser }) => {
  const anonymous = await browser.newPage();

  await anonymous.goto("/auth/continue");

  await expect(anonymous).toHaveURL(/\/login(?:\?|$)/);
  await anonymous.close();
});

test("rejects an invalid Firebase session cookie and redirects continuation to login", async ({ browserWithDiagnostics: browser }) => {
  const invalidSession = await browser.newPage();
  await invalidSession.context().addCookies([{
    name: "ledgerharbour_firebase_session",
    value: "invalid-firebase-session",
    url: "http://127.0.0.1:3100",
    httpOnly: true,
    sameSite: "Lax",
  }]);
  await expect.poll(async () => (
    await invalidSession.context().cookies()
  ).find(({ name }) => name === "ledgerharbour_firebase_session")?.value).toBe("invalid-firebase-session");

  await invalidSession.goto("/auth/continue");

  await expect(invalidSession).toHaveURL(/\/login(?:\?|$)/);
  await invalidSession.close();
});

test("continues platform administrators to admin and ordinary users to onboarding", async ({ browserWithDiagnostics: browser }) => {
  const admin = await browser.newPage();
  await signIn(admin, "platform-admin-panel@example.com");
  await admin.goto("/auth/continue");
  await expect(admin).toHaveURL(/\/admin(?:\?|$)/);
  await expect(admin.getByRole("heading", { name: "Platform administration" })).toBeVisible();
  await admin.close();

  const ordinary = await browser.newPage();
  await signIn(ordinary, "post-login-ordinary@example.com");
  await ordinary.goto("/auth/continue");
  await expect(ordinary).toHaveURL(/\/onboarding(?:\?|$)/);
  await ordinary.close();
});

test("confirms a business status action and refreshes the safe server DTO", async ({ browserWithDiagnostics: browser, diagnostics }) => {
  const requester = await browser.newPage();
  await signIn(requester, "task6-requester@example.com");
  const businessName = "E2E Platform Panel Harbour";
  await createBusiness(requester, businessName);

  const platformAdmin = await browser.newPage();
  await signIn(platformAdmin, "platform-admin-action@example.com");
  await platformAdmin.goto("/admin/businesses");
  const businessRow = platformAdmin.getByRole("row").filter({ hasText: businessName });
  await expect(businessRow).toBeVisible();
  await expect(businessRow).toContainText("task6-requester@example.com");
  const approveButton = businessRow.getByRole("button", { name: /Approve/ });
  await approveButton.click();
  const dialog = platformAdmin.getByRole("dialog");
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("heading", { name: `Approve ${businessName}?` })).toBeVisible();
  const date = dialog.getByLabel("Service ends");
  await expect(date).toBeVisible();
  // Everything is filled in, so the focus is on the answer. The date is one year from today.
  const answer = dialog.getByRole("button", { name: "Approve", exact: true });
  await expect(answer).toBeFocused();
  await expect(dialog.getByLabel("Reason")).toHaveValue("Approved");
  const nextYear = new Date();
  nextYear.setUTCFullYear(nextYear.getUTCFullYear() + 1);
  await expect(date).toHaveValue(new RegExp(`^${nextYear.getUTCFullYear()}-\\d{2}-\\d{2}$`));
  await platformAdmin.keyboard.press("Shift+Tab");
  expect(await platformAdmin.evaluate(() => document.activeElement === document.body || Boolean(document.activeElement?.closest("dialog")))).toBe(true);
  await platformAdmin.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(approveButton).toBeFocused();
  await approveButton.click();
  await expect(answer).toBeFocused();
  await date.fill("2030-01-01");

  let requestCount = 0;
  let requestSeen!: () => void;
  let releaseRequest!: () => void;
  const requestStarted = new Promise<void>((resolve) => { requestSeen = resolve; });
  const requestRelease = new Promise<void>((resolve) => { releaseRequest = resolve; });
  await platformAdmin.route("**/api/platform/businesses/*/approve", async (route) => {
    requestCount += 1;
    if (requestCount === 1) {
      await route.fulfill({ status: 409, contentType: "application/json", body: JSON.stringify({ error: { message: "Another administrator already decided this." } }) });
      return;
    }
    requestSeen();
    await requestRelease;
    await route.continue();
  });
  diagnostics.allowConsoleError(/409/);

  // An empty reason sends nothing and says so next to the field.
  await dialog.getByLabel("Reason").fill("");
  await dialog.getByRole("button", { name: "Approve", exact: true }).click();
  await expect(dialog.getByText("Write a reason.")).toBeVisible();
  expect(requestCount).toBe(0);
  await dialog.getByLabel("Reason").fill("Initial approval review");

  // A refusal from the server stays inside the dialog.
  await dialog.getByRole("button", { name: "Approve", exact: true }).click();
  await expect(dialog.getByRole("alert").filter({ hasText: "Another administrator already decided this." })).toBeVisible();
  await expect(dialog).toBeVisible();

  await dialog.getByRole("button", { name: "Approve", exact: true }).click();
  await requestStarted;
  await platformAdmin.keyboard.press("Escape");
  await expect(dialog).toBeVisible();
  expect(requestCount).toBe(2);
  releaseRequest();
  await expectToast(platformAdmin, `${businessName} is approved.`);
  await expect(dialog).toBeHidden();
  await expect(businessRow).toContainText("Active");
  await expect(businessRow).toContainText("task6-requester@example.com");
  await requester.close();
  await platformAdmin.close();
});
