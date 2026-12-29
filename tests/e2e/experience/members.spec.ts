import { expect, test } from "../fixtures";
import { createApprovedBusiness } from "../helpers/business";
import { browserApiRequest } from "../helpers/browser-api";
import { VIEWPORTS, expectNoHorizontalOverflow, firstCompile, signIn } from "./helpers";

test.describe.configure({ mode: "serial" });

for (const viewport of VIEWPORTS) {
  test(`members: the owner invites an accountant, who accepts and can read but not approve, and the activity shows it, at ${viewport.name}`, async ({ browserWithDiagnostics: browser }) => {
    const stamp = `${viewport.width}-${Date.now()}`;
    const ownerContext = await browser.newContext({ viewport: { width: viewport.width, height: viewport.height } });
    const owner = await ownerContext.newPage();
    await signIn(owner, `members-owner-${stamp}@example.com`);
    const businessId = await createApprovedBusiness(browser, owner, `Members Books ${viewport.width}`);

    await owner.goto(`/business/${businessId}/settings/members?locale=en`);
    await expect(owner.getByRole("heading", { name: "Invite someone" })).toBeVisible(firstCompile);
    const email = `members-accountant-${stamp}@example.com`;
    await owner.getByLabel("Their email address").fill(email);
    await owner.getByLabel("They are").selectOption("accountant");
    await owner.getByRole("button", { name: "Send the invitation" }).click();
    const link = owner.getByTestId("invitation-link");
    await expect(link).toBeVisible();
    const invitationLink = (await link.textContent())!.trim();
    expect(new URL(invitationLink).pathname).toBe("/invitations/accept");
    await expectNoHorizontalOverflow(owner, `${viewport.name} members`);

    // The accountant signs in with the invited address and accepts.
    const accountantContext = await browser.newContext({ viewport: { width: viewport.width, height: viewport.height } });
    const accountant = await accountantContext.newPage();
    await signIn(accountant, email);
    const token = new URL(invitationLink).searchParams.get("token")!;
    await accountant.goto(`/invitations/accept?token=${encodeURIComponent(token)}&locale=en`);
    await accountant.getByRole("button", { name: "Accept" }).click();
    // Accepting opens the business.
    await expect(accountant).toHaveURL(new RegExp(`/business/${businessId}\\?`), firstCompile);
    await expect(accountant.locator("#main h1")).toBeAttached(firstCompile);
    // Reading works; approving does not.
    await accountant.goto(`/business/${businessId}/activity?locale=en`);
    await expect(accountant.getByTestId("activity-entry").first()).toBeVisible(firstCompile);
    const refused = await browserApiRequest(accountant, `/api/businesses/${businessId}/ledger/locks`, { method: "POST", data: { from: "2026-01-01", to: "2026-01-31", kind: "month", reason: "Month closed" } });
    expect(refused.status).toBe(403);
    await expectNoHorizontalOverflow(accountant, `${viewport.name} activity`);

    // The owner sees the invitation in the activity, as a sentence, with who and when.
    await owner.goto(`/business/${businessId}/activity?locale=en`);
    await expect(owner.getByTestId("activity-entry").filter({ hasText: "An invitation was accepted." })).toHaveCount(1, firstCompile);
    await expect(owner.getByTestId("activity-entry").filter({ hasText: "Someone was invited to the business." })).toHaveCount(1);
    await owner.locator("#main select").selectOption({ label: "Downloaded" });
    await expect(owner.getByTestId("activity-entry").filter({ hasText: "An invitation was accepted." })).toHaveCount(0);
    await ownerContext.close();
    await accountantContext.close();
  });
}
