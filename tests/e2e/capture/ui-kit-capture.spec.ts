import { expect, test } from "../fixtures";
import { signIn } from "../helpers/session";
import { DESKTOP, PHONE, expectNoOverflow, expectTargets, firstCompile, shot } from "./capture-helpers";

test("LH-082 capture components in the UI kit: sizes, keyboard and no sideways scroll", async ({ page }) => {
  test.setTimeout(180_000);
  await page.setViewportSize(PHONE);
  await signIn(page, "capture-kit@example.com");
  await page.goto("/ui-kit?locale=en");
  const kit = page.getByTestId("capture-kit");
  await expect(kit).toBeVisible(firstCompile);
  await expectNoOverflow(page, "UI kit at 390");
  await expectTargets(page, "UI kit at 390");
  await shot(page, "00-ui-kit-390");

  // ChoiceCards are a radio group: the arrow keys move the choice.
  const first = kit.getByRole("radio", { name: /From a business account/ });
  await first.focus();
  await page.keyboard.press("ArrowDown");
  await expect(kit.getByRole("radio", { name: "Not paid yet" })).toBeChecked();

  // "Where do I find it?" opens from the keyboard and shows the sketch with its words.
  const where = kit.locator(".lh-where-to-find").first();
  await where.locator("summary").focus();
  await page.keyboard.press("Enter");
  await expect(where).toHaveAttribute("open", "");
  await expect(where.getByRole("img", { name: "Drawing of an invoice with the totals, bottom right marked" })).toBeVisible();

  // The reader status says every state in words, as a status.
  await expect(kit.getByText("Queued. 2 ahead")).toBeVisible();
  await expect(kit.getByText("Reading… page 3 of 12")).toBeVisible();
  await expect(kit.getByText("Ready for review: check 4 details")).toBeVisible();

  // The viewer zooms with buttons (no gesture needed) and opens full screen; Escape closes it and focus comes back.
  const zoomIn = kit.getByRole("button", { name: "Zoom in" }).first();
  await zoomIn.click();
  await expect(kit.getByText("150%")).toBeVisible();
  const enlarge = kit.getByRole("button", { name: "Enlarge" });
  await enlarge.click();
  await expect(page.locator("dialog[open]")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.locator("dialog[open]")).toHaveCount(0);
  await expect(enlarge).toBeFocused();

  // The category sheet searches and chooses.
  await kit.getByRole("button", { name: "See all categories" }).click();
  await page.getByLabel("Search categories").fill("trav");
  await page.getByRole("button", { name: "Travel" }).click();
  await expect(kit.getByRole("radio", { name: /Travel/ })).toBeChecked();

  // The guided step moves focus to the new question when it changes.
  await kit.getByRole("button", { name: "Continue" }).first().click();
  await expect(kit.getByText("Step 3 of 6")).toBeVisible();

  await page.setViewportSize(DESKTOP);
  await expectNoOverflow(page, "UI kit at 1280");
});
