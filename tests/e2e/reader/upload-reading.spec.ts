import type { APIRequestContext, Locator, Page } from "@playwright/test";

import { inventedJpeg } from "../../unit/worker/jpeg-fixture";
import { expect, test } from "../fixtures";
import { browserApiRequest } from "../helpers/browser-api";
import { createApprovedBusiness } from "../helpers/business";
import { ceiling, upTo } from "../helpers/ceilings";
import { signIn } from "../helpers/session";
import { api, expectNoOverflow, expectTargets, shot } from "../capture/capture-helpers";

// LH-082: an invoice photo read by the local reader without the upload waiting for it: queued, being read, ready with the
// reader's warnings in words on the phone and on the full form; a reader that never answers; and a paper discarded while it
// waits, with how many go before a queued one; a paper that could not be read stays in the invoices list. The reader is simulated with HTTP requests to /api/worker/v1/*; the server lets a queued invoice wait 45 s
// (scripts/playwright-server.ts). The supplier, numbers and amounts are invented.
const firstCompile = { timeout: 90_000 };
const token = process.env.LH_E2E_WORKER_TOKEN ?? "";
const workerId = "e2e-invoice-reader";

test.skip(process.env.LH_E2E_READER !== "worker" || !token, "Runs only as its own folder: corepack pnpm test:e2e tests/e2e/reader/");

const reading = {
  fields: {
    supplier: "Invented Quay Stationers", invoiceNumber: "IQ-2207", invoiceDate: "2026-11-18", dueDate: "2026-12-18",
    subtotal: "40.00", taxAmount: "2.00", total: "42.00", currencyReference: "GBP",
  },
  supplierGstNumber: null,
  lines: [],
  textLayer: false,
  warnings: [{ field: "dueDate", code: "not_in_document" }],
};

function reader(request: APIRequestContext) {
  const headers = { Authorization: `Bearer ${token}`, "X-Worker-Id": workerId };
  const claim = async (kinds: string[]) => {
    const response = await request.post("/api/worker/v1/claim", { headers, data: { contractVersion: 1, workerId, kinds, waitMs: 0 }, timeout: 90_000 });
    expect(response.status()).toBe(200);
    return (await response.json() as { job: { id: string; kind: string; input: { mimeType: string } } | null }).job;
  };
  return {
    claim,
    // Says the reader is on while papers stay queued: it asks for proposals only. The specs before this one share the
    // server and leave some unanswered, and a claimed one counts as ahead of a paper, so each of them is ended here.
    present: async () => {
      for (let job = await claim(["line_proposal"]); job; job = await claim(["line_proposal"])) {
        const response = await request.post(`/api/worker/v1/jobs/${job.id}/result`, { headers, data: { ok: false, failure: "refused" }, timeout: 90_000 });
        expect(response.status()).toBe(200);
      }
    },
    input: (jobId: string) => request.get(`/api/worker/v1/jobs/${jobId}/input`, { headers, timeout: 90_000 }),
    heartbeat: (jobId: string) => request.post(`/api/worker/v1/jobs/${jobId}/heartbeat`, { headers, data: {}, timeout: 90_000 }),
    result: (jobId: string, output: unknown) => request.post(`/api/worker/v1/jobs/${jobId}/result`, { headers, data: { ok: true, output }, timeout: 90_000 }),
  };
}

async function uploadPhoto(page: Page, name: string, comment: string) {
  await page.locator('input[type="file"][multiple]').setInputFiles({ name, mimeType: "image/jpeg", buffer: Buffer.from(inventedJpeg({ width: 1600, height: 1200, comment })) });
}

async function expectNoHorizontalOverflow(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), "no horizontal overflow").toBe(true);
}

