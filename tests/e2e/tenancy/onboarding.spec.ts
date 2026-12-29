import { expect, test } from "../fixtures";
import { hydrated } from "../helpers/ui-gates";
import type { Locator } from "@playwright/test";
import { withPlatformAdmin } from "../helpers/business";
import { browserApiRequest } from "../helpers/browser-api";
import { signIn } from "../helpers/session";

test.describe.configure({ mode: "serial" });


async function stubFetchFailure(page: import("@playwright/test").Page, path: string) {
  const install = (path: string) => {
    const originalFetch = window.fetch.bind(window);
    window.fetch = async (input, init) => {
      const requestUrl = typeof input === "string" ? input : input instanceof Request ? input.url : input.toString();
      if (requestUrl.includes(path)) throw new Error("synthetic network failure");
      return originalFetch(input, init);
    };
  };
  await page.addInitScript(install, path);
  await page.evaluate(install, path);
}

async function stubFetchResponse(page: import("@playwright/test").Page, path: string, status: number, body: unknown) {
  const install = ({ path, status, body }: { path: string; status: number; body: unknown }) => {
    const originalFetch = window.fetch.bind(window);
    window.fetch = async (input, init) => {
      const requestUrl = typeof input === "string" ? input : input instanceof Request ? input.url : input.toString();
      if (requestUrl.includes(path)) {
        return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
      }
      return originalFetch(input, init);
    };
  };
  await page.addInitScript(install, { path, status, body });
}

async function expectVisibleFocusRing(locator: Locator) {
  await expect(locator).toBeFocused();
  const focusRing = await locator.evaluate((element) => {
    const style = getComputedStyle(element);
    return { outlineStyle: style.outlineStyle, outlineWidth: parseFloat(style.outlineWidth) };
  });
  expect(focusRing.outlineStyle).toBe("solid");
  expect(focusRing.outlineWidth).toBeGreaterThanOrEqual(3);
}

async function expectLightModeContrast(page: import("@playwright/test").Page) {
  const samples = await page.locator("body, .lh-card, .lh-page-description, label, input, button[type='submit'], .lh-back").evaluateAll((elements) => {
    const colorParts = (value: string) => value.match(/[\d.]+/g)?.map(Number) ?? [];
    const solidColor = (element: Element) => {
      let current: Element | null = element;
      while (current) {
        const background = getComputedStyle(current).backgroundColor;
        const parts = colorParts(background);
        if (parts.length >= 3 && (parts[3] ?? 1) > 0) return parts.slice(0, 3);
        current = current.parentElement;
      }
      return [255, 255, 255];
    };
    const linearChannel = (channel: number) => {
      const normalized = channel / 255;
      return normalized <= 0.03928 ? normalized / 12.92 : ((normalized + 0.055) / 1.055) ** 2.4;
    };
    const luminance = (rgb: number[]) => {
      const [red, green, blue] = rgb;
      return linearChannel(red) * 0.2126 + linearChannel(green) * 0.7152 + linearChannel(blue) * 0.0722;
    };
    return elements.map((element) => {
      const foreground = colorParts(getComputedStyle(element).color).slice(0, 3);
      const background = solidColor(element);
      const foregroundLuminance = luminance(foreground);
      const backgroundLuminance = luminance(background);
      return (Math.max(foregroundLuminance, backgroundLuminance) + 0.05) /
        (Math.min(foregroundLuminance, backgroundLuminance) + 0.05);
    });
  });
  for (const ratio of samples) expect(ratio).toBeGreaterThanOrEqual(4.5);
}

test("submits a business request from onboarding and shows its identity", async ({ page }) => {
  await signIn(page, "owner-onboarding@example.com");
  await page.goto("/onboarding");
  await expect(page.getByRole("heading", { name: "Set up your business" })).toBeVisible();
  await page.getByRole("link", { name: "Add my business" }).click();
  await page.getByLabel("Business name").fill("E2E Harbour Books");
  await page.getByRole("button", { name: "Send", exact: true }).click();
  // The start page now waits with them, and the continuation page still lands there.
  const waiting = page.getByRole("heading", { level: 1, name: "We are checking E2E Harbour Books" });
  await expect(waiting).toBeVisible();
  await expect(page.getByLabel("Business name")).toHaveCount(0);
  await expect(page).toHaveURL(/\/onboarding(?:\?|$)/);
  await expect(page.getByText("your business opens once it is approved")).toBeVisible();
  await page.goto("/auth/continue");
  await expect(page).toHaveURL(/\/onboarding(?:\?|$)/);
  await expect(waiting).toBeVisible();
});

