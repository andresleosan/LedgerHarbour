import { expect, test } from "../fixtures";

test("root page starts in English with a locale switcher", async ({ request }) => {
  const response = await request.get("/");
  const html = await response.text();

  expect(response.ok()).toBe(true);
  expect(html).toContain("LedgerHarbour");
  expect(html).toContain("Less inbox. More control.");
  expect(html).toContain("Sign in");
  expect(html).toContain("Create account");
  expect(html).toContain("OCR");
  expect(html).toContain('href="/?locale=es"');
});

test("root page renders Spanish when requested", async ({ request }) => {
  const response = await request.get("/?locale=es");
  const html = await response.text();

  expect(response.ok()).toBe(true);
  expect(html).toContain("Menos bandeja de entrada. Más control.");
  expect(html).toContain("Iniciar sesión");
  expect(html).toContain('href="/?locale=en"');
  expect(html).toContain('href="/login?locale=es"');
});
