import type { Page } from "@playwright/test";

import { DESKTOP, PHONE, api, expectNoOverflow, expectTargets, firstCompile, shot } from "../capture/capture-helpers";
import { expect, test } from "../fixtures";
import { createApprovedBusiness } from "../helpers/business";
import { signIn } from "../helpers/session";
import { hydrated, runUiGates } from "../helpers/ui-gates";

const question = (page: Page, name: string) => page.getByRole("heading", { level: 1, name });
const next = (page: Page) => page.getByRole("button", { name: "Continue" }).click();

/** A business nobody has set up yet, opened by its owner. */
async function newBusiness(browser: Parameters<typeof createApprovedBusiness>[0], page: Page, name: string): Promise<string> {
  const suffix = `${name}-${Date.now()}`;
  await signIn(page, `setup-${suffix}@example.com`);
  return createApprovedBusiness(browser, page, `Setup ${suffix}`, undefined, { setUp: false });
}

test("a limited company on a phone: Home opens the setup, one question per screen, and it ends with the company's own dates", async ({ page, browserWithDiagnostics: browser }) => {
  test.setTimeout(300_000);
  await page.setViewportSize(PHONE);
  const businessId = await newBusiness(browser, page, "company");

  await page.goto(`/business/${businessId}?locale=en`);
  await expect(question(page, "How is your business registered?")).toBeVisible(firstCompile);
  await expect(page).toHaveURL(new RegExp(`/business/${businessId}/setup`));
  await expect(page.getByText("Step 1 of 5", { exact: true })).toBeVisible();
  await runUiGates(page, PHONE.width, { wholePage: true });
  await shot(page, "setup-01-legal-form-390");

  // Nothing chosen: the words are next to the options and the first one takes the focus.
  await next(page);
  await expect(page.locator("#main").getByRole("alert")).toContainText("Choose one option");
  await page.getByText("Where do I find it?").click();
  await expect(page.getByText("If it ends in Limited or Ltd", { exact: false })).toBeVisible();
  await shot(page, "setup-02-legal-form-help-390");
  await page.getByRole("radio", { name: /Limited company/ }).check();
  // An answer never moves the screen on by itself.
  await expect(question(page, "How is your business registered?")).toBeVisible();
  await next(page);

  // A company opens two more questions.
  await expect(question(page, "What does the company do?")).toBeVisible();
  await expect(page.getByText("Step 2 of 7", { exact: true })).toBeVisible();
  await page.getByRole("radio", { name: /Financial services/ }).check();
  await expect(page.getByText("The app cannot prepare your returns")).toBeVisible();
  await shot(page, "setup-03-activity-390");
  await page.getByRole("radio", { name: /A café, a trade/ }).check();
  await next(page);

  await expect(question(page, "When does the company's year end?")).toBeVisible();
  await page.getByRole("radio", { name: "Another day" }).check();
  await page.getByLabel("Month").selectOption("3");
  await expectTargets(page, "year end");
  await shot(page, "setup-04-year-end-390");
  await next(page);

  // The phone's own Back goes to the question before, with its answer.
  await expect(question(page, "Are you registered for GST?")).toBeVisible();
  await page.goBack();
  await expect(question(page, "When does the company's year end?")).toBeVisible();
  await expect(page.getByLabel("Month")).toHaveValue("3");
  await next(page);
  await page.getByText("Where do I find it?").click();
  await expect(page.getByText("your sales reach £300,000 in 12 months", { exact: false })).toBeVisible();
  await page.getByRole("radio", { name: /^Yes/ }).check();
  await next(page);

  // Two small answers from the same letter. A reload keeps the date; the number is never written to the device.
  await expect(question(page, "What does your GST letter say?")).toBeVisible();
  await next(page);
  await expect(page.locator("#main").getByRole("alert")).toContainText("Type a real date");
  await page.getByLabel("Registered from").fill("2019-04-01");
  await page.getByLabel(/^GST number/).fill("7654321");
  await expectNoOverflow(page, "GST letter");
  await shot(page, "setup-05-gst-letter-390");
  expect(await page.evaluate(() => JSON.stringify(window.localStorage))).not.toContain("7654321");
  await page.reload();
  await expect(question(page, "What does your GST letter say?")).toBeVisible(firstCompile);
  await expect(page.getByLabel("Registered from")).toHaveValue("2019-04-01");
  await page.getByLabel(/^GST number/).fill("7654321");
  await next(page);

  // Cash accounting since 2019: the server has no limit to read before 2026, and must still accept it.
  await page.getByRole("radio", { name: /When the money moves/ }).check();
  await shot(page, "setup-06-gst-scheme-390");
  await next(page);
  await page.getByRole("radio", { name: /Every three months/ }).check();
  await next(page);
  await page.getByRole("radio", { name: "No, nobody" }).check();
  await next(page);

  await expect(question(page, "Is any of this true for your business?")).toBeVisible();
  // With nothing ticked the one way on is to say so.
  await expect(page.getByRole("button", { name: "Continue" })).toHaveCount(0);
  await expectTargets(page, "special cases");
  await shot(page, "setup-07-special-390");
  await page.getByRole("button", { name: "None of these" }).click();

  await expect(question(page, "What are your official numbers?")).toBeVisible();
  await page.getByLabel(/^Tax number/).fill("1234567890");
  await shot(page, "setup-08-numbers-390");
  await next(page);

  // Check: change one answer and come straight back.
  await expect(question(page, "Check your answers")).toBeFocused();
  await expect(page.locator('[data-check-row="yearEnd"]')).toContainText("31 March");
  await runUiGates(page, PHONE.width);
  await shot(page, "setup-09-check-390");
  await page.locator('[data-check-row="gstFrequency"]').getByRole("button").click();
  await page.getByRole("radio", { name: /Every month/ }).check();
  await next(page);
  await expect(page.locator('[data-check-row="gstFrequency"]')).toContainText("Every month");
  await page.getByRole("button", { name: "Save and see my dates" }).click();

  // At most three of the company's dates, none of a sole trader's; the rest are in Dates.
  await expect(question(page, "Your answers are saved")).toBeFocused(firstCompile);
  // Registered since 2019: there are returns from before it joined to ask about, so it does not say that all is set.
  await expect(page.getByTestId("tax-date-before").first()).toBeVisible();
  const SOLE = ["class2_contribution", "personal_return", "personal_tax_payment"];
  const dates = page.getByTestId("setup-done").getByTestId("tax-date");
  expect(await dates.count()).toBeGreaterThan(0);
  expect(await dates.count()).toBeLessThanOrEqual(3);
  for (const kind of SOLE) await expect(page.locator(`a[href*="${kind}"]`), kind).toHaveCount(0);
  await runUiGates(page, PHONE.width);
  await shot(page, "setup-10-done-390");

  const profile = await api<{ profile: { code: string }; identifiers: Record<string, string | null> }>(page, `/api/businesses/${businessId}/profile`);
  expect(profile.profile.code).toBe("C2");
  expect(profile.identifiers.gstNumber).toBeTruthy();
  expect(profile.identifiers.gstNumber).not.toBe("7654321");

  // Home opens as usual from now on, with the dates; the setup does not ask again.
  await page.getByRole("link", { name: "Go to my business" }).click();
  await expect(page.getByTestId("next-obligations").getByRole("listitem").first()).toBeVisible(firstCompile);
  await expect(page.getByTestId("setup-card")).toHaveCount(0);
  await page.goto(`/business/${businessId}/setup?locale=en`);
  await expect(page).toHaveURL(new RegExp(`/business/${businessId}/calendar`), firstCompile);
  // Every date of a company is here, each with what it needs.
  const later = page.locator("#calendar-later > details > summary");
  await expect(later).toBeVisible(firstCompile);
  await (await hydrated(later)).click();
  const groups = page.locator('#calendar-later li:not([id]) > .lh-row-head > button[aria-expanded="false"]');
  while (await groups.count() > 0) await groups.first().click();
  for (const kind of ["gst_return", "manpower_return", "annual_confirmation", "accounts_approval", "corporate_return"]) expect(await page.locator(`li[id^="date-${kind}:"]`).count(), kind).toBeGreaterThan(0);
  for (const kind of SOLE) await expect(page.locator(`li[id^="date-${kind}:"]`), kind).toHaveCount(0);
  const corporate = page.locator('li[id^="date-corporate_return:"]').first();
  await corporate.locator(".lh-row-title").first().click();
  await corporate.getByText("What do I need?").click();
  await expect(corporate).toContainText("The signed accounts, as a PDF");
  await runUiGates(page, PHONE.width);
  await shot(page, "setup-11-calendar-390");
});

