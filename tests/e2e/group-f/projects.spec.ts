import { expect, test } from "../fixtures";
import { createApprovedBusiness } from "../helpers/business";
import { browserApiRequest } from "../helpers/browser-api";
import { VIEWPORTS, expectNoHorizontalOverflow, firstCompile, signIn } from "../experience/helpers";

test.describe.configure({ mode: "serial" });

for (const viewport of VIEWPORTS) {
  test(`projects: the owner asks for a project, sees a formatted date and the empty-name error, at ${viewport.name}`, async ({ browserWithDiagnostics: browser }) => {
    const stamp = `${viewport.width}-${Date.now()}`;
    const context = await browser.newContext({ viewport: { width: viewport.width, height: viewport.height } });
    const page = await context.newPage();
    await signIn(page, `projects-owner-${stamp}@example.com`);
    const businessId = await createApprovedBusiness(browser, page, `Projects Books ${viewport.width}`);

    await page.goto(`/business/${businessId}/projects?locale=en`);
    await expect(page.getByRole("heading", { level: 1, name: "Projects" })).toBeVisible(firstCompile);
    await expect(page.getByRole("heading", { name: "No projects yet" })).toBeVisible();

    // An empty name is the field's own error and the input gets focus; nothing is sent.
    await page.getByRole("button", { name: "Ask for a project" }).click();
    await page.getByRole("button", { name: "Ask for it" }).click();
    const nameField = page.getByLabel("Project name");
    await expect(nameField).toHaveAttribute("aria-invalid", "true");
    await expect(nameField).toBeFocused();
    await expect(page.getByRole("alert").filter({ hasText: "Enter a project name." })).toBeVisible();

    const projectName = `North region ${stamp}`;
    await nameField.fill(projectName);
    await page.getByRole("button", { name: "Ask for it" }).click();
    const row = page.locator("li.project-row").filter({ hasText: projectName });
    await expect(row.getByRole("heading", { name: projectName, exact: true })).toBeVisible();
    await expect(row.locator(".project-status")).toHaveText("Pending approval");
    await expect(row).toContainText(/Asked on \d{1,2} [A-Z][a-z]{2} \d{4}/);
    await expect(page.getByText("Request sent for")).toBeVisible();
    // The form closes once it is sent, and opens empty for the next one.
    await expect(nameField).toHaveCount(0);
    await page.getByRole("button", { name: "Ask for a project" }).click();
    await expect(nameField).toHaveValue("");

    // No raw timestamp is ever printed.
    expect(await page.locator("body").innerText()).not.toMatch(/\d{4}-\d{2}-\d{2}T/);
    await expectNoHorizontalOverflow(page, `${viewport.name} projects`);
    await context.close();
  });
}

test("projects: an accountant sees the read-only notice and no way to ask", async ({ browserWithDiagnostics: browser, diagnostics }) => {
  const stamp = `acct-${Date.now()}`;
  const ownerContext = await browser.newContext();
  const owner = await ownerContext.newPage();
  await signIn(owner, `projects-owner-${stamp}@example.com`);
  const businessId = await createApprovedBusiness(browser, owner, "Projects Read Only");
  await owner.goto(`/business/${businessId}/projects?locale=en`);
  await owner.getByRole("button", { name: "Ask for a project" }).click();
  await owner.getByLabel("Project name").fill("Visible to the accountant");
  await owner.getByRole("button", { name: "Ask for it" }).click();
  await expect(owner.locator("li.project-row").filter({ hasText: "Visible to the accountant" })).toBeVisible(firstCompile);

  const email = `projects-accountant-${stamp}@example.com`;
  const invited = await browserApiRequest(owner, `/api/businesses/${businessId}/invitations`, { method: "POST", data: { email, role: "accountant" } });
  expect(invited.status, invited.body).toBe(201);
  const token = new URL((JSON.parse(invited.body) as { link: string }).link).searchParams.get("token")!;

  // The projects list is refused to this role, so the browser logs the 403 once on purpose.
  diagnostics.allowConsoleError(/status of 403/);
  const accountantContext = await browser.newContext();
  const accountant = await accountantContext.newPage();
  await signIn(accountant, email);
  const accepted = await browserApiRequest(accountant, "/api/invitations/accept", { method: "POST", data: { token } });
  expect(accepted.status, accepted.body).toBeLessThan(300);

  await accountant.goto(`/business/${businessId}/projects?locale=en`);
  await expect(accountant.getByText("You can see the projects, but your role (Accountant) cannot ask for a new one.")).toBeVisible(firstCompile);
  await expect(accountant.getByRole("heading", { level: 1, name: "Projects" })).toBeVisible();
  await expect(accountant.getByRole("button", { name: /^Ask for/ })).toHaveCount(0);
  await expect(accountant.getByLabel("Project name")).toHaveCount(0);
  await ownerContext.close();
  await accountantContext.close();
});