test("LH-082: a photo waits in the reader's queue, is read, and arrives with the reader's warnings in words", async ({ page, request, browserWithDiagnostics: browser }) => {
  test.setTimeout(upTo(ceiling.s300, ceiling.s180));
  const suffix = Date.now().toString();
  const pc = reader(request);
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page, `invoice-reader-${suffix}@example.com`);
  const businessId = await createApprovedBusiness(browser, page, `Facturas al lector ${suffix}`);

  // The reader is on (it asks for proposals only, so the photo stays queued).
  await pc.present();
  await page.goto(`/business/${businessId}/upload?locale=es`);
  await expect(page.getByRole("button", { name: "Elegir archivos" })).toBeVisible(firstCompile);
  await uploadPhoto(page, "factura-inventada.jpg", `ready ${suffix}`);
  const item = page.getByRole("listitem").filter({ hasText: "factura-inventada.jpg" });
  await expect(item).toContainText("En cola. Es el siguiente", firstCompile);
  await expect(page.getByRole("status")).toHaveText("Leyendo tu papel. Puedes salir: seguirá leyendo.");
  // Leaving and coming back, even with a reload, finds it here: only its id was kept in the browser.
  expect(await page.evaluate(() => Object.values(window.sessionStorage).join(" "))).not.toContain("factura-inventada");
  await page.reload();
  await expect(item).toContainText("En cola. Es el siguiente", firstCompile);
  await expectNoHorizontalOverflow(page);

  // The invoices list shows it too, while it is read.
  await page.goto(`/business/${businessId}/invoices?locale=es`);
  const beingRead = page.getByTestId("invoices-being-read");
  await expect(beingRead).toContainText("factura-inventada.jpg", firstCompile);
  await expect(beingRead).toContainText("En cola. Es el siguiente");

  // The reader takes it: the photo arrives as a JPEG without ImageMagick on the server.
  const job = await pc.claim(["invoice_read"]);
  expect(job).toMatchObject({ kind: "invoice_read", input: { mimeType: "image/jpeg" } });
  const file = await pc.input(job!.id);
  expect(file.status()).toBe(200);
  expect(file.headers()["content-type"]).toBe("image/jpeg");
  expect((await file.body()).toString("latin1")).not.toContain(`ready ${suffix}`);
  expect((await pc.heartbeat(job!.id)).status()).toBe(200);
  await expect(beingRead).toContainText("Leyendo…", firstCompile);

  // It delivers: nothing essential is missing or in doubt, so it is ready with nothing to check.
  expect((await pc.result(job!.id, reading)).status()).toBe(200);
  await expect(beingRead).toContainText("Listo para revisar", firstCompile);
  await beingRead.getByRole("link", { name: /Revisar esta factura$/ }).click();

  // A doubt about a detail that stops nothing waits, in words, behind "Más datos".
  await page.getByText("Más datos", { exact: true }).click(firstCompile);
  await expect(page.getByText("No encontramos este dato en el papel").first()).toBeVisible(firstCompile);
  await expectNoHorizontalOverflow(page);

  // The full form at 1280 says it beside the field, and «Notas», which no reader reads, is not marked.
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(page.url().replace(/([?&])view=[^&]*/, "$1") + "&view=form");
  const due = page.getByLabel("Fecha de vencimiento", { exact: true });
  await expect(due).toBeVisible(firstCompile);
  await expect(page.getByText("No encontramos este dato en el papel.")).toBeVisible();
  // What was not on the paper says only that: it is not also called a doubtful reading.
  await expect(due).toHaveAccessibleDescription(/No encontramos este dato en el papel\./);
  await expect(due).not.toHaveAccessibleDescription(/No estamos seguros de haberlo leído bien/);
  const notes = page.getByLabel("Notas", { exact: true });
  await expect(notes).not.toHaveAttribute("aria-describedby", /.+/);
  // The box beside the fields is never empty: the photo itself, or a link to open it.
  const original = page.getByRole("region", { name: "El papel", exact: true });
  await expect(original.getByRole("img").or(original.getByRole("link", { name: "Abrir el documento original" })).first()).toBeVisible();
  await expectNoHorizontalOverflow(page);
});

