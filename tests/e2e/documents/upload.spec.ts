import { expect, test } from "../fixtures";
import { hydrated } from "../helpers/ui-gates";
import { createApprovedBusiness } from "../helpers/business";
import { browserApiRequest } from "../helpers/browser-api";
import { relayFetches } from "./relay-fetch";
import { paperHref } from "../helpers/papers";
import { signIn } from "../helpers/session";

test.describe.configure({ mode: "serial" });


async function stubUploadResponse(page: import("@playwright/test").Page, status: number, code: string) {
  await page.evaluate(({ status, code }) => {
    const originalFetch = window.fetch.bind(window);
    window.fetch = async (input, init) => {
      const requestUrl = typeof input === "string" ? input : input instanceof Request ? input.url : input.toString();
      if (requestUrl.includes("/api/businesses/") && requestUrl.endsWith("/documents")) {
        return new Response(JSON.stringify({ error: { code } }), { status, headers: { "Content-Type": "application/json" } });
      }
      return originalFetch(input, init);
    };
  }, { status, code });
}

const validPdf = {
  name: "invoice.pdf",
  mimeType: "application/pdf",
  buffer: Buffer.from("%PDF-1.7\n1 0 obj\n<<>>\nendobj\nstartxref\n0\n%%EOF\n"),
};
const validPng = {
  name: "receipt.png",
  mimeType: "image/png",
  buffer: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64"),
};
const validProgressiveJpeg = {
  name: "invoice.jpeg",
  mimeType: "image/jpeg",
  buffer: Buffer.from(
    "/9j/2wBDAAYEBQYFBAYGBQYHBwYIChAKCgkJChQODwwQFxQYGBcUFhYaHSUfGhsjHBYWICwgIyYnKSopGR8tMC0oMCUoKSj/2wBDAQcHBwoIChMKChMoGhYaKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCj/wgARCAACAAIDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAT/xAAVAQEBAAAAAAAAAAAAAAAAAAAFBv/aAAwDAQACEAMQAAABlFET/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABBQJ//8QAFBEBAAAAAAAAAAAAAAAAAAAAAP/aAAgBAwEBPwF//8QAFBEBAAAAAAAAAAAAAAAAAAAAAP/aAAgBAgEBPwF//8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQAGPwJ//8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPyF//9oADAMBAAIAAwAAABAP/8QAFBEBAAAAAAAAAAAAAAAAAAAAAP/aAAgBAwEBPxB//8QAFBEBAAAAAAAAAAAAAAAAAAAAAP/aAAgBAgEBPxB//8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxB//9k=",
    "base64",
  ),
};


// The dev server compiles the OCR route on first use, which can exceed the default expect timeout.
const ocrCompile = { timeout: 60_000 };
const filesInput = (page: import("@playwright/test").Page) => page.locator('input[type="file"][multiple]');
const queueRow = (page: import("@playwright/test").Page, name: string) => page.getByRole("listitem").filter({ hasText: name });

test("uploads a real invoice fixture, shows uploaded, downloads it, and blocks another business", async ({ browserWithDiagnostics: browser }) => {
  const ownerContext = await browser.newContext();
  const owner = await ownerContext.newPage();
  await signIn(owner, "documents-owner@example.com");
  const businessId = await createApprovedBusiness(browser, owner, "E2E Document Harbour");
  await owner.goto(`/business/${businessId}/upload`);
  await filesInput(owner).setInputFiles(validPdf);
  await expect(queueRow(owner, "invoice.pdf")).toHaveAttribute("data-group", "review", ocrCompile);
  const downloadHref = await paperHref(queueRow(owner, "invoice.pdf"));
  const downloaded = await browserApiRequest(owner, downloadHref);
  expect(downloaded.status, downloaded.body).toBe(200);
  expect(downloaded.headers["content-disposition"]).toContain("invoice.pdf");
  expect(downloaded.body).toContain("%PDF-1.7");

  const otherContext = await browser.newContext();
  const other = await otherContext.newPage();
  await signIn(other, "documents-other@example.com");
  const otherBusinessId = await createApprovedBusiness(browser, other, "E2E Other Document Harbour");
  const documentId = downloadHref.match(/documents\/([^/]+)\/download/)?.[1];
  expect(documentId).toBeTruthy();
  const forbidden = await browserApiRequest(other, `/api/documents/${documentId}/download`);
  expect(forbidden.status).toBe(403);
  expect(otherBusinessId).not.toBe(businessId);

  await ownerContext.close();
  await otherContext.close();
});

