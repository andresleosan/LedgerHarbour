import type { BrowserContext, Page } from "@playwright/test";

import { buildSyntheticTemplate } from "../../fixtures/workbook/synthetic-template";
import { expect, test, type DiagnosticBrowser } from "../fixtures";
import { browserApiRequest } from "../helpers/browser-api";
import { stepTo } from "../helpers/form-steps";
import { createApprovedBusiness } from "../helpers/business";
import { signIn } from "../helpers/session";
import { expectToast } from "../helpers/ui-gates";
import { VIEWPORTS, type GateViewport } from "./gates-body";

// Function preservation for the bank page (plan 11.5, "bank"): every function still works, at 390 and at 1280.
const XLSX_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
const firstCompile = { timeout: 90_000 };
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;

async function api<T>(page: Page, url: string, method: string, data?: unknown): Promise<T> {
  const response = await browserApiRequest(page, url, data === undefined ? { method } : { method, data });
  expect(response.status, `${method} ${url}: ${response.body}`).toBeLessThan(300);
  return JSON.parse(response.body) as T;
}

const csv = (...lines: Array<[string, string, string]>) => ["Date,Description,Amount", ...lines.map((line) => line.join(","))].join("\r\n");

async function hideDevIndicator(context: BrowserContext) {
  await context.addInitScript(() => {
    document.addEventListener("DOMContentLoaded", () => {
      const style = document.createElement("style");
      style.textContent = "nextjs-portal { display: none !important; }";
      document.head.appendChild(style);
    });
  });
}

