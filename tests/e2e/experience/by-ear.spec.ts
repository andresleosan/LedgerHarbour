import { chromium, type Locator, type Page } from "@playwright/test";

import { expect, test } from "../fixtures";
import { createApprovedBusiness } from "../helpers/business";
import { ceiling, upTo } from "../helpers/ceilings";
import { api, firstCompile, PHONE, signIn } from "./helpers";

// What somebody hears, and where their keyboard is, on the way through the main tasks. Invented business, papers and amounts.
const pdf = (marker: string) => Buffer.from(`%PDF-1.4\n1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n3 0 obj\n<< /Type /Page /Parent 2 0 R >>\nendobj\n% ${marker}\ntrailer\n<< /Root 1 0 R >>\n%%EOF\n`, "latin1");

async function openBooks(page: Page, businessId: string) {
  const base = `/api/businesses/${businessId}`;
  await page.goto(`/business/${businessId}?locale=es`);
  const effectiveFrom = "2026-01-01";
  await api(page, `${base}/profile`, "PUT", { answers: [["legal_form", "sole_trader"], ["gst_registered", "true"], ["gst_scheme", "invoice"], ["gst_frequency", "quarterly"]].map(([key, value]) => ({ key, value, effectiveFrom })) });
  await api(page, `${base}/headings/standard`, "POST", { locale: "es" });
  await api(page, `${base}/financial-years`, "POST", { startDate: "2026-01-01", endDate: "2026-12-31" });
  await api(page, `${base}/money-accounts`, "POST", { name: "Banco Ejemplo", kind: "bank" });
}

/** Keeps every sentence of the one status line that a screen reader would read out. */
async function listen(page: Page) {
  await page.evaluate(() => {
    const heard: string[] = [];
    Object.assign(window, { heard });
    let last = "";
    new MutationObserver(() => {
      const line = document.querySelector("[data-testid='paper-summary'] [role='status']");
      const text = line?.textContent ?? "";
      if (text === last) return;
      last = text;
      if (line?.getAttribute("aria-live") !== "off") heard.push(text);
    }).observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true });
  });
}

test("the keyboard is never left nowhere while papers go up and are approved, and thirty papers are not thirty sentences", async ({ page, browserWithDiagnostics: browser }) => {
  test.setTimeout(upTo(ceiling.s300, ceiling.s240));
  const suffix = Date.now().toString();
  await page.setViewportSize(PHONE);
  await signIn(page, `by-ear-${suffix}@example.com`);
  const businessId = await createApprovedBusiness(browser, page, `Papeles de oído ${suffix}`);
  await openBooks(page, businessId);

  await page.goto(`/business/${businessId}/upload?locale=es`);
  await expect(page.getByRole("button", { name: "Elegir archivos" })).toBeVisible(firstCompile);
  await listen(page);
  await page.locator('input[type="file"][multiple]').setInputFiles(Array.from({ length: 8 }, (_, n) => ({ name: `papel-${n}.pdf`, mimeType: "application/pdf", buffer: pdf(`${n} ${suffix}`) })));
  await expect(page.getByRole("status")).toHaveText("8 por revisar", firstCompile);
  const heard = await page.evaluate(() => (window as unknown as { heard: string[] }).heard);
  expect(heard.at(-1)).toBe("8 por revisar");
  expect(heard.length, heard.join(" | ")).toBeLessThanOrEqual(3);
  // A row is called what its line says, not only what the file was called.
  const more = page.getByRole("button", { name: "Más opciones de LedgerHarbour Demo Supplier, papel-0.pdf" });
  await expect(more).toBeVisible();

  // What a dialog is going to do is read with its question. Safari does not give the focus to a pressed button: it comes back all the same.
  const pressLikeSafari = async (button: Locator) => {
    await button.evaluate((element) => element.addEventListener("mousedown", (event) => event.preventDefault()));
    await page.evaluate(() => (document.activeElement as HTMLElement).blur());
    await button.click();
  };
  await pressLikeSafari(more);
  const remove = page.getByRole("dialog").getByRole("button", { name: /^Borrar este papel/ });
  await pressLikeSafari(remove);
  await expect(page.getByRole("dialog", { name: "¿Borrar «papel-0.pdf»?" })).toHaveAccessibleDescription(/ya no podrás abrirlo ni recuperarlo/);
  await page.keyboard.press("Escape");
  await expect(remove).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(more).toBeFocused();

  await page.getByTestId("paper-row").first().getByRole("link").click();
  const supplier = page.getByRole("button", { name: /^Proveedor/ });
  await supplier.click(firstCompile);
  await expect(page.getByRole("textbox", { name: "Proveedor" })).toBeFocused();
  await page.getByRole("button", { name: "Cancelar" }).press("Enter");
  await expect(supplier).toBeFocused();

  await page.getByRole("button", { name: /^(Elige una categoría|Otra…)$/ }).press("Enter");
  const sheet = page.getByRole("dialog", { name: "Elige una categoría" });
  await sheet.getByRole("searchbox").fill("telef");
  await expect(sheet.getByRole("status")).toHaveText("1 resultado");
  await sheet.getByRole("listitem").getByRole("button").press("Enter");
  await expect(page.getByRole("button", { name: /^Categoría/ })).toBeFocused();

  // The next one comes up by itself: it starts at its title. The eight papers say the same, so all but the first are told apart as repeated.
  await page.getByRole("button", { name: /^(Aprobar|Es otra: aprobar)$/ }).press("Enter");
  await expect(page.getByText("2 de 8")).toBeVisible(firstCompile);
  await expect(page.getByRole("heading", { level: 1 })).toBeFocused();
});

