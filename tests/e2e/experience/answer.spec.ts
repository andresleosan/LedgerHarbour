import { expect, test } from "../fixtures";
import { expectToast } from "../helpers/ui-gates";
import { BANNED, VIEWPORTS, api, createBooks, expectNoHorizontalOverflow, expectTouchTargets, firstCompile, signIn } from "./helpers";
import { ceiling, upTo } from "../helpers/ceilings";

test.describe.configure({ mode: "serial" });

for (const viewport of VIEWPORTS) {
  test(`answer: a bank line is a question with its amount, and one tap codes it, at ${viewport.name}`, async ({ browserWithDiagnostics: browser }) => {
    test.setTimeout(upTo(ceiling.s120));
    const context = await browser.newContext({ viewport: { width: viewport.width, height: viewport.height } });
    const page = await context.newPage();
    await signIn(page, `answer-${viewport.width}-${Date.now()}@example.com`);
    const { businessId, base, year, yearId } = await createBooks(browser, page, `Answer Books ${viewport.width}`);

    // Import one statement line through the import screen.
    await page.goto(`/business/${businessId}/movements/import?locale=en`);
    await page.locator("#statement-file").setInputFiles({ name: "statement.csv", mimeType: "text/csv", buffer: Buffer.from(`Date,Description,Amount\r\n12/03/${year},GARAGE LTD,-240.00\r\n13/03/${year},ACME LTD PAYMENT,300.00`, "utf8") });
    const preview = page.getByRole("region", { name: "2. Check what we understood" });
    await expect(preview).toContainText("2 new lines to import", firstCompile);
    await preview.getByRole("button", { name: "Import 2 lines" }).click();
    await expect(page.getByRole("region", { name: "1. Account and file" }).getByRole("status")).toContainText("2 lines imported.");

    await page.goto(`/business/${businessId}/inbox?locale=en`);
    await expect(page.getByTestId("statement-question")).toHaveCount(2, firstCompile);
    const question = page.getByTestId("statement-question").filter({ hasText: "GARAGE LTD" });
    await expect(question).toHaveCount(1);
    await expect(question).toContainText("What was this £240.00 to GARAGE LTD for?");
    // The category used before for a payment out is offered as a button, with a way out.
    await expect(question.getByRole("button", { name: "Premises" })).toBeVisible();
    await expect(question.getByRole("link", { name: "Something else" })).toBeVisible();
    await expect(page.getByRole("main")).not.toContainText(BANNED);
    await expectNoHorizontalOverflow(page, viewport.name);
    if (viewport.width < 600) await expectTouchTargets(page);

    await question.getByRole("button", { name: "Premises" }).click();
    await expectToast(page, "Saved as Premises");
    // The answered line is gone; the other one is still waiting.
    await expect(page.getByTestId("statement-question")).toHaveCount(1);
    await expect(page.getByTestId("statement-question")).toContainText("What was this £300.00 from ACME LTD PAYMENT for?");
    const waiting = await api<unknown[]>(page, `${base}/statement-imports/tray?yearId=${yearId}`, "GET");
    expect(waiting).toHaveLength(1);

    // In Spanish the question is a sentence too.
    await page.goto(`/business/${businessId}/inbox?locale=es`);
    await expect(page.getByRole("heading", { level: 1, name: "Bandeja" })).toBeVisible();
    await context.close();
  });
}