test("shows invalid and oversized validation errors, including Spanish copy", async ({ page, browserWithDiagnostics: browser }) => {
  await signIn(page, "documents-validation@example.com");
  const businessId = await createApprovedBusiness(browser, page, "E2E Validation Harbour");
  await page.goto(`/business/${businessId}/upload`);
  await page.locator(".shell-account-menu summary").click();
  await page.getByRole("link", { name: "Español" }).click();
  // The camera is for a phone; on a computer there is only the choice of files.
  await expect(page.getByRole("button", { name: "Hacer foto" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Elegir archivos" })).toBeVisible();
  const invalidResponse = await browserApiRequest(page, `/api/businesses/${businessId}/documents`, {
    method: "POST",
    multipart: { file: { name: "bad.txt", mimeType: "text/plain", buffer: Buffer.from("not a document") } },
  });
  expect(invalidResponse.status).toBe(400);
  expect(JSON.parse(invalidResponse.body)).toMatchObject({ error: { code: "UNSUPPORTED_DOCUMENT_FORMAT" } });
  await stubUploadResponse(page, 400, "UNSUPPORTED_DOCUMENT_FORMAT");
  await filesInput(page).setInputFiles({ name: "bad.txt", mimeType: "text/plain", buffer: Buffer.from("not a document") });
  await expect(queueRow(page, "bad.txt")).toContainText("dañado");
  // The same file would be refused again: another one is offered, not another try.
  await expect(queueRow(page, "bad.txt").getByRole("button", { name: /^Elegir otro/ })).toBeVisible();
  await expect(queueRow(page, "bad.txt").getByRole("button", { name: /^Reintentar/ })).toHaveCount(0);
  const oversizedResponse = await browserApiRequest(page, `/api/businesses/${businessId}/documents`, {
    method: "POST",
    multipart: { file: { name: "large.pdf", mimeType: "application/pdf", buffer: Buffer.alloc(10 * 1024 * 1024 + 1, 0x20) } },
  });
  expect(oversizedResponse.status).toBe(413);
  expect(JSON.parse(oversizedResponse.body)).toMatchObject({ error: { code: "DOCUMENT_TOO_LARGE" } });
  let oversizedSent = false;
  page.on("request", (request) => { if (request.method() === "POST" && request.url().endsWith("/documents")) oversizedSent = true; });
  await filesInput(page).setInputFiles({ name: "large.pdf", mimeType: "application/pdf", buffer: Buffer.alloc(10 * 1024 * 1024 + 1, 0x20) });
  await expect(queueRow(page, "large.pdf")).toContainText("Pesa 10,1 MB y el máximo son 10 MB");
  await expect(queueRow(page, "bad.txt")).toContainText("dañado");
  await expect(page.getByRole("status")).toContainText("2 con problemas");
  expect(oversizedSent).toBe(false);
});

test("uploads and downloads a real progressive JPEG fixture", async ({ page, browserWithDiagnostics: browser }) => {
  await signIn(page, "documents-jpeg@example.com");
  const businessId = await createApprovedBusiness(browser, page, "E2E JPEG Harbour");
  await page.goto(`/business/${businessId}/upload`);
  await filesInput(page).setInputFiles(validProgressiveJpeg);
  await expect(queueRow(page, "invoice.jpeg")).toHaveAttribute("data-group", "review", ocrCompile);
  await expect(queueRow(page, "invoice.jpeg").locator("img")).toHaveAttribute("src", /^blob:/);
  const jpegHref = await paperHref(queueRow(page, "invoice.jpeg"));
  const response = await page.evaluate(async (href) => {
    const result = await fetch(href);
    return {
      status: result.status,
      contentType: result.headers.get("content-type"),
      length: (await result.arrayBuffer()).byteLength,
    };
  }, jpegHref);
  expect(response.status).toBe(200);
  expect(response.contentType).toBe("image/jpeg");
  expect(response.length).toBe(validProgressiveJpeg.buffer.length);
});

for (const viewport of [{ width: 390, height: 844 }, { width: 1280, height: 800 }]) {
  test(`uploads and reads several files in one selection at ${viewport.width}px`, async ({ page, browserWithDiagnostics: browser }) => {
    await page.setViewportSize(viewport);
    await signIn(page, `documents-batch-${viewport.width}@example.com`);
    const businessId = await createApprovedBusiness(browser, page, `E2E Batch Harbour ${viewport.width}`);
    await page.goto(`/business/${businessId}/upload`);

    const camera = page.locator('input[type="file"][capture="environment"]');
    await expect(camera).toHaveCount(1);
    await expect(camera).toHaveAttribute("accept", "image/*");
    await expect(page.getByRole("button", { name: "Choose files" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Take photo" })).toHaveCount(viewport.width === 390 ? 1 : 0);

    const processed: string[] = [];
    page.on("response", (response) => { if (response.url().endsWith("/process") && response.status() === 202) processed.push(response.url()); });
    await filesInput(page).setInputFiles([validPdf, validPng]);
    await expect(page.getByRole("list", { name: "Selected documents" }).getByRole("listitem")).toHaveCount(2);
    for (const name of ["invoice.pdf", "receipt.png"]) {
      const row = queueRow(page, name);
      await expect(row).toHaveAttribute("data-group", "review", ocrCompile);
      await expect(row.getByRole("link", { name: /Review this invoice$/ })).toHaveAttribute("href", new RegExp(`^/business/${businessId}/invoices/[^/?]+\\?locale=en$`));
    }
    expect(processed).toHaveLength(2);
    await expect(queueRow(page, "invoice.pdf").getByText("PDF", { exact: true })).toBeVisible();
    await expect(queueRow(page, "receipt.png").locator("img")).toHaveAttribute("src", /^blob:/);

    if (viewport.width === 390) {
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
        await page.evaluate(() => document.documentElement.clientWidth),
      );
    }
  });
}

test("a paper already there does not travel again: it says so and opens the one there was, while the other file goes on", async ({ page, browserWithDiagnostics: browser }) => {
  await signIn(page, "documents-duplicate@example.com");
  const businessId = await createApprovedBusiness(browser, page, "E2E Duplicate Harbour");
  const relayed = await relayFetches(page, /^\/api\/businesses\/[^/]+\/documents$/);
  await page.goto(`/business/${businessId}/upload`);
  await filesInput(page).setInputFiles(validPdf);
  await expect(queueRow(page, "invoice.pdf")).toHaveAttribute("data-group", "review", ocrCompile);

  await filesInput(page).setInputFiles([{ ...validPdf, name: "invoice-again.pdf" }, validPng]);
  const again = queueRow(page, "invoice-again.pdf");
  await expect(again).toContainText("You already had it");
  await expect(again.getByRole("button")).toHaveCount(0);
  const first = await queueRow(page, "invoice.pdf").getByRole("link", { name: /Review this invoice$/ }).getAttribute("href");
  await expect(again.getByRole("link", { name: /See it$/ })).toHaveAttribute("href", first!);
  await expect(queueRow(page, "receipt.png")).toHaveAttribute("data-group", "review", ocrCompile);
  await expect(queueRow(page, "invoice.pdf")).toHaveAttribute("data-group", "review", ocrCompile);
  await expect(page.getByRole("list", { name: "Selected documents" }).getByRole("listitem")).toHaveCount(3);
  // Two papers sent for three chosen.
  expect(relayed.map(({ status }) => status)).toEqual([201, 201]);
});

test("without a connection it waits, and goes on by itself when it is back", async ({ page, browserWithDiagnostics: browser }) => {
  await signIn(page, "documents-offline@example.com");
  const businessId = await createApprovedBusiness(browser, page, "E2E Offline Harbour");
  await page.goto(`/business/${businessId}/upload`);
  await expect(page.getByRole("button", { name: "Choose files" })).toBeVisible();
  // Lost inside the page: Chromium would log a real lost request as a console error.
  await page.evaluate(() => {
    const real = window.fetch.bind(window);
    let offline = true;
    Object.defineProperty(navigator, "onLine", { get: () => !offline, configurable: true });
    window.addEventListener("test:online", () => { offline = false; window.dispatchEvent(new Event("online")); });
    window.fetch = (input, init) => (offline ? Promise.reject(new TypeError("Failed to fetch")) : real(input, init));
  });
  await filesInput(page).setInputFiles([validPdf, validPng]);
  await expect(page.getByRole("status")).toHaveText("You are offline. We will carry on by ourselves when you are back.");
  await expect(queueRow(page, "invoice.pdf")).toContainText("Waiting");
  await page.evaluate(() => window.dispatchEvent(new Event("test:online")));
  for (const name of ["invoice.pdf", "receipt.png"]) await expect(queueRow(page, name)).toHaveAttribute("data-group", "review", ocrCompile);
  await expect(page.getByRole("status")).toHaveText("2 to review");
});

test("a photo over 10 MB is made to fit on the device instead of being refused", async ({ page, browserWithDiagnostics: browser }) => {
  test.setTimeout(120_000);
  await signIn(page, "documents-big-photo@example.com");
  const businessId = await createApprovedBusiness(browser, page, "E2E Big Photo Harbour");
  await page.goto(`/business/${businessId}/upload`);
  await expect(page.getByRole("button", { name: "Choose files" })).toBeVisible();
  let sentBytes = 0;
  page.on("request", (request) => { if (request.method() === "POST" && request.url().endsWith("/documents")) sentBytes = Number(request.headers()["content-length"] ?? request.postDataBuffer()?.length ?? 0); });
  // Noise does not compress: a PNG of 5000 × 1500 is well over the limit. It is pasted, as a screenshot would be.
  const size = await page.evaluate(async () => {
    const canvas = document.createElement("canvas");
    canvas.width = 5000; canvas.height = 1500;
    const context = canvas.getContext("2d")!;
    const image = context.createImageData(5000, 1500);
    for (let from = 0; from < image.data.length; from += 65_536) crypto.getRandomValues(image.data.subarray(from, from + 65_536));
    for (let index = 3; index < image.data.length; index += 4) image.data[index] = 255;
    context.putImageData(image, 0, 0);
    const blob = await new Promise<Blob>((resolve) => canvas.toBlob((made) => resolve(made!), "image/png"));
    const data = new DataTransfer();
    data.items.add(new File([blob], "image.png", { type: "image/png" }));
    window.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
    return blob.size;
  });
  expect(size).toBeGreaterThan(10 * 1024 * 1024);
  await expect(queueRow(page, "Pasted image")).toHaveAttribute("data-group", "review", ocrCompile);
  expect(sentBytes).toBeLessThan(10 * 1024 * 1024);
});

test("keeps upload usable on mobile with keyboard focus and reduced motion", async ({ page, browserWithDiagnostics: browser }) => {
  // Listening from the start: Playwright turns the interception on without waiting, and a key press can get there first.
  page.on("filechooser", () => {});
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page, "documents-accessibility@example.com");
  const businessId = await createApprovedBusiness(browser, page, "E2E Accessibility Harbour");
  await page.goto(`/business/${businessId}/upload`);

  await expect(page.locator("html")).toHaveJSProperty(
    "scrollWidth",
    await page.evaluate(() => document.documentElement.clientWidth),
  );
  const cameraButton = page.getByRole("button", { name: "Take photo" });
  const filesButton = page.getByRole("button", { name: "Choose files" });
  // On a phone the language switcher lives in the More sheet, opened here from the keyboard so the focus ring shows.
  await (await hydrated(page.getByRole("button", { name: "More", exact: true }))).focus();
  await page.keyboard.press("Enter");
  const shellEnglish = page.getByRole("link", { name: "English" });
  await shellEnglish.focus();
  await expect(shellEnglish).toBeFocused();
  await expect(shellEnglish).toHaveCSS("outline-style", "solid");
  await page.keyboard.press("Escape");
  await cameraButton.focus();
  await expect(cameraButton).toBeFocused();
  await expect(cameraButton).toHaveCSS("outline-style", "solid");
  await expect(cameraButton).toHaveCSS("outline-width", "3px");
  await page.keyboard.press("Tab");
  await expect(filesButton).toBeFocused();
  await expect(filesButton).toHaveCSS("outline-style", "solid");
  for (const button of [cameraButton, filesButton]) {
    expect((await button.boundingBox())?.height).toBeGreaterThanOrEqual(44);
  }
  const chooser = page.waitForEvent("filechooser");
  await page.keyboard.press("Space");
  const fileChooser = await chooser;
  expect(fileChooser.isMultiple()).toBe(true);
  await fileChooser.setFiles(validPdf);
  await expect(queueRow(page, "invoice.pdf")).toHaveAttribute("data-group", "review", ocrCompile);

  await page.emulateMedia({ reducedMotion: "no-preference" });
  const normalDuration = await filesButton.evaluate((element) => parseFloat(getComputedStyle(element).transitionDuration));
  await page.emulateMedia({ reducedMotion: "reduce" });
  const reducedDuration = await filesButton.evaluate((element) => parseFloat(getComputedStyle(element).transitionDuration));
  expect(normalDuration).toBeGreaterThan(0.1);
  expect(reducedDuration).toBeLessThan(0.1);
});
