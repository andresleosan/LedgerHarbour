import type { Locator, Page } from "@playwright/test";

/** The line of one paper in the upload list, or in the lists of papers still being read. Its file's name is always in it. */
export const paperRow = (page: Page, name: string): Locator => page.getByTestId("paper-row").filter({ hasText: name });

/** The document behind a paper of the list: its "See the paper" is in the row's own menu. */
export async function paperHref(row: Locator): Promise<string> {
  await row.getByRole("button", { name: /^(More options for|Más opciones de)/ }).click();
  const href = await row.getByRole("link", { name: /^(See the paper|Ver el papel)$/ }).getAttribute("href");
  await row.page().keyboard.press("Escape");
  return href!;
}
