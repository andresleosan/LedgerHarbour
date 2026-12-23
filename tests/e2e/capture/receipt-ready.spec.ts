import { expect, test } from "../fixtures";
import { createApprovedBusiness } from "../helpers/business";
import { signIn } from "../helpers/session";
import { expectToast } from "../helpers/ui-gates";
import { DESKTOP, PHONE, api, expectNoOverflow, expectTargets, firstCompile, receiptPhoto, setUpBooks, shot } from "./capture-helpers";

test("LH-082 a receipt read by the reader: one simple screen, the category chosen, paid in cash, approve", async ({ page, browserWithDiagnostics: browser }) => {
  test.setTimeout(300_000);
  const suffix = Date.now().toString();
  await page.setViewportSize(PHONE);
  await signIn(page, `capture-receipt-${suffix}@example.com`);
  const businessId = await createApprovedBusiness(browser, page, `Capture Receipt ${suffix}`);
  const { cashId } = await setUpBooks(page, businessId);

  // P1: one big area, no question about what the paper is; the photo tips fit in a line.
  await page.goto(`/business/${businessId}/upload?locale=en`);
  await expect(page.getByRole("button", { name: "Take photo" })).toBeVisible(firstCompile);
  await expect(page.getByRole("main").getByRole("radio")).toHaveCount(0);
  await expect(page.getByText("all four edges in view", { exact: false })).toBeVisible();
  await expectNoOverflow(page, "upload");
  await expectTargets(page, "upload");
  await shot(page, "01-upload-receipt-390");
  await page.locator('input[type="file"][multiple]').setInputFiles({ name: "supplier-Example_Cafe-receipt.jpg", mimeType: "image/jpeg", buffer: await receiptPhoto(page.context().browser()!) });
  const row = page.getByRole("listitem").filter({ hasText: "supplier-Example_Cafe-receipt.jpg" });
  await expect(row.getByRole("status")).toContainText("Ready for review: everything was read", firstCompile);
  await shot(page, "02-upload-ready-390");
  const review = row.getByRole("link", { name: "Review this invoice" });
  const invoiceId = (await review.getAttribute("href"))!.match(/invoices\/([^?]+)\?/)![1];
  await review.click();

  // The test reader does not say what the paper is: the owner says it is a receipt, in "More details".
  await page.getByText("More details", { exact: true }).click(firstCompile);
  await page.getByRole("radio", { name: "Receipt" }).check();

  // One screen: what was read, with nothing to confirm; the reader's low score alone asks nothing.
  await expect(page.getByRole("heading", { level: 1, name: "Receipt from Example Cafe" })).toBeVisible(firstCompile);
  const review1 = page.getByTestId("simple-review");
  await expect(review1.locator('[data-detail="supplier"]')).toContainText("Example Cafe");
  await expect(review1.locator('[data-detail="total"]')).toContainText("£120.00");
  await expect(review1.getByText("Check this")).toHaveCount(0);
  await expect(page.getByText("Did it carry GST?")).toHaveCount(0);
  // The category is already chosen by the model; the owner adds one of their own and it is chosen.
  await expect(page.getByTestId("chosen-category")).toHaveText("Stock bought", firstCompile);
  await expectNoOverflow(page, "simple review");
  await expectTargets(page, "simple review");
  await shot(page, "03-simple-review-390");

  // A receipt is paid already, so it asks how; the paper's date and total are filled in.
  await page.getByRole("radio", { name: "With the business's cash" }).check();
  await expect(page.getByRole("radio", { name: /Cash float/ })).toBeChecked();
  await expect(page.getByText("Paid on 1 Aug 2026, £120.00")).toBeVisible();

  // The action bar stays above the tab bar and never covers the last control.
  const bar = page.locator(".lh-sticky-actions").last();
  const tabBar = page.locator(".shell-tabbar");
  const [barBox, tabBox] = [await bar.boundingBox(), await tabBar.boundingBox()];
  expect(barBox && tabBox && barBox.y + barBox.height <= tabBox.y + 1).toBeTruthy();

  await page.getByRole("button", { name: "Approve", exact: true }).click();
  await expectToast(page, "Invoice approved.");
  await expect(page.getByTestId("capture-done")).toBeVisible();
  await expect(page.getByTestId("capture-done")).toContainText("All up to date");
  await shot(page, "06-approved-390");

  const approved = await api<{ invoice: { reviewState: string; paymentStatus: string; paidAccountId: string; invoiceNumber: string | null } }>(page, `/api/invoices/${invoiceId}/review`);
  expect(approved.invoice).toMatchObject({ reviewState: "approved", paymentStatus: "paid", paidAccountId: cashId });

  // An approved one shows its full form; the list and the upload page fit at 1280 too.
  await page.setViewportSize(DESKTOP);
  await page.goto(`/business/${businessId}/invoices/${invoiceId}?locale=en`);
  await expect(page.getByRole("heading", { name: "Extracted fields" })).toBeVisible(firstCompile);
  await expectNoOverflow(page, "review at 1280");
  await page.goto(`/business/${businessId}/upload?locale=en`);
  await expect(page.getByRole("button", { name: "Choose files" })).toBeVisible(firstCompile);
  await expectNoOverflow(page, "upload at 1280");
});

