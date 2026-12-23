import { expect, test } from "../fixtures";
import { BANNED, VIEWPORTS, api, createBooks, expectNoHorizontalOverflow, expectTouchTargets, firstCompile, signIn } from "./helpers";
import { ceiling, upTo } from "../helpers/ceilings";

test.describe.configure({ mode: "serial" });

for (const viewport of VIEWPORTS) {
  test(`answer: a bank line waits with its amount and is filed with its answer, at ${viewport.name}`, async ({ browserWithDiagnostics: browser }) => {
    test.setTimeout(upTo(ceiling.s120));
    const context = await browser.newContext({ viewport: { width: viewport.width, height: viewport.height } });
    const page = await context.newPage();
    await signIn(page, `answer-${viewport.width}-${Date.now()}@example.com`);
    const { businessId, base, year, yearId } = await createBooks(browser, page, `Answer Books ${viewport.width}`);

    // Import one statement line through the import screen.
    await page.goto(`/business/${businessId}/movements/import?locale=en`);
    await page.locator("#statement-file").setInputFiles({ name: "statement.csv", mimeType: "text/csv", buffer: Buffer.from(`Date,Description,Amount\r\n12/03/${year},GARAGE LTD,-240.00\r\n13/03/${year},ACME LTD PAYMENT,300.00`, "utf8") });
    const preview = page.getByRole("region", { name: "Check what we understood" });
    await expect(preview).toContainText("2 new lines to import", firstCompile);
    await preview.getByRole("button", { name: "Import 2 lines" }).click();
    await expect(page.getByRole("region", { name: "Statement file" }).getByRole("status")).toContainText("2 lines imported.");

    await page.goto(`/business/${businessId}/inbox?locale=en`);
    const waitingLines = page.getByTestId("pending-lines").getByTestId("review-line");
    await expect(waitingLines).toHaveCount(2, firstCompile);
    await expect(page.getByRole("heading", { level: 2, name: "Bank lines (2)" })).toBeVisible();
    const line = waitingLines.filter({ hasText: "GARAGE LTD" });
    await expect(line).toContainText("£240.00");
    // The category used before for a payment out is one of the quick answers.
    await line.getByRole("button", { name: /GARAGE LTD/ }).last().click();
    const premises = line.getByRole("button", { name: /^Premises/ });
    await expect(premises).toBeVisible();
    await expect(page.getByRole("main")).not.toContainText(BANNED);
    await expectNoHorizontalOverflow(page, viewport.name);
    if (viewport.width < 600) await expectTouchTargets(page);

    await premises.click();
    // The answered line is gone, the other one still waits, and the count follows.
    await expect(waitingLines).toHaveCount(1);
    await expect(waitingLines).toContainText("ACME LTD PAYMENT");
    await expect(page.getByRole("heading", { level: 2, name: "Bank lines (1)" })).toBeVisible();
    const waiting = await api<unknown[]>(page, `${base}/statement-imports/tray?yearId=${yearId}`, "GET");
    expect(waiting).toHaveLength(1);

    await page.goto(`/business/${businessId}/inbox?locale=es`);
    await expect(page.getByRole("heading", { level: 1, name: /^Por revisar/ })).toBeVisible();
    await context.close();
  });
}
