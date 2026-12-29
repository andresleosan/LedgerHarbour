import { expect, test } from "../fixtures";
import { withPlatformAdmin } from "../helpers/business";
import { browserApiRequest } from "../helpers/browser-api";
import { createBusiness } from "../helpers/design-seed";
import { signIn } from "../helpers/session";

test.describe.configure({ mode: "serial" });


type E2EMember = { membershipId: string; userId: string; role: string; capabilities: string[] };

/** Opens what a person's row offers behind «⋯». The sheet carries their name. */
async function openMore(page: import("@playwright/test").Page, email?: string) {
  await page.getByRole("button", { name: email ? `More actions for ${email}` : /^More actions for/ }).click();
  return page.getByRole("dialog");
}

async function readMembers(page: import("@playwright/test").Page, businessId: string): Promise<E2EMember[]> {
  const response = await browserApiRequest(page, `/api/businesses/${businessId}/members/list`);
  expect(response.status).toBe(200);
  return JSON.parse(response.body) as E2EMember[];
}

test("owner and General Admin manage roles, transfer ownership, and localize member settings", async ({ browserWithDiagnostics: browser }) => {
  const ownerContext = await browser.newContext();
  const owner = await ownerContext.newPage();
  await signIn(owner, "task6-owner@example.com");
  const businessId = await createBusiness(owner, "Task Six Harbour");
  await withPlatformAdmin(browser, async (admin) => {
    const approval = await browserApiRequest(admin, `/api/platform/businesses/${businessId}/approve`, {
      method: "POST",
      data: { serviceExpiresAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString(), reason: "E2E membership setup" },
    });
    expect(approval.status).toBe(200);
  }, "platform-admin-membership@example.com");

  const memberContext = await browser.newContext();
  const member = await memberContext.newPage();
  await signIn(member, "task6-member@example.com");
  await member.goto("/onboarding/join-business");
  await member.getByLabel("Search by business name").fill("Task Six Harbour");
  await member.getByRole("button", { name: "Search", exact: true }).click();
  await member.getByRole("button", { name: "Ask to join" }).click();
  await expect(member.getByRole("status")).toContainText("Request submitted");
  const secondMemberContext = await browser.newContext();
  const secondMember = await secondMemberContext.newPage();
  await signIn(secondMember, "task6-second-member@example.com");
  await secondMember.goto("/onboarding/join-business");
  await secondMember.getByLabel("Search by business name").fill("Task Six Harbour");
  await secondMember.getByRole("button", { name: "Search", exact: true }).click();
  await secondMember.getByRole("button", { name: "Ask to join" }).click();
  await expect(secondMember.getByRole("status")).toContainText("Request submitted");
  const thirdMemberContext = await browser.newContext();
  const thirdMember = await thirdMemberContext.newPage();
  await signIn(thirdMember, "task6-third-member@example.com");
  await thirdMember.goto("/onboarding/join-business");
  await thirdMember.getByLabel("Search by business name").fill("Task Six Harbour");
  await thirdMember.getByRole("button", { name: "Search", exact: true }).click();
  await thirdMember.getByRole("button", { name: "Ask to join" }).click();
  await expect(thirdMember.getByRole("status")).toContainText("Request submitted");
  await owner.goto(`/business/${businessId}/members`);
  await owner.getByRole("button", { name: "Approve request" }).first().click();
  await owner.getByRole("dialog").getByRole("button", { name: "Let them in", exact: true }).click();
  await expect(owner.getByRole("button", { name: "Approve request" })).toHaveCount(2);
  await owner.getByRole("button", { name: "Approve request" }).first().click();
  await owner.getByRole("dialog").getByRole("button", { name: "Let them in", exact: true }).click();
  await expect(owner.getByRole("button", { name: "Approve request" })).toHaveCount(1);
  await owner.getByRole("button", { name: "Approve request" }).click();
  await owner.getByRole("dialog").getByRole("button", { name: "Let them in", exact: true }).click();

  await owner.goto(`/business/${businessId}/settings/members`);
  await expect(owner.getByRole("heading", { level: 1, name: "People" })).toBeVisible();
  const membersBeforeRoleChanges = await readMembers(owner, businessId);
  // The owner sees every address, so each bookkeeper is found by the email they signed in with.
  const administrators = membersBeforeRoleChanges.filter((candidate) => candidate.role === "administrator") as Array<E2EMember & { email: string }>;
  expect(administrators).toHaveLength(3);
  const memberCard = owner.getByRole("listitem").filter({ hasText: administrators[0].email });
  const secondMemberCard = owner.getByRole("listitem").filter({ hasText: administrators[1].email });
  const confirmDialog = (name: string) => owner.getByRole("dialog").getByRole("button", { name, exact: true });
  await (await openMore(owner, administrators[0].email)).getByRole("button", { name: "Make manager" }).click();
  await expect(owner.getByRole("dialog", { name: `Make ${administrators[0].email} a manager?` })).toBeVisible();
  await confirmDialog("Make manager").click();
  await expect(memberCard.getByText("Manager", { exact: true })).toBeVisible();
  await (await openMore(owner, administrators[0].email)).getByRole("button", { name: "Remove access" }).click();
  await expect(owner.getByRole("dialog", { name: `Remove access for ${administrators[0].email}?` })).toBeVisible();
  await confirmDialog("Remove access").click();
  await expect(memberCard).toHaveCount(0);
  await (await openMore(owner, administrators[1].email)).getByRole("button", { name: "Make manager" }).click();
  await confirmDialog("Make manager").click();
  await expect(secondMemberCard.getByText("Manager", { exact: true })).toBeVisible();
  await owner.setViewportSize({ width: 375, height: 812 });
  await owner.emulateMedia({ reducedMotion: "reduce" });
  expect(await owner.evaluate(() => window.matchMedia("(prefers-reduced-motion: reduce)").matches)).toBe(true);
  // On a phone the language switcher is in the More sheet, opened here from the keyboard.
  await owner.getByRole("button", { name: "More", exact: true }).focus();
  await owner.keyboard.press("Enter");
  await owner.getByRole("link", { name: "English" }).focus();
  await owner.keyboard.press("Tab");
  expect(await owner.evaluate(() => {
    const element = document.activeElement;
    return element ? getComputedStyle(element).outlineStyle : "none";
  })).toBe("solid");
  await owner.keyboard.press("Escape");
  expect(await owner.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
    await owner.evaluate(() => document.documentElement.clientWidth),
  );
  const ownerViewAfterRoleChanges = await readMembers(owner, businessId);
  const transferTargetId = ownerViewAfterRoleChanges.find((candidate) => candidate.role === "general_admin")?.userId;
  if (!transferTargetId) throw new Error("General Admin target was not returned by the safe member DTO");
  const staleTransfer = await browserApiRequest(owner, `/api/businesses/${businessId}/ownership/transfer`, {
    method: "POST",
    data: {
      targetMembershipId: transferTargetId,
      confirmationName: "Task Six Harbour",
      reauthenticatedAt: new Date(Date.now() - 6 * 60 * 1000).toISOString(),
    },
  });
  expect(staleTransfer.status).toBe(400);
  expect(JSON.parse(staleTransfer.body)).toMatchObject({ error: { code: "CONFIRMATION_REQUIRED" } });

  const secondMemberView = await readMembers(secondMember, businessId);
  const secondMemberListPattern = `**/api/businesses/${businessId}/members/list`;
  await secondMember.route(secondMemberListPattern, (route) => route.fulfill({
    status: 200,
    contentType: "application/json",
    body: JSON.stringify(secondMemberView),
  }));
  await secondMember.goto(`/business/${businessId}/settings/members`);
  // Only one person can be acted on, and removing access is all there is to do.
  await expect(secondMember.getByRole("button", { name: /^More actions for/ })).toHaveCount(1);
  const offered = (await openMore(secondMember)).locator(".lh-more-list").getByRole("button");
  await expect(offered).toHaveText(["Remove access"]);
  await secondMember.keyboard.press("Escape");
  await secondMember.unroute(secondMemberListPattern);
  const generalAdminMembers = await readMembers(secondMember, businessId);
  const ownerMember = generalAdminMembers.find((candidate) => candidate.role === "owner_admin");
  const generalAdmin = generalAdminMembers.find((candidate) => candidate.role === "general_admin");
  if (!ownerMember || !generalAdmin) throw new Error("Expected Owner and General Admin memberships");
  const blockedOwnerChange = await browserApiRequest(secondMember, `/api/businesses/${businessId}/members/${ownerMember.membershipId}`, {
    method: "PATCH",
    data: { action: "remove_administrator" },
  });
  expect(blockedOwnerChange.status).toBe(400);
  expect(JSON.parse(blockedOwnerChange.body)).toMatchObject({ error: { code: "OWNER_PROTECTED" } });
  const blockedGeneralAdminChange = await browserApiRequest(secondMember, `/api/businesses/${businessId}/members/${generalAdmin.membershipId}`, {
    method: "PATCH",
    data: { action: "remove_general_admin" },
  });
  expect(blockedGeneralAdminChange.status).toBe(403);
  expect(JSON.parse(blockedGeneralAdminChange.body)).toMatchObject({ error: { code: "INSUFFICIENT_CAPABILITY" } });
  await (await openMore(secondMember)).getByRole("button", { name: "Remove access" }).click();
  await expect(secondMember.getByRole("dialog", { name: /^Remove access for/ })).toBeVisible();
  await secondMember.getByRole("dialog").getByRole("button", { name: "Remove access", exact: true }).click();
  await expect(secondMember.getByRole("listitem").filter({ hasText: "Bookkeeper" })).toHaveCount(0);

  const transferFixture = ownerViewAfterRoleChanges
    .filter((candidate) => candidate.capabilities.includes("transfer_ownership"))
    .slice(0, 1);
  await owner.route(`**/api/businesses/${businessId}/members/list`, (route) => route.fulfill({
    status: 200,
    contentType: "application/json",
    body: JSON.stringify(transferFixture),
  }));
  await owner.goto(`/business/${businessId}/settings/members`);
  await expect(owner.getByRole("button", { name: /^More actions for/ })).toHaveCount(1);
  await (await openMore(owner)).getByRole("button", { name: "Transfer ownership" }).click();
  // The dialog shows the business name; Transfer stays disabled until it is typed exactly.
  const transferDialog = owner.getByRole("dialog");
  await expect(transferDialog).toContainText("Task Six Harbour");
  const transferConfirm = transferDialog.getByRole("button", { name: "Transfer ownership", exact: true });
  await expect(transferConfirm).toBeDisabled();
  await transferDialog.getByRole("textbox").fill("wrong");
  await expect(transferConfirm).toBeDisabled();
  await transferDialog.getByRole("textbox").fill("Task Six Harbour");
  await expect(transferConfirm).toBeEnabled();
  await transferConfirm.click();
  await expect(owner.locator(".lh-toast-region .lh-toast").filter({ hasText: "is now the owner" })).toBeVisible();

  const transferredMembers = await readMembers(secondMember, businessId);
  expect(transferredMembers.find((candidate) => candidate.userId === ownerMember.userId)?.role).toBe("administrator");
  expect(transferredMembers.find((candidate) => candidate.userId === transferTargetId)?.role).toBe("owner_admin");

  // The caller is a bookkeeper now: the page says so and no longer asks for the list.
  const listRequests: string[] = [];
  owner.on("request", (request) => { if (request.url().endsWith("/members/list")) listRequests.push(request.url()); });
  await expect(owner.getByText(/Only the owner and managers can see who has access/)).toBeVisible();
  await owner.goto(`/business/${businessId}/settings/members?locale=es`);
  await expect(owner.getByRole("heading", { level: 1, name: "Personas" })).toBeVisible();
  expect(listRequests).toEqual([]);
  await expect(owner.locator("html")).toHaveJSProperty("scrollWidth", await owner.evaluate(() => document.documentElement.clientWidth));

  await ownerContext.close();
  await memberContext.close();
  await secondMemberContext.close();
  await thirdMemberContext.close();
});

