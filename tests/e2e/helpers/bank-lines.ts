import { expect, type Locator } from "@playwright/test";

/** Opens a bank line waiting to be sorted. After one is answered by hand the app opens the next by itself: that one is left open. */
export async function openLine(row: Locator): Promise<void> {
  const panel = row.getByRole("group", { name: /^(Say what it is|Decir qué es)/ });
  await expect(row).toBeVisible({ timeout: 90_000 });
  await expect(async () => {
    if (!(await panel.isVisible())) await row.getByRole("button", { name: /^(Choose|Elegir|Something else|Otra cosa)/ }).click({ timeout: 2_000 });
    await expect(panel).toBeVisible({ timeout: 1_000 });
  }).toPass({ timeout: 30_000 });
}
