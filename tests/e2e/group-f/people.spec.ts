import type { BrowserContext, Page } from "@playwright/test";

import { expect, test } from "../fixtures";
import { browserApiRequest } from "../helpers/browser-api";
import { expectToast } from "../helpers/ui-gates";
import { seedF, type FSeed } from "./seed";

test.describe.configure({ mode: "serial" });
const firstCompile = { timeout: 90_000 };

let seed: FSeed;
const url = (path: string) => `/business/${seed.businessId}${path}?locale=en`;

test.beforeAll(async ({ browser }) => {
  seed = await seedF(browser, `p${Date.now().toString(36).slice(-5)}`);
});

type Browser = import("../fixtures").DiagnosticBrowser;
async function open(browser: Browser, who: keyof FSeed["states"], extra: { permissions?: string[] } = {}): Promise<{ context: BrowserContext; page: Page }> {
  const context = await browser.newContext({ storageState: JSON.parse(seed.states[who]), viewport: { width: 1280, height: 900 }, permissions: extra.permissions });
  return { context, page: await context.newPage() };
}
const listed = (page: Page) => page.locator("#main").getByRole("listitem");
function watchWrites(page: Page) {
  const writes: string[] = [];
  page.on("request", (request) => { if (["PATCH", "DELETE"].includes(request.method())) writes.push(`${request.method()} ${new URL(request.url()).pathname}`); });
  return writes;
}

