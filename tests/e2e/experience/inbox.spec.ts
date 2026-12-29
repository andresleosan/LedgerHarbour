import { expect, test } from "../fixtures";
import { createApprovedBusiness } from "../helpers/business";
import { BANNED, VIEWPORTS, expectNoHorizontalOverflow, expectTouchTargets, firstCompile, signIn } from "./helpers";

test.describe.configure({ mode: "serial" });

for (const viewport of VIEWPORTS) {
  test(`inbox: a new business has an inbox with no document questions, a working menu entry and where the app stops under Advanced, at ${viewport.name}`, async ({ browserWithDiagnostics: browser }) => {
    const context = await browser.newContext({ viewport: { width: viewport.width, height: viewport.height } });
    const page = await context.newPage();
    await signIn(page, `inbox-${viewport.width}-${Date.now()}@example.com`);
    const businessId = await createApprovedBusiness(browser, page, `Inbox Books ${viewport.width}`);

    await page.goto(`/business/${businessId}/inbox?locale=en`);
    await expect(page.getByRole("heading", { level: 1, name: /^To review/ })).toBeVisible(firstCompile);
    // A new business has no documents or bank lines to ask about. Its default profile can still list a recent
    // deadline (a monthly contribution that fell due in the last 60 days), so the empty line and a list of
    // deadlines are both a valid start; what it must never hold is a question about documents or bank lines.
    // Dates from before the business joined are a question, never an "all up to date".
    await expect(page.getByText("Nothing is waiting for you").or(page.getByTestId("inbox-item")).or(page.getByTestId("tax-date")).or(page.getByTestId("tax-date-before")).first()).toBeVisible();
    await expect(page.getByText("All up to date")).toHaveCount(0);
    await expect(page.getByRole("main")).not.toContainText(/photographed|needs a category/i);
    await expect(page.getByRole("main")).not.toContainText(BANNED);
    await expectNoHorizontalOverflow(page, viewport.name);
    if (viewport.width < 600) await expectTouchTargets(page);

    // The same page in Spanish.
    await page.goto(`/business/${businessId}/inbox?locale=es`);
    await expect(page.getByRole("heading", { level: 1, name: /^Por revisar/ })).toBeVisible();
    await expect(page.getByText("Nada te espera").or(page.getByTestId("inbox-item")).or(page.getByTestId("tax-date")).or(page.getByTestId("tax-date-before")).first()).toBeVisible();
    await expectNoHorizontalOverflow(page, `${viewport.name} es`);

    // Where the app stops: the official guidance and the handoff pack, and nothing that recommends.
    await page.goto(`/business/${businessId}/settings/advanced?locale=en`);
    await page.getByText("What the app does not decide for you").click();
    const stops = page.getByTestId("app-stops");
    await expect(stops).toContainText("How to split what you take out between pay and dividends");
    await expect(stops.getByRole("link", { name: "Official guidance" }).first()).toHaveAttribute("href", /^https:\/\/www\.gov\.je\//);
    await expect(stops.getByRole("link", { name: "Hand your books to your accountant" }).first()).toHaveAttribute("href", new RegExp(`/business/${businessId}/filings`));
    await expect(page.getByRole("main")).not.toContainText(BANNED);

    // The navigation has the inbox entry.
    await page.goto(`/business/${businessId}?locale=en`);
    await expect(page.getByRole("link", { name: /^To review/ }).first()).toBeVisible();
    await context.close();
  });
}