test("LH-082 an invoice on a desktop: asks only for what is missing, adds a category, says no GST when none is printed, and discards", async ({ page, browserWithDiagnostics: browser }) => {
  test.setTimeout(300_000);
  const suffix = Date.now().toString();
  await page.setViewportSize(DESKTOP);
  await signIn(page, `capture-simple-${suffix}@example.com`);
  const businessId = await createApprovedBusiness(browser, page, `Capture Simple ${suffix}`);
  await page.goto(`/business/${businessId}/invoices?locale=en`);
  await api(page, `/api/businesses/${businessId}/headings/standard`, "POST", { locale: "en" });
  const upload = async (name: string) => {
    await page.goto(`/business/${businessId}/upload?locale=en`);
    await page.locator('input[type="file"][multiple]').setInputFiles({ name, mimeType: "application/pdf", buffer: Buffer.from(`%PDF-1.7\n% ${name}\n1 0 obj\n<<>>\nendobj\nstartxref\n0\n%%EOF\n`) });
    const row = page.getByRole("listitem").filter({ hasText: name });
    await expect(row.getByRole("status")).toContainText("Ready for review", firstCompile);
    const href = (await row.getByRole("link", { name: "Review this invoice" }).getAttribute("href"))!;
    return { href, id: href.match(/invoices\/([^?]+)\?/)![1] };
  };

  const first = await upload("simple-first.pdf");
  await api(page, `/api/invoices/${first.id}/review`, "PATCH", { invoiceDate: null, total: null, invoiceNumber: null, taxAmount: null, subtotal: null });
  await page.goto(first.href);
  const date = page.getByLabel("What is the date of the invoice?");
  await expect(date).toBeVisible(firstCompile);
  await expect(page.getByLabel("What is the total?")).toBeVisible();
  await expect(page.getByLabel("Who is the invoice from?")).toHaveCount(0);
  await expect(page.getByTestId("chosen-category")).toBeVisible(firstCompile);
  await page.getByRole("button", { name: "Approve", exact: true }).click();
  await expect(page.locator("#main").getByRole("alert")).toContainText("Still missing: invoice date, total");
  await expect(date).toBeFocused();
  await shot(page, "07-simple-missing-1280");
  await date.fill("2026-08-01");
  await page.getByLabel("What is the total?").fill("120.00");

  // The category is one line, never under the buttons; tapping it changes it.
  const category = page.locator('[data-detail="category"]');
  const [categoryBox, decideBox] = [await category.boundingBox(), await page.getByRole("button", { name: "Approve", exact: true }).boundingBox()];
  expect(categoryBox!.y + categoryBox!.height).toBeLessThanOrEqual(decideBox!.y);
  await category.getByRole("button").click();
  await page.getByRole("button", { name: "+ Add category" }).click();
  await page.getByLabel("Name of the new category").fill("Building materials");
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await expect(page.getByTestId("chosen-category")).toHaveText("Building materials");
  await expectNoOverflow(page, "simple review at 1280");
  await shot(page, "08-simple-review-1280");
  await page.getByRole("button", { name: "Approve", exact: true }).click();
  await expectToast(page, "Invoice approved.");
  const approved = await api<{ invoice: Record<string, string | null>; coding: { gstTreatment?: string; amount: string }[] }>(page, `/api/invoices/${first.id}/review`);
  expect(approved.invoice).toMatchObject({ reviewState: "approved", paymentStatus: "unpaid", invoiceDate: "2026-08-01", total: "120.00", invoiceNumber: null, currencyReference: "GBP" });
  expect(approved.coding).toEqual([expect.objectContaining({ amount: "120.00", gstTreatment: "unregistered_supplier" })]);

  // Discarding asks once, leaves the ones to review and stays listed as discarded.
  const second = await upload("simple-second.pdf");
  await page.goto(second.href.replace("locale=en", "locale=es"));
  await expect(page.getByTestId("chosen-category")).toBeVisible(firstCompile);
  await shot(page, "09-simple-review-es-1280");
  await page.getByRole("button", { name: "Descartar", exact: true }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Descartar", exact: true }).click();
  await expect(page.getByTestId("capture-done")).toContainText("Descartada", firstCompile);
  await expect(page.getByTestId("capture-done")).toContainText("Todo al día");
  await page.goto(`/business/${businessId}/invoices?locale=es&status=needs_review`);
  await expect(page.getByTestId("invoice-row")).toHaveCount(0);
  await page.goto(`/business/${businessId}/invoices?locale=es&status=all`);
  await expect(page.getByTestId("invoice-row").filter({ hasText: "Descartada" })).toHaveCount(1);
  await page.goto(second.href);
  await expect(page.getByText("You discarded this paper: it is not in your books.")).toBeVisible(firstCompile);
  await expect(page.getByRole("button", { name: "Approve invoice" })).toHaveCount(0);
});

test("the list approves what has no doubt with one tap, or all at once, and says in a few words what the rest needs", async ({ page, browserWithDiagnostics: browser }) => {
  test.setTimeout(300_000);
  const suffix = Date.now().toString();
  await page.setViewportSize(PHONE);
  await signIn(page, `capture-list-${suffix}@example.com`);
  const businessId = await createApprovedBusiness(browser, page, `Capture List ${suffix}`);
  await page.goto(`/business/${businessId}/invoices?locale=es`);
  await api(page, `/api/businesses/${businessId}/headings/standard`, "POST", { locale: "es" });
  await page.goto(`/business/${businessId}/upload?locale=es`);
  const names = ["Alpha_Example", "Beta_Example", "Gamma_Example", "Delta_Example"];
  await page.locator('input[type="file"][multiple]').setInputFiles(names.map((name) => ({ name: `supplier-${name}-1.pdf`, mimeType: "application/pdf", buffer: Buffer.from(`%PDF-1.7\n% ${name}\n1 0 obj\n<<>>\nendobj\nstartxref\n0\n%%EOF\n`) })));
  for (const name of names) await expect(page.getByRole("listitem").filter({ hasText: name }).getByRole("status")).toContainText("Listo para revisar", firstCompile);
  const listed = await api<{ invoices: { id: string; supplier: string }[] }>(page, `/api/businesses/${businessId}/invoices/pending`);
  await api(page, `/api/invoices/${listed.invoices.find((invoice) => invoice.supplier === "Delta Example")!.id}/review`, "PATCH", { invoiceDate: null });

  await page.goto(`/business/${businessId}/invoices?locale=es`);
  const rows = page.getByTestId("invoice-row");
  await expect(rows).toHaveCount(4, firstCompile);
  await expect(rows.filter({ hasText: "Delta Example" })).toContainText("Falta la fecha");
  await expect(rows.filter({ hasText: "Delta Example" }).getByRole("button", { name: /Aprobar/ })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Aprobar las 3 listas" })).toBeVisible(firstCompile);
  await expectNoOverflow(page, "pending list");
  await expectTargets(page, "pending list");
  await rows.filter({ hasText: "Alpha Example" }).getByRole("button", { name: /^Aprobar/ }).click();
  await expect(rows).toHaveCount(3, firstCompile);
  await page.getByRole("button", { name: "Aprobar las 2 listas" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("Suman £240.00");
  await dialog.getByRole("button", { name: "Aprobar las 2 listas" }).click();
  await expect(page.getByText("2 facturas aprobadas")).toBeVisible(firstCompile);
  await expect(rows).toHaveCount(1);
  await page.getByRole("button", { name: "Sin pagar (3)" }).click(firstCompile);
  await expect(rows).toHaveCount(3, firstCompile);
});
