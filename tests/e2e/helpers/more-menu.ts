import type { Locator } from "@playwright/test";

/** The rare actions of a line: opens its «⋯» and gives the sheet they are in. */
export async function openMore(row: Locator): Promise<Locator> {
  await row.getByRole("button", { name: /^(More actions for|Más acciones)/ }).click();
  return row.page().getByRole("dialog");
}

/** One of them, tapped. */
export async function moreAction(row: Locator, name: string | RegExp): Promise<void> {
  await (await openMore(row)).getByRole("button", { name }).click();
}
