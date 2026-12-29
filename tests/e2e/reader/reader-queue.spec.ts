import type { APIRequestContext, Page } from "@playwright/test";

import { expect, test } from "../fixtures";
import { browserApiRequest } from "../helpers/browser-api";
import { createApprovedBusiness } from "../helpers/business";
import { ceiling, upTo } from "../helpers/ceilings";
import { signIn } from "../helpers/session";

// LH-082: what the owner sees while a statement waits for, and goes through, the local reader. The reader is simulated
// here with HTTP requests to /api/worker/v1/*, using the token playwright.config.ts made for this run. The bank, account,
// payees and amounts are invented.
const firstCompile = { timeout: 90_000 };
const token = process.env.LH_E2E_WORKER_TOKEN ?? "";
const workerId = "e2e-reader";

test.skip(process.env.LH_E2E_READER !== "worker" || !token, "Runs only as its own folder: corepack pnpm test:e2e tests/e2e/reader/");

/** A one-page PDF; the simulated reader answers with its own invented reading. */
const statementPdf = (marker: string) => Buffer.from(
  `%PDF-1.4\n1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n3 0 obj\n<< /Type /Page /Parent 2 0 R >>\nendobj\n% ${marker}\ntrailer\n<< /Root 1 0 R >>\n%%EOF\n`,
  "latin1",
);

/** An invented two-page statement that adds up, with one line the reader was not sure of (page 2, its first line). */
const reading = {
  bankName: "Banco Ejemplo",
  accountNumber: "40001234567821",
  periodStart: "2026-11-01",
  periodEnd: "2026-11-30",
  openingBalance: "1250.00",
  closingBalance: "1278.30",
  pages: [
    { page: 1, openingBalance: "1250.00", closingBalance: "1187.70", lines: [
      { date: "2026-11-03", description: "TPV 4471 ISLAND FUEL NORTH", amount: "-62.30", balance: "1187.70" },
    ] },
    { page: 2, openingBalance: "1187.70", closingBalance: "1278.30", lines: [
      { date: "2026-11-12", description: "HARBOUR CAFE CARD TAKINGS", amount: "98.10", balance: "1285.80" },
      { date: "2026-11-28", description: "MONTHLY ACCOUNT FEE", amount: "-7.50", balance: "1278.30" },
    ] },
  ],
  warnings: [{ page: 2, line: 0, code: "balance_mismatch" }],
};

/** The simulated reader: the same calls the program on the PC makes. */
function reader(request: APIRequestContext) {
  const headers = { Authorization: `Bearer ${token}`, "X-Worker-Id": workerId };
  return {
    claim: async (kinds: string[]) => {
      const response = await request.post("/api/worker/v1/claim", { headers, data: { contractVersion: 1, workerId, kinds, waitMs: 0 }, timeout: 90_000 });
      expect(response.status()).toBe(200);
      return (await response.json() as { job: { id: string; kind: string; input: { mimeType: string } } | null }).job;
    },
    input: (jobId: string) => request.get(`/api/worker/v1/jobs/${jobId}/input`, { headers, timeout: 90_000 }),
    heartbeat: (jobId: string, page: number, pages: number) => request.post(`/api/worker/v1/jobs/${jobId}/heartbeat`, { headers, data: { progress: { page, pages } }, timeout: 90_000 }),
    result: (jobId: string, output: unknown) => request.post(`/api/worker/v1/jobs/${jobId}/result`, { headers, data: { ok: true, output }, timeout: 90_000 }),
  };
}

async function expectNoHorizontalOverflow(page: Page) {
  for (const viewport of [{ width: 390, height: 844 }, { width: 1280, height: 800 }]) {
    await page.setViewportSize(viewport);
    const fits = await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);
    expect(fits, `no horizontal overflow at ${viewport.width}px`).toBe(true);
  }
  await page.setViewportSize({ width: 390, height: 844 });
}

