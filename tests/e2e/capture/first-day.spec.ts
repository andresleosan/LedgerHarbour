import { expect, test } from "../fixtures";
import { inventedJpeg } from "../../unit/worker/jpeg-fixture";
import { browserApiRequest } from "../helpers/browser-api";
import { createApprovedBusiness } from "../helpers/business";
import { ceiling, upTo } from "../helpers/ceilings";
import { signIn } from "../helpers/session";

const firstCompile = { timeout: 90_000 };

test("a business that brought nothing is shown how to start, and gets its year, account and categories on the way", async ({ page, browserWithDiagnostics: browser }) => {
  test.setTimeout(upTo(ceiling.s120));
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page, `first-day-${Date.now()}@example.com`);
  const businessId = await createApprovedBusiness(browser, page, "Café Inventado");
  const base = `/api/businesses/${businessId}`;
  const read = async <T>(path: string) => JSON.parse((await browserApiRequest(page, `${base}${path}`, { method: "GET" })).body) as T;
  await page.goto(`/business/${businessId}?locale=es`);
  const start = new Date().getFullYear() + "-01-01";
  const answers = [["legal_form", "sole_trader"], ["gst_registered", "false"], ["employer", "false"]].map(([key, value]) => ({ key, value, effectiveFrom: start }));
  expect((await browserApiRequest(page, `${base}/profile`, { method: "PUT", data: { answers } })).status).toBe(200);

  await page.reload();
  const steps = page.getByTestId("first-steps");
  await expect(steps).toContainText("Empieza por aquí", firstCompile);
  await expect(page.locator("#main")).not.toContainText("Todo al día");

  // An account without leaving Movements; the form says that the year opens with it.
  await page.goto(`/business/${businessId}/movements?locale=es`);
  await page.getByRole("button", { name: "Añadir cuenta" }).click(firstCompile);
  const sheet = page.getByRole("dialog", { name: "Añadir cuenta" });
  await expect(sheet).toContainText("También abrimos tu año de cuentas", firstCompile);
  await sheet.getByRole("button", { name: "Añadir cuenta" }).click();
  await expect(sheet).toContainText("Escribe un nombre para la cuenta");
  await sheet.getByLabel("Nombre de la cuenta").fill("Banco Ejemplo");
  await sheet.getByRole("button", { name: "Añadir cuenta" }).click();
  await expect(page.getByRole("button", { name: "Añadir movimiento" })).toBeVisible(firstCompile);
  expect(await read<{ status: string }[]>("/financial-years")).toMatchObject([{ status: "open" }]);

  // What is left is the first paper.
  await page.goto(`/business/${businessId}?locale=es`);
  await expect(steps).toContainText("Te falta una cosa para empezar", firstCompile);
  await steps.getByRole("link").click();
  await expect(page.getByRole("button", { name: "Elegir archivos" })).toBeVisible(firstCompile);
  const stored = page.waitForResponse((response) => new URL(response.url()).pathname === `${base}/documents` && response.request().method() === "POST", firstCompile);
  await page.locator('input[type="file"][multiple]').setInputFiles({ name: "primera.jpg", mimeType: "image/jpeg", buffer: Buffer.from(inventedJpeg({ width: 1600, height: 1200, comment: `first ${Date.now()}` })) });
  expect((await stored).ok()).toBe(true);
  await expect.poll(async () => (await read<unknown[]>("/headings")).length, firstCompile).toBeGreaterThan(0);
  await page.goto(`/business/${businessId}?locale=es`);
  await expect(page.getByTestId("attention")).toBeVisible(firstCompile);
  await expect(steps).toHaveCount(0);
});
