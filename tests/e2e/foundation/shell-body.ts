import type { Page } from "@playwright/test";

import { expect, test } from "../fixtures";
import { seedShell, type ShellSeed } from "../helpers/design-seed";
import { signIn } from "../helpers/session";
import { collectGates, expectToast, hydrated, runUiGates } from "../helpers/ui-gates";
import { EXPECTED_SECTIONS, EXPECTED_TAB_KEYS } from "./expected-nav";
import { ceiling, upTo } from "../helpers/ceilings";

export interface GateViewport { name: string; width: number; height: number; mobile: boolean; userAgent?: string }

export const VIEWPORTS = {
  "390": { name: "iphone-390", width: 390, height: 844, mobile: true, userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/126.0.6478.153 Mobile/15E148 Safari/604.1" },
  "412": { name: "android-412", width: 412, height: 915, mobile: true, userAgent: "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36" },
  "1280": { name: "desktop-1280", width: 1280, height: 800, mobile: false },
} satisfies Record<string, GateViewport>;

const firstCompile = { timeout: 90_000 };

async function hideDevIndicatorEverywhere(context: import("@playwright/test").BrowserContext) {
  await context.addInitScript(() => {
    document.addEventListener("DOMContentLoaded", () => {
      const style = document.createElement("style");
      style.textContent = "nextjs-portal { display: none !important; }";
      document.head.appendChild(style);
    });
  });
}

export function registerShellGate(viewport: GateViewport) {
  const { width, height, mobile } = viewport;
  let seed: ShellSeed;


  test.beforeAll(async ({ browser }) => {
    seed = await seedShell(browser, `${viewport.width}${Date.now().toString(36).slice(-4)}`);
  });

  type Browser = import("../fixtures").DiagnosticBrowser;
  async function open(browser: Browser, who: "owner" | "admin" = "owner") {
    const context = await browser.newContext({
      storageState: JSON.parse(who === "owner" ? seed.ownerState : seed.adminState),
      viewport: { width, height }, userAgent: viewport.userAgent, isMobile: mobile, hasTouch: mobile, deviceScaleFactor: 1,
    });
    await hideDevIndicatorEverywhere(context);
    return { context, page: await context.newPage() };
  }
  /** A session of its own, for a test that signs out: the server closes that one, and the rest share the seed's. */
  async function openOwn(browser: Browser) {
    const session = await open(browser);
    await session.context.clearCookies();
    await signIn(session.page, seed.ownerEmail);
    return session;
  }
  const biz = (suffix: string, locale: string) => `/business/${seed.businessA.id}${suffix}?locale=${locale}`;

  for (const locale of ["en", "es"] as const) {
    const es = locale === "es";
    test.describe(`${viewport.name} ${locale}`, () => {
      test("shell pages: no overflow, one #main, language, chrome gates, no console errors", async ({ browserWithDiagnostics: browser }) => {
        const owner = await open(browser);
        const pages: Array<[string, string]> = [
          ["dashboard", biz("", locale)], ["movements", biz("/movements", locale)], ["workbook settings", biz("/settings/workbook", locale)],
          ["portfolio", `/portfolio?locale=${locale}`], ["ui-kit", `/ui-kit?locale=${locale}`],
        ];
        for (const [name, path] of pages) {
          await owner.page.goto(path, { timeout: 90_000 });
          await expect(owner.page.locator("#main"), name).toHaveCount(1, firstCompile);
          const chrome = [".shell-header", mobile ? ".shell-tabbar" : ".shell-aside", ".section-nav"];
          for (const scope of chrome) {
            if (await owner.page.locator(scope).count() === 0) continue;
            await runUiGates(owner.page, width, { locale, scope });
          }
          if (name === "ui-kit") {
            await expect(owner.page.locator("main")).toHaveCount(1);
            await runUiGates(owner.page, width, { locale, scope: "#main" });
            const report = await collectGates(owner.page, width, "#main");
            expect(report.smallTargets, "ui-kit targets under 44 px").toEqual([]);
          }
        }
        await owner.context.close();
        const admin = await open(browser, "admin");
        await admin.page.goto(`/admin?locale=${locale}`, { timeout: 90_000 });
        await expect(admin.page.locator("#main")).toHaveCount(1, firstCompile);
        await runUiGates(admin.page, width, { locale, scope: ".platform-header" });
        await admin.context.close();
      });

      if (mobile) {
        test("the bar has five tabs, each label on one line", async ({ browserWithDiagnostics: browser }) => {
          const { context, page } = await open(browser);
          await page.goto(biz("", locale), { timeout: 90_000 });
          const tabs = page.locator(".shell-tabbar .shell-tab");
          await expect(tabs).toHaveCount(5, firstCompile);
          for (let index = 0; index < 5; index += 1) {
            const label = tabs.nth(index).locator(".shell-tab-label");
            const fits = await label.evaluate((element) => ({ fits: element.scrollWidth <= element.clientWidth, height: element.getBoundingClientRect().height }));
            expect(fits.fits, `tab ${index} fits its width`).toBe(true);
            expect(fits.height, `tab ${index} is one line`).toBeLessThan(20);
          }
          for (const key of EXPECTED_TAB_KEYS) await expect(page.locator(`.shell-tabbar [data-nav-key="${key}"]`)).toHaveCount(1);
          await context.close();
        });
      }

      // The full walk through every section and its tabs runs in English; Spanish checks that the labels fit and a sample.
      const barKeys = new Set<string>(EXPECTED_TAB_KEYS);
      const sections = es ? EXPECTED_SECTIONS.filter((section) => ["review", "tax", "settings"].includes(section.key)) : EXPECTED_SECTIONS;
      const at = (href: string) => new RegExp(`/business/${seed.businessA.id}${href.replace(/[/]/g, "\\/")}\\?locale=${locale}(&report=[\\w-]+)?$`);
      for (const section of sections) {
        test(`reaches ${section.key} from the ${mobile ? "bar or the More sheet" : "sidebar"}, and each of its tabs`, async ({ browserWithDiagnostics: browser }) => {
          test.setTimeout(upTo(ceiling.s120));
          const { context, page } = await open(browser);
          await page.goto(biz(section.key === "home" ? "/movements" : "", locale), { timeout: 90_000 });
          if (mobile && !barKeys.has(section.key)) await (await hydrated(page.getByRole("button", { name: es ? "Más" : "More" }))).click();
          await page.locator(`${mobile ? "" : ".shell-sidebar-nav "}[data-nav-key="${section.key}"]:visible`).first().click();
          // On the phone the settings are a list of rows: each page opens from it and goes back to it.
          if (mobile && section.key === "settings") {
            for (const tab of section.tabs) {
              await expect(page).toHaveURL(at("/settings"), firstCompile);
              await page.locator(`#main a[href*="${tab.href}?"]`).click();
              await expect(page).toHaveURL(at(tab.href), firstCompile);
              await expect(page.locator("h1").first()).toBeVisible(firstCompile);
              await expect(page.locator(".section-nav:visible")).toHaveCount(0);
              await page.getByRole("link", { name: es ? "‹ Ajustes" : "‹ Settings" }).click();
            }
            await context.close();
            return;
          }
          await expect(page).toHaveURL(at(section.tabs[0].href), firstCompile);
          await expect(page.locator("h1").first()).toBeVisible(firstCompile);
          const nav = page.locator(".section-nav");
          if (section.tabs.length === 1) await expect(nav).toHaveCount(0);
          else {
            await expect(nav.getByRole("link")).toHaveCount(section.tabs.length);
            for (const tab of [...section.tabs.slice(1), section.tabs[0]]) {
              await nav.locator(`[data-tab-key="${tab.key}"]`).click();
              await expect(page).toHaveURL(at(tab.href), firstCompile);
              await expect(nav.locator("[aria-current='page']")).toHaveAttribute("data-tab-key", tab.key);
              await expect(page.locator("h1").first()).toBeVisible(firstCompile);
              if (!mobile) await expect(page.locator('.shell-sidebar-nav [aria-current="page"]')).toHaveAttribute("data-nav-key", section.key);
            }
          }
          await context.close();
        });
      }

      test("Upload is one press away, and Advanced leads to the five rare settings", async ({ browserWithDiagnostics: browser }) => {
        test.setTimeout(upTo(ceiling.s120));
        const { context, page } = await open(browser);
        await page.goto(biz("", locale), { timeout: 90_000 });
        await page.locator('[data-nav-key="upload"]:visible').click();
        await expect(page).toHaveURL(at("/upload"), firstCompile);
        for (const path of ["/settings/workbook", "/settings/chart", "/settings/currencies", "/projects", "/settings/danger-zone"]) {
          await page.goto(biz("/settings/advanced", locale), { timeout: 90_000 });
          await page.locator(`#main a[href*="${path}?"]`).click();
          await expect(page).toHaveURL(at(path), firstCompile);
          await expect(page.locator(".section-nav [aria-current='page']")).toHaveAttribute("data-tab-key", "advanced");
          if (mobile) await expect(page.getByRole("link", { name: es ? "‹ Avanzado" : "‹ Advanced" })).toBeVisible();
        }
        await context.close();
      });

      test("the number beside To review is the one the server counts", async ({ browserWithDiagnostics: browser }) => {
        const { context, page } = await open(browser);
        const answered = page.waitForResponse((response) => response.url().endsWith("/pending-count"));
        await page.goto(biz("", locale), { timeout: 90_000 });
        const { total } = await (await answered).json() as { total: number };
        const badge = page.locator('[data-nav-key="review"]:visible .shell-count > [aria-hidden]');
        if (total === 0) await expect(badge).toHaveCount(0);
        else await expect(badge).toHaveText(total > 99 ? "99+" : String(total));
        await context.close();
      });

      if (mobile) {
        test("the More sheet and the businesses open from their buttons, trap focus, close on Escape; the name switches business and More signs out", async ({ browserWithDiagnostics: browser }) => {
          const { context, page } = await openOwn(browser);
          await page.goto(biz("", locale), { timeout: 90_000 });
          const more = page.getByRole("button", { name: es ? "Más" : "More" });
          for (const trigger of [more, page.locator(".shell-business-button")]) {
            await (await hydrated(trigger)).click();
            const dialog = page.getByRole("dialog");
            await expect(dialog).toBeVisible();
            await expect(dialog.locator(".business-switcher")).toHaveCount(trigger === more ? 0 : 1);
            await expect(dialog.locator(".shell-nav-list")).toHaveCount(trigger === more ? 2 : 0);
            expect(await page.evaluate(() => Boolean(document.activeElement?.closest("dialog")))).toBe(true);
            await page.keyboard.press("Escape");
            await expect(dialog).toBeHidden();
            await expect(trigger).toBeFocused();
          }
          await page.locator(".shell-business-button").click();
          const second = seed.businessB.name;
          await page.getByRole("dialog").getByRole("link", { name: second }).click();
          await expect(page).toHaveURL(new RegExp(`/business/${seed.businessB.id}\\?locale=${locale}$`), firstCompile);
          await more.click();
          await page.getByRole("dialog").getByRole("button", { name: es ? "Cerrar sesión" : "Sign out" }).click();
          await expect(page).toHaveURL(/\/login/, firstCompile);
          await context.close();
        });

        test("content clears the bar at the end of the page", async ({ browserWithDiagnostics: browser }) => {
          const { context, page } = await open(browser);
          await page.goto(biz("/movements", locale), { timeout: 90_000 });
          await expect(page.locator("#main h1").first()).toBeVisible(firstCompile);
          await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
          const gap = await page.evaluate(() => {
            const bar = document.querySelector(".shell-tabbar")!.getBoundingClientRect();
            const last = Math.max(...[...document.querySelectorAll("#main *")].filter((el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; }).map((el) => el.getBoundingClientRect().bottom));
            return bar.top - last;
          });
          expect(gap).toBeGreaterThanOrEqual(0);
          await context.close();
        });
      } else {
        test("the whole sidebar fits without scrolling, with Settings at the foot, under a compact header", async ({ browserWithDiagnostics: browser }) => {
          const { context, page } = await open(browser);
          await page.goto(biz("/settings/members", locale), { timeout: 90_000 });
          await expect(page.locator('.shell-sidebar-nav [aria-current="page"]')).toBeInViewport(firstCompile);
          expect(await page.locator(".shell-aside").evaluate((aside) => aside.scrollHeight <= aside.clientHeight)).toBe(true);
          expect((await page.locator(".shell-header").boundingBox())!.height).toBeLessThanOrEqual(60);
          await context.close();
        });

        test("the account menu holds who is signed in, the businesses and Sign out, and closes on Escape", async ({ browserWithDiagnostics: browser }) => {
          const { context, page } = await openOwn(browser);
          await page.goto(biz("", locale), { timeout: 90_000 });
          const menu = page.locator(".shell-account-menu");
          await expect(menu.getByRole("button", { name: es ? "Cerrar sesión" : "Sign out" })).toBeHidden();
          await menu.locator("summary").click();
          await expect(menu.getByRole("link", { name: es ? "Mis negocios" : "My businesses" })).toBeVisible();
          await runUiGates(page, width, { locale, scope: ".shell-header" });
          await page.keyboard.press("Escape");
          await expect(menu.locator(".shell-menu-panel")).toBeHidden();
          await menu.locator("summary").click();
          await menu.getByRole("button", { name: es ? "Cerrar sesión" : "Sign out" }).click();
          await expect(page).toHaveURL(/\/login/, firstCompile);
          await context.close();
        });
      }

      test("html lang follows the locale on the server and after a client navigation", async ({ browserWithDiagnostics: browser, request }) => {
        const served = await (await request.get(`/login?locale=${locale}`)).text();
        expect(served).toContain(`<html lang="${locale}"`);
        const { context, page } = await open(browser);
        await page.goto(`/portfolio?locale=${locale}`, { timeout: 90_000 });
        await expect(page.locator("html")).toHaveAttribute("lang", locale);
        const other = es ? "en" : "es";
        // With no business open there is no bar: the account menu is in the header at every width.
        await (await hydrated(page.locator(".shell-account-menu summary"))).click();
        await page.locator(`.language-switcher a[lang="${other}"]:visible`).first().click();
        await expect(page).toHaveURL(new RegExp(`locale=${other}`));
        await expect(page.locator("html")).toHaveAttribute("lang", other);
        await context.close();
      });
    });
  }

  test.describe(`${viewport.name} primitives on /ui-kit`, () => {
    async function kit(browser: Browser) {
      const session = await open(browser);
      await session.page.goto("/ui-kit?locale=en", { timeout: 90_000 });
      await expect(session.page.locator("h1")).toHaveText("UI kit", firstCompile);
      return session;
    }

    test("signed amounts: typing then choosing, pasting a minus, 16 px, 44 px segments", async ({ browserWithDiagnostics: browser }) => {
      const { context, page } = await kit(browser);
      const signed = page.locator(".lh-amount").nth(1);
      const box = signed.locator("input.lh-amount-input");
      await box.fill("250");
      await signed.getByLabel("Less GST was due").check();
      await expect(page.getByTestId("amount-signed-value")).toHaveText("-250");
      await box.fill("-12.50");
      await expect(box).toHaveValue("12.50");
      await expect(page.getByTestId("amount-signed-value")).toHaveText("-12.50");
      await signed.getByLabel("More GST was due").check();
      await expect(page.getByTestId("amount-signed-value")).toHaveText("12.50");
      // While typing, the box keeps what was typed and the form already has the amount; on leaving, it shows how it was read.
      await box.fill("45,50");
      await expect(box).toHaveValue("45,50");
      await expect(page.getByTestId("amount-signed-value")).toHaveText("45.50");
      await box.blur();
      await expect(box).toHaveValue("45.50");
      expect(await box.evaluate((element) => getComputedStyle(element).fontSize)).toBe("16px");
      for (const segment of await signed.locator(".lh-segment").all()) expect((await segment.boundingBox())!.height).toBeGreaterThanOrEqual(44);
      await context.close();
    });

    test("toast: shown inside the screen, dismissed by keyboard", async ({ browserWithDiagnostics: browser }) => {
      const { context, page } = await kit(browser);
      await page.getByRole("button", { name: "Show a toast" }).click();
      await expectToast(page, "Sample saved.");
      if (mobile) {
        const toast = (await page.locator(".lh-toast").first().boundingBox())!;
        // This page has no business, so no bar: the toast stays inside the screen.
        await expect(page.locator(".shell-tabbar")).toHaveCount(0);
        expect(toast.y + toast.height).toBeLessThanOrEqual(height);
      }
      await page.locator(".lh-toast-dismiss").first().focus();
      await page.keyboard.press("Enter");
      await expect(page.locator(".lh-toast")).toHaveCount(0);
      await context.close();
    });

    test("confirm dialog: focus, Escape, Confirm, focus return, 44 px buttons, typed phrase", async ({ browserWithDiagnostics: browser }) => {
      const { context, page } = await kit(browser);
      const trigger = page.getByRole("button", { name: "Ask for confirmation" });
      await trigger.click();
      const dialog = page.getByRole("dialog", { name: "Remove this sample?" });
      await expect(dialog).toBeVisible();
      await expect(dialog.getByRole("button", { name: "Cancel" })).toBeFocused();
      for (const button of await dialog.getByRole("button").all()) expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(44);
      await page.keyboard.press("Tab");
      await expect(dialog.getByRole("button", { name: "Remove" })).toBeFocused();
      // Focus is trapped: it never lands on the page behind the dialog (it may leave to the browser, which reads as body).
      for (let press = 0; press < 4; press += 1) {
        await page.keyboard.press("Tab");
        expect(await page.evaluate(() => document.activeElement === document.body || Boolean(document.activeElement?.closest("dialog")))).toBe(true);
      }
      await page.keyboard.press("Escape");
      await expect(dialog).toBeHidden();
      await expect(page.getByTestId("confirm-answer")).toHaveText("cancelled");
      await expect(trigger).toBeFocused();
      await trigger.click();
      await dialog.getByRole("button", { name: "Remove" }).click();
      await expect(page.getByTestId("confirm-answer")).toHaveText("confirmed");
      await expect(trigger).toBeFocused();

      await page.getByRole("button", { name: "Confirm with a typed phrase" }).click();
      const phrase = page.getByRole("dialog", { name: "Delete the sample business?" });
      const confirm = phrase.getByRole("button", { name: "Delete" });
      await expect(confirm).toBeDisabled();
      await phrase.getByLabel("Type DELETE to confirm").fill("DELETE");
      await expect(confirm).toBeEnabled();
      await confirm.click();
      await expect(phrase.getByRole("alert")).toContainText("Sample server error");
      await page.keyboard.press("Escape");
      await context.close();
    });

    test("table: cards under 640 px, a scrolling table above, nothing wider than the page", async ({ browserWithDiagnostics: browser }) => {
      const { context, page } = await kit(browser);
      const table = page.locator(".lh-table");
      await table.scrollIntoViewIfNeeded();
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
      const header = table.locator("thead");
      const rows = table.locator("tbody tr");
      await expect(rows).toHaveCount(12);
      if (mobile) {
        expect((await header.boundingBox())?.width ?? 0).toBeLessThanOrEqual(1);
        const first = rows.first();
        const labels = await first.locator(".lh-table-label:visible").allTextContents();
        // The first column is the card title and shows no label; the other seven do, and so does the status.
        expect(labels.length).toBeGreaterThanOrEqual(7);
        for (const text of ["Supplier", "Reference", "Issued", "Due", "Net", "GST", "Total", "Status"]) await expect(first).toContainText(text);
        for (const action of await first.locator("a, button").all()) expect((await action.boundingBox())!.height).toBeGreaterThanOrEqual(44);
      } else {
        await expect(header).toBeVisible();
        await expect(table.locator("th").first()).toBeVisible();
      }
      await page.getByRole("button", { name: "Show it empty" }).click();
      await expect(page.getByText("No sample invoices yet").first()).toBeVisible();
      await context.close();
    });

    test("page title survives a client navigation away and back; tabs, chips and summaries are 44 px; tab arrows move", async ({ browserWithDiagnostics: browser }) => {
      const { context, page } = await kit(browser);
      await expect(page).toHaveTitle("UI kit · LedgerHarbour");
      for (const selector of [".lh-tab", ".lh-chip", ".lh-disclosure summary"]) {
        for (const element of await page.locator(selector).all()) expect((await element.boundingBox())!.height).toBeGreaterThanOrEqual(44);
      }
      const tablist = page.getByRole("tablist", { name: "Sample tabs" });
      await tablist.getByRole("tab", { name: "Invoices" }).focus();
      await page.keyboard.press("ArrowRight");
      await expect(tablist.getByRole("tab", { name: "Takings" })).toHaveAttribute("aria-selected", "true");
      await expect(tablist.getByRole("tab", { name: "Takings" })).toBeFocused();
      // Away (a client navigation) and back (history): the page's own title is applied again after Next sets the default.
      await page.getByRole("link", { name: "A link styled as a button" }).click();
      await expect(page).toHaveURL(/\/portfolio/, firstCompile);
      await page.goBack();
      await expect(page.locator("h1")).toHaveText("UI kit");
      await expect(page).toHaveTitle("UI kit · LedgerHarbour");
      await context.close();
    });

    test("fields: an invalid submit focuses the first invalid control and shows its error", async ({ browserWithDiagnostics: browser }) => {
      const { context, page } = await kit(browser);
      await page.getByRole("button", { name: "Check the form" }).click();
      const name = page.getByLabel("Business name");
      await expect(name).toBeFocused();
      await expect(name).toHaveAttribute("aria-invalid", "true");
      await expect(page.getByText("Enter a name to continue.")).toBeVisible();
      expect(await name.evaluate((element) => getComputedStyle(element).fontSize)).toBe("16px");
      await context.close();
    });
  });
}

export type { Page };
