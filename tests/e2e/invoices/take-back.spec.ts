import type { Page } from "@playwright/test";

import { api, expectNoOverflow, expectTargets, firstCompile, PHONE, setUpBooks, shot } from "../capture/capture-helpers";
import { expect, test } from "../fixtures";
import { createApprovedBusiness } from "../helpers/business";
import { signIn } from "../helpers/session";
import { expectToast } from "../helpers/ui-gates";

const pdf = (name: string) => ({ name: `supplier-${name}-1.pdf`, mimeType: "application/pdf", buffer: Buffer.from(`%PDF-1.7\n% ${name}\n1 0 obj\n<<>>\nendobj\nstartxref\n0\n%%EOF\n`) });
const undo = (page: Page) => page.locator(".lh-toast").getByRole("button", { name: "Undo" });
type Pending = { invoices: { id: string; supplier: string }[] };

test("what was approved or uploaded by mistake can be taken back, on a phone", async ({ page, diagnostics, browserWithDiagnostics: browser }) => {
  test.setTimeout(420_000);
  const suffix = Date.now().toString();
  await page.setViewportSize(PHONE);
  await signIn(page, `take-back-${suffix}@example.com`);
  const businessId = await createApprovedBusiness(browser, page, `Take Back ${suffix}`);
  const { bankId } = await setUpBooks(page, businessId);
  await api(page, `/api/businesses/${businessId}/headings/standard`, "POST", { locale: "en" });
  await page.goto(`/business/${businessId}/upload?locale=en`);
  const names = ["Alpha_Example", "Beta_Example", "Gamma_Example"];
  await page.locator('input[type="file"][multiple]').setInputFiles(names.map(pdf));
  for (const name of names) await expect(page.getByRole("listitem").filter({ hasText: name })).toHaveAttribute("data-group", "review", firstCompile);
  const { invoices } = await api<Pending>(page, `/api/businesses/${businessId}/invoices/pending`);
  const idOf = (supplier: string) => invoices.find((invoice) => invoice.supplier === supplier)!.id;
  const stateOf = async (supplier: string) => (await api<{ invoice: { reviewState: string; total: string; voidedAt: string | null } }>(page, `/api/invoices/${idOf(supplier)}/review`)).invoice;

  await test.step("one approval, then a whole group, undone from the toast", async () => {
    await page.goto(`/business/${businessId}/inbox?locale=en`);
    const rows = page.getByTestId("invoice-row");
    await expect(rows).toHaveCount(3, firstCompile);
    const alpha = rows.filter({ hasText: "Alpha Example" });
    await alpha.getByRole("button", { name: /^Approve/ }).click();
    await expect(alpha).toHaveCount(0, firstCompile);
    await expectNoOverflow(page, "inbox with the toast");
    await shot(page, "take-back-toast");
    const box = (await undo(page).boundingBox())!;
    expect(box.height).toBeGreaterThanOrEqual(43.5);
    await undo(page).click();
    await expectToast(page, "Alpha Example is back in To review");
    await expect(alpha).toHaveCount(1);
    await expect(alpha.getByRole("link").first()).toBeFocused();
    expect((await stateOf("Alpha Example")).reviewState).not.toBe("approved");

    await page.getByRole("button", { name: "Approve the 3 ready" }).click(firstCompile);
    await page.getByRole("dialog").getByRole("button", { name: "Approve the 3 ready" }).click();
    await expectToast(page, "3 invoices approved");
    await undo(page).last().click();
    await expectToast(page, "3 invoices are back in To review");
    await expect(rows).toHaveCount(3);
    expect((await stateOf("Gamma Example")).reviewState).not.toBe("approved");
  });

  await test.step("a total found wrong later is put right", async () => {
    await page.getByTestId("invoice-row").filter({ hasText: "Alpha Example" }).getByRole("button", { name: /^Approve/ }).click();
    await expect(page.getByTestId("invoice-row")).toHaveCount(2, firstCompile);
    await page.goto(`/business/${businessId}/invoices/${idOf("Alpha Example")}?locale=en`);
    await expect(page.getByTestId("invoice-summary")).toContainText("£120.00", firstCompile);
    await expect(page.locator("#main input, #main select")).toHaveCount(0);
    await expectNoOverflow(page, "approved invoice");
    await expectTargets(page, "approved invoice");
    await shot(page, "take-back-approved");
    await page.getByRole("button", { name: "Correct", exact: true }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Correct", exact: true }).click();
    const total = page.locator('[data-detail="total"]');
    await expect(total).toBeVisible(firstCompile);
    await expect(page.locator("h1")).toBeFocused();
    await total.getByRole("button").click();
    await total.locator("input").fill("114.00");
    await page.getByRole("button", { name: "Approve", exact: true }).click();
    await expect.poll(() => stateOf("Alpha Example")).toMatchObject({ reviewState: "approved", total: "114.00" });
  });

  await test.step("a voided one is reviewed again by uploading its paper", async () => {
    await api(page, `/api/invoices/${idOf("Alpha Example")}/void`, "POST", {});
    await page.goto(`/business/${businessId}/upload?locale=en`);
    await page.locator('input[type="file"][multiple]').setInputFiles(pdf("Alpha_Example"));
    const row = page.getByTestId("paper-row").filter({ hasText: "You had voided it" });
    await row.getByRole("button", { name: /^Review it again/ }).click(firstCompile);
    await expect.poll(() => stateOf("Alpha Example")).toMatchObject({ reviewState: "needs_review", voidedAt: null });
  });

  await test.step("in a group, the one the bank may have paid stays apart and the others are undone from the toast", async () => {
    await api(page, `/api/businesses/${businessId}/statement-imports`, "POST", { accountId: bankId, csv: "Date,Description,Amount\n2026-08-02,CARD ALPHA,-114.00\n" });
    const [year] = await api<{ id: string }[]>(page, `/api/businesses/${businessId}/financial-years`);
    const [line] = await api<{ id: string }[]>(page, `/api/businesses/${businessId}/statement-imports/tray?yearId=${year.id}`);
    const [category] = await api<{ id: string }[]>(page, `/api/businesses/${businessId}/headings`);
    await api(page, `/api/businesses/${businessId}/statement-imports/tray/${line.id}`, "PATCH", { headingId: category.id });
    await page.goto(`/business/${businessId}/inbox?locale=en`);
    const rows = page.getByTestId("invoice-row");
    const alpha = rows.filter({ hasText: "Alpha Example" });
    await expect(alpha).toContainText("It may already be in your books", firstCompile);
    await expect(alpha.getByRole("button", { name: /^Approve/ })).toHaveCount(0);
    await page.getByRole("button", { name: "Approve the 2 ready" }).click(firstCompile);
    await page.getByRole("dialog").getByRole("button", { name: "Approve the 2 ready" }).click();
    await expectToast(page, "2 invoices approved");
    await expect(rows).toHaveCount(1);
    await expect(alpha).toContainText("It may already be in your books");
    await expectNoOverflow(page, "one left apart");
    await shot(page, "take-back-one-apart");
    await undo(page).last().click();
    await expectToast(page, "2 invoices are back in To review");
    await expect(rows).toHaveCount(3);
    expect((await stateOf("Alpha Example")).reviewState).toBe("needs_review");
  });

  await test.step("an approved credit note says the same in the list and in its summary", async () => {
    await api(page, `/api/invoices/${idOf("Gamma Example")}/review`, "PATCH", { kind: "credit_note", supplier: "Gamma Example", invoiceDate: "2026-08-01", total: "120.00", currencyReference: "GBP" });
    await api(page, `/api/invoices/${idOf("Gamma Example")}/review`, "PATCH", { action: "approve", payment: { status: "unpaid" } });
    await page.goto(`/business/${businessId}/invoices?locale=en&status=all`);
    const row = page.getByRole("listitem").filter({ hasText: "Gamma Example" });
    await expect(row).toContainText("-£120.00", firstCompile);
    await expect(row).toContainText("In your favour");
    await row.getByRole("link").first().click();
    await expect(page.getByTestId("invoice-summary")).toContainText("-£120.00", firstCompile);
    await expect(page.getByTestId("payment-summary")).toHaveText("In your favour");
  });

  await test.step("a paper uploaded by mistake is deleted; one the books rest on is not, and it says why", async () => {
    await page.goto(`/business/${businessId}/documents?locale=en`);
    const rows = page.getByTestId("document-row");
    await expect(rows).toHaveCount(3, firstCompile);
    const beta = rows.filter({ hasText: "Beta Example" });
    await beta.getByRole("button", { name: /^More/ }).click();
    await beta.getByRole("button", { name: /^Delete this paper/ }).click();
    await expectNoOverflow(page, "delete dialog");
    await shot(page, "take-back-delete");
    await page.getByRole("dialog").getByRole("button", { name: "Delete", exact: true }).click();
    await expectToast(page, "Paper deleted");
    await expect(rows).toHaveCount(2);
    await expect(rows.locator(":focus")).toHaveCount(1);

    diagnostics.allowConsoleError(/409/, 1);
    const alpha = rows.filter({ hasText: "Alpha Example" });
    await alpha.getByRole("button", { name: /^More/ }).click();
    await alpha.getByRole("button", { name: /^Delete this paper/ }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Delete", exact: true }).click();
    await expect(alpha.getByText("entries in your books rest on it")).toBeVisible();
    await expectNoOverflow(page, "documents with a refusal");
    await expectTargets(page, "documents with a refusal");
    await shot(page, "take-back-refusal");
  });
});
