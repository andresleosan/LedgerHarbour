import { expect, test } from "../fixtures";
import { createApprovedBusiness } from "../helpers/business";
import { BANNED, VIEWPORTS, expectNoHorizontalOverflow, expectTouchTargets, firstCompile, signIn } from "./helpers";

test.describe.configure({ mode: "serial" });

for (const viewport of VIEWPORTS) {
  test(`inbox: a new business has an inbox with no document questions, a stop card and a working menu entry, at ${viewport.name}`, async ({ browserWithDiagnostics: browser }) => {
    test.setTimeout(240_000);
    const context = await browser.newContext({ viewport: { width: viewport.width, height: viewport.height } });
    const page = await context.newPage();
    await signIn(page, `inbox-${viewport.width}-${Date.now()}@example.com`);
    const businessId = await createApprovedBusiness(browser, page, `Inbox Books ${viewport.width}`);

    await page.goto(`/business/${businessId}/inbox?locale=en`);
    await expect(page.getByRole("heading", { level: 1, name: "Inbox" })).toBeVisible(firstCompile);
    // A new business has no documents or bank lines to ask about. Its default profile can still list a recent
    // deadline (a monthly contribution that fell due in the last 60 days), so the empty line and a list of
    // deadlines are both a valid start; what it must never hold is a question about documents or bank lines.
    await expect(page.getByText("Nothing needs you right now.").or(page.getByRole("list", { name: /Inbox|Most urgent/ })).first()).toBeVisible();
    await expect(page.getByRole("main")).not.toContainText(/photographed|needs a category/i);
    // Where the app stops: the official guidance and the handoff pack, and nothing that recommends.
    const stops = page.getByRole("region", { name: "Where the app stops" });
    await expect(stops).toContainText("How to split what you take out between pay and dividends");
    await expect(stops.getByRole("link", { name: "Official guidance" }).first()).toHaveAttribute("href", /^https:\/\/www\.gov\.je\//);
    await expect(stops.getByRole("link", { name: "Hand your books to your accountant" }).first()).toHaveAttribute("href", new RegExp(`/business/${businessId}/filings`));
    await expect(page.getByRole("main")).not.toContainText(BANNED);
    await expectNoHorizontalOverflow(page, viewport.name);
    if (viewport.width < 600) await expectTouchTargets(page);

    // The same page in Spanish.
    await page.goto(`/business/${businessId}/inbox?locale=es`);
    await expect(page.getByRole("heading", { level: 1, name: "Bandeja" })).toBeVisible();
    await expect(page.getByText("Nada necesita tu atención ahora mismo.").or(page.getByRole("list", { name: /Bandeja|Lo más urgente/ })).first()).toBeVisible();
    await expectNoHorizontalOverflow(page, `${viewport.name} es`);

    // The navigation has the inbox entry.
    await page.goto(`/business/${businessId}?locale=en`);
    await expect(page.getByRole("link", { name: "Inbox" }).first()).toBeVisible();
    await context.close();
  });
}