test("LH-082: a paper whose total was not read says what is missing, never that everything was read", async ({ page, request, browserWithDiagnostics: browser }) => {
  test.setTimeout(upTo(ceiling.s300, ceiling.s180));
  const suffix = Date.now().toString();
  const pc = reader(request);
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page, `invoice-missing-${suffix}@example.com`);
  const businessId = await createApprovedBusiness(browser, page, `Total sin leer ${suffix}`);

  await pc.present();
  await page.goto(`/business/${businessId}/upload?locale=es`);
  await expect(page.getByRole("button", { name: "Elegir archivos" })).toBeVisible(firstCompile);
  await uploadPhoto(page, "total-a-mano.jpg", `missing ${suffix}`);
  const item = page.getByRole("listitem").filter({ hasText: "total-a-mano.jpg" });
  await expect(item).toContainText("En cola. Es el siguiente", firstCompile);

  // The reader could not read the handwritten total: it leaves it empty and says so.
  const job = await pc.claim(["invoice_read"]);
  expect(job).toMatchObject({ kind: "invoice_read" });
  const missingTotal = { ...reading, fields: { ...reading.fields, total: null }, warnings: [{ field: "total", code: "not_in_document" }] };
  expect((await pc.result(job!.id, missingTotal)).status()).toBe(200);
  await expect(item).toContainText("Falta el total", firstCompile);
  await expect(page.getByRole("status")).toHaveText("1 por revisar");
  await expectNoHorizontalOverflow(page);
});

test("LH-082: a reader that never answers runs out of time, and the owner gets the way out", async ({ page, request, browserWithDiagnostics: browser }) => {
  test.setTimeout(upTo(ceiling.s300, ceiling.s180));
  const suffix = Date.now().toString();
  const pc = reader(request);
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page, `invoice-silent-${suffix}@example.com`);
  const businessId = await createApprovedBusiness(browser, page, `Lector callado ${suffix}`);

  await page.goto(`/business/${businessId}/upload?locale=es`);
  await expect(page.getByRole("button", { name: "Elegir archivos" })).toBeVisible(firstCompile);
  // The reader says it is there just before the uploads (it asks for proposals only, so the photos stay queued).
  await pc.present();

  // The first paper is next; the second hears how many go before it (a number only).
  await uploadPhoto(page, "descartada.jpg", `discard ${suffix}`);
  const discarded = page.getByRole("listitem").filter({ hasText: "descartada.jpg" });
  await expect(discarded).toContainText("En cola. Es el siguiente", firstCompile);
  await uploadPhoto(page, "sin-respuesta.jpg", `silent ${suffix}`);
  const item = page.getByRole("listitem").filter({ hasText: "sin-respuesta.jpg" });
  await expect(item).toContainText("En cola. Hay 1 delante", firstCompile);

  // A paper discarded while it waits goes away, and the one behind it is next.
  await discarded.getByRole("button", { name: /^Más opciones/ }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Descartar" }).click();
  await expect(discarded).toHaveCount(0);
  await expect(item).toContainText("En cola. Es el siguiente", firstCompile);

  // The reader never takes the second one: after 45 s it says so and offers the ways out.
  await expect(item).toContainText("No se pudo leer", { timeout: 120_000 });
  await expect(item.getByRole("button", { name: /^Reintentar/ })).toBeVisible();
  await expect(item.getByRole("button", { name: /^Rellenar a mano/ })).toBeVisible();
  await expectNoHorizontalOverflow(page);

  // The discarded paper's job was cancelled: there is nothing for the reader to take.
  expect(await pc.claim(["invoice_read"])).toBeNull();

  // The invoices list keeps the paper that could not be read, with its reason and ways out, also after a reload; the
  // discarded one is not there.
  await page.goto(`/business/${businessId}/invoices?locale=es`);
  const notRead = page.getByTestId("invoices-not-read");
  for (let pass = 0; pass < 2; pass += 1) {
    await expect(page.getByRole("button", { name: "No leídas (1)" })).toHaveAttribute("aria-pressed", "true", firstCompile);
    await expect(notRead).toContainText("sin-respuesta.jpg");
    await expect(notRead).toContainText("No se pudo leer");
    await expect(notRead.getByRole("button", { name: /^Reintentar/ })).toBeVisible();
    await expect(notRead.getByRole("button", { name: /^Rellenar a mano/ })).toBeVisible();
    await expect(page.getByText("descartada.jpg")).toHaveCount(0);
    await expectNoHorizontalOverflow(page);
    if (pass === 0) await page.reload();
  }

  // Filling it in by hand from the list opens the guided entry.
  await notRead.getByRole("button", { name: /^Rellenar a mano/ }).click();
  await expect(page).toHaveURL(/mode=manual/, firstCompile);
});

