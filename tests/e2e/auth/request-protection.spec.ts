import type { Page } from "@playwright/test";

import { expect, test } from "../fixtures";
import { browserApiRequest } from "../helpers/browser-api";
import { createApprovedBusiness } from "../helpers/business";
import { signIn } from "../helpers/session";

const SESSION = "ledgerharbour_firebase_session";
const pdf = { name: "policy.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.7\n1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] >>\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF\n") };

const sessionOf = async (page: Page) => (await page.context().cookies()).find((cookie) => cookie.name === SESSION)?.value;

/** Everything the reported policy would have stopped on the pages of this context, as the browser tells it. */
async function watchPolicy(page: Page): Promise<string[]> {
  const seen: string[] = [];
  await page.context().exposeFunction("__policy", (line: string) => { seen.push(line); });
  await page.context().addInitScript(() => {
    document.addEventListener("securitypolicyviolation", (event) => {
      void (window as unknown as { __policy(line: string): Promise<void> }).__policy(`${location.pathname}: ${event.effectiveDirective} ${event.blockedURI} ${event.sourceFile ?? ""}`);
    });
  });
  return seen;
}

test("the pages keep to the policy that the server reports, scripts by nonce included", async ({ page, browserWithDiagnostics: browser }) => {
  // Seventeen pages, each compiled on its first visit: a slow runner went past four minutes (CI run 52532440723, 2026-12-29).
  test.setTimeout(480_000);
  const seen = await watchPolicy(page);
  const login = (await page.goto("/login"))!;
  const nonce = /'nonce-([^']+)'/.exec(login.headers()["content-security-policy-report-only"] ?? "")?.[1];
  expect(nonce).toBeTruthy();
  // What the middleware hands to the page, the cookies among it, stays on the server.
  expect(Object.keys(login.headers()).filter((name) => name.startsWith("x-middleware-") || name === "x-powered-by")).toEqual([]);
  const scripts = [...(await login.text()).matchAll(/<script\b[^>]*>/g)].map(([tag]) => tag);
  expect(scripts.length).toBeGreaterThan(0);
  expect(scripts.filter((tag) => !tag.includes(`nonce="${nonce}"`))).toEqual([]);

  await signIn(page, "policy-owner@example.com");
  const businessId = await createApprovedBusiness(browser, page, "E2E Policy Harbour");
  await page.goto(`/business/${businessId}/upload`);
  await page.locator('input[type="file"][multiple]').setInputFiles(pdf);
  await expect(page.getByRole("listitem").filter({ hasText: pdf.name })).toHaveAttribute("data-group", "review", { timeout: 60_000 });
  const pending = JSON.parse((await browserApiRequest(page, `/api/businesses/${businessId}/invoices/pending`)).body) as { invoices?: Array<{ id: string }> };
  const invoice = pending.invoices?.[0]?.id;
  expect(invoice, "the invoice of the paper, whose page shows the PDF").toBeTruthy();
  for (const path of ["", "/inbox", "/invoices", `/invoices/${invoice}`, "/documents", "/movements", "/bank", "/sales", "/contacts", "/payroll", "/reports", "/gst", "/filings", "/year", "/ledger", "/settings", "/settings/members"]) {
    await page.goto(`/business/${businessId}${path}`);
    await page.waitForLoadState("networkidle");
  }
  await page.goto("/portfolio");
  expect([...new Set(seen)]).toEqual([]);
});

test("a write sent from another site is refused, and the answers of the API are never kept", async ({ page, browserWithDiagnostics: browser }) => {
  await signIn(page, "foreign-write-owner@example.com");
  const businessId = await createApprovedBusiness(browser, page, "E2E Foreign Write Harbour");
  const url = `/api/businesses/${businessId}/categories`;
  // The visitor's own cookie goes with it, as it would if the cookie were not SameSite.
  const Cookie = `${SESSION}=${await sessionOf(page)}`;
  const foreign = await page.request.post(url, { data: { name: "From outside" }, headers: { Cookie, origin: "https://evil.example", "sec-fetch-site": "cross-site" } });
  expect(foreign.status()).toBe(403);
  expect(await foreign.json()).toMatchObject({ error: { code: "CROSS_SITE_REQUEST" } });

  const own = await browserApiRequest(page, url, { method: "POST", data: { name: "From inside" } });
  expect(own.status, own.body).toBeLessThan(300);
  const list = await browserApiRequest(page, url);
  expect(list.body).toContain("From inside");
  expect(list.body).not.toContain("From outside");
  expect(list.headers["cache-control"]).toBe("private, no-store");
  expect(list.headers["x-powered-by"]).toBeUndefined();
});

test("signing out closes the session on the server: a copy of the cookie opens nothing", async ({ page }) => {
  await signIn(page, "sign-out-copy@example.com");
  await page.goto("/onboarding");
  const search = "/api/businesses/search?q=harbour";
  const copy = (await page.context().cookies()).find((cookie) => cookie.name === SESSION)!;
  expect(copy).toMatchObject({ httpOnly: true, secure: true, sameSite: "Lax" });
  expect((await browserApiRequest(page, search)).status).toBe(200);

  await page.getByRole("button", { name: "Sign out" }).click();
  await page.waitForURL("**/login**");
  expect(await sessionOf(page)).toBeUndefined();
  await page.context().addCookies([copy]);
  expect((await browserApiRequest(page, search)).status).toBe(401);
});
