import { expect, test } from "../fixtures";
import { browserApiRequest } from "../helpers/browser-api";
import { createApprovedBusiness } from "../helpers/business";
import { signIn } from "../helpers/session";

const firstCompile = { timeout: 90_000 };


// Written to be run by the controller at the gate; the sales pages were not loaded in a browser while the task was built.
test("owner issues an invoice through the API and finds it on the sales pages", async ({ page, browserWithDiagnostics: browser }) => {
  test.setTimeout(300_000);
  const suffix = Date.now().toString();
  await signIn(page, `sales-${suffix}@example.com`);
  const businessId = await createApprovedBusiness(browser, page, `Sales Books ${suffix}`);

  const created = await browserApiRequest(page, `/api/businesses/${businessId}/sales/invoices`, {
    method: "POST",
    data: { customerName: "Invented Customer Ltd", issueDate: `${new Date().getFullYear()}-02-10`, lines: [{ description: "Consulting day", netPence: 100000 }] },
  });
  expect(created.status, created.body).toBe(201);
  const invoice = JSON.parse(created.body) as { id: string; serialNumber: number };
  expect(invoice.serialNumber).toBe(1);

  await page.goto(`/business/${businessId}/sales?locale=en`);
  await expect(page.getByText("INV-0001").first()).toBeVisible(firstCompile);
  await expect(page.getByText("Invented Customer Ltd").first()).toBeVisible();
  await page.getByRole("tab", { name: "Takings" }).click();
  await expect(page.getByRole("tab", { name: "Takings" })).toHaveAttribute("aria-selected", "true");

  await page.goto(`/business/${businessId}/sales/invoices/${invoice.id}?locale=en`);
  await expect(page.getByText("INV-0001").first()).toBeVisible(firstCompile);

  const pdf = await browserApiRequest(page, `/api/businesses/${businessId}/sales/invoices/${invoice.id}/pdf`, { method: "GET" });
  expect(pdf.status).toBe(200);
});
