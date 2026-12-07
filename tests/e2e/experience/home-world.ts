import type { Browser, Page } from "@playwright/test";

import type { DiagnosticBrowser } from "../fixtures";
import { seed, type Actor, type Ids } from "../helpers/design-seed";

/** The populated business, a fresh approved one and a pending one, seeded once per spec file. */
export interface HomeWorld { ids: Ids; states: Record<Actor, string> }

export async function seedHome(browser: Browser, suffix: string): Promise<HomeWorld> {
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
  return { page: await context.newPage(), close: () => context.close() };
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
