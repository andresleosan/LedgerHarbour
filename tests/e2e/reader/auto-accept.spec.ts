import type { APIRequestContext, Locator, Page } from "@playwright/test";

import { buildSyntheticTemplate } from "../../fixtures/workbook/synthetic-template";
import { inventedJpeg } from "../../unit/worker/jpeg-fixture";
import { type DiagnosticBrowser, expect, test } from "../fixtures";
import { browserApiRequest } from "../helpers/browser-api";
import { createApprovedBusiness } from "../helpers/business";
import { ceiling, upTo } from "../helpers/ceilings";
import { signIn } from "../helpers/session";
import { expectToast } from "../helpers/ui-gates";

// LH-082 (AUT-4): the business's «auto-accept» of readings that pass every check. The local reader is simulated with
// HTTP requests to /api/worker/v1/*, using the token playwright.config.ts made for this run. Suppliers, banks, account
// numbers, payees and amounts are invented.
const firstCompile = { timeout: 90_000 };
const token = process.env.LH_E2E_WORKER_TOKEN ?? "";
const workerId = "e2e-auto-reader";
const XLSX_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

test.skip(process.env.LH_E2E_READER !== "worker" || !token, "Runs only as its own folder: corepack pnpm test:e2e tests/e2e/reader/");

type ClaimedJob = { id: string; kind: string; input: Record<string, unknown> };
type ProposalInput = { line: { date: string; description: string; amountPence: number }; options: Array<{ id: string; kind: string; label: string }> };

/** When the simulated reader last spoke to the app; the app sees it on for ONLINE_WINDOW_MS (60 s) after that. */
let lastContact = 0;
const ONLINE_WINDOW_MS = 60_000;

// The other specs of this folder start with the reader off: this file leaves only once the app sees it off again.
test.afterAll(async () => {
  test.setTimeout(ONLINE_WINDOW_MS + 30_000);
  const left = lastContact + ONLINE_WINDOW_MS + 2_000 - Date.now();
  if (left > 0) await new Promise((resolve) => setTimeout(resolve, left));
});

function reader(request: APIRequestContext) {
  const headers = { Authorization: `Bearer ${token}`, "X-Worker-Id": workerId };
  return {
    claim: async (kinds: string[]) => {
      const response = await request.post("/api/worker/v1/claim", { headers, data: { contractVersion: 1, workerId, kinds, waitMs: 0 }, timeout: 90_000 });
      lastContact = Date.now();
      expect(response.status()).toBe(200);
      // Every answer, with or without a job, names the optional output fields this app accepts.
      expect((response.headers()["x-reader-accepts"] ?? "").split(",")).toEqual(expect.arrayContaining(["agreement", "checks", "paper", "independentReading", "textEvidence"]));
      return (await response.json() as { job: ClaimedJob | null }).job;
    },
    result: async (jobId: string, output: unknown) => {
      const response = await request.post(`/api/worker/v1/jobs/${jobId}/result`, { headers, data: { ok: true, output }, timeout: 90_000 });
      lastContact = Date.now();
      return response;
    },
  };
}

async function api<T>(page: Page, url: string, method: string, data?: unknown): Promise<T> {
  const response = await browserApiRequest(page, url, data === undefined ? { method } : { method, data });
  expect(response.status, `${method} ${url}: ${response.body}`).toBeLessThan(300);
  return JSON.parse(response.body) as T;
}

/** No horizontal overflow at 390 and 1280 px; ends at 390. */
async function expectFits(page: Page) {
  for (const viewport of [{ width: 390, height: 844 }, { width: 1280, height: 800 }]) {
    await page.setViewportSize(viewport);
    const fits = await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);
    expect(fits, `no horizontal overflow at ${viewport.width}px`).toBe(true);
  }
  await page.setViewportSize({ width: 390, height: 844 });
}

/** None of these controls' texts is underlined. */
async function expectNotUnderlined(locator: Locator) {
  const underlined = await locator.evaluateAll((elements) => elements
    .flatMap((element) => [element, ...Array.from(element.querySelectorAll("*"))])
    .filter((element) => getComputedStyle(element).textDecorationLine.includes("underline"))
    .map((element) => (element.textContent ?? "").trim().slice(0, 60)));
  expect(underlined, "no underlined text").toEqual([]);
}

// --- Invoices ---------------------------------------------------------------------------------------------------------

function invoiceReading(number: string, date: string, total: string, given: { supplier?: string; warnings?: Array<{ field: string; code: string }>; checked?: boolean; photo?: boolean; second?: boolean; currency?: string | null; paper?: { kind: string; payment: string } | null } = {}) {
  return {
    fields: { supplier: given.supplier ?? "Invented Quay Stationers", invoiceNumber: number, invoiceDate: date, dueDate: null, subtotal: total, taxAmount: "0.00", total, currencyReference: given.currency === undefined ? "GBP" : given.currency },
    supplierGstNumber: null,
    lines: [],
    textLayer: !given.photo,
    warnings: given.warnings ?? [],
    // An older reader does not say which checks it ran.
    ...(given.checked === false ? {} : { checks: { evidence: !given.photo, secondReader: given.photo === true, sums: true } }),
    // Whether a second, different model found every value of a photo; a reader without one does not say.
    ...(given.second === undefined ? {} : { independentReading: given.second }),
    // What the paper is; an older reader does not say (null).
    ...(given.paper === null ? {} : { paper: given.paper ?? { kind: "invoice", payment: "unpaid" } }),
  };
}

/** Ends the category questions that the invoices of earlier tests left in the shared queue: they are nothing of this test. */
async function endLeftProposals(pc: ReturnType<typeof reader>) {
  for (let job = await pc.claim(["line_proposal"]); job; job = await pc.claim(["line_proposal"])) {
    expect((await pc.result(job.id, { optionId: "none", reason: "Invented reason.", ruleText: "", source: "local", externalPending: false, agreement: "none" })).status()).toBe(200);
  }
}

