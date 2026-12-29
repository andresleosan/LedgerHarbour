import { expect, test } from "../fixtures";

test.use({ viewport: { width: 390, height: 844 } });

test("keeps the Spanish platform panel usable on mobile", async ({ page }) => {
  await page.goto("/login");
  await page.getByRole("link", { name: "Español" }).click();
  await page.getByLabel("Correo", { exact: true }).fill("platform-admin-mobile@example.com");
  await page.getByRole("button", { name: "Entrar", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("Sesión iniciada");
  await page.goto("/admin?locale=es");

  await expect(page.getByRole("heading", { level: 1, name: "Administración de plataforma" })).toBeVisible();
  await page.getByRole("link", { name: "Negocios", exact: true }).focus();
  await expect.poll(() => page.evaluate(() => getComputedStyle(document.activeElement!).outlineStyle)).not.toBe("none");
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

  for (const [path, heading] of [["/admin/businesses", "Negocios"], ["/admin/projects", "Proyectos"], ["/admin/administrators", "Administradores"]] as const) {
    await page.goto(`${path}?locale=es`);
    await expect(page.getByRole("heading", { level: 1, name: heading, exact: true })).toBeVisible();
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), { message: `${path} fits the screen` }).toBe(true);
  }
});