test("inactive business blocks join and review operations and preserves member state", async ({ browserWithDiagnostics: browser }) => {
  const ownerContext = await browser.newContext();
  const page = await ownerContext.newPage();
  await signIn(page, "task6-lifecycle@example.com");
  const businessId = await createBusiness(page, "Task Six Lifecycle");
  await withPlatformAdmin(browser, async (admin) => {
    const approval = await browserApiRequest(admin, `/api/platform/businesses/${businessId}/approve`, {
      method: "POST",
      data: { serviceExpiresAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString(), reason: "E2E lifecycle setup" },
    });
    expect(approval.status).toBe(200);
  }, "platform-admin-membership-lifecycle@example.com");

  const memberContext = await browser.newContext();
  const member = await memberContext.newPage();
  await signIn(member, "task6-lifecycle-member@example.com");
  await member.goto("/onboarding/join-business");
  await member.getByLabel("Search by business name").fill("Task Six Lifecycle");
  await member.getByRole("button", { name: "Search", exact: true }).click();
  await member.getByRole("button", { name: "Ask to join" }).click();
  await expect(member.getByRole("status")).toContainText("Request submitted");
  await page.goto(`/business/${businessId}/members`);
  await page.getByRole("button", { name: "Approve request" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Let them in", exact: true }).click();

  const pendingContext = await browser.newContext();
  const pendingPage = await pendingContext.newPage();
  await signIn(pendingPage, "task6-pending-member@example.com");
  const pendingResponse = await browserApiRequest(pendingPage, `/api/businesses/${businessId}/join-requests`, {
    method: "POST",
    data: { requestedRole: "administrator" },
  });
  expect(pendingResponse.status).toBe(201);
  const pending = JSON.parse(pendingResponse.body) as { id: string };

  const suspended = await withPlatformAdmin(browser, (admin) => browserApiRequest(admin, `/api/platform/businesses/${businessId}/suspend`, {
    method: "POST",
    data: { reason: "E2E inactive business coverage" },
  }), "platform-admin-membership-lifecycle@example.com");
  expect(suspended.status).toBe(200);

  const blockedContext = await browser.newContext();
  const blockedPage = await blockedContext.newPage();
  await signIn(blockedPage, "task6-inactive-new@example.com");
  const blockedJoin = await browserApiRequest(blockedPage, `/api/businesses/${businessId}/join-requests`, {
    method: "POST",
    data: { requestedRole: "administrator" },
  });
  const blockedJoinPayload = JSON.parse(blockedJoin.body);
  expect(blockedJoinPayload).toMatchObject({ error: { code: "INACTIVE_BUSINESS" } });
  expect(blockedJoin.status).toBe(400);
  const blockedReview = await browserApiRequest(page, `/api/businesses/${businessId}/join-requests`);
  expect(blockedReview.status).toBe(403);
  expect(JSON.parse(blockedReview.body)).toMatchObject({ error: { code: "INSUFFICIENT_CAPABILITY" } });
  const blockedReviewMutation = await browserApiRequest(page, `/api/businesses/${businessId}/join-requests`, {
    method: "PATCH",
    data: { joinRequestId: pending.id, decision: "approved" },
  });
  expect(blockedReviewMutation.status).toBe(403);

  const reactivated = await withPlatformAdmin(browser, (admin) => browserApiRequest(admin, `/api/platform/businesses/${businessId}/reactivate`, {
    method: "POST",
    data: { reason: "E2E lifecycle restoration" },
  }), "platform-admin-membership-lifecycle@example.com");
  expect(reactivated.status).toBe(200);
  const preservedMembers = await readMembers(page, businessId);
  expect(preservedMembers).toEqual(expect.arrayContaining([
    expect.objectContaining({ role: "owner_admin" }),
    expect.objectContaining({ role: "administrator" }),
  ]));
  const reviewed = await browserApiRequest(page, `/api/businesses/${businessId}/join-requests`, {
    method: "PATCH",
    data: { joinRequestId: pending.id, decision: "approved" },
  });
  expect(reviewed.status).toBe(200);

  await ownerContext.close();
  await memberContext.close();
  await pendingContext.close();
  await blockedContext.close();
});