for (const viewport of [VIEWPORTS["1280"], VIEWPORTS["390"]] as GateViewport[]) {
  test.describe(`bank functions at ${viewport.width}`, () => {
    test.describe.configure({ mode: "serial" });
    const year = new Date().getFullYear();
    const day = (month: string, dayOfMonth: string) => `${year}-${month}-${dayOfMonth}`;
    let businessId = "";
    let ownerState = "";

    test.beforeAll(async ({ browser }) => {
      const suffix = `${viewport.width}${Date.now().toString(36)}`;
      const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
      const page = await context.newPage();
      await signIn(page, `bank-fn-${suffix}@example.com`);
      businessId = await createApprovedBusiness(browser as unknown as DiagnosticBrowser, page, `Bank Functions ${suffix}`);
      const base = `/api/businesses/${businessId}`;
      const template = await browserApiRequest(page, `${base}/template`, { method: "POST", multipart: { file: { name: "accounts.xlsx", mimeType: XLSX_TYPE, buffer: await buildSyntheticTemplate() } } });
      expect(template.status, template.body).toBe(200);
      const openYear = await api<{ id: string }>(page, `${base}/financial-years`, "POST", { startDate: day("01", "01"), endDate: day("12", "31") });
      const bank = await api<{ id: string }>(page, `${base}/money-accounts`, "POST", { name: "Main bank", kind: "bank", sheetName: "Current Account" });
      await api(page, `${base}/money-accounts`, "POST", { name: "Till cash", kind: "cash", sheetName: "Cash Float" });
      const headings = await api<Array<{ id: string; displayName: string }>>(page, `${base}/headings`, "GET");
      const premises = headings.find((heading) => heading.displayName === "Premises")!;
      // A rule first, so the January fuel line is coded by it and the rules section has something to switch off.
      await api(page, `${base}/bank/rules`, "POST", { descriptionContains: "FUEL", direction: "out", headingId: premises.id });
      const importFile = (lines: string, period?: { start: string; end: string; openingPence: number; closingPence: number }) =>
        api(page, `${base}/statement-imports`, "POST", { accountId: bank.id, csv: lines, ...(period ? { period: { ...period, fileName: "statement.csv" } } : {}) });
      // January ties, February does not (the bank says 30.00 too much), March ties, May ties and leaves April uncovered, June has no balances.
      await importFile(csv([day("01", "10"), "Island Credit repayment", "-500.00"], [day("01", "12"), "Island FUEL stop", "-40.00"], [day("01", "14"), "Card takings", "80.00"]), { start: day("01", "01"), end: day("01", "31"), openingPence: 100000, closingPence: 54000 });
      await importFile(csv([day("02", "05"), "Water bill", "-30.00"]), { start: day("02", "01"), end: day("02", "28"), openingPence: 54000, closingPence: 54000 });
      await importFile(csv([day("03", "05"), "Takings March", "10.00"]), { start: day("03", "01"), end: day("03", "31"), openingPence: 0, closingPence: 1000 });
      await importFile(csv([day("05", "06"), "Stationery", "-5.00"]), { start: day("05", "01"), end: day("05", "31"), openingPence: 0, closingPence: -500 });
      await importFile(csv([day("06", "10"), "Late fee", "-20.00"], [day("06", "12"), "Interest", "1.00"]));
      const movements = await api<Array<{ id: string; narrative: string }>>(page, `${base}/movements?yearId=${openYear.id}`, "GET");
      await api(page, `${base}/bank/movements/${movements.find((movement) => movement.narrative === "Card takings")!.id}/kind`, "PATCH", { kind: "owner_in" });
      ownerState = JSON.stringify(await context.storageState());
      await context.close();
    });

    async function open(browser: DiagnosticBrowser, hash = ""): Promise<{ context: BrowserContext; page: Page }> {
      const context = await browser.newContext({
        storageState: JSON.parse(ownerState),
        viewport: { width: viewport.width, height: viewport.height }, userAgent: viewport.userAgent, isMobile: viewport.mobile, hasTouch: viewport.mobile, deviceScaleFactor: 1,
      });
      await hideDevIndicator(context);
      const page = await context.newPage();
      const pending = new Set<string>();
      page.on("request", (request) => pending.add(request.url()));
      page.on("requestfinished", (request) => pending.delete(request.url()));
      page.on("requestfailed", (request) => pending.delete(request.url()));
      // The first load compiles the page and a dozen routes: say which request is missing instead of timing out on skeletons.
      const accounts = page.waitForResponse((response) => response.url().includes("/money-accounts") && response.request().method() === "GET", { timeout: 90_000 });
      await page.goto(`/business/${businessId}/bank?locale=en${hash}`, { timeout: 90_000 });
      expect((await accounts).status()).toBe(200);
      await expect(page.getByRole("heading", { level: 1, name: "Accounts and statements" })).toBeVisible(firstCompile);
      await expect(page.locator(".lh-skeleton"), `requests still waiting: ${[...pending].join(", ")}`).toHaveCount(0, { timeout: 90_000 });
      return { context, page };
    }

    /** Opens one of the four disclosures by its id and returns it. */
    async function disclose(page: Page, id: "cash" | "loans" | "rules" | "owner") {
      const details = page.locator(`details#${id}`);
      if ((await details.getAttribute("open")) === null) await details.locator("summary").first().click();
      await expect(details).toHaveAttribute("open", "");
      return details;
    }

    test("statements: each period says in words whether it matches, Mark as checked waits for a match and then works", async ({ browserWithDiagnostics: browser }) => {
      const { context, page } = await open(browser);
      await expect(page.getByRole("link", { name: "Import statement" }).first()).toHaveAttribute("href", `/business/${businessId}/movements/import?locale=en`);
      await expect(page.getByRole("listitem").filter({ hasText: /\b1–31 Jan/ }).filter({ hasText: "Matches" })).toHaveCount(1);
      const february = page.getByRole("listitem").filter({ hasText: "Does not match" });
      await expect(february).toHaveCount(1);
      await expect(february).toContainText("Your movements show £30.00 less than the bank");
      await expect(february.getByRole("button", { name: /Mark as checked/ })).toHaveCount(0);
      // It leads to that account and those dates, not to the whole list.
      const difference = new URL((await february.getByRole("link", { name: /^Find the difference/ }).getAttribute("href"))!, page.url());
      expect(difference.pathname).toBe(`/business/${businessId}/movements`);
      expect(difference.searchParams.get("account")).toBeTruthy();
      expect(Object.fromEntries(["from", "to", "locale"].map((name) => [name, difference.searchParams.get(name)]))).toEqual({ from: day("02", "01"), to: day("02", "28"), locale: "en" });

      const march = page.getByRole("listitem").filter({ hasText: /\b1–31 Mar/ });
      await march.getByRole("button", { name: /Mark as checked/ }).click();
      await expectToast(page, "Marked as checked.");
      await expect(march.getByText("Checked", { exact: true })).toBeVisible();
      await expect(march.getByRole("button", { name: /Mark as checked/ })).toHaveCount(0);
      await context.close();
    });

    test("statements: a period without balances takes a signed balance, Overdrawn shows as a negative amount, and a missing balance is flagged on its field", async ({ browserWithDiagnostics: browser }) => {
      const { context, page } = await open(browser);
      await page.getByRole("button", { name: /^Add balances 10–12 Jun/ }).click();
      const form = page.getByRole("form", { name: /Enter the balances shown on the statement, 10–12 Jun/ });
      await expect(form).toBeVisible();
      const opening = form.getByLabel("Balance at the start of the statement (£)");
      const closing = form.getByLabel("Balance at the end of the statement (£)");
      await form.getByRole("button", { name: /Save balances/ }).click();
      await expect(form.getByText("Type each balance in pounds, like 1250.40.")).toHaveCount(2);
      await expect(opening).toBeFocused();

      await opening.fill("1000");
      // "Overdrawn" is offered once per balance: the second one belongs to the end balance.
      await form.locator("label.lh-segment", { hasText: "Overdrawn" }).nth(1).click();
      await closing.fill("250");
      await form.getByRole("button", { name: /Save balances/ }).click();
      await expectToast(page, "Balances saved.");
      // 1,000.00 less the 19.00 of its lines is 981.00: the overdrawn 250.00 is 1,231.00 away.
      const row = page.getByRole("listitem").filter({ hasText: /\b10–12 Jun/ });
      await expect(row).toContainText("Does not match");
      await expect(row).toContainText("Your movements show £1,231.00 more than the bank");
      await context.close();
    });

    test("dates with no statement: 'No money moved' covers the gap", async ({ browserWithDiagnostics: browser }) => {
      const { context, page } = await open(browser);
      const gaps = page.getByTestId("bank-gaps");
      const cover = gaps.getByRole("button", { name: /No money moved.*1 Apr .* – 30 Apr/ });
      await expect(cover).toBeVisible();
      const posts: string[] = [];
      page.on("response", (response) => { if (response.request().method() === "POST" && response.url().includes("/bank/coverage")) posts.push(`${response.status()}`); });
      await cover.click();
      await expectToast(page, "Saved. Those dates are now covered.").catch(async (error) => {
        throw new Error(`no toast after covering the gap (coverage POST answers: ${posts.join(",") || "none"}); the section says: ${(await gaps.innerText()).replace(/\s+/g, " ")}\n${error}`);
      });
      await expect(gaps.getByRole("button", { name: /1 Apr .* – 30 Apr/ })).toHaveCount(0);
      await context.close();
    });

    test("cash count: an empty amount flags its field and takes focus, a valid count shows the three sentences", async ({ browserWithDiagnostics: browser }) => {
      const { context, page } = await open(browser);
      const cash = await disclose(page, "cash");
      await cash.getByRole("button", { name: "Compare with my records" }).click();
      await expect(cash.getByText("Type the cash you counted in pounds, like 85.50.")).toBeVisible();
      await expect(cash.getByLabel("Cash you counted (£)")).toBeFocused();
      await cash.getByLabel("Cash you counted (£)").fill("85.50");
      await cash.getByRole("button", { name: "Compare with my records" }).click();
      await expect(cash.getByText("Your records say you should have £0.00.")).toBeVisible();
      await expect(cash.getByText("You counted £85.50.")).toBeVisible();
      await expect(cash.getByText("You have £85.50 more than your records show.")).toBeVisible();
      await context.close();
    });

    test("loan repayment: no statement line ID, a picker of the real payments, parts prefilled, mismatch refused on the interest field, then recorded", async ({ browserWithDiagnostics: browser }) => {
      const { context, page } = await open(browser);
      const loans = await disclose(page, "loans");

      // Add a loan through the form (its disclosure is open on its own while there are no loans).
      await expect(loans.getByRole("heading", { name: "Record a loan repayment" })).toHaveCount(0);
      await loans.getByLabel("Who lent the money").fill("Island Credit Ltd");
      await loans.getByLabel("Amount borrowed (£)").fill("10000");
      await loans.getByRole("button", { name: "Add loan" }).click();
      await expectToast(page, "Loan added.");
      const loanRow = loans.getByRole("listitem").filter({ hasText: "Island Credit Ltd" });
      await expect(loanRow).toContainText("Still owed £10,000.00");
      await expect(page.locator("details#loans > summary")).toContainText("1 still owed");

      // The repayment form: no id box, a select of payments.
      await loans.locator("details", { has: page.getByRole("heading", { name: "Record a loan repayment" }) }).locator("summary").click();
      await expect(page.getByText("Statement line ID")).toHaveCount(0);
      const payment = loans.getByLabel("Payment on your bank statement");
      expect(await payment.evaluate((element) => element.tagName)).toBe("SELECT");
      const optionTexts = await payment.locator("option").allTextContents();
      expect(optionTexts.some((text) => /Island Credit repayment/.test(text) && text.includes("£500.00"))).toBe(true);
      expect(optionTexts.some((text) => /Late fee/.test(text) && text.includes("£20.00"))).toBe(true);
      expect(optionTexts.filter((text) => UUID.test(text))).toEqual([]);
      // Money in and by-hand lines are not offered; the line coded by the rule sits in its own group.
      expect(optionTexts.some((text) => /Card takings|Interest/.test(text))).toBe(false);
      await expect(payment.locator('optgroup[label="Already has a category"] option')).toContainText(["Island FUEL stop"]);
      await expect(payment.locator('optgroup[label="From your statements"] option').first()).toContainText("Late fee");

      await loans.getByLabel("Loan", { exact: true }).selectOption({ label: "Island Credit Ltd, still owed £10,000.00" });
      const repay = loans.locator("form").filter({ has: page.getByText("Record repayment", { exact: true }) });
      await (await stepTo(repay, payment)).selectOption(await payment.locator("option", { hasText: "Island Credit repayment" }).getAttribute("value"));
      const capital = await stepTo(repay, loans.getByLabel("Part that pays back the loan (£)"));
      const interest = loans.getByLabel("Part that is interest (£)");
      await expect(capital).toHaveValue("500.00");
      await expect(interest).toHaveValue("0.00");
      await expect(loans.getByText("This payment was £500.00. The two parts must add up to it.")).toBeVisible();
      await expect(loans.getByText("Left to split: £0.00")).toBeVisible();

      // Parts that do not add up: the error is on the interest field and nothing is sent.
      const posted: string[] = [];
      page.on("request", (request) => { if (request.method() === "POST" && request.url().includes("/bank/loans/repayments")) posted.push(request.url()); });
      await capital.fill("400");
      await expect(loans.getByText("Left to split: £100.00")).toBeVisible();
      await loans.getByRole("button", { name: "Record repayment" }).click();
      await expect(loans.getByText("The two parts must add up to £500.00.")).toBeVisible();
      await expect(interest).toBeFocused();
      expect(posted).toEqual([]);

      await capital.fill("420");
      await interest.fill("80");
      await loans.getByRole("button", { name: "Record repayment" }).click();
      await expectToast(page, "Repayment recorded.");
      await expect(loanRow).toContainText("Still owed £9,580.00");
      expect(posted).toHaveLength(1);
      await expect(payment.locator('optgroup[label="Already recorded as a repayment"] option')).toContainText(["Island Credit repayment"]);

      // Choosing a recorded repayment again shows what was stored. On the phone the loan is asked first.
      if (!(await payment.isVisible())) await loans.getByLabel("Loan", { exact: true }).selectOption({ index: 1 });
      await (await stepTo(repay, payment)).selectOption(await payment.locator('optgroup[label="Already recorded as a repayment"] option').first().getAttribute("value"));
      await stepTo(repay, capital);
      await expect(capital).toHaveValue("420.00");
      await expect(interest).toHaveValue("80.00");
      await context.close();
    });

    test("loan repayment: a payment that already has a category asks before it is changed, and Cancel sends nothing", async ({ browserWithDiagnostics: browser }) => {
      const { context, page } = await open(browser);
      const loans = await disclose(page, "loans");
      await loans.locator("details", { has: page.getByRole("heading", { name: "Record a loan repayment" }) }).locator("summary").click();
      const posted: string[] = [];
      page.on("request", (request) => { if (request.method() === "POST" && request.url().includes("/bank/loans/repayments")) posted.push(request.url()); });
      await loans.getByLabel("Loan", { exact: true }).selectOption({ index: 1 });
      const payment = loans.getByLabel("Payment on your bank statement");
      const repay = loans.locator("form").filter({ has: page.getByText("Record repayment", { exact: true }) });
      await (await stepTo(repay, payment)).selectOption(await payment.locator('optgroup[label="Already has a category"] option').first().getAttribute("value"));
      await (await stepTo(repay, loans.getByRole("button", { name: "Record repayment" }))).click();
      const dialog = page.getByRole("dialog", { name: "Record this payment as a loan repayment?" });
      await expect(dialog).toBeVisible();
      await expect(dialog).toContainText("The category is removed and the payment counts as a repayment of Island Credit Ltd.");
      await dialog.getByRole("button", { name: "Cancel" }).click();
      await expect(dialog).toBeHidden();
      expect(posted).toEqual([]);
      await context.close();
    });

    test("the repayment-lines read route answers the owner with a list and a visitor with 401", async ({ browserWithDiagnostics: browser }) => {
      const { context, page } = await open(browser);
      const url = `/api/businesses/${businessId}/bank/loans/repayment-lines`;
      const lines = await api<Array<{ description: string; amountPence: number; state: string }>>(page, url, "GET");
      expect(Array.isArray(lines)).toBe(true);
      expect(lines.find((line) => line.description === "Island Credit repayment")).toMatchObject({ amountPence: 50000, state: "repayment" });
      await context.close();
      const visitor = await browser.newContext();
      const refused = await visitor.request.get(url);
      expect(refused.status()).toBe(401);
      await visitor.close();
    });

    test("rules: the switch is a 44 px target, turning it off lists the lines the rule filled in", async ({ browserWithDiagnostics: browser }) => {
      const { context, page } = await open(browser);
      const rules = await disclose(page, "rules");
      await expect(page.locator("details#rules > summary")).toContainText("1 on, 0 off");
      const toggle = rules.getByRole("switch", { name: /Use this rule: FUEL/ });
      await expect(toggle).toBeChecked();
      const label = rules.locator("label.lh-choice");
      expect((await label.boundingBox())!.height).toBeGreaterThanOrEqual(43.5);
      await toggle.click();
      await expectToast(page, "Rule switched off.");
      await rules.getByText("Lines it filled in: 1").click();
      await expect(rules.getByText("Island FUEL stop")).toBeVisible();
      await expect(page.locator("details#rules > summary")).toContainText("0 on, 1 off");
      await toggle.click();
      await expectToast(page, "Rule switched on.");
      await context.close();
    });

    test("money you put in or took out: changing a date does not reload, Show does, a wrong range is flagged on To", async ({ browserWithDiagnostics: browser }) => {
      const { context, page } = await open(browser);
      const requests: string[] = [];
      page.on("request", (request) => { if (request.url().includes("/bank/owner-money")) requests.push(request.url()); });
      const owner = await disclose(page, "owner");
      await expect(owner.getByText("Card takings")).toBeVisible();
      await expect(owner.getByText("You put money in")).toBeVisible();
      const before = requests.length;
      await owner.getByText("Change dates").click();
      await owner.getByLabel("From", { exact: true }).fill(day("01", "01"));
      await owner.getByLabel("To", { exact: true }).fill(day("12", "31"));
      await page.waitForTimeout(800);
      expect(requests.length).toBe(before);
      await owner.getByRole("button", { name: "Show" }).click();
      await expect.poll(() => requests.length).toBe(before + 1);
      expect(requests[requests.length - 1]).toContain(`from=${day("01", "01")}`);

      await owner.getByLabel("To", { exact: true }).fill(`${year - 2}-01-01`);
      await owner.getByRole("button", { name: "Show" }).click();
      await expect(owner.getByText("Pick two dates, with the end on or after the start.")).toBeVisible();
      await expect(owner.getByLabel("To", { exact: true })).toBeFocused();
      expect(requests.length).toBe(before + 1);
      await context.close();
    });

    test("/bank#loans opens with the Loans disclosure open and the others closed", async ({ browserWithDiagnostics: browser }) => {
      const { context, page } = await open(browser, "#loans");
      await expect(page.locator("details#loans")).toHaveAttribute("open", "");
      await expect(page.locator("details#cash")).not.toHaveAttribute("open", "");
      await expect(page.locator("details#rules")).not.toHaveAttribute("open", "");
      await expect(page.locator("details#owner")).not.toHaveAttribute("open", "");
      await context.close();
    });
  });
}