test("a total read in two ways is asked once: one tap picks it and the invoice is approved", async ({ page, request, browserWithDiagnostics: browser }) => {
  test.setTimeout(upTo(ceiling.s300, ceiling.s180));
  const suffix = Date.now().toString();
  const pc = reader(request);
  await page.setViewportSize({ width: 360, height: 780 });
  await signIn(page, `invoice-choice-${suffix}@example.com`);
  const businessId = await createApprovedBusiness(browser, page, `Dos lecturas ${suffix}`);
  await page.goto(`/business/${businessId}/invoices?locale=es`);
  await api(page, `/api/businesses/${businessId}/headings/standard`, "POST", { locale: "es" });

  await pc.present();
  await page.goto(`/business/${businessId}/upload?locale=es`);
  await expect(page.getByRole("button", { name: "Elegir archivos" })).toBeVisible(firstCompile);
  await uploadPhoto(page, "dos-lecturas.jpg", `choice ${suffix}`);
  const item = page.getByRole("listitem").filter({ hasText: "dos-lecturas.jpg" });
  await expect(item).toContainText("En cola. Es el siguiente", firstCompile);
  const job = await pc.claim(["invoice_read"]);
  const twoReadings = {
    ...reading, fields: { ...reading.fields, total: "£120.60", subtotal: null, taxAmount: null },
    warnings: [{ field: "total", code: "readers_disagree" }, { field: "dueDate", code: "readers_disagree" }],
    crossCheck: { readers: ["model-a", "model-b"], complete: true, choices: [
      { field: "total", values: [{ value: "£120.60", readers: [0] }, { value: "£126.00", readers: [1] }] },
      { field: "dueDate", values: [{ value: "18/12/2026", readers: [0] }, { value: "", readers: [1] }] },
    ] },
  };
  expect((await pc.result(job!.id, twoReadings)).status()).toBe(200);
  await expect(item).toContainText("Elige el total", firstCompile);
  const href = (await item.getByRole("link", { name: /Revisar esta factura$/ }).getAttribute("href"))!;
  const invoiceId = href.match(/invoices\/([^?]+)\?/)![1];
  const headings = await api<{ id: string; isActive: boolean; blockedReason: string | null }[]>(page, `/api/businesses/${businessId}/headings`);
  await api(page, `/api/invoices/${invoiceId}/review`, "PATCH", { coding: [{ headingId: headings.find((heading) => heading.isActive && heading.blockedReason === null)!.id, amount: "120.60" }] });
  await page.goto(href);

  const question = page.getByRole("group", { name: "¿Cuál es el total?" });
  await expect(question.getByRole("button")).toHaveText(["£120.60", "£126.00", "Otro"], firstCompile);
  await page.getByText("Más datos").click();
  await expect(page.getByRole("group", { name: "¿Cuándo hay que pagarla?" }).getByRole("button", { name: "No aparece en el papel" })).toBeVisible();
  await expect(page.getByText(/model-[ab]/)).toHaveCount(0);
  await expectNoOverflow(page, "choices at 360");
  await expectTargets(page, "choices at 360");
  await shot(page, "20-two-readings-es-360");
  await page.setViewportSize({ width: 1280, height: 800 });
  await shot(page, "21-two-readings-es-1280");
  await page.setViewportSize({ width: 360, height: 780 });

  // Approving never picks for the owner: it goes back to the question.
  await page.getByRole("button", { name: "Aprobar", exact: true }).click();
  await expect(page.locator("#main").getByRole("alert")).toContainText("Antes de aprobar, elige: total");
  await expect(question.getByRole("button", { name: "£120.60" })).toBeFocused();
  await question.getByRole("button", { name: "£126.00" }).click();
  await expect(question).toHaveCount(0);
  await expect(page.locator('[data-detail="total"]')).toContainText("£126.00");
  await expect(page.locator('[data-detail="total"]').getByRole("button")).toBeFocused();
  await page.getByRole("button", { name: "Aprobar", exact: true }).click();
  await expect(page.getByTestId("capture-done")).toBeVisible(firstCompile);
  const approved = await api<{ invoice: Record<string, string | null> }>(page, `/api/invoices/${invoiceId}/review`);
  expect(approved.invoice).toMatchObject({ reviewState: "approved", total: "126.00" });
});

