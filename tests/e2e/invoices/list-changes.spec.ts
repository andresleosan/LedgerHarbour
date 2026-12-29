import { DESKTOP, PHONE, api, firstCompile } from "../capture/capture-helpers";
import { expect, test } from "../fixtures";
import { createApprovedBusiness } from "../helpers/business";
import { signIn } from "../helpers/session";

test("«Approve all» goes by what stands now, and a lost answer never takes the list away", async ({ page, diagnostics, browserWithDiagnostics: browser }) => {
  test.setTimeout(300_000);
  const suffix = Date.now().toString();
  await page.setViewportSize(DESKTOP);
  await signIn(page, `list-changes-${suffix}@example.com`);
  const businessId = await createApprovedBusiness(browser, page, `List Changes ${suffix}`);
  await page.goto(`/business/${businessId}/invoices?locale=en`);
  await api(page, `/api/businesses/${businessId}/headings/standard`, "POST", { locale: "en" });
  await page.goto(`/business/${businessId}/upload?locale=en`);
  const names = ["Alpha_Example", "Beta_Example", "Gamma_Example"];
  await page.locator('input[type="file"][multiple]').setInputFiles(names.map((name) => ({ name: `supplier-${name}-1.pdf`, mimeType: "application/pdf", buffer: Buffer.from(`%PDF-1.7\n% ${name}\n1 0 obj\n<<>>\nendobj\nstartxref\n0\n%%EOF\n`) })));
  for (const name of names) await expect(page.getByRole("listitem").filter({ hasText: name })).toHaveAttribute("data-group", "review", firstCompile);

  // Papers are being read, so «To review» asks again every 15 s; one of those answers never comes.
  let asked = 0;
  diagnostics.allowConsoleError(/ERR_CONNECTION_RESET/, 1);
  await page.route((url) => url.searchParams.get("view") === "pending", async (route) => {
    asked += 1;
    if (asked === 2) { await route.abort("connectionreset"); return; }
    const response = await route.fetch();
    await route.fulfill({ response, json: { ...await response.json() as object, reading: 1 } });
  });
  await page.clock.install();
  await page.goto(`/business/${businessId}/inbox?locale=en`);
  const rows = page.getByTestId("invoice-row");
  await expect(rows).toHaveCount(3, firstCompile);
  await expect(page.getByRole("button", { name: "Approve the 3 ready · £360.00" })).toBeVisible(firstCompile);
  const first = asked;
  await page.clock.runFor(15_500);
  await expect.poll(() => asked).toBe(first + 1);
  await expect(rows).toHaveCount(3);
  await page.clock.runFor(15_500);
  await expect.poll(() => asked, "it goes on asking").toBe(first + 2);

  // Meanwhile, in another tab, one total is corrected and one is left without its date.
  const { invoices } = await api<{ invoices: { id: string; supplier: string }[] }>(page, `/api/businesses/${businessId}/invoices/pending`);
  const idOf = (supplier: string) => invoices.find((invoice) => invoice.supplier === supplier)!.id;
  await api(page, `/api/invoices/${idOf("Alpha Example")}/review`, "PATCH", { total: "75.00", taxAmount: "", subtotal: "" });
  await api(page, `/api/invoices/${idOf("Beta Example")}/review`, "PATCH", { invoiceDate: null });
  await page.getByRole("button", { name: "Approve the 3 ready · £360.00" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("£195.00");
  await dialog.getByRole("button", { name: "Approve the 2 ready" }).click();
  await expect(rows).toHaveCount(1, firstCompile);
  const stateOf = async (supplier: string) => (await api<{ invoice: { reviewState: string; total: string } }>(page, `/api/invoices/${idOf(supplier)}/review`)).invoice;
  expect(await stateOf("Alpha Example")).toMatchObject({ reviewState: "approved", total: "75.00" });
  expect((await stateOf("Beta Example")).reviewState).not.toBe("approved");
});

test("tapping Approve again and again approves the paper on screen, not the one that comes after it", async ({ page, browserWithDiagnostics: browser }) => {
  test.setTimeout(300_000);
  const suffix = Date.now().toString();
  await page.setViewportSize(PHONE);
  await signIn(page, `tap-again-${suffix}@example.com`);
  const businessId = await createApprovedBusiness(browser, page, `Tap Again ${suffix}`);
  await page.goto(`/business/${businessId}/invoices?locale=en`);
  await api(page, `/api/businesses/${businessId}/headings/standard`, "POST", { locale: "en" });
  await page.goto(`/business/${businessId}/upload?locale=en`);
  const names = ["Alpha_Example", "Beta_Example", "Gamma_Example"];
  await page.locator('input[type="file"][multiple]').setInputFiles(names.map((name) => ({ name: `supplier-${name}-1.pdf`, mimeType: "application/pdf", buffer: Buffer.from(`%PDF-1.7\n% ${name}\n1 0 obj\n<<>>\nendobj\nstartxref\n0\n%%EOF\n`) })));
  for (const name of names) await expect(page.getByRole("listitem").filter({ hasText: name })).toHaveAttribute("data-group", "review", firstCompile);
  const pending = async () => (await api<{ invoices: { id: string }[] }>(page, `/api/businesses/${businessId}/invoices/pending`)).invoices;
  const [first] = await pending();
  await page.goto(`/business/${businessId}/invoices/${first.id}?locale=en`);
  await expect(page.getByTestId("chosen-category")).toBeVisible(firstCompile);
  const approve = page.getByRole("button", { name: "Approve", exact: true });
  const supplier = page.locator('[data-detail="supplier"]');
  const one = await supplier.textContent();
  await approve.click();
  await expect(supplier).not.toHaveText(one!, firstCompile);
  // From the second on, they all have the button in the same place; «Approved» of the last one never covers it.
  await expect(page.locator(".lh-toast")).toBeVisible();
  await approve.click({ trial: true, timeout: 3_000 });
  const box = (await approve.boundingBox())!;
  // An impatient thumb: it goes on until the eye sees another supplier, a moment after it has come up under it.
  const before = await supplier.textContent();
  const tap = () => page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  const seen = async () => (await supplier.count()) === 1 && (await supplier.textContent()) !== before;
  for (let taps = 0; taps < 200 && !await seen(); taps += 1) { await page.waitForTimeout(120); await tap(); }
  await page.waitForTimeout(150);
  await tap();
  await page.waitForTimeout(2_000);
  expect(await pending()).toHaveLength(1);
  // And the next one is approved with a tap of its own.
  await approve.click();
  await expect.poll(async () => (await pending()).length).toBe(0);
});

test("one approved from a list drawn before it changed is shown as it is now, and waits", async ({ page, diagnostics, browserWithDiagnostics: browser }) => {
  test.setTimeout(300_000);
  const suffix = Date.now().toString();
  await page.setViewportSize(DESKTOP);
  await signIn(page, `stale-one-${suffix}@example.com`);
  const businessId = await createApprovedBusiness(browser, page, `Stale One ${suffix}`);
  await page.goto(`/business/${businessId}/invoices?locale=en`);
  await api(page, `/api/businesses/${businessId}/headings/standard`, "POST", { locale: "en" });
  await page.goto(`/business/${businessId}/upload?locale=en`);
  await page.locator('input[type="file"][multiple]').setInputFiles({ name: "supplier-Alpha_Example-1.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.7\n% alpha\n1 0 obj\n<<>>\nendobj\nstartxref\n0\n%%EOF\n") });
  await expect(page.getByRole("listitem").filter({ hasText: "Alpha_Example" })).toHaveAttribute("data-group", "review", firstCompile);
  await page.goto(`/business/${businessId}/inbox?locale=en`);
  const row = page.getByTestId("invoice-row");
  const approve = row.getByRole("button", { name: /^Approve/ });
  await expect(approve).toBeEnabled(firstCompile);
  await expect(row).toContainText("£120.00");

  const { invoices } = await api<{ invoices: { id: string }[] }>(page, `/api/businesses/${businessId}/invoices/pending`);
  const review = `/api/invoices/${invoices[0].id}/review`;
  await api(page, review, "PATCH", { total: "75.00", taxAmount: "", subtotal: "" });
  diagnostics.allowConsoleError(/409/, 1);
  await approve.click();
  await expect(row).toContainText("It had changed since this list was drawn.");
  await expect(row).toContainText("£75.00");
  const state = async () => (await api<{ invoice: { reviewState: string; total: string } }>(page, review)).invoice;
  expect(await state()).toMatchObject({ total: "75.00" });
  expect((await state()).reviewState).not.toBe("approved");
  // Seen as it is, one more tap is enough.
  await approve.click();
  await expect(row).toHaveCount(0, firstCompile);
  expect(await state()).toMatchObject({ reviewState: "approved", total: "75.00" });
});
