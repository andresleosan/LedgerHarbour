import type { BrowserContext, Page } from "@playwright/test";

import { expect, test, type DiagnosticBrowser } from "../fixtures";
import { seed, type Actor, type Ids } from "../helpers/design-seed";
import { runUiGates } from "../helpers/ui-gates";
import { ceiling, upTo } from "../helpers/ceilings";

export interface GateViewport { name: string; width: number; height: number; mobile: boolean; userAgent?: string }

export const VIEWPORTS = {
  "390": { name: "iphone-390", width: 390, height: 844, mobile: true, userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/126.0.6478.153 Mobile/15E148 Safari/604.1" },
  "412": { name: "android-412", width: 412, height: 915, mobile: true, userAgent: "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36" },
  "1280": { name: "desktop-1280", width: 1280, height: 800, mobile: false },
} satisfies Record<string, GateViewport>;

const firstCompile = { timeout: 90_000 };

// The eight pages of group C: path after /business/{id}, and the h1 of each language.
const PAGES: Array<{ key: string; path: (ids: Ids) => string; en: string; es: string; populatedOnly?: boolean }> = [
  { key: "movements", path: () => "/movements", en: "Movements", es: "Movimientos" },
  { key: "import", path: () => "/movements/import", en: "Import a statement", es: "Importar un extracto" },
  { key: "bank", path: () => "/bank", en: "Accounts and statements", es: "Cuentas y extractos" },
  { key: "upload", path: () => "/upload", en: "Upload papers", es: "Subir papeles" },
  { key: "documents", path: () => "/documents", en: "Documents", es: "Documentos" },
  { key: "invoices", path: () => "/invoices", en: "Supplier invoices", es: "Facturas de compra" },
  { key: "invoice review", path: (ids) => `/invoices/${ids.invoiceId}`, en: "Invoice", es: "Factura", populatedOnly: true },
  { key: "contacts", path: () => "/contacts", en: "Suppliers", es: "Proveedores" },
];

export interface GateWorld {
  ids: Ids;
  states: Record<Actor, string>;
  /** A fresh page for the populated owner, at this viewport. */
  open(browser: DiagnosticBrowser): Promise<{ context: BrowserContext; page: Page }>;
  url(businessId: string, path: string, locale: string): string;
}

async function hideDevIndicatorEverywhere(context: BrowserContext) {
  await context.addInitScript(() => {
    document.addEventListener("DOMContentLoaded", () => {
      const style = document.createElement("style");
      style.textContent = "nextjs-portal { display: none !important; }";
      document.head.appendChild(style);
    });
  });
}

export function registerMoneyGates(viewport: GateViewport) {
  const { width, height, mobile } = viewport;
  const states = {} as Record<Actor, string>;
  let ids: Ids;

  test.beforeAll(async ({ browser }) => {
    test.setTimeout(upTo(ceiling.s360));
    ids = await seed(browser, states, `c${viewport.width}${Date.now().toString(36).slice(-4)}`);
  });

  async function open(browser: DiagnosticBrowser) {
    const context = await browser.newContext({
      storageState: JSON.parse(states.owner),
      viewport: { width, height }, userAgent: viewport.userAgent, isMobile: mobile, hasTouch: mobile, deviceScaleFactor: 1,
    });
    await hideDevIndicatorEverywhere(context);
    return { context, page: await context.newPage() };
  }
  const url = (businessId: string, path: string, locale: string) => `/business/${businessId}${path}${path.includes("?") ? "&" : "?"}locale=${locale}`;
  const world = (): GateWorld => ({ ids, states, open, url });

  for (const spec of PAGES) {
    for (const which of ["populated", "empty"] as const) {
      if (which === "empty" && spec.populatedOnly) continue;
      test(`${spec.key}, ${which}: gates in English`, async ({ browserWithDiagnostics: browser }) => {
        const { context, page } = await open(browser);
        await page.goto(url(which === "populated" ? ids.A : ids.empty, spec.path(ids), "en"), { timeout: 90_000 });
        await expect(page.locator("h1")).toHaveCount(1, firstCompile);
        await expect(page.locator("h1")).toContainText(spec.en, firstCompile);
        await page.waitForLoadState("networkidle").catch(() => undefined);
        await expect(page.locator('[role="status"][aria-live] .lh-skeleton')).toHaveCount(0, firstCompile);
        const h1 = (await page.locator("h1").innerText()).trim();
        await runUiGates(page, width, { locale: "en", wholePage: true });
        expect(await page.title()).toMatch(new RegExp(`^${h1.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`));
        await context.close();
      });
    }
  }

  if (viewport.width === 390) {
    for (const spec of PAGES) {
      test(`${spec.key}, populated: gates in Spanish`, async ({ browserWithDiagnostics: browser }) => {
        const { context, page } = await open(browser);
        await page.goto(url(ids.A, spec.path(ids), "es"), { timeout: 90_000 });
        await expect(page.locator("h1")).toContainText(spec.es, firstCompile);
        await page.waitForLoadState("networkidle").catch(() => undefined);
        await runUiGates(page, width, { locale: "es", wholePage: true });
        await context.close();
      });
    }
  }

  // States that change the page: forms open, an item failed, a step in progress. English, populated business.
  const stateGate = (name: string, run: (page: Page, allowConsoleError: (pattern: RegExp) => void) => Promise<void>) => test(`state: ${name}`, async ({ browserWithDiagnostics: browser, diagnostics }) => {
    const { context, page } = await open(browser);
    await run(page, (pattern) => diagnostics.allowConsoleError(pattern));
    await page.waitForTimeout(300);
    await runUiGates(page, width, { locale: "en", wholePage: true });
    await context.close();
  });
  const go = async (page: Page, path: string) => {
    await page.goto(url(ids.A, path, "en"), { timeout: 90_000 });
    await expect(page.locator("h1")).toHaveCount(1, firstCompile);
  };

  stateGate("movements, the transfer form open", async (page) => {
    await go(page, "/movements");
    await page.getByRole("button", { name: "Add movement", exact: true }).click({ timeout: 90_000 });
    await page.getByRole("radio", { name: /moved money between/i }).check({ timeout: 90_000 });
    await expect(page.getByRole("button", { name: "Save transfer" })).toBeVisible();
  });
  stateGate("movements, one row in edit mode", async (page) => {
    await go(page, "/movements");
    await page.locator("[data-row-for]").filter({ hasText: "Rent January" }).click({ timeout: 90_000 });
    await expect(page.getByRole("button", { name: "Save changes" })).toBeVisible();
  });
  stateGate("import, after a file is previewed", async (page) => {
    await go(page, "/movements/import");
    const csv = ["Date,Description,Amount", "12/12/2026,GATE PROBE ONE,-10.00", "13/12/2026,GATE PROBE TWO,25.00"].join("\r\n");
    await page.locator("#statement-file").setInputFiles({ name: "gate.csv", mimeType: "text/csv", buffer: Buffer.from(csv) });
    await expect(page.getByRole("region", { name: "Check what we understood" })).toBeVisible(firstCompile);
  });
  stateGate("bank, every section open", async (page) => {
    await go(page, "/bank");
    await expect(page.locator("details.lh-disclosure").first()).toBeVisible(firstCompile);
    await page.locator("details.lh-disclosure").evaluateAll((all) => all.forEach((d) => { (d as HTMLDetailsElement).open = true; }));
  });
  stateGate("upload, one finished and one failed item", async (page, allowConsoleError) => {
    await go(page, "/upload");
    // The empty file is refused by the server: the one 400 this state provokes.
    allowConsoleError(/status of 400/);
    const pdf = { name: "gate-ok.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.7\n% gate-ok\n1 0 obj\n<<>>\nendobj\nstartxref\n0\n%%EOF\n") };
    await page.locator('input[type="file"][multiple]').setInputFiles([pdf, { name: "gate-empty.pdf", mimeType: "application/pdf", buffer: Buffer.alloc(0) }]);
    await expect(page.getByRole("listitem").filter({ hasText: "gate-ok.pdf" }).getByRole("status")).toContainText("Ready for review", { timeout: 90_000 });
    await expect(page.getByRole("listitem").filter({ hasText: "gate-empty.pdf" }).getByRole("alert")).toBeVisible({ timeout: 60_000 });
  });
  stateGate("invoice review, the payment step open", async (page) => {
    // The full form (LH-082: a phone opens the guided review unless "view=form" asks for this one).
    await page.goto(`${url(ids.A, `/invoices/${ids.invoiceId}`, "en")}&view=form`, { timeout: 90_000 });
    await expect(page.locator("h1")).toHaveCount(1, firstCompile);
    await page.getByRole("button", { name: "Approve invoice" }).click({ timeout: 90_000 });
    await expect(page.getByRole("radio", { name: "Not paid yet" })).toBeVisible();
  });

  return world;
}