/** Sends a photo from the upload page, already open, and reads it as this; its row, once read. */
async function sendAndRead(page: Page, pc: ReturnType<typeof reader>, name: string, comment: string, fields: Partial<Record<keyof typeof reading.fields, string | null>>) {
  await uploadPhoto(page, name, comment);
  const item = page.getByRole("listitem").filter({ hasText: name });
  await expect(item).toContainText("En cola", firstCompile);
  const job = await pc.claim(["invoice_read"]);
  expect((await pc.result(job!.id, { ...reading, warnings: [], fields: { ...reading.fields, subtotal: null, taxAmount: null, ...fields } })).status()).toBe(200);
  await expect(item.getByRole("link")).toBeVisible(firstCompile);
  return item;
}

test("a paper in francs is never pounds by default, alone or with the rest: the owner says the currency; Jersey pounds need one tap", async ({ page, request, browserWithDiagnostics: browser }) => {
  test.setTimeout(upTo(ceiling.s360, ceiling.s180));
  const suffix = Date.now().toString();
  const pc = reader(request);
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page, `invoice-francs-${suffix}@example.com`);
  const businessId = await createApprovedBusiness(browser, page, `Francos ${suffix}`);
  const list = `/business/${businessId}/invoices?locale=es&status=needs_review`;
  await page.goto(list);
  await api(page, `/api/businesses/${businessId}/headings/standard`, "POST", { locale: "es" });
  await pc.present();
  await page.goto(`/business/${businessId}/upload?locale=es`);
  await expect(page.getByRole("button", { name: "Elegir archivos" })).toBeVisible(firstCompile);
  const chooseCategory = async () => {
    await page.getByRole("button", { name: /^(Otra…|Elige una categoría)$/ }).click(firstCompile);
    await page.getByRole("dialog").getByRole("listitem").first().getByRole("button").click();
    await expect(page.getByTestId("chosen-category")).toBeVisible();
  };
  const idOf = async (link: Locator) => (await link.getAttribute("href"))!.match(/invoices\/([^?&/]+)/)![1];
  const stored = async (id: string) => (await api<{ invoice: Record<string, string | null> }>(page, `/api/invoices/${id}/review`)).invoice;

  const jersey = await sendAndRead(page, pc, "jersey-1.jpg", `jep 1 ${suffix}`, { invoiceNumber: "J-1", total: "11.00", currencyReference: "JEP" });
  await expect(jersey).toContainText("£11.00");
  const firstId = await idOf(jersey.getByRole("link"));
  for (const n of [2, 3, 4]) await sendAndRead(page, pc, `jersey-${n}.jpg`, `jep ${n} ${suffix}`, { invoiceNumber: `J-${n}`, total: `1${n}.00`, currencyReference: "JEP" });
  const francs = await sendAndRead(page, pc, "francos.jpg", `francs ${suffix}`, { invoiceNumber: "F-1", total: "1000.00", currencyReference: "CHF" });
  await expect(francs).toContainText(/1000\.00 CHF.*Revisa la moneda/);
  await expect(francs).not.toContainText("£");
  const francsId = await idOf(francs.getByRole("link"));

  // The first one of the supplier teaches its category. Jersey pounds are pounds: nothing asks for the currency.
  await page.goto(`/business/${businessId}/invoices/${firstId}?locale=es`);
  await chooseCategory();
  await expect(page.getByText("¿En qué moneda pagaste?")).toHaveCount(0);
  await page.getByRole("button", { name: "Aprobar", exact: true }).click();
  await expect(page).not.toHaveURL(new RegExp(firstId), firstCompile);
  expect(await stored(firstId)).toMatchObject({ reviewState: "approved", currencyReference: "GBP", total: "11.00" });

  // From the list, one tap approves one in Jersey pounds, and the rest go together; the one in francs has no button and is not among them.
  await page.goto(list);
  const rows = page.getByTestId("invoice-row");
  const francsRow = rows.filter({ hasText: "1000.00 CHF" });
  await expect(rows).toHaveCount(4, firstCompile);
  await expect(francsRow).toContainText("Revisa la moneda");
  await expect(francsRow.getByRole("button")).toHaveCount(0);
  await rows.filter({ hasText: "£12.00" }).getByRole("button", { name: /^Aprobar/ }).click();
  await expect(rows).toHaveCount(3, firstCompile);
  await page.getByRole("button", { name: "Aprobar las 2 que están listas" }).click();
  // It does not ask first: it can be undone.
  await expect(page.locator(".lh-toast").getByRole("button", { name: "Deshacer" })).toBeVisible(firstCompile);
  await expect(rows).toHaveCount(1, firstCompile);
  await expect(francsRow).toBeVisible();
  await expect(page.getByRole("button", { name: /^Aprobar/ })).toHaveCount(0);

  // What an older tab would send, pounds by default, is refused by the server.
  const byDefault = await browserApiRequest(page, `/api/invoices/${francsId}/review`, { method: "PATCH", data: { supplier: "Invented Quay Stationers", invoiceDate: "2026-11-18", total: "1000.00", currencyReference: "GBP", kind: "invoice" } });
  expect(byDefault.status, byDefault.body).toBe(200);
  const refused = await relayRefusal(page, francsId);
  expect(refused).toEqual({ status: 409, code: "CURRENCY_NOT_CHOSEN" });

  await francsRow.getByRole("link").click();
  const currency = page.getByRole("group", { name: "¿En qué moneda pagaste?" });
  await expect(currency).toBeVisible(firstCompile);
  await expect(currency.getByRole("radio")).toHaveCount(3);
  await expect(currency.getByRole("radio", { checked: true })).toHaveCount(0);
  await expect(page.getByText("El papel pone 1000.00 CHF, en otra moneda. Escribe aquí el total en libras: la app no convierte")).toBeVisible();
  await page.getByRole("button", { name: "Aprobar", exact: true }).click();
  await expect(page.locator("#main").getByRole("alert").first()).toContainText("Falta: moneda, total");
  await currency.getByRole("radio", { name: /GBP/ }).check();
  await page.getByLabel("¿Cuál es el total?").fill("880.00");
  await page.getByRole("button", { name: "Aprobar", exact: true }).click();
  await expect(page.getByTestId("capture-done")).toBeVisible(firstCompile);
  expect(await stored(francsId)).toMatchObject({ reviewState: "approved", total: "880.00", currencyReference: "GBP" });
});