/** Uploads a photo (.jpg) or a PDF, lets the simulated reader take it and answer with `reading`; returns the paper's row on the upload screen. */
async function readPaper(page: Page, pc: ReturnType<typeof reader>, businessId: string, name: string, reading: unknown, locale: "es" | "en" = "es") {
  // The reader is on (it asks for proposals only, so the paper stays queued until it asks for invoices).
  // The categories asked for the papers before it are ended: one taken and left would come back later, in another test.
  await endLeftProposals(pc);
  await page.goto(`/business/${businessId}/upload?locale=${locale}`);
  await expect(page.getByRole("button", { name: locale === "es" ? "Elegir archivos" : "Choose files" })).toBeVisible(firstCompile);
  const file = name.endsWith(".pdf")
    ? { name, mimeType: "application/pdf", buffer: inventedPdf(`${name} ${Date.now()}`) }
    : { name, mimeType: "image/jpeg", buffer: Buffer.from(inventedJpeg({ width: 1600, height: 1200, comment: `${name} ${Date.now()}` })) };
  const item = page.getByRole("listitem").filter({ hasText: name });
  // On a loaded machine the page can be on screen before it listens: a file chosen then is lost, so it is chosen again.
  await expect(async () => {
    if (await item.count() === 0) await page.locator('input[type="file"][multiple]').setInputFiles(file);
    await expect(item).toHaveCount(1, { timeout: 5_000 });
  }).toPass(firstCompile);
  await expect(item).toContainText(locale === "es" ? "En cola" : "Queued", firstCompile);
  const job = await pc.claim(["invoice_read"]);
  expect(job).toMatchObject({ kind: "invoice_read" });
  expect((await pc.result(job!.id, reading)).status()).toBe(200);
  return item;
}

// --- Statements -------------------------------------------------------------------------------------------------------

const inventedPdf = (marker: string) => Buffer.from(
  `%PDF-1.4\n1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n3 0 obj\n<< /Type /Page /Parent 2 0 R >>\nendobj\n% ${marker}\ntrailer\n<< /Root 1 0 R >>\n%%EOF\n`,
  "latin1",
);

function statement(accountNumber: string, start: string, end: string, opening: string, lines: Array<{ date: string; description: string; amount: string; balance: string }>, signals: { textEvidence?: boolean; independentReading?: boolean } = {}) {
  const closing = lines.at(-1)?.balance ?? opening;
  return {
    bankName: "Banco Ejemplo", accountNumber, periodStart: start, periodEnd: end, openingBalance: opening, closingBalance: closing,
    pages: [{ page: 1, openingBalance: opening, closingBalance: closing, lines }],
    warnings: [],
    ...signals,
  };
}

const sentStatements = new Map<string, { name: string; mimeType: string; buffer: Buffer }>();

/** Sends again, in English, a statement already read: the app shows where it stands instead of reading it twice. */
async function seeStatementInEnglish(page: Page, businessId: string, name: string) {
  await page.goto(`/business/${businessId}/movements/import?locale=en`);
  const card = page.getByRole("region", { name: "Statement as a PDF" });
  await page.locator("#statement-file").setInputFiles(sentStatements.get(name)!, firstCompile);
  return card;
}

/** Sends a statement PDF from «Importar extracto» and lets the simulated reader read it; returns the card. */
async function readStatement(page: Page, pc: ReturnType<typeof reader>, businessId: string, name: string, reading: unknown) {
  // The reader is on (it asks for invoices only, so the statement stays queued and no automatic proposal is taken).
  expect(await pc.claim(["invoice_read"])).toBeNull();
  await page.goto(`/business/${businessId}/movements/import?locale=es`);
  const card = page.getByRole("region", { name: "Extracto en PDF" });
  const file = { name, mimeType: "application/pdf", buffer: inventedPdf(`${name} ${Date.now()}`) };
  sentStatements.set(name, file);
  await page.locator("#statement-file").setInputFiles(file, firstCompile);
  await expect(card).toContainText("En cola para leerlo…", firstCompile);
  const job = await pc.claim(["statement_read"]);
  expect(job).toMatchObject({ kind: "statement_read" });
  expect((await pc.result(job!.id, reading)).status()).toBe(200);
  return card;
}

/** Ends the category questions that the invoices of earlier tests left in the shared queue: they are nothing of this test. */
async function endLeftProposals(pc: ReturnType<typeof reader>) {
  for (let job = await pc.claim(["line_proposal"]); job; job = await pc.claim(["line_proposal"])) {
    expect((await pc.result(job.id, { optionId: "none", reason: "Invented reason.", ruleText: "", source: "local", externalPending: false, agreement: "none" })).status()).toBe(200);
  }
}

/** Answers every bank line waiting for the simulated reader: sure of the ones `sure` names, unsure of the rest. Returns the category given to each. */
async function answerLines(pc: ReturnType<typeof reader>, sure: (description: string) => boolean) {
  const answered: Record<string, string> = {};
  for (let job = await pc.claim(["line_proposal"]); job; job = await pc.claim(["line_proposal"])) {
    const input = job.input as unknown as ProposalInput;
    expect(input).toMatchObject({ ownerText: "" });
    const categories = input.options.filter((option) => option.kind === "category");
    const category = categories.find((option) => option.label.startsWith("Vehículo: combustible")) ?? categories[0];
    expect(category, `a category to choose for ${input.line.description}, among ${input.options.map((option) => option.label).join(" | ")}`).toBeTruthy();
    const known = sure(input.line.description);
    // The reader is shown the category with its kind in brackets; the screen shows its name.
    answered[input.line.description] = category!.label.replace(/ \([a-z_]+\)$/, "");
    const output = { optionId: category!.id, reason: "Invented reason.", ruleText: "", source: known ? "table" : "local", externalPending: false, agreement: known ? "table" : "none" };
    expect((await pc.result(job.id, output)).status()).toBe(200);
  }
  return answered;
}

async function setAutoAccept(page: Page, businessId: string, on: boolean) {
  await page.goto(`/business/${businessId}/settings/reader?locale=es`);
  const section = page.getByRole("region", { name: "Qué hace con lo que está comprobado" });
  const radio = section.getByRole("radio", { name: on ? "Lo registra sola" : "Espera a que yo lo mire" });
  await expect(radio).toBeEnabled(firstCompile);
  // It is on unless the business turned it off.
  if (await radio.isChecked()) return section;
  // The choice is saved first and shown checked once the server answers.
  await radio.click();
  await expect(radio).toBeChecked();
  await expectToast(page, on ? "Guardado. Lo que esté comprobado entrará solo." : "Guardado. Todo volverá a esperarte.");
  return section;
}

