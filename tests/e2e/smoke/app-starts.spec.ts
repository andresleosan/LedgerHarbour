import { expect, test } from "../fixtures";

test("root page starts in English with a locale switcher", async ({ request }) => {
  const response = await request.get("/");
  const html = await response.text();

  expect(response.ok()).toBe(true);
  expect(html).toContain("LedgerHarbour");
  expect(html).toContain("Know what you owe, and when.");
  expect(html).toContain("Sign in");
  expect(html).toContain("Create your account");
  expect(html).toContain("LedgerHarbour reads it, asks you when something is not clear");
  expect(html).toContain('href="/?locale=es"');
});

test("root page renders Spanish when requested", async ({ request }) => {
  const response = await request.get("/?locale=es");
  const html = await response.text();

  expect(response.ok()).toBe(true);
  expect(html).toContain("Ten claro qué debes y cuándo.");
  expect(html).toContain("Iniciar sesión");
  expect(html).toContain('href="/?locale=en"');
  expect(html).toContain('href="/login?locale=es"');
});
