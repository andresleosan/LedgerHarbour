import type { Page } from "@playwright/test";

import { expect, test } from "../fixtures";
import { runUiGates } from "../helpers/ui-gates";
import { homePages, openAllDisclosures, openOwner, seedHome, VIEWPORT, type HomeWorld } from "./home-world";

let world: HomeWorld;
test.beforeAll(async ({ browser }) => {
  test.setTimeout(1_800_000);
  world = await seedHome(browser, `hg${Date.now().toString(36).slice(-5)}`);
});

const PERIOD_KEY = /\b\d{4}-(Q[1-4]|\d{2})\b(?!-)/;
const RULE_KEY = /\b(gst|tax|employer|contributions)\.[a-z_0-9]+\b/;
const RATIO = /\b\d+\/\d+\b/;
const ERROR_CODE = /\b[A-Z]{3,}(_[A-Z]+)+\b/;

async function settle(page: Page) {
  await expect(page.locator("#main h1")).toHaveCount(1, { timeout: 120_000 });
  await expect(page.locator("#main .lh-loading")).toHaveCount(0, { timeout: 60_000 });
  const more = page.getByRole("button", { name: /Show \d+ more question|Mostrar \d+ pregunta/ });
  if (await more.count()) await more.first().click();
  await openAllDisclosures(page);
}

const RUNS: Array<{ width: keyof typeof VIEWPORT; locale: "en" | "es" }> = [
  { width: "390", locale: "en" }, { width: "1280", locale: "en" }, { width: "390", locale: "es" }, { width: "412", locale: "en" },
];

for (const run of RUNS) {
  for (const which of ["populated", "fresh"] as const) {
    test(`home pages pass the UI gates: ${which} business, ${run.width} px, ${run.locale}`, async ({ browserWithDiagnostics: browser }) => {
      test.setTimeout(900_000);
      const { page, close } = await openOwner(browser, world, run.width);
      const id = which === "populated" ? world.ids.A : world.ids.empty;
      const failures: string[] = [];
      for (const entry of homePages(id)) {
        try {
        await page.goto(`${entry.path}?locale=${run.locale}`, { timeout: 180_000 });
        await settle(page);
        const report = await runUiGates(page, VIEWPORT[run.width].width, { locale: run.locale, wholePage: true });
        const text = await page.locator("#main").innerText();
        const label = `${entry.name} ${which} ${run.width} ${run.locale}`;
        expect(text, `error codes on ${label}`).not.toMatch(ERROR_CODE);
        if (entry.name === "calendar" || entry.name === "dashboard") expect(text, `period keys on ${label}`).not.toMatch(PERIOD_KEY);
        if (entry.name === "explain") { expect(text, `rule keys on ${label}`).not.toMatch(RULE_KEY); expect(text, `ratios on ${label}`).not.toMatch(RATIO); }
        expect(report.smallText).toEqual([]);
        } catch (error) { failures.push(`${entry.name}: ${String((error as Error).message).split("\n").slice(0, 30).join("\n")}`); }
      }
      await close();
      expect(failures, failures.join("\n---\n")).toEqual([]);
    });
  }
}