test("LH-082 auto-accept: on by default, a choice is kept after a reload, and only who may change the settings can change it", async ({ page, browserWithDiagnostics: browser }) => {
  test.setTimeout(upTo(ceiling.s240, ceiling.s120));
  const suffix = Date.now().toString();
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page, `auto-setting-${suffix}@example.com`);
  const businessId = await createApprovedBusiness(browser, page, `Registro solo ${suffix}`);

  await page.goto(`/business/${businessId}/settings/reader?locale=es`);
  const section = page.getByRole("region", { name: "Qué hace con lo que está comprobado" });
  await expect(section.getByRole("radio", { name: "Lo registra sola" })).toBeChecked(firstCompile);
  await expect(section.getByRole("radio", { name: "Espera a que yo lo mire" })).not.toBeChecked();
  await expect(section).toContainText("lo dudoso te espera");
  await expect(section).toContainText("Un extracto entra solo si se lee sin dudas, sus saldos cuadran");
  await expect(section).toContainText("Las fotos y los papeles escaneados entran solos cuando una segunda lectura confirma todos sus datos.");
  await expect(section).toContainText("Te deja las de más de £1.000 y las que solo tú puedes decidir");
  await expect(section).not.toContainText("Solo quien puede cambiar los ajustes");
  await expectNotUnderlined(section.locator("fieldset"));
  await expectFits(page);

  await setAutoAccept(page, businessId, false);
  await page.reload();
  await expect(page.getByRole("region", { name: "Qué hace con lo que está comprobado" }).getByRole("radio", { name: "Espera a que yo lo mire" })).toBeChecked(firstCompile);
  await setAutoAccept(page, businessId, true);
  await page.reload();
  await expect(page.getByRole("region", { name: "Qué hace con lo que está comprobado" }).getByRole("radio", { name: "Lo registra sola" })).toBeChecked(firstCompile);
  await expectFits(page);

  await page.goto(`/business/${businessId}/settings/reader?locale=en`);
  const english = page.getByRole("region", { name: "What it does with what has been checked" });
  await expect(english.getByRole("radio", { name: "Enters it by itself" })).toBeChecked(firstCompile);
  await expect(english.getByRole("radio", { name: "Waits for me to look" })).toBeEnabled();
  await expect(english).toContainText("anything doubtful waits for you");
  await expect(english).toContainText("Photos and scanned papers go in by themselves when a second reading confirms all their details.");
  await expectFits(page);

  // A viewer sees the choice but cannot change it, on screen or through the route.
  const viewerEmail = `auto-viewer-${suffix}@example.com`;
  const invite = await api<{ link: string }>(page, `/api/businesses/${businessId}/invitations`, "POST", { email: viewerEmail, role: "viewer" });
  const inviteToken = new URL(invite.link).searchParams.get("token")!;
  const viewerContext = await browser.newContext();
  const viewer = await viewerContext.newPage();
  try {
    await signIn(viewer, viewerEmail);
    await api(viewer, "/api/invitations/accept", "POST", { token: inviteToken });
    await viewer.goto(`/business/${businessId}/settings/reader?locale=es`);
    const seen = viewer.getByRole("region", { name: "Qué hace con lo que está comprobado" });
    await expect(seen.getByRole("radio", { name: "Lo registra sola" })).toBeChecked(firstCompile);
    await expect(seen.getByRole("radio", { name: "Espera a que yo lo mire" })).toBeDisabled();
    await expect(seen).toContainText("Solo quien puede cambiar los ajustes de este negocio puede cambiar esto.");
    const refused = await browserApiRequest(viewer, `/api/businesses/${businessId}/reader-auto-accept`, { method: "PUT", data: { mode: "off" } });
    expect(refused.status).toBe(403);
  } finally {
    await viewerContext.close();
  }
  const still = await api<{ mode: string; canChange: boolean }>(page, `/api/businesses/${businessId}/reader-auto-accept`, "GET");
  expect(still).toEqual({ mode: "on", canChange: true });

  // Back off: each reading waits again.
  await setAutoAccept(page, businessId, false);
});

/**
 * A business with its year open that already knows one supplier: its first invoice waited because the supplier was new, and the
 * owner approved it by hand. The invoice tests below each start here, so none of them is long enough to run out of time in CI.
 */
async function businessWithKnownSupplier(page: Page, pc: ReturnType<typeof reader>, browser: DiagnosticBrowser) {
  const suffix = Date.now().toString();
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page, `auto-invoice-${suffix}@example.com`);
  const businessId = await createApprovedBusiness(browser, page, `Facturas solas ${suffix}`);
  const base = `/api/businesses/${businessId}`;
  await page.goto(`/business/${businessId}/invoices?locale=es`);
  const template = await browserApiRequest(page, `${base}/template`, { method: "POST", multipart: { file: { name: "accounts.xlsx", mimeType: XLSX_TYPE, buffer: await buildSyntheticTemplate() } } });
  expect(template.status, template.body).toBeLessThan(300);
  await api(page, `${base}/financial-years`, "POST", { startDate: "2026-01-01", endDate: "2026-12-31" });
  const headings = await api<Array<{ id: string; displayName: string }>>(page, `${base}/headings`, "GET");
  const premises = headings.find((heading) => heading.displayName === "Premises")!;
  expect(premises).toBeTruthy();

  // The first invoice of the supplier waits, new as it is and read by one model only: the owner approves it by hand, so the supplier is learned.
  const first = await readPaper(page, pc, businessId, "primera.pdf", invoiceReading("IQ-3001", "2026-11-02", "40.00"));
  await expect(first.getByRole("link", { name: /Revisar esta factura$/ })).toBeVisible(firstCompile);
  const firstId = (await first.getByRole("link", { name: /Revisar esta factura$/ }).getAttribute("href"))?.match(/invoices\/([^?&/]+)/)?.[1];
  expect(firstId).toBeTruthy();
  await api(page, `/api/invoices/${firstId}/review`, "PATCH", {
    supplier: "Invented Quay Stationers", invoiceNumber: "IQ-3001", invoiceDate: "2026-11-02", subtotal: "40.00", taxAmount: "0.00", total: "40.00", currencyReference: "GBP",
    coding: [{ headingId: premises.id, amount: "40.00", gstTreatment: "outside_scope" }],
  });
  await api(page, `/api/invoices/${firstId}/review`, "PATCH", { action: "approve", payment: { status: "unpaid" } });
  return { businessId, firstId: firstId!, premises };
}

