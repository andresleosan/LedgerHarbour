import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

import type { Browser, Page } from "@playwright/test";

import { buildSyntheticTemplate, SYNTHETIC_SHEETS } from "../../fixtures/workbook/synthetic-template";
import { expect } from "../fixtures";
import { browserApiRequest } from "../helpers/browser-api";

export const PHONE = { width: 390, height: 844 };
export const DESKTOP = { width: 1280, height: 800 };
export const firstCompile = { timeout: 90_000 };
const XLSX_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

/** Screenshots of every screen at 390 px, kept outside the repository (LH-082 evidence). */
export const SHOTS_DIR = join(process.env.TEMP ?? process.env.TMPDIR ?? tmpdir(), "lh-capture-shots");

export async function shot(page: Page, name: string): Promise<string> {
  mkdirSync(SHOTS_DIR, { recursive: true });
  const path = join(SHOTS_DIR, `${name}.png`);
  await page.screenshot({ path, fullPage: true, animations: "disabled" });
  return path;
}

export async function api<T>(page: Page, url: string, method = "GET", body?: unknown): Promise<T> {
  const result = await browserApiRequest(page, url, body === undefined ? { method } : { method, data: body });
  expect(result.status, `${method} ${url}: ${result.body}`).toBeLessThan(300);
  return JSON.parse(result.body) as T;
}

/** The chart of accounts (synthetic template), an open year that holds the fake reader's date, a bank and a cash box. */
export async function setUpBooks(page: Page, businessId: string): Promise<{ bankId: string; cashId: string }> {
  await page.goto(`/business/${businessId}/invoices?locale=en`);
  const template = await browserApiRequest(page, `/api/businesses/${businessId}/template`, {
    method: "POST",
    multipart: { file: { name: "accounts.xlsx", mimeType: XLSX_TYPE, buffer: await buildSyntheticTemplate() } },
  });
  expect(template.status, template.body).toBeLessThan(300);
  await api(page, `/api/businesses/${businessId}/financial-years`, "POST", { startDate: "2026-04-06", endDate: "2027-04-05" });
  const bank = await api<{ id: string }>(page, `/api/businesses/${businessId}/money-accounts`, "POST", { name: "Main bank", kind: "bank", sheetName: SYNTHETIC_SHEETS.main });
  const cash = await api<{ id: string }>(page, `/api/businesses/${businessId}/money-accounts`, "POST", { name: "Cash float", kind: "cash", sheetName: SYNTHETIC_SHEETS.cash });
  return { bankId: bank.id, cashId: cash.id };
}

/** A photo of an invented till receipt, drawn in the browser: nothing from any real shop. */
export async function receiptPhoto(browser: Browser): Promise<Buffer> {
  const context = await browser.newContext({ viewport: { width: 360, height: 640 } });
  const page = await context.newPage();
  await page.setContent(`<!doctype html><body style="margin:0;background:#d9d4c7;display:grid;place-items:center;height:640px;font-family:monospace">
    <div style="width:280px;background:#fff;padding:24px 20px;box-shadow:0 2px 8px #0003;line-height:1.6">
      <div style="text-align:center;font-weight:bold;font-size:18px">EXAMPLE CAFE</div>
      <div style="text-align:center;font-size:12px">1 Sample Street</div><hr>
      <div style="display:flex;justify-content:space-between"><span>Flat white</span><span>3.20</span></div>
      <div style="display:flex;justify-content:space-between"><span>Croissant</span><span>2.60</span></div>
      <div style="display:flex;justify-content:space-between"><span>Sandwich</span><span>2.60</span></div><hr>
      <div style="display:flex;justify-content:space-between;font-weight:bold;font-size:18px"><span>TOTAL</span><span>8.40</span></div>
      <div style="font-size:12px;margin-top:12px">01/08/2026 10:42 · VISA **** 0000</div>
    </div></body>`);
  const buffer = await page.screenshot({ type: "jpeg", quality: 80 });
  await context.close();
  return buffer;
}

/** No sideways scrolling: the page is never wider than the window. */
export async function expectNoOverflow(page: Page, where: string) {
  const sizes = await page.evaluate(() => ({ scroll: document.documentElement.scrollWidth, client: document.documentElement.clientWidth }));
  expect(sizes.scroll, `no horizontal overflow on ${where}`).toBeLessThanOrEqual(sizes.client);
}

/**
 * Every visible control in the main area is at least 44 × 44 px (choice cards at least 52 px high). Text links inside a
 * sentence are left out, as WCAG 2.5.8 allows.
 */
export async function expectTargets(page: Page, where: string) {
  const small = await page.evaluate(() => {
    const main = document.querySelector("#main") ?? document.body;
    const found: string[] = [];
    for (const element of main.querySelectorAll<HTMLElement>("button, a, summary, .lh-choice-card, label.lh-choice, label.lh-segment, input:not([type=hidden]):not([type=radio]):not([type=checkbox]), select")) {
      if (element.closest(".sr-only, [hidden], dialog:not([open])")) continue;
      const box = element.getBoundingClientRect();
      if (box.width === 0 || box.height === 0) continue;
      const style = getComputedStyle(element);
      if (style.visibility === "hidden" || style.display === "none") continue;
      if (element.tagName === "A" && !element.className.includes("lh-") && element.closest("p, li") && !element.closest("nav")) continue;
      const minHeight = element.classList.contains("lh-choice-card") ? 52 : 44;
      if (box.height < minHeight - 0.5 || box.width < 44 - 0.5) found.push(`${element.tagName.toLowerCase()} "${(element.textContent ?? element.getAttribute("aria-label") ?? "").trim().slice(0, 40)}" ${Math.round(box.width)}×${Math.round(box.height)}`);
    }
    return found;
  });
  expect(small, `targets under 44 px on ${where}`).toEqual([]);
}

/** Pretends the reader on the owner's computer is set up but switched off (the test server has none). */
export async function readerSwitchedOff(page: Page) {
  await page.route("**/api/businesses/*/reader-status", (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ enabled: true, online: false }) }));
}
