import { expect, test } from "../fixtures";
import { BANNED, VIEWPORTS, createBooks, expectNoHorizontalOverflow, firstCompile, signIn } from "./helpers";

test.describe.configure({ mode: "serial" });

for (const viewport of VIEWPORTS) {
  test(`dashboard: bank balance, profit, next deadlines and a set-aside estimate with its assumptions, at ${viewport.name}`, async ({ browserWithDiagnostics: browser }) => {
    const context = await browser.newContext({ viewport: { width: viewport.width, height: viewport.height } });
    const page = await context.newPage();
    await signIn(page, `dashboard-${viewport.width}-${Date.now()}@example.com`);
    const { businessId } = await createBooks(browser, page, `Dashboard Books ${viewport.width}`);

    await page.goto(`/business/${businessId}?locale=en`);
    await expect(page.getByTestId("bank-balance")).toBeVisible(firstCompile);
    await expect(page.getByTestId("profit")).toContainText(/Profit this year|Loss this year|Result so far Incomplete|Result so farIncomplete/);
    await expect(page.getByTestId("next-obligations").getByRole("listitem").first()).toBeVisible();
    const setAside = page.getByTestId("set-aside");
    await expect(setAside).toContainText("Estimate");
    await page.getByText("Where these figures come from").click();
    await expect(page.getByTestId("assumptions").getByRole("listitem").first()).toBeVisible();
    await expect(page.getByTestId("figures-explained")).toContainText("Left out");
    await expect(page.getByTestId("attention")).toContainText(/(things?|something) to review|One question about your earlier returns/);
    await expect(page.getByRole("main")).not.toContainText(BANNED);
    await expectNoHorizontalOverflow(page, viewport.name);

    await page.goto(`/business/${businessId}?locale=es`);
    await expect(page.getByTestId("set-aside")).toContainText("Estimación");
    await page.goto(`/business/${businessId}/monthly?locale=en`);
    await expect(page.getByRole("heading", { level: 1, name: "Monthly check" })).toBeVisible();
    await expect(page.getByTestId("monthly-done").or(page.locator('[data-testid="monthly-step"][data-status="open"]')).first()).toBeVisible();
    await expectNoHorizontalOverflow(page, `${viewport.name} monthly`);
    await context.close();
  });
}