/** The invoices still to review: this many, none of them marked as automatic. */
async function expectWaiting(page: Page, businessId: string, count: number) {
  await page.goto(`/business/${businessId}/invoices?status=needs_review&locale=es`);
  await expect(page.getByRole("link", { name: /Abrir revisión$/ })).toHaveCount(count, firstCompile);
  await expect(page.getByTestId("invoice-auto-approved")).toHaveCount(0);
}

test("LH-082 auto-accept: an invoice waits with the setting off, and with it on when there is a warning, no checks or a new supplier", async ({ page, request, browserWithDiagnostics: browser }) => {
  test.setTimeout(upTo(ceiling.s360, ceiling.s180));
  const pc = reader(request);
  const { businessId } = await businessWithKnownSupplier(page, pc, browser);

  // Setting off: a clean second reading of the same supplier still waits for the owner.
  await setAutoAccept(page, businessId, false);
  const off = await readPaper(page, pc, businessId, "ajuste-apagado.pdf", invoiceReading("IQ-3002", "2026-11-09", "41.00"));
  await expect(off.getByRole("link", { name: /Revisar esta factura$/ })).toBeVisible(firstCompile);
  await expect(off).not.toContainText("Registrada sola");

  // Setting on, with a warning from the reader: it waits.
  await setAutoAccept(page, businessId, true);
  const doubtful = await readPaper(page, pc, businessId, "con-aviso.pdf", invoiceReading("IQ-3003", "2026-11-16", "42.00", { warnings: [{ field: "total", code: "sum_mismatch" }] }));
  await expect(doubtful.getByRole("link", { name: /Revisar esta factura$/ })).toBeVisible(firstCompile);
  await expect(doubtful).not.toContainText("Registrada sola");

  // Setting on, but the reader does not say which checks it ran: it waits.
  const unchecked = await readPaper(page, pc, businessId, "sin-comprobar.pdf", invoiceReading("IQ-3005", "2026-11-17", "44.00", { checked: false }));
  await expect(unchecked.getByRole("link", { name: /Revisar esta factura$/ })).toBeVisible(firstCompile);
  await expect(unchecked).not.toContainText("Registrada sola");

  // Setting on, a supplier this business has never approved, read by one model only: it waits.
  const stranger = await readPaper(page, pc, businessId, "proveedor-nuevo.pdf", invoiceReading("NC-1", "2026-11-18", "45.00", { supplier: "Invented Newcomer Ltd" }));
  await expect(stranger.getByRole("link", { name: /Revisar esta factura$/ })).toBeVisible(firstCompile);
  await expect(stranger).not.toContainText("Registrada sola");
  await stranger.getByRole("link", { name: /Revisar esta factura$/ }).click();
  await expect(page.getByTestId("simple-review")).toContainText("Invented Newcomer Ltd", firstCompile);
  await expectFits(page);
  await expectWaiting(page, businessId, 4);
});

test("LH-082 auto-accept: a paper that is not plainly an invoice still to pay waits, and its review says why", async ({ page, request, browserWithDiagnostics: browser }) => {
  test.setTimeout(upTo(ceiling.s360, ceiling.s180));
  const pc = reader(request);
  const { businessId } = await businessWithKnownSupplier(page, pc, browser);
  await setAutoAccept(page, businessId, true);

  // Setting on, all of it right, but the paper is not an invoice still to pay, or the reader does not say: it waits, and the review
  // asks or says only what could put wrong money in the books.
  const waitingPapers: Array<{ name: string; number: string; date: string; total: string; paper: { kind: string; payment: string } | null; photo?: boolean; second?: boolean; currency?: string | null; note: string | null; asks?: RegExp }> = [
    { name: "abono.pdf", number: "IQ-CN-1", date: "2026-11-19", total: "47.00", paper: { kind: "credit_note", payment: "unsure" }, note: null, asks: /¿Qué papel es\?/ },
    { name: "pagada.pdf", number: "IQ-3007", date: "2026-11-20", total: "48.00", paper: { kind: "invoice", payment: "paid" }, note: null, asks: /¿Cómo se pagó\?/ },
    { name: "foto.jpg", number: "IQ-3009", date: "2026-11-25", total: "50.00", paper: { kind: "invoice", payment: "unpaid" }, photo: true, second: false, note: null },
    { name: "dolares.pdf", number: "IQ-3010", date: "2026-11-26", total: "51.00", paper: { kind: "invoice", payment: "unpaid" }, currency: "USD", note: "No está en libras" },
    { name: "sello-dudoso.pdf", number: "IQ-3012", date: "2026-11-12", total: "53.00", paper: { kind: "invoice", payment: "unsure" }, note: null, asks: /¿Cómo se pagó\?/ },
    { name: "tipo-dudoso.pdf", number: "IQ-3013", date: "2026-11-13", total: "54.00", paper: { kind: "unsure", payment: "unpaid" }, note: null, asks: /¿Qué papel es\?/ },
    { name: "sin-moneda.pdf", number: "IQ-3014", date: "2026-11-14", total: "55.00", paper: { kind: "invoice", payment: "unpaid" }, currency: null, note: null },
    { name: "repetida.pdf", number: "IQ-3001", date: "2026-11-15", total: "56.00", paper: { kind: "invoice", payment: "unpaid" }, note: "Puede que ya la tengas: hay otra factura de este proveedor con el mismo número" },
    { name: "sin-papel.pdf", number: "IQ-3008", date: "2026-11-21", total: "49.00", paper: null, note: null },
  ];
  for (const given of waitingPapers) {
    const waits = await readPaper(page, pc, businessId, given.name, invoiceReading(given.number, given.date, given.total, { paper: given.paper, photo: given.photo, second: given.second, currency: given.currency }));
    await expect(waits.getByRole("link", { name: /Revisar esta factura$/ })).toBeVisible(firstCompile);
    await expect(waits).not.toContainText("Registrada sola");
    if (given.note === null && !given.asks) continue;
    await waits.getByRole("link", { name: /Revisar esta factura$/ }).click();
    if (given.note) {
      // One short warning; why it is there opens with a tap.
      await page.getByTestId("simple-review").getByText(/^Por qué/).click(firstCompile);
      await expect(page.getByText(given.note)).toBeVisible();
    }
    if (given.asks) await expect(page.getByRole("group", { name: given.asks }).or(page.getByRole("heading", { name: given.asks })).first()).toBeVisible(firstCompile);
    if (given.paper?.kind === "credit_note") await expect(page.getByRole("radio", { name: "Nota de crédito" })).toBeChecked();
    await expectFits(page);
  }
  await expectWaiting(page, businessId, waitingPapers.length);
});