/** Asks to approve and returns the refusal. Said by the page's own fetch, an error would be logged on the console. */
async function relayRefusal(page: Page, invoiceId: string) {
  const answer = await browserApiRequest(page, `/api/invoices/${invoiceId}/review`, { method: "PATCH", data: { action: "approve", payment: { status: "unpaid" } } });
  return { status: answer.status, code: (JSON.parse(answer.body) as { error: { code: string } }).error.code };
}

test("a file whose invoice was discarded says so when it is dropped again, and one tap brings it back", async ({ page, request, browserWithDiagnostics: browser }) => {
  test.setTimeout(upTo(ceiling.s300, ceiling.s180));
  const suffix = Date.now().toString();
  const pc = reader(request);
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page, `invoice-back-${suffix}@example.com`);
  const businessId = await createApprovedBusiness(browser, page, `Recuperada ${suffix}`);
  await pc.present();
  await page.goto(`/business/${businessId}/upload?locale=es`);
  await expect(page.getByRole("button", { name: "Elegir archivos" })).toBeVisible(firstCompile);
  const item = await sendAndRead(page, pc, "tirada.jpg", `back ${suffix}`, {});
  await item.getByRole("link").click();
  await page.getByRole("button", { name: "Descartar", exact: true }).click(firstCompile);
  await expect(page.getByTestId("capture-done")).toBeVisible(firstCompile);

  await page.goto(`/business/${businessId}/upload?locale=es`);
  await expect(page.getByRole("button", { name: "Elegir archivos" })).toBeVisible(firstCompile);
  await uploadPhoto(page, "otra-vez.jpg", `back ${suffix}`);
  const again = page.getByTestId("paper-row").filter({ hasText: "otra-vez.jpg" });
  await expect(again).toContainText("La habías descartado", firstCompile);
  await expectNoHorizontalOverflow(page);
  await again.getByRole("button", { name: /^Recuperar/ }).click();
  await expect(again).toHaveAttribute("data-group", "review", firstCompile);
  await expect(again.getByRole("link", { name: /Revisar esta factura$/ })).toBeVisible();
});

