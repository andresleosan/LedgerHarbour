import type { Page } from "@playwright/test";

import { buildSyntheticTemplate } from "../../fixtures/workbook/synthetic-template";
import { expect } from "../fixtures";
import { browserApiRequest } from "../helpers/browser-api";
import { createApprovedBusiness } from "../helpers/business";
import type { DiagnosticBrowser } from "../fixtures";

export const PHONE = { width: 390, height: 844 };
export const DESKTOP = { width: 1280, height: 800 };
export const VIEWPORTS = [{ name: "phone 390 px", ...PHONE }, { name: "desktop 1280 px", ...DESKTOP }] as const;

export const XLSX_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
/** The dev server compiles each route on first use. */
export const firstCompile = { timeout: 90_000 };
export const BANNED = /debit|credit|journal|nominal/i;

export async function signIn(page: Page, email: string) {
  await page.goto("/login");
  await page.getByLabel("Work email").fill(email);
  await page.getByRole("button", { name: "Continue with email" }).click();
  await expect(page.getByRole("status")).toContainText("Signed in as");
}

export async function api<T>(page: Page, url: string, method: string, data?: unknown): Promise<T> {
  const response = await browserApiRequest(page, url, { method, data });
  expect(response.status, response.body).toBeLessThan(300);
  return JSON.parse(response.body) as T;
}

export async function expectNoHorizontalOverflow(page: Page, label: string) {
  const fits = await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);
  expect(fits, `no horizontal overflow at ${label}`).toBe(true);
}

/** Touch targets: every button and link in the main area is at least 44 px high on the phone. */
export async function expectTouchTargets(page: Page) {
  const small = await page.getByRole("main").locator("button, a[class*='button'], [role='button']").evaluateAll((nodes) =>
    nodes.filter((node) => { const box = node.getBoundingClientRect(); return box.width > 0 && box.height > 0 && box.height < 44; }).map((node) => node.textContent?.trim()));
  expect(small, "buttons under 44 px high").toEqual([]);
}

/** A business with a template, an open year, a bank account and one coded payment, through the API. */
export async function createBooks(browser: DiagnosticBrowser, page: Page, name: string) {
  const businessId = await createApprovedBusiness(browser, page, name);
  const base = `/api/businesses/${businessId}`;
  const year = new Date().getFullYear();
  await page.goto(`/business/${businessId}/movements?locale=en`);
  const template = await browserApiRequest(page, `${base}/template`, { method: "POST", multipart: { file: { name: "accounts.xlsx", mimeType: XLSX_TYPE, buffer: await buildSyntheticTemplate() } } });
  expect(template.status, template.body).toBe(200);
  const openYear = await api<{ id: string }>(page, `${base}/financial-years`, "POST", { startDate: `${year}-01-01`, endDate: `${year}-12-31` });
  const bank = await api<{ id: string }>(page, `${base}/money-accounts`, "POST", { name: "Barclays", kind: "bank", sheetName: "Current Account" });
  const headings = await api<Array<{ id: string; displayName: string }>>(page, `${base}/headings`, "GET");
  const premises = headings.find((heading) => heading.displayName === "Premises")!;
  await api(page, `${base}/movements`, "POST", { accountId: bank.id, date: `${year}-03-10`, narrative: "Rent March", headingId: premises.id, amount: "-45.00" });
  return { businessId, base, year, yearId: openYear.id, bankId: bank.id, premisesId: premises.id };
}