test("the owner copies the invitation link and withdraws a waiting invitation after a confirmation", async ({ browserWithDiagnostics: browser }) => {
  const owner = await open(browser, "owner", { permissions: ["clipboard-read", "clipboard-write"] });
  const page = owner.page;
  await page.goto(url("/settings/members"), { timeout: 90_000 });
  // Others already have access, so the form waits behind its button.
  await page.getByRole("button", { name: "Invite someone" }).click(firstCompile);
  await expect(page.getByRole("heading", { name: "Invite someone" })).toBeVisible();
  await page.getByLabel("Their email address").fill(`f-copy-${Date.now()}@example.com`);
  await page.getByRole("button", { name: "Send the invitation" }).click();
  const link = page.getByTestId("invitation-link");
  await expect(link).toBeVisible(firstCompile);
  await page.getByRole("button", { name: "Copy link" }).click();
  await expectToast(page, "Link copied.");
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe((await link.textContent())!.trim());

  await page.getByRole("button", { name: "Invite someone else" }).click();
  const bad = page.getByLabel("Their email address");
  await bad.fill("not-an-address");
  await page.getByRole("button", { name: "Send the invitation" }).click();
  await expect(page.getByText("Enter a full email address, such as name@example.com.")).toBeVisible();

  const waiting = listed(page).filter({ hasText: seed.emails.pendingInvite });
  const writes = watchWrites(page);
  await waiting.getByRole("button", { name: /^Withdraw/ }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText(seed.emails.pendingInvite);
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(waiting).toContainText("Open until");
  expect(writes).toEqual([]);
  await waiting.getByRole("button", { name: /^Withdraw/ }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Withdraw" }).click();
  // It leaves the ones waiting for an answer and stays with the past ones.
  await page.locator("summary", { hasText: /^Past invitations \(\d+\)$/ }).click(firstCompile);
  await expect(waiting).toBeVisible();
  await expect(waiting).toContainText("Withdrawn");
  await owner.context.close();
});

test("the archive link is on Backup and closing, for the owner and not the manager", async ({ browserWithDiagnostics: browser }) => {
  for (const [who, count] of [["owner", 1], ["manager", 0]] as const) {
    const { context, page } = await open(browser, who);
    await page.goto(url("/settings/danger-zone"), { timeout: 90_000 });
    await expect(page.locator("#main h1")).toBeVisible(firstCompile);
    await expect(page.locator('#main a[href$="/archive"]'), who).toHaveCount(count, firstCompile);
    await context.close();
  }
});

test("a manager sees the bookkeepers' addresses and no one else's, with only Remove access to use", async ({ browserWithDiagnostics: browser }) => {
  const manager = await open(browser, "manager");
  const page = manager.page;
  await page.goto(url("/settings/members"), { timeout: 90_000 });
  await expect(listed(page).filter({ hasText: seed.emails.bookkeeper })).toBeVisible(firstCompile);
  await expect(page.locator("#main")).not.toContainText(seed.emails.owner);
  await expect(page.locator("#main")).not.toContainText(seed.emails.accountant);
  await expect(page.getByRole("button", { name: /^More actions for/ })).toHaveCount(2);
  for (const email of [seed.emails.bookkeeper, seed.emails.bookkeeper2]) {
    await page.getByRole("button", { name: `More actions for ${email}`, exact: true }).click();
    await expect(page.getByRole("dialog").locator(".lh-more-list").getByRole("button")).toHaveText(["Remove access"]);
    await page.keyboard.press("Escape");
  }
  await manager.context.close();
});

test("People shows how many people wait, and Join requests approves once after a confirmation and rejects at once", async ({ browserWithDiagnostics: browser }) => {
  const owner = await open(browser, "owner");
  const page = owner.page;
  await page.goto(url("/settings/members"), { timeout: 90_000 });
  const row = page.locator("#main").getByRole("link", { name: /Join requests/ });
  await expect(listed(page).filter({ hasText: "Join requests" })).toContainText("1 waiting", firstCompile);
  await row.click();
  await expect(page).toHaveURL(new RegExp(`/business/${seed.businessId}/members\\?locale=en`));
  const request = listed(page).filter({ hasText: seed.emails.applicant });
  await expect(request).toContainText("Wants to join as a Bookkeeper", firstCompile);

  const writes = watchWrites(page);
  // Letting someone in asks first; turning them down does not, because they can ask again.
  await request.getByRole("button", { name: /^Approve request/ }).click();
  await expect(page.getByRole("dialog")).toContainText(seed.emails.applicant);
  await page.getByRole("dialog").getByRole("button", { name: "Cancel" }).click();
  await expect(request).toBeVisible();
  expect(writes).toEqual([]);
  await request.getByRole("button", { name: /^Reject request/ }).click();
  await expectToast(page, `Request from ${seed.emails.applicant} rejected.`);
  await expect(page.getByText("No one is waiting")).toBeVisible();

  // The applicant asks again; a double click on the answer sends one request.
  const applicant = await open(browser, "applicant");
  // The session cookie is Secure: the helper sends it to the http test server, which a bare page.request does not.
  await applicant.page.goto("/onboarding?locale=en", { timeout: 90_000 });
  const asked = await browserApiRequest(applicant.page, `/api/businesses/${seed.businessId}/join-requests`, { method: "POST", data: { requestedRole: "administrator" } });
  expect(asked.status, asked.body).toBe(201);
  await applicant.context.close();
  await page.reload();
  const again = listed(page).filter({ hasText: seed.emails.applicant });
  await expect(again).toBeVisible(firstCompile);
  const approves: string[] = [];
  page.on("request", (r) => { if (r.method() === "PATCH" && r.url().endsWith("/join-requests")) approves.push(r.url()); });
  await again.getByRole("button", { name: /^Approve request/ }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Let them in" }).dblclick();
  await expectToast(page, `${seed.emails.applicant} can now open the business as a bookkeeper.`);
  expect(approves).toHaveLength(1);
  await owner.context.close();
});

test("each way to remove access asks first: Cancel sends nothing, Confirm removes the row", async ({ browserWithDiagnostics: browser }) => {
  const owner = await open(browser, "owner");
  const page = owner.page;
  await page.goto(url("/settings/members"), { timeout: 90_000 });
  const writes = watchWrites(page);

  const more = async (email: string, action: string) => {
    await page.getByRole("button", { name: `More actions for ${email}`, exact: true }).click();
    await page.getByRole("dialog").getByRole("button", { name: action, exact: true }).click();
  };

  // Make a bookkeeper a manager.
  const bookkeeper = listed(page).filter({ hasText: seed.emails.bookkeeper });
  await expect(bookkeeper).toBeVisible(firstCompile);
  await more(seed.emails.bookkeeper, "Make manager");
  await expect(page.getByRole("dialog")).toContainText(seed.emails.bookkeeper);
  await page.getByRole("dialog").getByRole("button", { name: "Cancel" }).click();
  expect(writes).toEqual([]);
  await more(seed.emails.bookkeeper, "Make manager");
  await page.getByRole("dialog").getByRole("button", { name: "Make manager" }).click();
  await expectToast(page, `${seed.emails.bookkeeper} is now a manager.`);
  await expect(bookkeeper).toContainText("Manager");

  // Remove a manager, a bookkeeper and an accountant.
  for (const email of [seed.emails.manager, seed.emails.bookkeeper2, seed.emails.accountant]) {
    // The row of the member, not the row of the invitation that person accepted.
    const person = listed(page).filter({ hasText: email }).filter({ has: page.getByRole("button", { name: /^More actions for/ }) });
    await expect(person).toBeVisible();
    writes.length = 0;
    await more(email, "Remove access");
    await expect(page.getByRole("dialog")).toContainText(email);
    await page.getByRole("dialog").getByRole("button", { name: "Cancel" }).click();
    await expect(person).toBeVisible();
    expect(writes, `Cancel for ${email}`).toEqual([]);
    await more(email, "Remove access");
    await page.getByRole("dialog").getByRole("button", { name: "Remove access" }).click();
    await expectToast(page, `Access removed for ${email}.`);
    await expect(person).toHaveCount(0);
    expect(writes.length, `Confirm for ${email}`).toBeGreaterThan(0);
  }
  await owner.context.close();
});
