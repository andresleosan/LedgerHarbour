import type { BrowserContext, Page } from "@playwright/test";

import { expect, test } from "../fixtures";
import { browserApiRequest } from "../helpers/browser-api";
import { expectToast } from "../helpers/ui-gates";
import { seedF, type FSeed } from "./seed";

test.describe.configure({ mode: "serial" });
const firstCompile = { timeout: 120_000 };

let seed: FSeed;
const url = (path: string) => `/business/${seed.businessId}${path}?locale=en`;

test.beforeAll(async ({ browser }) => {
  test.setTimeout(600_000);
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
  test.setTimeout(300_000);
  const owner = await open(browser, "owner", { permissions: ["clipboard-read", "clipboard-write"] });
  const page = owner.page;
  await page.goto(url("/settings/members"), { timeout: 180_000 });
  await expect(page.getByRole("heading", { name: "Invite someone" })).toBeVisible(firstCompile);
  await page.getByLabel("Their email address").fill(`f-copy-${Date.now()}@example.com`);
  await page.getByRole("button", { name: "Send the invitation" }).click();
  const link = page.getByTestId("invitation-link");
  await expect(link).toBeVisible(firstCompile);
  await page.getByRole("button", { name: "Copy link" }).click();
  await expectToast(page, "Link copied.");
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe((await link.textContent())!.trim());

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
  await expect(waiting).toContainText("Withdrawn", firstCompile);
  await owner.context.close();
});

test("the archive link is the owner's: on Members and on Danger zone, and not the manager's", async ({ browserWithDiagnostics: browser }) => {
  test.setTimeout(300_000);
  const owner = await open(browser, "owner");
  for (const path of ["/settings/members", "/settings/danger-zone"]) {
    await owner.page.goto(url(path), { timeout: 180_000 });
    await expect(owner.page.locator('#main a[href$="/archive"]'), path).toHaveCount(1, firstCompile);
  }
  await owner.context.close();
  const manager = await open(browser, "manager");
  for (const path of ["/settings/members", "/settings/danger-zone"]) {
    await manager.page.goto(url(path), { timeout: 180_000 });
    await expect(manager.page.locator("#main h1")).toBeVisible(firstCompile);
    await expect(manager.page.locator('#main a[href$="/archive"]'), path).toHaveCount(0);
  }
  await manager.context.close();
});

test("a manager sees the bookkeepers' addresses and no one else's, with only Remove access to use", async ({ browserWithDiagnostics: browser }) => {
  test.setTimeout(300_000);
  const manager = await open(browser, "manager");
  const page = manager.page;
  await page.goto(url("/settings/members"), { timeout: 180_000 });
  await expect(listed(page).filter({ hasText: seed.emails.bookkeeper })).toBeVisible(firstCompile);
  await expect(page.locator("#main")).not.toContainText(seed.emails.owner);
  await expect(page.locator("#main")).not.toContainText(seed.emails.accountant);
  await expect(page.getByRole("button", { name: /^Transfer ownership/ })).toHaveCount(0);
  await expect(page.getByRole("button", { name: /^Make manager/ })).toHaveCount(0);
  await expect(page.getByRole("button", { name: /^Remove access for/ })).toHaveCount(2);
  await manager.context.close();
});

test("Members shows how many people wait, and Join requests approves once and rejects after a confirmation", async ({ browserWithDiagnostics: browser }) => {
  test.setTimeout(300_000);
  const owner = await open(browser, "owner");
  const page = owner.page;
  await page.goto(url("/settings/members"), { timeout: 180_000 });
  // The sidebar has a link of the same name: this is the row on the page.
  const row = page.locator("#main").getByRole("link", { name: /Join requests/ });
  await expect(row).toContainText("1 waiting", firstCompile);
  await row.click();
  await expect(page).toHaveURL(new RegExp(`/business/${seed.businessId}/members\\?locale=en`));
  const request = listed(page).filter({ hasText: seed.emails.applicant });
  await expect(request).toContainText("Wants to join as a Bookkeeper", firstCompile);

  const writes = watchWrites(page);
  await request.getByRole("button", { name: /^Reject request/ }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Cancel" }).click();
  await expect(request).toBeVisible();
  expect(writes).toEqual([]);
  await request.getByRole("button", { name: /^Reject request/ }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Reject" }).click();
  await expectToast(page, `Request from ${seed.emails.applicant} rejected.`);
  await expect(page.getByText("No one is waiting")).toBeVisible();

  // The applicant asks again; a double click on Approve sends one request.
  const applicant = await open(browser, "applicant");
  // The session cookie is Secure: the helper sends it to the http test server, which a bare page.request does not.
  await applicant.page.goto("/onboarding?locale=en", { timeout: 180_000 });
  const asked = await browserApiRequest(applicant.page, `/api/businesses/${seed.businessId}/join-requests`, { method: "POST", data: { requestedRole: "administrator" } });
  expect(asked.status, asked.body).toBe(201);
  await applicant.context.close();
  await page.reload();
  const again = listed(page).filter({ hasText: seed.emails.applicant });
  await expect(again).toBeVisible(firstCompile);
  const approves: string[] = [];
  page.on("request", (r) => { if (r.method() === "PATCH" && r.url().endsWith("/join-requests")) approves.push(r.url()); });
  await again.getByRole("button", { name: /^Approve request/ }).dblclick();
  await expectToast(page, `${seed.emails.applicant} can now open the business as a bookkeeper.`);
  expect(approves).toHaveLength(1);
  await owner.context.close();
});

test("each way to remove access asks first: Cancel sends nothing, Confirm removes the row", async ({ browserWithDiagnostics: browser }) => {
  test.setTimeout(480_000);
  const owner = await open(browser, "owner");
  const page = owner.page;
  await page.goto(url("/settings/members"), { timeout: 180_000 });
  const writes = watchWrites(page);

  // Make a bookkeeper a manager.
  const bookkeeper = listed(page).filter({ hasText: seed.emails.bookkeeper });
  await expect(bookkeeper).toBeVisible(firstCompile);
  await bookkeeper.getByRole("button", { name: /^Make manager/ }).click();
  await expect(page.getByRole("dialog")).toContainText(seed.emails.bookkeeper);
  await page.getByRole("dialog").getByRole("button", { name: "Cancel" }).click();
  expect(writes).toEqual([]);
  await bookkeeper.getByRole("button", { name: /^Make manager/ }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Make manager" }).click();
  await expectToast(page, `${seed.emails.bookkeeper} is now a manager.`);
  await expect(bookkeeper).toContainText("Manager");

  // Remove a manager, a bookkeeper and an accountant.
  for (const email of [seed.emails.manager, seed.emails.bookkeeper2, seed.emails.accountant]) {
    // The row of the member, not the row of the invitation that person accepted.
    const person = listed(page).filter({ hasText: email }).filter({ has: page.getByRole("button", { name: /^Remove access/ }) });
    await expect(person).toBeVisible();
    writes.length = 0;
    await person.getByRole("button", { name: new RegExp(`^Remove access for ${email}`) }).click();
    await expect(page.getByRole("dialog")).toContainText(email);
    await page.getByRole("dialog").getByRole("button", { name: "Cancel" }).click();
    await expect(person).toBeVisible();
    expect(writes, `Cancel for ${email}`).toEqual([]);
    await person.getByRole("button", { name: new RegExp(`^Remove access for ${email}`) }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Remove access" }).click();
    await expectToast(page, `Access removed for ${email}.`);
    await expect(person).toHaveCount(0);
    expect(writes.length, `Confirm for ${email}`).toBeGreaterThan(0);
  }
  await owner.context.close();
});
