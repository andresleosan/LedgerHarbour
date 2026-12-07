import { expect, test } from "../fixtures";
import { signIn } from "../helpers/session";
import { seedAdminData } from "./admin-seed";

test.use({ viewport: { width: 390, height: 844 } });

test("tmp overflow", async ({ browserWithDiagnostics: browser }) => {
  await seedAdminData(browser, `tmp${Date.now().toString(36).slice(-4)}`);
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  await signIn(page, "platform-admin@example.com");
  for (const path of ["/admin/administrators?locale=es", "/admin/administrators?locale=en"]) {
    await page.goto(path);
    await expect(page.locator("main h1")).toBeVisible();
    const report = await page.evaluate(() => {
      const out: string[] = [];
      out.push(`doc ${document.documentElement.scrollWidth} inner ${window.innerWidth}`);
      for (const el of document.querySelectorAll("*")) {
        const r = el.getBoundingClientRect();
        if (r.right > 391 && r.width > 0) out.push(`${el.tagName}.${(el as HTMLElement).className} right=${Math.round(r.right)} w=${Math.round(r.width)} text=${(el.textContent ?? "").slice(0, 40)}`);
      }
      return out.slice(0, 25);
    });
    console.log(path, "\n" + report.join("\n"));
  }
});
