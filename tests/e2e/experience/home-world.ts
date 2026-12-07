import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";

import type { Browser, Page } from "@playwright/test";

import type { DiagnosticBrowser } from "../fixtures";
import { seed, type Actor, type Ids } from "../helpers/design-seed";
import { signIn } from "../helpers/session";

/** The populated business, a fresh approved one and a pending one, seeded once per spec file. */
export interface HomeWorld { ids: Ids; states: Record<Actor, string> }

/** A loaded machine can take minutes to compile a route for the first time; the seed gives each page 180 s, so compile them first. */
async function warmUp(browser: Browser, suffix: string): Promise<void> {
  const context = await browser.newContext();
  const page = await context.newPage();
  await signIn(page, `warm-${suffix}@example.com`);
  for (const path of ["movements", "upload", "invoices", "filings", "payroll", "inbox", "monthly", "activity", "explain/gst.box.6", "calendar", "profile", "sales", "gst", "year-end"]) {
    await page.goto(`/business/warm/${path}?locale=en`, { timeout: 900_000 }).catch(() => undefined);
  }
  await page.goto("/business/warm?locale=en", { timeout: 900_000 }).catch(() => undefined);
  await page.goto("/onboarding/create-business", { timeout: 900_000 }).catch(() => undefined);
  await context.close();
}

/**
 * The dev server keeps its data in memory for as long as it lives, and Playwright restarts the worker after a failed
 * test, so the seed is written to a file and reused until the run script deletes it with the server.
 */
export async function seedHome(browser: Browser, suffix: string): Promise<HomeWorld> {
  const cache = `/tmp/lh-b/world-${suffix.replace(/\d+$/, "").replace(/[^a-z]/gi, "")}.json`;
  if (existsSync(cache)) return JSON.parse(readFileSync(cache, "utf8")) as HomeWorld;
  const world = await seedFresh(browser, suffix);
  mkdirSync("/tmp/lh-b", { recursive: true });
  writeFileSync(cache, JSON.stringify(world));
  return world;
}

async function seedFresh(browser: Browser, suffix: string): Promise<HomeWorld> {
  await warmUp(browser, suffix);
  const states = { anon: "", owner: "", fresh: "", invitee: "", admin: "" } as Record<Actor, string>;
  const ids = await seed(browser, states, suffix);
  return { ids, states };
}

export const VIEWPORT = {
  "390": { width: 390, height: 844, mobile: true, userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/126.0.6478.153 Mobile/15E148 Safari/604.1" },
  "412": { width: 412, height: 915, mobile: true, userAgent: "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36" },
  "1280": { width: 1280, height: 800, mobile: false, userAgent: undefined as string | undefined },
} as const;

export async function openOwner(browser: DiagnosticBrowser, world: HomeWorld, width: keyof typeof VIEWPORT): Promise<{ page: Page; close: () => Promise<void> }> {
  const viewport = VIEWPORT[width];
  const context = await browser.newContext({
    storageState: JSON.parse(world.states.owner),
    viewport: { width: viewport.width, height: viewport.height },
    userAgent: viewport.userAgent, isMobile: viewport.mobile, hasTouch: viewport.mobile, deviceScaleFactor: 1,
  });
  await context.addInitScript(() => {
    document.addEventListener("DOMContentLoaded", () => {
      const style = document.createElement("style");
      style.textContent = "nextjs-portal { display: none !important; }";
      document.head.appendChild(style);
    });
  });
  const page = await context.newPage();
  page.on("console", (message) => { if (message.type() === "error") console.log(`[console.error] ${page.url()} ${message.text().slice(0, 3000)}`); });
  return { page, close: () => context.close() };
}

/** Opens every disclosure inside the main area, so a gate measures what a person could reach. */
export async function openAllDisclosures(page: Page): Promise<void> {
  await page.evaluate(() => document.querySelectorAll("#main details").forEach((details) => { (details as HTMLDetailsElement).open = true; }));
}

export const homePages = (id: string) => [
  { name: "dashboard", path: `/business/${id}` },
  { name: "inbox", path: `/business/${id}/inbox` },
  { name: "monthly", path: `/business/${id}/monthly` },
  { name: "activity", path: `/business/${id}/activity` },
  { name: "explain", path: `/business/${id}/explain/gst.box.6` },
  { name: "calendar", path: `/business/${id}/calendar` },
  { name: "profile", path: `/business/${id}/profile` },
] as const;