test("LH-082 auto-accept: a clean reading of a known supplier is registered by itself, and the lists and the activity say so", async ({ page, request, browserWithDiagnostics: browser }) => {
  test.setTimeout(upTo(ceiling.s360, ceiling.s180));
  const pc = reader(request);
  const { businessId, firstId, premises } = await businessWithKnownSupplier(page, pc, browser);
  await setAutoAccept(page, businessId, true);
  // One that waits, so the lists below have both kinds.
  const doubtful = await readPaper(page, pc, businessId, "con-aviso.pdf", invoiceReading("IQ-3003", "2026-11-16", "42.00", { warnings: [{ field: "total", code: "sum_mismatch" }] }));
  await expect(doubtful.getByRole("link", { name: /Revisar esta factura$/ })).toBeVisible(firstCompile);

  // Setting on, no warnings, checks passed, known supplier: registered by itself, with a link to open it.
  const clean = await readPaper(page, pc, businessId, "sin-dudas.pdf", invoiceReading("IQ-3004", "2026-11-23", "43.00"));
  await expect(clean).toContainText("Registrada sola: todo cuadraba", firstCompile);
  const open = clean.getByRole("link", { name: /Abrirlo$/ });
  await expect(open).toBeVisible();
  await expect(clean.getByRole("link", { name: /Revisar esta factura$/ })).toHaveCount(0);
  await expectNotUnderlined(open);
  await expectFits(page);
  await open.click();
  await expect(page).toHaveURL(/\/invoices\/[^/?]+/, firstCompile);
  await expect(page.getByLabel("Número de factura")).toHaveValue("IQ-3004", firstCompile);
  await expect(page.getByLabel("Categoría", { exact: true })).toHaveValue(premises.id);
  await expect(page.getByTestId("review-state")).toHaveText("Aprobada Registrada automáticamente");
  await expect(page.getByTestId("review-auto-approved")).toHaveText("Registrada automáticamente");
  const cleanPath = new URL(page.url()).pathname;
  // What the note promises is what the page offers.
  await expect(page.getByRole("button", { name: "Marcar como pagada" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Anular factura" })).toBeVisible();
  // Nothing is left to check on it: no field asks the owner to.
  await expect(page.getByText(/Confianza baja/)).toHaveCount(0);
  await expectFits(page);

  const cleanEnglish = await readPaper(page, pc, businessId, "no-doubts.pdf", invoiceReading("IQ-3006", "2026-11-24", "46.00"), "en");
  await expect(cleanEnglish).toContainText("Read and entered automatically", firstCompile);
  await expect(cleanEnglish).toContainText("It passed every check");
  await expect(cleanEnglish.getByRole("link", { name: /^Open it/ })).toBeVisible();
  await expectFits(page);

  // A photo goes in by itself too when a second, different model found every value.
  const photo = await readPaper(page, pc, businessId, "foto-confirmada.jpg", invoiceReading("IQ-3011", "2026-11-27", "52.00", { photo: true, second: true }));
  await expect(photo).toContainText("Registrada sola: todo cuadraba", firstCompile);
  await expect(photo.getByRole("link", { name: /Revisar esta factura$/ })).toHaveCount(0);

  // The invoices list: the automatic ones carry their badge among the approved; the waiting one is still to review.
  await page.goto(`/business/${businessId}/invoices?status=all&locale=es`);
  await expect(page.getByTestId("invoice-auto-approved")).toHaveText(["Registrada automáticamente", "Registrada automáticamente", "Registrada automáticamente"], firstCompile);
  await expectNotUnderlined(page.getByTestId("invoice-auto-approved"));
  await expectFits(page);
  await page.goto(`/business/${businessId}/invoices?status=all&locale=en`);
  await expect(page.getByTestId("invoice-auto-approved")).toHaveText(["Entered automatically", "Entered automatically", "Entered automatically"], firstCompile);
  await page.goto(`${cleanPath}?locale=en`);
  await expect(page.getByTestId("review-auto-approved")).toHaveText("Entered automatically", firstCompile);
  await expectFits(page);
  // The first one, approved by hand, carries no such badge.
  await page.goto(`/business/${businessId}/invoices/${firstId}?locale=es`);
  await expect(page.getByTestId("review-state")).toHaveText("Aprobada", firstCompile);
  await expectWaiting(page, businessId, 1);

  // Activity: the reader in the owner's name, marked «Automático»; the owner's own approval is not.
  await page.goto(`/business/${businessId}/activity?locale=es`);
  const automatic = page.locator('[data-testid="activity-entry"][data-automatic="true"]');
  await expect(automatic).toHaveCount(3, firstCompile);
  await expect(automatic.first()).toContainText("Se aprobó una factura.");
  await expect(automatic.first()).toContainText("El lector, en tu nombre");
  await expect(automatic.first()).toContainText("Automático");
  await expect(page.locator('[data-testid="activity-entry"]:not([data-automatic])').filter({ hasText: "Se aprobó una factura." })).toHaveCount(1);
  await expectFits(page);
  await page.goto(`/business/${businessId}/activity?locale=en`);
  await expect(automatic).toHaveCount(3, firstCompile);
  await expect(automatic.first()).toContainText("The reader, for you");
  await expect(automatic.first()).toContainText("Automatic");
});

test("LH-082 auto-accept: a statement whose every value was found in the PDF's own text goes in by itself", async ({ page, request, browserWithDiagnostics: browser }) => {
  test.setTimeout(upTo(ceiling.s360, ceiling.s180));
  const suffix = Date.now().toString();
  const pc = reader(request);
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page, `auto-text-statement-${suffix}@example.com`);
  const businessId = await createApprovedBusiness(browser, page, `Extracto solo ${suffix}`);
  await page.goto(`/business/${businessId}/settings/accounts?locale=es`);
  await api(page, `/api/businesses/${businessId}/financial-years`, "POST", { startDate: "2026-01-01", endDate: "2026-12-31" });
  const number = "40001234567834";
  const inText = { textEvidence: true };

  // Setting off: it waits, though its values are proven, and the owner's confirmation gives the account its number.
  await setAutoAccept(page, businessId, false);
  const october = await readStatement(page, pc, businessId, "octubre-texto.pdf", statement(number, "2026-10-01", "2026-10-31", "9000.00", [
    { date: "2026-10-05", description: "INVENTED ROOF REPAIRS", amount: "-2000.00", balance: "7000.00" },
  ], inText));
  await expect(october.getByRole("heading", { name: "Esto dice el extracto" })).toBeVisible(firstCompile);
  await expect(october).not.toContainText("No entró solo");
  await october.getByRole("button", { name: "Confirmar e importar" }).click();
  await expect(october).toContainText("Se importaron 1 movimientos en Banco Ejemplo.", firstCompile);

  // Setting on: the next one goes in by itself, and the page says so.
  await setAutoAccept(page, businessId, true);
  const november = await readStatement(page, pc, businessId, "noviembre-texto.pdf", statement(number, "2026-11-01", "2026-11-30", "7000.00", [
    { date: "2026-11-04", description: "INVENTED BIG SALE", amount: "1500.00", balance: "8500.00" },
  ], inText));
  await expect(november).toContainText("Leído y registrado automáticamente", firstCompile);
  await expect(november.getByRole("button", { name: "Confirmar e importar" })).toHaveCount(0);
  await expectFits(page);
  const english = await seeStatementInEnglish(page, businessId, "noviembre-texto.pdf");
  await expect(english).toContainText("Read and entered automatically", firstCompile);

  // Both lines are over £1,000: however sure the reader is, it only proposes, and they are not confirmed in a batch.
  expect(Object.keys(await answerLines(pc, () => true)).sort()).toEqual(["INVENTED BIG SALE", "INVENTED ROOF REPAIRS"]);
  await page.goto(`/business/${businessId}/movements/review?locale=es`);
  await expect(page.getByTestId("review-line")).toHaveCount(2, firstCompile);
  await expect(page.getByTestId("review-too-big")).toHaveCount(2);
  await expect(page.getByRole("button", { name: /^Confirmar las/ })).toHaveCount(0);

  await page.goto(`/business/${businessId}/movements?locale=es`);
  await expect(page.getByText("INVENTED BIG SALE").first()).toBeVisible(firstCompile);
  await page.goto(`/business/${businessId}/activity?locale=es`);
  const imports = page.getByTestId("activity-entry").filter({ hasText: "Se importó un extracto del banco." });
  await expect(imports).toHaveCount(2, firstCompile);
  await expect(page.locator('[data-testid="activity-entry"][data-automatic="true"]').filter({ hasText: "Se importó un extracto del banco." })).toHaveCount(1);
  await expectFits(page);
});

test("LH-082 auto-accept: a scanned statement no second reading confirmed waits for the owner and says why; once confirmed, its lines are classified by the reader, and «Deshacer» puts one back", async ({ page, request, browserWithDiagnostics: browser }) => {
  test.setTimeout(upTo(ceiling.s360, ceiling.s180));
  const suffix = Date.now().toString();
  const pc = reader(request);
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page, `auto-statement-${suffix}@example.com`);
  const businessId = await createApprovedBusiness(browser, page, `Extractos solos ${suffix}`);
  await page.goto(`/business/${businessId}/settings/accounts?locale=es`);
  await api(page, `/api/businesses/${businessId}/financial-years`, "POST", { startDate: "2026-01-01", endDate: "2026-12-31" });
  const number = "40001234567821";
  await endLeftProposals(pc);

  // October: no account holds its number yet, so the owner confirms it into a new account, which now holds the account number.
  const october = await readStatement(page, pc, businessId, "octubre.pdf", statement(number, "2026-10-01", "2026-10-31", "1000.00", [
    { date: "2026-10-05", description: "QUAYSIDE OFFICE SUPPLIES", amount: "-20.00", balance: "980.00" },
  ]));
  await expect(october.getByRole("heading", { name: "Esto dice el extracto" })).toBeVisible(firstCompile);
  await october.getByRole("button", { name: "Confirmar e importar" }).click();
  await expect(october).toContainText("Se importaron 1 movimientos en Banco Ejemplo.", firstCompile);

  // November, setting on, same account number, it ties, no warnings: it still waits, because it is a scan and the second model missed a value.
  await setAutoAccept(page, businessId, true);
  const waiting = await readStatement(page, pc, businessId, "noviembre.pdf", statement(number, "2026-11-01", "2026-11-30", "980.00", [
    { date: "2026-11-04", description: "TPV 4471 ISLAND FUEL NORTH", amount: "-62.30", balance: "917.70" },
    { date: "2026-11-18", description: "INVENTED HOUSE LAWYERS", amount: "-15000.00", balance: "-14082.30" },
    { date: "2026-11-20", description: "HARBOUR CAFE CARD TAKINGS", amount: "98.10", balance: "-13984.20" },
  ], { textEvidence: false, independentReading: false }));
  await expect(waiting.getByRole("heading", { name: "Esto dice el extracto" })).toBeVisible(firstCompile);
  await expect(waiting).toContainText("No entró solo: no pudimos confirmar todos sus datos con una segunda lectura.");
  await expect(waiting).not.toContainText("registrado automáticamente");
  await expectFits(page);
  await expect(await seeStatementInEnglish(page, businessId, "noviembre.pdf")).toContainText("It did not go in by itself: we could not confirm all its details with a second reading.", firstCompile);
  await page.goto(`/business/${businessId}/movements/import?locale=es`);
  const november = page.getByRole("region", { name: "Extracto en PDF" });
  await page.locator("#statement-file").setInputFiles(sentStatements.get("noviembre.pdf")!, firstCompile);
  await expect(november.getByRole("button", { name: "Confirmar e importar" })).toBeEnabled(firstCompile);
  await november.getByRole("button", { name: "Confirmar e importar" }).click();
  await expect(november).toContainText("Se importaron 3 movimientos en Banco Ejemplo.", firstCompile);
  // The page says the reader is on them, and they can be given a category by hand already.
  const trayLine = page.getByTestId("review-line").filter({ hasText: "TPV 4471 ISLAND FUEL NORTH" });
  await expect(trayLine.getByTestId("review-classifying")).toHaveText("La IA lo está mirando…", firstCompile);
  await expect(trayLine.getByRole("button", { name: /^Elegir/ })).toBeEnabled();
  await expectFits(page);

  // A statement whose account number no account holds waits for the person.
  const december = await readStatement(page, pc, businessId, "diciembre.pdf", statement("40009999999999", "2026-12-01", "2026-12-15", "500.00", [
    { date: "2026-12-02", description: "MONTHLY ACCOUNT FEE", amount: "-7.50", balance: "492.50" },
  ]));
  await expect(december.getByRole("heading", { name: "Esto dice el extracto" })).toBeVisible(firstCompile);
  await expect(december).not.toContainText("registrado automáticamente");
  await expect(december.getByRole("button", { name: "Confirmar e importar" })).toBeVisible();
  await expectFits(page);

  // One of a year that is not open says so before anyone presses confirm.
  const otherYear = await readStatement(page, pc, businessId, "otro-ano.pdf", statement(number, "2025-12-01", "2025-12-31", "500.00", [
    { date: "2025-12-02", description: "MONTHLY ACCOUNT FEE", amount: "-7.50", balance: "492.50" },
  ], { textEvidence: true }));
  await expect(otherYear).toContainText("No se puede importar todavía: tiene movimientos fuera del ejercicio abierto.", firstCompile);
  await expectFits(page);
  await expect(await seeStatementInEnglish(page, businessId, "otro-ano.pdf")).toContainText("It cannot be imported yet: some of its lines fall outside the open financial year.", firstCompile);

  // The November movements are in the books, and «Por revisar» says the reader is classifying them.
  await page.goto(`/business/${businessId}/movements?locale=es`);
  await expect(page.getByText("TPV 4471 ISLAND FUEL NORTH").first()).toBeVisible(firstCompile);
  await expect(page.getByText("HARBOUR CAFE CARD TAKINGS").first()).toBeVisible();
  await page.goto(`/business/${businessId}/movements/review?locale=es`);
  await expect(page.getByTestId("review-classifying")).toHaveCount(4, firstCompile);
  await expect(page.getByTestId("review-too-big")).toHaveText("Más de £1,000");
  await expectFits(page);
  await page.goto(`/business/${businessId}/movements/review?locale=en`);
  await expect(page.getByTestId("review-classifying").first()).toHaveText("The AI is looking at it…", firstCompile);

  // The reader answers every line: sure (its table) for the fuel, unsure for the rest.
  const answered = await answerLines(pc, (description) => description.includes("ISLAND FUEL"));
  expect(Object.keys(answered).sort()).toEqual(["HARBOUR CAFE CARD TAKINGS", "INVENTED HOUSE LAWYERS", "QUAYSIDE OFFICE SUPPLIES", "TPV 4471 ISLAND FUEL NORTH"]);

  await page.goto(`/business/${businessId}/movements/review?locale=es`);
  const byReader = page.getByTestId("review-placed");
  await byReader.getByText("Colocadas solas (1)").click(firstCompile);
  const fuel = byReader.getByRole("listitem").filter({ hasText: "TPV 4471 ISLAND FUEL NORTH" });
  await expect(fuel).toContainText(`${answered["TPV 4471 ISLAND FUEL NORTH"]}, por la IA`);
  await expect(byReader).not.toContainText("HARBOUR CAFE CARD TAKINGS");
  await expect(page.getByTestId("review-classifying")).toHaveCount(0);
  const pending = page.getByRole("region", { name: /^Líneas por revisar \(\d+\)$/ });
  await expect(pending).toContainText("HARBOUR CAFE CARD TAKINGS");
  await expect(pending).not.toContainText("TPV 4471 ISLAND FUEL NORTH");
  // What the reader filed by itself is not offered as if it were the owner's habit.
  const office = pending.getByRole("listitem").filter({ hasText: "QUAYSIDE OFFICE SUPPLIES" });
  await expect(office.getByTestId("review-answer")).toContainText("No es seguro: míralo");
  // The unsure ones can be confirmed together; the one over £1,000 stays out of it.
  await expect(page.getByRole("button", { name: "Confirmar las 2" })).toBeVisible();
  await office.getByRole("button", { name: /^Otra cosa/ }).click();
  await expect(office.getByRole("button", { name: answered["TPV 4471 ISLAND FUEL NORTH"] })).toHaveCount(0);
  await expectNotUnderlined(byReader.getByRole("button", { name: /^Deshacer/ }));

  // Activity: what the owner did (both imports) is «Tú»; everything the reader did is the reader's.
  await page.goto(`/business/${businessId}/activity?locale=es`);
  const mine = page.locator('[data-testid="activity-entry"]:not([data-automatic])');
  const readers = page.locator('[data-testid="activity-entry"][data-automatic="true"]');
  await expect(mine.filter({ hasText: "Se importó un extracto del banco." })).toHaveCount(2, firstCompile);
  await expect(readers.filter({ hasText: "Se importó un extracto del banco." })).toHaveCount(0);
  await expect(readers.filter({ hasText: "Se dio categoría a una línea del banco." })).toHaveCount(1);
  await expect(mine.filter({ hasText: "Se dio categoría a una línea del banco." })).toHaveCount(0);
  // Reading a statement is the reader's too, but it enters nothing: it is not called automatic.
  const read = page.getByTestId("activity-entry").filter({ hasText: "Se leyó un extracto bancario en PDF. Leerlo no registra nada en tus libros." });
  await expect(read.first()).toContainText("El lector, en tu nombre");
  await expect(read.filter({ hasNotText: "El lector, en tu nombre" })).toHaveCount(0);
  await expect(readers.filter({ hasText: "Se leyó un extracto bancario en PDF." })).toHaveCount(0);
  await expectFits(page);
  await page.goto(`/business/${businessId}/movements/review?locale=es`);
  await expect(byReader).toBeVisible(firstCompile);
  await expectFits(page);

  // «Deshacer» puts it back in the list.
  await byReader.getByText("Colocadas solas (1)").click();
  await fuel.getByRole("button", { name: /^Deshacer/ }).click();
  await expect(page.getByTestId("review-placed")).toHaveCount(0, firstCompile);
  await expect(pending).toContainText("TPV 4471 ISLAND FUEL NORTH");
  await expect(pending).toContainText("HARBOUR CAFE CARD TAKINGS");
  await expectFits(page);

  // Activity: the line the reader filed, marked «Automático».
  await page.goto(`/business/${businessId}/activity?locale=es`);
  const automatic = page.locator('[data-testid="activity-entry"][data-automatic="true"]');
  await expect(automatic.filter({ hasText: "Se colocó una línea del banco según la propuesta." })).toHaveCount(1, firstCompile);
  await expect(automatic.first()).toContainText("El lector, en tu nombre");
  await expectFits(page);
});

test("LH-082 auto-accept: imported lines go to the reader with the privacy chosen in the settings, and an outside model that agrees files them", async ({ page, request, browserWithDiagnostics: browser }) => {
  test.setTimeout(upTo(ceiling.s360, ceiling.s180));
  const suffix = Date.now().toString();
  const pc = reader(request);
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page, `auto-lines-${suffix}@example.com`);
  const businessId = await createApprovedBusiness(browser, page, `Líneas solas ${suffix}`);
  const base = `/api/businesses/${businessId}`;
  await page.goto(`/business/${businessId}/settings/accounts?locale=es`);
  await api(page, `${base}/financial-years`, "POST", { startDate: "2026-01-01", endDate: "2026-12-31" });
  const bank = await api<{ id: string }>(page, `${base}/money-accounts`, "POST", { name: "Banco Ejemplo", kind: "bank" });
  const importLine = (date: string, description: string, amount: string) => api(page, `${base}/statement-imports`, "POST", { accountId: bank.id, csv: `Date,Description,Amount\n${date},${description},${amount}\n` });
  const answer = async (job: ClaimedJob, agreement: "table" | "external" | "none") => {
    const option = (job.input as unknown as ProposalInput).options.find((item) => item.kind === "category")!;
    const output = { optionId: option.id, reason: "Invented reason.", ruleText: "", source: agreement === "none" ? "local" : agreement, externalPending: false, agreement };
    expect((await pc.result(job.id, output)).status()).toBe(200);
  };
  const choosePrivacy = async (name: "Híbrido" | "Solo en el PC") => {
    await page.goto(`/business/${businessId}/settings/reader?locale=es`);
    const radio = page.getByRole("region", { name: "Cómo lee la app tus papeles" }).getByRole("radio", { name });
    await expect(radio).toBeEnabled(firstCompile);
    await radio.click();
    await expect(radio).toBeChecked();
    await expectToast(page, "Guardado.");
  };

  // Whatever a failed test before this one left in the queue is answered first, so it does not fail this one too.
  for (let left = await pc.claim(["line_proposal"]); left; left = await pc.claim(["line_proposal"])) await answer(left, "none");

  // Setting off: the reader is asked all the same, and even its surest answer is only proposed.
  await setAutoAccept(page, businessId, false);
  await importLine("2026-10-02", "OCTOBER INVENTED SHOP", "-3.20");
  await answer((await pc.claim(["line_proposal"]))!, "table");

  // Setting on, private by default: nothing in the job lets the line out of the reader's PC.
  await setAutoAccept(page, businessId, true);
  await importLine("2026-10-05", "LOCAL INVENTED SHOP", "-4.20");
  const local = (await pc.claim(["line_proposal"]))!;
  expect(local.input).toMatchObject({ line: { description: "LOCAL INVENTED SHOP", amountPence: -420 }, ownerText: "", privacy: "local" });
  expect(local.input).not.toHaveProperty("scope");
  expect(local.input).not.toHaveProperty("privateNames");
  await answer(local, "none");

  // Hybrid, chosen on the screen: the job says so and carries the business's opaque scope, never its id.
  await choosePrivacy("Híbrido");
  await importLine("2026-10-06", "HYBRID INVENTED SHOP", "-5.20");
  const hybrid = (await pc.claim(["line_proposal"]))!;
  expect(hybrid.input).toMatchObject({ line: { description: "HYBRID INVENTED SHOP" }, privacy: "hybrid", scope: expect.stringMatching(/^[a-f0-9]{16,64}$/) });
  expect(JSON.stringify(hybrid)).not.toContain(businessId);
  await answer(hybrid, "external");

  // Back to private with a line already queued as hybrid: it is handed over as private, with no scope.
  await importLine("2026-10-07", "PRIVATE AGAIN SHOP", "-6.20");
  await choosePrivacy("Solo en el PC");
  const again = (await pc.claim(["line_proposal"]))!;
  expect(again.input).toMatchObject({ privacy: "local" });
  expect(again.input).not.toHaveProperty("scope");
  await answer(again, "none");

  // Only the line both readers agreed on was filed; the three others wait for the owner.
  await page.goto(`/business/${businessId}/movements/review?locale=en`);
  const byReader = page.getByTestId("review-placed");
  await byReader.getByText("Filed by themselves (1)").click(firstCompile);
  await expect(byReader.getByRole("listitem")).toHaveCount(1);
  await expect(byReader.getByRole("listitem")).toContainText("HYBRID INVENTED SHOP");
  await expect(byReader.getByRole("listitem")).toContainText("by the AI");
  await expect(byReader.getByRole("button", { name: /^Undo/ })).toBeVisible();
  await expect(page.getByTestId("review-classifying")).toHaveCount(0);
  const pending = page.getByRole("region", { name: "Lines to review (3)" });
  for (const description of ["OCTOBER INVENTED SHOP", "LOCAL INVENTED SHOP", "PRIVATE AGAIN SHOP"]) await expect(pending).toContainText(description);
  await expectFits(page);
});