test("twelve papers at once: three travel at a time, one question follows them all, and a limit is waited out with no button", async ({ page, request, browserWithDiagnostics: browser }) => {
  test.setTimeout(upTo(ceiling.s300, ceiling.s180));
  const suffix = Date.now().toString();
  const pc = reader(request);
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page, `invoice-batch-${suffix}@example.com`);
  const businessId = await createApprovedBusiness(browser, page, `Doce papeles ${suffix}`);
  await pc.present();
  await page.goto(`/business/${businessId}/upload?locale=es`);
  await expect(page.getByRole("button", { name: "Elegir archivos" })).toBeVisible(firstCompile);
  // The fifth upload is told to wait 3 s. Said inside the page: Chromium would log a real 429 as a console error.
  await page.evaluate(() => {
    const real = window.fetch.bind(window);
    const seen = Object.assign(window, { uploads: 0, together: 0, most: 0, readings: 0 });
    window.fetch = async (input, init) => {
      const url = String(input);
      if (url.includes("/readings?ids=")) seen.readings += 1;
      if (!(url.endsWith("/documents") && init?.method === "POST")) return real(input, init);
      seen.uploads += 1;
      if (seen.uploads === 5) return new Response(JSON.stringify({ error: { code: "RATE_LIMITED", retryAfterSeconds: 3 } }), { status: 429 });
      seen.together += 1;
      seen.most = Math.max(seen.most, seen.together);
      try { return await real(input, init); } finally { seen.together -= 1; }
    };
  });
  const names = Array.from({ length: 12 }, (_, index) => `papel-${String(index + 1).padStart(2, "0")}.jpg`);
  await page.locator('input[type="file"][multiple]').setInputFiles(names.map((name) => ({ name, mimeType: "image/jpeg", buffer: Buffer.from(inventedJpeg({ width: 800, height: 600, comment: `${name} ${suffix}` })) })));
  await expect(page.getByRole("status")).toHaveText("Muchas subidas seguidas. Seguimos solos en un momento.", firstCompile);
  const rows = page.getByTestId("paper-row");
  await expect(rows.filter({ hasText: "En cola" })).toHaveCount(12, firstCompile);
  await expect(page.getByRole("status")).toHaveText("Leyendo 1 de 12. Puedes salir: seguirá leyendo.");
  const counts = () => page.evaluate(() => ({ ...(window as unknown as { uploads: number; most: number; readings: number }) })).then(({ uploads, most, readings }) => ({ uploads, most, readings }));
  const before = await counts();
  expect(before).toMatchObject({ uploads: 13, most: 3 });
  // Queued papers are asked about every 10 s, all in one request.
  await page.waitForTimeout(10_500);
  const asked = (await counts()).readings - before.readings;
  expect(asked).toBeGreaterThanOrEqual(1);
  expect(asked).toBeLessThanOrEqual(2);
  // One line each, and no sideways scrolling.
  for (const row of await rows.all()) expect((await row.boundingBox())!.height).toBeLessThanOrEqual(72);
  await expectNoOverflow(page, "twelve papers");
  await expectTargets(page, "twelve papers");
  // The queue is shared with the other tests: nothing of these is left in it.
  for (let left = 12; left > 0; left -= 1) {
    await rows.first().getByRole("button", { name: /^Más opciones/ }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Descartar" }).click();
    await expect(rows).toHaveCount(left - 1);
  }
});
