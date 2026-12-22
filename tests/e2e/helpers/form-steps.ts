import type { Locator } from "@playwright/test";

/** On a phone a long form shows one step at a time: continues until the control is there. On a wide screen, or while it loads, there is no "Continue" to tap. */
export async function stepTo(form: Locator, control: Locator): Promise<Locator> {
  const next = form.getByRole("button", { name: /^(Continue|Continuar)$/ });
  while (!(await control.isVisible()) && await next.isVisible()) await next.click();
  return control;
}
