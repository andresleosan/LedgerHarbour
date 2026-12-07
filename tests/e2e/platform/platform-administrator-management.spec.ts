import { expect, test } from "../fixtures";
import { browserApiRequest } from "../helpers/browser-api";
import { signIn } from "../helpers/session";
import { expectToast } from "../helpers/ui-gates";


test("adds, claims, and removes a platform administrator", async ({ browserWithDiagnostics: browser }) => {
  const admin = await browser.newPage();
  const addedAdmin = await browser.newPage();
  const email = `task-final-added-${Date.now()}@example.com`;

  try {
    await signIn(admin, "platform-admin@example.com");
    await admin.goto("/admin/administrators");
    const addForm = admin.locator("form").filter({ has: admin.getByRole("button", { name: "Add platform administrator" }) });
    // Empty fields are refused next to the field and nothing is sent.
    await addForm.getByRole("button", { name: "Add platform administrator" }).click();
    await expect(addForm.getByText("Enter an email address.")).toBeVisible();
    await addForm.getByLabel("Email").fill(email);
    await addForm.getByRole("button", { name: "Add platform administrator" }).click();
    await expect(addForm.getByText("Write a reason.")).toBeVisible();
    await addForm.getByLabel("Reason").fill("Final operator onboarding");
    await addForm.getByRole("button", { name: "Add platform administrator" }).click();
    await expectToast(admin, "Action saved.");
    await expect(addForm.getByLabel("Email")).toHaveValue("");
    const record = admin.getByRole("row").filter({ hasText: email });
    await expect(record).toContainText("Active");
    await expect(record).toContainText("Has not signed in yet");

    await signIn(addedAdmin, email);
    const claimedBusinesses = await addedAdmin.evaluate(async () => {
      const response = await fetch("/api/platform/businesses");
      return { status: response.status, body: await response.json() };
    });
    expect(claimedBusinesses.status).toBe(200);

    await record.getByRole("button", { name: new RegExp(`Remove ${email}`) }).click();
    const dialog = admin.getByRole("dialog");
    await dialog.getByLabel("Reason").fill("Final operator offboarding");
    await dialog.getByRole("button", { name: "Remove", exact: true }).click();
    await expect(record).toContainText("Inactive");

    const deniedAfterRemoval = await browserApiRequest(addedAdmin, "/api/platform/businesses");
    expect(deniedAfterRemoval.status).toBe(403);

    await expect(record.getByRole("button", { name: new RegExp(`Remove ${email}`) })).toHaveCount(0);
  } finally {
    await admin.close();
    await addedAdmin.close();
  }
});