test("LH-082: with the reader off, a statement waits; the reader takes it, reads it with a doubtful line, and the owner confirms it", async ({ page, request, browserWithDiagnostics: browser }) => {
  test.setTimeout(upTo(ceiling.s300, ceiling.s180));
  const suffix = Date.now().toString();
  const pc = reader(request);
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page, `reader-queue-${suffix}@example.com`);
  const businessId = await createApprovedBusiness(browser, page, `Lector local ${suffix}`);
  await page.goto(`/business/${businessId}/settings/accounts?locale=es`);
  const created = await browserApiRequest(page, `/api/businesses/${businessId}/financial-years`, { method: "POST", data: { startDate: "2026-01-01", endDate: "2026-12-31" } });
  expect(created.status, created.body).toBeLessThan(300);

  // Settings: the reader is set up but switched off; the owner chooses the hybrid privacy, which this server allows.
  await page.goto(`/business/${businessId}/settings/reader?locale=es`);
  await expect(page.locator("#main").getByText("El lector está apagado.")).toBeVisible(firstCompile);
  const privacy = page.getByRole("region", { name: "¿Puede ayudar una IA externa a leer tus papeles?" });
  await expect(privacy.getByRole("radio", { name: "No No se envía nada" })).toBeChecked(firstCompile);
  await expect(privacy).toContainText("quita los nombres de personas, las direcciones y los números de cuenta");
  await expect(privacy).toContainText("La foto y el PDF nunca se envían.");
  await privacy.getByRole("radio", { name: "Sí, con nombres, direcciones y cuentas tapados" }).click();
  await expect(privacy.getByRole("radio", { name: "Sí, con nombres, direcciones y cuentas tapados" })).toBeChecked();
  await expect(page.getByText("Guardado.", { exact: true })).toBeVisible();
  await expectNoHorizontalOverflow(page);
  await page.reload();
  await expect(page.getByRole("region", { name: "¿Puede ayudar una IA externa a leer tus papeles?" }).getByRole("radio", { name: "Sí, con nombres, direcciones y cuentas tapados" })).toBeChecked(firstCompile);

  // «Importar extracto» says the reader is off before anything is sent, and again once the statement waits for it.
  await page.goto(`/business/${businessId}/movements/import?locale=es`);
  const card = page.getByRole("region", { name: "Extracto en PDF" });
  await expect(card).toContainText("El lector está apagado. Un PDF se leerá cuando vuelva", firstCompile);
  await page.locator("#statement-file").setInputFiles({ name: "noviembre.pdf", mimeType: "application/pdf", buffer: statementPdf(`reader ${suffix}`) });
  await expect(card).toContainText("El lector está apagado. El extracto se leerá cuando vuelva, durante un máximo de 24 horas.", firstCompile);
  await expectNoHorizontalOverflow(page);

  // The reader switches on: it asks for proposals only, so the statement stays queued, now with the reader on.
  expect(await pc.claim(["line_proposal"])).toBeNull();
  await expect(card).toContainText("En cola para leerlo…", firstCompile);

  // The reader takes the statement, downloads it and says which page it is on.
  const job = await pc.claim(["statement_read"]);
  expect(job).toMatchObject({ kind: "statement_read", input: { mimeType: "application/pdf" } });
  const file = await pc.input(job!.id);
  expect(file.status()).toBe(200);
  expect(file.headers()["content-type"]).toBe("application/pdf");
  expect((await pc.heartbeat(job!.id, 1, 2)).status()).toBe(200);
  await expect(card).toContainText("Leyendo el extracto: página 1 de 2.", firstCompile);
  await expectNoHorizontalOverflow(page);

  // It delivers a reading that adds up, with one line it was not sure of: the row is marked and can still be confirmed.
  expect((await pc.result(job!.id, reading)).status()).toBe(200);
  await expect(card.getByRole("heading", { name: "Esto dice el extracto" })).toBeVisible(firstCompile);
  await expect(card).toContainText("Los saldos cuadran. Mira 1 línea.");
  const doubtful = card.getByRole("row").filter({ hasText: "HARBOUR CAFE CARD TAKINGS" });
  await expect(doubtful).toContainText("Comprueba este importe");
  // The lines with nothing to look at are folded.
  await expect(card.getByRole("row").filter({ hasText: "MONTHLY ACCOUNT FEE" })).toHaveCount(0);
  await card.getByText("Ver las otras 2 líneas").click();
  await expect(card.getByRole("row").filter({ hasText: "MONTHLY ACCOUNT FEE" })).not.toContainText("Comprueba");
  await expectNoHorizontalOverflow(page);
  await expect(card.getByLabel("Nombre de la cuenta nueva")).toHaveValue("Banco Ejemplo");
  await card.getByRole("button", { name: "Importar 3 movimientos" }).click();
  await expect(card).toContainText("Se importaron 3 movimientos en Banco Ejemplo.", firstCompile);

  // Settings now see the reader on.
  await page.goto(`/business/${businessId}/settings/reader?locale=es`);
  const auto = page.getByRole("region", { name: "Cuando un papel pasa todas las comprobaciones" });
  await auto.getByText("Más información").click(firstCompile);
  await expect(auto.getByText("Lector encendido.")).toBeVisible();
  await expect(page.locator("#main").getByText("El lector está apagado.")).toHaveCount(0);
});
