import { api } from "../capture/capture-helpers";
import { expect, test } from "../fixtures";
import { createApprovedBusiness } from "../helpers/business";
import { moreAction } from "../helpers/more-menu";
import { signIn } from "../helpers/session";
import { expectToast } from "../helpers/ui-gates";
import { relayFetches } from "./relay-fetch";

const firstCompile = { timeout: 90_000 };
const relayedPaths = /^\/api\/(businesses\/[^/]+\/documents|documents\/[^/]+\/(process|as-invoice))$/;
const pdf = (name: string) => ({ name, mimeType: "application/pdf", buffer: Buffer.from(`%PDF-1.7\n% ${name}\n1 0 obj\n<<>>\nendobj\nstartxref\n0\n%%EOF\n`) });

test("«Not needed» has a way back, at once and later from Documents", async ({ page, browserWithDiagnostics: browser }) => {
  test.setTimeout(240_000);
  const suffix = Date.now().toString();
  await signIn(page, `set-aside-${suffix}@example.com`);
  const businessId = await createApprovedBusiness(browser, page, `Set Aside ${suffix}`);
  await relayFetches(page, relayedPaths);
  await page.goto(`/business/${businessId}/upload?locale=en`);
  await page.locator('input[type="file"][multiple]').setInputFiles(pdf("fail-reading-aside.pdf"));
  await expect(page.getByRole("listitem").filter({ hasText: "fail-reading-aside.pdf" })).toHaveAttribute("data-group", "help", firstCompile);

  await page.goto(`/business/${businessId}/inbox?locale=en`);
  const paper = page.getByTestId("unread-paper").filter({ hasText: "fail-reading-aside.pdf" });
  const aside = paper.getByRole("button", { name: /^Not needed/ });
  await aside.click(firstCompile);
  await expect(paper).toHaveCount(0);
  await page.locator(".lh-toast").getByRole("button", { name: "Undo" }).click();
  await expect(paper, "as it was, not on its way to be read again").toBeVisible(firstCompile);
  await expect(paper.getByRole("button", { name: /^Read it again|^Read again/ })).toBeVisible();

  await aside.click();
  await expect(paper).toHaveCount(0);
  await page.goto(`/business/${businessId}/documents?locale=en`);
  const others = page.locator("#other-papers");
  await expect(others.getByRole("listitem")).toHaveCount(1, firstCompile);
  await moreAction(others.getByRole("listitem"), "It is an invoice");
  await expectToast(page, "Back with your invoices.");
  await expect(page.getByTestId("document-row").filter({ hasText: "fail-reading-aside.pdf" })).toBeVisible(firstCompile);
  await expect(others).toHaveCount(0);
});

test("who only consults is told so on the upload page, with nothing to press; and a session that ended stops the questions", async ({ page, diagnostics, browserWithDiagnostics: browser }) => {
  test.setTimeout(240_000);
  const suffix = Date.now().toString();
  await signIn(page, `ended-${suffix}@example.com`);
  const businessId = await createApprovedBusiness(browser, page, `Ended ${suffix}`);
  await page.goto(`/business/${businessId}/upload?locale=en`);
  const invite = await api<{ path?: string; link?: string }>(page, `/api/businesses/${businessId}/invitations`, "POST", { email: `looks-${suffix}@example.com`, role: "accountant" });
  const looks = await browser.newContext();
  const viewer = await looks.newPage();
  await signIn(viewer, `looks-${suffix}@example.com`);
  const path = invite.path ?? new URL(invite.link!).pathname + new URL(invite.link!).search;
  await viewer.goto(`${path}${path.includes("?") ? "&" : "?"}locale=en`);
  await viewer.getByRole("button", { name: "Accept" }).click(firstCompile);
  // Accepting opens the business.
  await expect(viewer).toHaveURL(new RegExp(`/business/${businessId}\\?`), firstCompile);
  await expect(viewer.locator("#main h1")).toBeAttached(firstCompile);
  await viewer.goto(`/business/${businessId}/upload?locale=en`);
  await expect(viewer.locator("#main").getByRole("heading", { level: 1 })).toBeVisible(firstCompile);
  await expect(viewer.locator("#main")).toContainText("Your access here is only for looking");
  await expect(viewer.locator('#main input[type="file"]')).toHaveCount(0);
  await expect(viewer.locator("#main").getByRole("button")).toHaveCount(0);
  await viewer.goto(`/business/${businessId}/documents?locale=en`);
  await expect(viewer.locator("#main").getByRole("heading", { level: 1 })).toBeVisible(firstCompile);
  await expect(viewer.locator("#main").getByRole("link", { name: /upload/i })).toHaveCount(0);
  await looks.close();

  let ended = true;
  let asked = 0;
  diagnostics.allowConsoleError(/401/, 10);
  await page.route((url) => url.pathname.endsWith("/readings"), async (route) => {
    asked += 1;
    if (ended) await route.fulfill({ status: 401, json: { error: { code: "IDENTITY_REQUIRED" } } }); else await route.continue();
  });
  await page.route((url) => url.pathname.endsWith("/documents"), async (route) => {
    if (route.request().method() !== "POST") { await route.fallback(); return; }
    const response = await route.fetch();
    const stored = await response.json() as { reading: object };
    await route.fulfill({ response, json: { ...stored, reading: { ...stored.reading, state: "queued" } } });
  });
  await page.locator('input[type="file"][multiple]').setInputFiles(pdf("supplier-Example-1.pdf"));
  const panel = page.getByTestId("paper-summary");
  await expect(page.getByText("Your session has ended.")).toBeVisible(firstCompile);
  await expect(page.getByRole("link", { name: "Sign in", exact: true })).toHaveAttribute("href", /^\/login\?next=/);
  const then = asked;
  await page.waitForTimeout(7_000);
  expect(asked, "nobody goes on asking").toBe(then);
  await expect(page.getByTestId("paper-row")).toHaveCount(1);
  // Signed in again in another tab: looking at this one is enough.
  ended = false;
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await expect(page.getByText("Your session has ended.")).toHaveCount(0);
  await expect(page.getByTestId("paper-row")).toHaveCount(1);
  await expect(panel).toBeVisible();
  expect(asked).toBeGreaterThan(then);
});