test("a statement, a sale and the GST period say what changed and keep the keyboard on it", async ({ page, browserWithDiagnostics: browser }) => {
  test.setTimeout(upTo(ceiling.s300, ceiling.s240));
  const suffix = Date.now().toString();
  await page.setViewportSize(PHONE);
  await signIn(page, `by-ear-bank-${suffix}@example.com`);
  const businessId = await createApprovedBusiness(browser, page, `Banco de oído ${suffix}`);
  await openBooks(page, businessId);

  await page.goto(`/business/${businessId}/movements/import?locale=es`);
  await page.locator("#statement-file").setInputFiles({ name: "noviembre.pdf", mimeType: "application/pdf", buffer: pdf(`statement ${suffix}`) }, firstCompile);
  await expect(page.getByRole("heading", { name: "Esto dice el extracto" })).toBeFocused(firstCompile);
  await page.getByRole("button", { name: "Importar 3 movimientos" }).press("Enter");
  await expect(page.getByRole("heading", { name: "Líneas por revisar" })).toBeFocused(firstCompile);

  await page.goto(`/business/${businessId}/sales?locale=es`);
  await page.getByLabel("Nombre del cliente").fill("Hotel Inventado", firstCompile);
  // Registered for GST with no number written down yet: the first step asks for it.
  await page.getByLabel("Tu número de GST").fill("0001234", firstCompile);
  await page.getByRole("button", { name: "Continuar" }).press("Enter");
  await expect(page.getByLabel("Descripción")).toBeFocused();
  await expect(page.locator("[data-form-steps] [aria-live]")).toHaveText("Paso 2 de 3. ¿Qué estás cobrando?");

  await page.goto(`/business/${businessId}/gst?locale=es`);
  const period = page.locator("#gst-period-title");
  await expect(period).toHaveAttribute("aria-live", "polite", firstCompile);
  const before = await period.textContent();
  await page.getByRole("button", { name: "Periodo anterior" }).press("Enter");
  await expect(period).not.toHaveText(before!);
  await expect(page.getByRole("button", { name: "Periodo anterior" })).toBeFocused();
});

// In two halves: a cold server takes its time with each page.
for (const paths of [["", "/upload", "/movements", "/gst", "/filings"], ["/reports", "/year-end", "/ledger", "/payroll", "/members"]]) {
  test(`with the browser's text at twice its size nothing leaves the phone's screen: ${paths.map((path) => path || "home").join(" ")}`, async ({ page, browserWithDiagnostics: browser, baseURL, browserName }) => {
    test.skip(browserName !== "chromium", "The size of the browser's own text can only be set in Chromium.");
    test.setTimeout(upTo(ceiling.s300, ceiling.s240));
    const suffix = Date.now().toString();
    await signIn(page, `big-text-${suffix}@example.com`);
    const businessId = await createApprovedBusiness(browser, page, `Letra grande ${suffix}`);
    await openBooks(page, businessId);
    const storageState = await page.context().storageState();
    // The setting of the browser, not a style: the page's own rules for big text answer to it.
    const large = await chromium.launch({ args: ["--blink-settings=defaultFontSize=32"] });
    try {
      const context = await large.newContext({ baseURL, storageState, viewport: PHONE });
      const big = await context.newPage();
      const wide: string[] = [];
      for (const path of paths) {
        await big.goto(`/business/${businessId}${path}?locale=es`);
        await expect(big.locator("#main h1")).toBeAttached(firstCompile);
        await expect(big.locator("#main .lh-loading")).toHaveCount(0, firstCompile);
        await big.evaluate(() => document.querySelectorAll<HTMLDetailsElement>("#main details").forEach((fold) => { fold.open = true; }));
        const extra = await big.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
        if (extra > 0) wide.push(`${path || "home"} +${extra} px`);
      }
      expect(wide).toEqual([]);
    } finally { await large.close(); }
  });
}
