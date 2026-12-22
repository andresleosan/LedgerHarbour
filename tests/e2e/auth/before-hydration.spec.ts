import type { Page, Request } from "@playwright/test";

import { expect, test } from "../fixtures";

// A form sent before the page listens (slow connection, scripts blocked) is sent by the browser itself. With no method it
// would go as a GET, with the email and the password in the address: browser history, server logs. JavaScript is off here
// so the browser always sends it. The address and the password are invented.
const EMAIL = "before-hydration@example.com";
const PASSWORD = "invented-password-1";

/** Sends the form of `path` with the keyboard and returns the request the browser made. */
async function sendByBrowser(page: Page, path: string): Promise<Request> {
  await page.goto(path);
  await page.locator('input[name="email"]').fill(EMAIL);
  await page.locator('input[name="password"]').fill(PASSWORD);
  const sent = page.waitForRequest((request) => request.isNavigationRequest());
  await page.locator('input[name="password"]').press("Enter");
  return sent;
}

for (const [path, title] of [["/login?locale=es", "Inicia sesión"], ["/register?locale=es", "Crea tu cuenta"]] as const) {
  test(`a form sent before ${path} listens keeps the email and the password out of the address`, async ({ browserWithDiagnostics: browser }) => {
    const context = await browser.newContext({ javaScriptEnabled: false, viewport: { width: 390, height: 844 } });
    const page = await context.newPage();
    const seen: string[] = [];
    page.on("request", (request) => { seen.push(request.url()); });

    const request = await sendByBrowser(page, path);
    expect(request.method()).toBe("POST");
    const response = await request.response();
    expect(response!.status()).toBe(200);
    await page.waitForLoadState();

    // The same page again, in the same language, with an empty form: no error page, and nobody signed in.
    await expect(page.getByRole("heading", { name: title })).toBeVisible();
    expect(new URL(page.url()).pathname + new URL(page.url()).search).toBe(path);
    await expect(page.locator('input[name="email"]')).toHaveValue("");
    await expect(page.locator('input[name="password"]')).toHaveValue("");
    expect((await context.cookies()).map((cookie) => cookie.name)).not.toContain("ledgerharbour_firebase_session");
    // Neither the address of any request nor the page that came back holds what was typed.
    const text = [...seen, page.url(), await response!.text()].join("\n");
    for (const secret of [EMAIL, encodeURIComponent(EMAIL), PASSWORD]) expect(text).not.toContain(secret);
    await context.close();
  });
}