test("searches, requests access, approves, rejects, and reapplies", async ({ browserWithDiagnostics: browser }) => {
  const ownerContext = await browser.newContext();
  const owner = await ownerContext.newPage();
  await signIn(owner, "owner-workflow@example.com");
  await owner.goto("/onboarding/create-business");
  await owner.getByLabel("Business name").fill("E2E Request Harbour");
  const [created] = await Promise.all([
    owner.waitForResponse((response) => new URL(response.url()).pathname === "/api/businesses" && response.request().method() === "POST", { timeout: 90_000 }),
    owner.getByRole("button", { name: "Send", exact: true }).click(),
  ]);
  await expect(owner.getByRole("heading", { level: 1, name: "We are checking E2E Request Harbour" })).toBeVisible();
  const businessId = ((await created.json()) as { id?: string }).id;
  expect(businessId).toBeTruthy();
  await withPlatformAdmin(browser, async (admin) => {
    const approval = await browserApiRequest(admin, `/api/platform/businesses/${businessId}/approve`, {
      method: "POST",
      data: { serviceExpiresAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString(), reason: "E2E onboarding setup" },
    });
    expect(approval.status).toBe(200);
  }, "platform-admin-onboarding-workflow@example.com");

  const memberContext = await browser.newContext();
  const member = await memberContext.newPage();
  await signIn(member, "member-workflow@example.com");
  await member.goto("/onboarding/join-business");
  await member.getByLabel("Search by business name").fill("request harbour");
  await member.getByRole("button", { name: "Search", exact: true }).click();
  await member.getByRole("button", { name: "Ask to join" }).click();
  await expect(member.getByRole("status")).toContainText("Request submitted");
  await expect(member.getByRole("button", { name: "Ask to join" })).toHaveCount(0);

  await owner.goto(`/business/${businessId}/members`);
  await expect(owner.getByText("member-workflow@example.com")).toBeVisible();
  await owner.getByRole("button", { name: "Reject request" }).click();
  await expect(owner.locator(".lh-toast-region .lh-toast").filter({ hasText: "Request from member-workflow@example.com rejected." })).toBeVisible();

  await member.goto("/onboarding/join-business");
  await member.getByLabel("Search by business name").fill("request harbour");
  await member.getByRole("button", { name: "Search", exact: true }).click();
  await expect(member.getByText("Request rejected.")).toBeVisible();
  await member.getByRole("button", { name: "Ask again" }).click();
  await expect(member.getByRole("status")).toContainText("Request submitted");

  await owner.goto(`/business/${businessId}/members`);
  await owner.getByRole("button", { name: "Approve request" }).click();
  await owner.getByRole("dialog").getByRole("button", { name: "Let them in", exact: true }).click();
  await expect(owner.locator(".lh-toast-region .lh-toast").filter({ hasText: "can now open the business as a bookkeeper" })).toBeVisible();

  const memberAccess = await browserApiRequest(member, `/api/businesses/${businessId}/join-requests`);
  expect(memberAccess.status).toBe(403);
  await stubFetchResponse(member, `/api/businesses/${businessId}/join-requests`, 403, {
    error: { code: "INSUFFICIENT_CAPABILITY" },
  });
  await member.goto(`/business/${businessId}/members`);
  await expect(member.getByText(/permission to review/i)).toBeVisible();

  await ownerContext.close();
  await memberContext.close();
});