test("a sole trader in Spanish on a computer: finish later leaves a card on Home, and coming back resumes", async ({ page, browserWithDiagnostics: browser }) => {
  test.setTimeout(300_000);
  await page.setViewportSize(DESKTOP);
  const businessId = await newBusiness(browser, page, "sole");

  await page.goto(`/business/${businessId}?locale=es`);
  await expect(question(page, "¿Cómo está registrado tu negocio?")).toBeVisible(firstCompile);
  await page.getByRole("radio", { name: /Trabajo por mi cuenta/ }).check();
  await page.getByRole("button", { name: "Continuar" }).click();
  await expect(question(page, "¿Estás registrado en GST?")).toBeVisible();
  await runUiGates(page, DESKTOP.width, { locale: "es", wholePage: true });
  await shot(page, "setup-20-gst-1280-es");
  await page.getByRole("button", { name: "Seguir luego" }).click();

  // Home opens, asks once, and guesses no date.
  await expect(page.getByTestId("setup-card")).toBeVisible(firstCompile);
  await expect(page.getByTestId("next-obligations")).toContainText("Aquí verás tus fechas");
  await expect(page.getByTestId("attention")).toHaveCount(0);
  await expect(page.getByTestId("set-aside")).toHaveCount(0);
  await shot(page, "setup-21-home-later-1280-es");
  await page.goto(`/business/${businessId}/calendar?locale=es`);
  await expect(page.getByText("Puede que estas no sean tus fechas")).toBeVisible(firstCompile);

  await page.getByRole("link", { name: "Configura tu negocio" }).click();
  await expect(question(page, "¿Estás registrado en GST?")).toBeVisible(firstCompile);
  await page.getByRole("radio", { name: "No", exact: true }).check();
  await page.getByRole("button", { name: "Continuar" }).click();
  await page.getByRole("radio", { name: "No, a nadie" }).check();
  await page.getByRole("button", { name: "Continuar" }).click();
  await page.getByRole("button", { name: "Nada de esto" }).click();
  await expect(page.getByLabel(/^Referencia del negocio/)).toBeVisible();
  await page.getByRole("button", { name: "No los tengo a mano" }).click();
  await shot(page, "setup-22-check-1280-es");

  // Changing an answer can open new questions. Back from one of them returns to the answer, not to a page that cannot open yet.
  await page.locator('[data-check-row="gst"]').getByRole("button").click();
  await page.getByRole("radio", { name: /^Sí/ }).check();
  await page.getByRole("button", { name: "Continuar" }).click();
  await expect(question(page, "¿Qué dice tu carta de GST?")).toBeVisible();
  await page.getByRole("button", { name: "Atrás" }).click();
  await expect(question(page, "¿Estás registrado en GST?")).toBeVisible();
  await page.getByRole("radio", { name: "No", exact: true }).check();
  await page.getByRole("button", { name: "Continuar" }).click();
  await expect(page.getByRole("radio", { name: "No, a nadie" })).toBeChecked();
  await page.getByRole("button", { name: "Continuar" }).click();
  // The list of special cases was another one with GST, so it is asked again.
  await page.getByRole("button", { name: "Nada de esto" }).click();
  await page.getByRole("button", { name: "No los tengo a mano" }).click();
  await page.getByRole("button", { name: "Guardar y ver mis fechas" }).click();
  await expect(page.getByTestId("setup-done")).toBeVisible(firstCompile);
  // "Listo" is only for a business with nothing left to say about the past.
  await expect(question(page, await page.getByTestId("tax-date-before").count() > 0 ? "Tus respuestas están guardadas" : "Listo")).toBeVisible();
  await expect(page.getByTestId("tax-date").filter({ has: page.locator('a[href*="class2_contribution"]') })).toHaveCount(1);
  await expect(page.locator('a[href*="corporate_return"]')).toHaveCount(0);
  await runUiGates(page, DESKTOP.width, { locale: "es" });
  await shot(page, "setup-23-done-1280-es");
});