test("keeps onboarding accessible and language switchable on mobile", async ({ page, browserWithDiagnostics: browser }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page, "mobile-onboarding@example.com");
  await page.goto("/onboarding");
  await expect(page.getByRole("heading", { name: "Set up your business" })).toBeVisible();
  await page.getByRole("link", { name: "Español" }).click();
  await expect(page.getByRole("heading", { name: "Configura tu negocio" })).toBeVisible();
  await expect(page.locator("html")).toHaveJSProperty(
    "scrollWidth",
    await page.evaluate(() => document.documentElement.clientWidth),
  );

  // With its language: the remembered one is added by a redirect, which Next.js sends to "localhost" when the address is 127.0.0.1.
  await page.goto("/onboarding/join-business?locale=es");
  await page.getByRole("link", { name: "Español" }).click();
  await page.getByRole("button", { name: "Buscar", exact: true }).click();
  await expect(page.getByText("Introduce un nombre de negocio para buscar.")).toBeVisible();
  await expect(page.locator("html")).toHaveJSProperty(
    "scrollWidth",
    await page.evaluate(() => document.documentElement.clientWidth),
  );

   await page.goto("/onboarding/create-business?locale=es");
   await page.getByRole("link", { name: "Español" }).click();
   await page.keyboard.press("Shift+Tab");
   await expectVisibleFocusRing(page.getByRole("link", { name: "English" }));
   await page.keyboard.press("Tab");
   await expectVisibleFocusRing(page.getByRole("link", { name: "Español" }));
   await page.keyboard.press("Tab");
   await expectVisibleFocusRing(page.getByRole("button", { name: "Cerrar sesión" }));
   await page.keyboard.press("Tab");
   await expectVisibleFocusRing(page.getByRole("link", { name: /Configura tu negocio$/ }));
   await page.keyboard.press("Tab");
   await expectVisibleFocusRing(page.getByLabel("Nombre del negocio"));
   await expect(page.locator("html")).toHaveJSProperty(
     "scrollWidth",
     await page.evaluate(() => document.documentElement.clientWidth),
   );
   await expectLightModeContrast(page);
   await page.getByLabel("Nombre del negocio").fill("Mobile Harbour Books");
   await page.keyboard.press("Tab");
   await expectVisibleFocusRing(page.getByRole("button", { name: "Enviar", exact: true }));
   const [created] = await Promise.all([
     page.waitForResponse((response) => new URL(response.url()).pathname === "/api/businesses" && response.request().method() === "POST", { timeout: 90_000 }),
     page.keyboard.press("Enter"),
   ]);
   await expect(page.getByRole("heading", { level: 1, name: "Estamos revisando Mobile Harbour Books" })).toBeVisible();
   const businessId = ((await created.json()) as { id?: string }).id;
   expect(businessId).toBeTruthy();
     await withPlatformAdmin(browser, async (admin) => {
       const approval = await browserApiRequest(admin, `/api/platform/businesses/${businessId}/approve`, {
         method: "POST",
         data: { serviceExpiresAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString(), reason: "E2E mobile onboarding setup" },
       });
        expect(approval.status).toBe(200);
     }, "platform-admin-onboarding-mobile@example.com");

   await page.goto("/onboarding/join-business?locale=es");
   await page.getByRole("link", { name: "Español" }).click();
   await stubFetchFailure(page, "/join-requests?mine=true");
  await page.getByLabel("Buscar por nombre del negocio").fill("mobile harbour");
  await page.getByRole("button", { name: "Buscar", exact: true }).click();
  await expect(page.locator(".result-state").filter({ hasText: "Estado de solicitud no disponible." })).toBeVisible();
  // A state that cannot be asked again has no button at all; the line says why.
  await expect(page.getByRole("button", { name: "Pedir acceso" })).toHaveCount(0);

  const memberContext = await browser.newContext();
  const member = await memberContext.newPage();
  await signIn(member, "mobile-member@example.com");
  await member.goto("/onboarding/join-business");
  await member.getByLabel("Search by business name").fill("mobile harbour");
  await member.getByRole("button", { name: "Search", exact: true }).click();
  await member.getByRole("button", { name: "Ask to join" }).click();
  await expect(member.getByRole("status")).toContainText("Request submitted");
  await memberContext.close();

  await page.goto(`/business/${businessId}/members?locale=en`);
   // On a phone the language switcher is in the More sheet.
   await (await hydrated(page.getByRole("button", { name: "More", exact: true }))).click();
   await page.getByRole("link", { name: "Español" }).click();
   await expect(page.getByRole("heading", { level: 1, name: "Solicitudes de acceso" })).toBeVisible();
   const approve = page.getByRole("button", { name: "Aprobar solicitud" });
   await expect(approve).toBeVisible();
     await page.getByRole("button", { name: "Aprobar solicitud" }).focus();
     await page.keyboard.press("Tab");
     await page.keyboard.press("Shift+Tab");
     await expectVisibleFocusRing(approve);
  const normalDuration = await approve.evaluate((element) => parseFloat(getComputedStyle(element).transitionDuration));
  expect(normalDuration).toBeGreaterThan(0.1);
  await page.emulateMedia({ reducedMotion: "reduce" });
  const reducedDuration = await approve.evaluate((element) => parseFloat(getComputedStyle(element).transitionDuration));
  expect(reducedDuration).toBeLessThan(0.1);
  // Letting someone in asks first; the answer has the focus, so the keyboard alone is enough.
  await page.keyboard.press("Enter");
  await expect(page.getByRole("dialog").getByRole("button", { name: "Dejar entrar", exact: true })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.locator(".lh-toast-region .lh-toast").filter({ hasText: "ya puede abrir el negocio como administrativo" })).toBeVisible();
  await expect(page.locator("html")).toHaveJSProperty(
    "scrollWidth",
    await page.evaluate(() => document.documentElement.clientWidth),
  );
    await stubFetchFailure(page, `/api/businesses/${businessId}/join-requests`);
   await page.reload();
   await expect(page.getByText("No pudimos conectar con LedgerHarbour. Revisa tu conexión e inténtalo de nuevo.")).toBeVisible();
   await (await hydrated(page.getByRole("button", { name: "Más", exact: true }))).click();
   await page.getByRole("link", { name: "English" }).click();
   await expect(page.getByText("We could not reach LedgerHarbour. Check your connection and try again.")).toBeVisible();
});
