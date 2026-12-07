/**
 * Group F's own world: one business with an owner, a manager, a bookkeeper, an accountant who accepted an
 * invitation, an applicant with a pending join request, a pending invitation and a stopped invoice category,
 * built on the foundation's design-seed helpers (not edited).
 */
import type { Browser, BrowserContext, Page } from "@playwright/test";

import { buildSyntheticTemplate } from "../../fixtures/workbook/synthetic-template";
import { apiCall, approve, createBusiness, L, NAV_TIMEOUT } from "../helpers/design-seed";
import { signIn } from "../helpers/session";

const XLSX_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

export interface FSeed {
  businessId: string;
  businessName: string;
  emails: { owner: string; manager: string; bookkeeper: string; bookkeeper2: string; accountant: string; applicant: string; pendingInvite: string };
  states: { owner: string; manager: string; bookkeeper: string; accountant: string; applicant: string; admin: string };
  membershipIds: { manager: string; bookkeeper: string; accountant: string; owner: string };
}

async function person(browser: Browser, email: string): Promise<{ context: BrowserContext; page: Page }> {
  const context = await browser.newContext();
  const page = await context.newPage();
  await signIn(page, email);
  return { context, page };
}

export async function seedF(browser: Browser, suffix: string): Promise<FSeed> {
  const emails = {
    owner: `f-owner-${suffix}@example.com`, manager: `f-manager-${suffix}@example.com`, bookkeeper: `f-bookkeeper-${suffix}@example.com`, bookkeeper2: `f-bookkeeper2-${suffix}@example.com`,
    accountant: `f-accountant-${suffix}@example.com`, applicant: `f-applicant-${suffix}@example.com`, pendingInvite: `f-waiting-${suffix}@example.com`,
  };
  const businessName = `Harbour Settings ${suffix}`;
  const admin = await person(browser, "platform-admin@example.com");
  const owner = await person(browser, emails.owner);
  const businessId = await createBusiness(owner.page, businessName);
  await approve(admin.page, businessId);
  const base = `/api/businesses/${businessId}`;
  await owner.page.goto(`/business/${businessId}/settings/members?${L}`, { timeout: NAV_TIMEOUT });

  await apiCall(owner.page, "template", `${base}/template`, "POST", undefined, { file: { name: "accounts.xlsx", mimeType: XLSX_TYPE, buffer: await buildSyntheticTemplate() } });
  await apiCall(owner.page, "financial year", `${base}/financial-years`, "POST", { startDate: "2026-01-01", endDate: "2026-12-31" });
  await apiCall(owner.page, "bank account", `${base}/money-accounts`, "POST", { name: "Barclays", kind: "bank", sheetName: "Current Account" });
  await apiCall(owner.page, "cash account", `${base}/money-accounts`, "POST", { name: "Till cash", kind: "cash", sheetName: "Cash Float" });
  await apiCall(owner.page, "project 1", `${base}/projects`, "POST", { name: "Kitchen extension" });
  await apiCall(owner.page, "project 2", `${base}/projects`, "POST", { name: "Market stall 2027" });
  const category = await apiCall(owner.page, "category", `${base}/categories`, "POST", { name: "Old software" });
  const categoryId = (category.json as { id?: string } | null)?.id;
  if (categoryId) await apiCall(owner.page, "stop category", `${base}/categories`, "PATCH", { categoryId, isActive: false });

  // Two people ask to join and are approved; one of them becomes a manager.
  for (const key of ["manager", "bookkeeper", "bookkeeper2"] as const) {
    const who = await person(browser, emails[key]);
    const request = await apiCall(who.page, `join ${key}`, `${base}/join-requests`, "POST", { requestedRole: "administrator" });
    await apiCall(owner.page, `approve ${key}`, `${base}/join-requests`, "PATCH", { joinRequestId: request.json?.id, decision: "approved" });
    await who.context.close();
  }
  const listed = (await apiCall(owner.page, "members", `${base}/members/list`, "GET")).json as Array<{ membershipId: string; role: string; email?: string | null }>;
  const idOf = (email: string) => listed.find((m) => m.email === email)?.membershipId ?? "";
  const managerId = idOf(emails.manager);
  await apiCall(owner.page, "make manager", `${base}/members/${managerId}`, "PATCH", { action: "set_general_admin" });

  // An accountant who accepted an invitation, and a second invitation still waiting.
  const accepted = await apiCall(owner.page, "invite accountant", `${base}/invitations`, "POST", { email: emails.accountant, role: "accountant" });
  const accountant = await person(browser, emails.accountant);
  await accountant.page.goto(`${accepted.json?.path}&${L}`, { timeout: NAV_TIMEOUT });
  await accountant.page.getByRole("button", { name: "Accept" }).click();
  await accountant.page.getByRole("status").filter({ hasText: "You now have access." }).waitFor({ timeout: NAV_TIMEOUT });
  await apiCall(owner.page, "invite pending", `${base}/invitations`, "POST", { email: emails.pendingInvite, role: "viewer" });

  // One request still waiting for an answer.
  const applicant = await person(browser, emails.applicant);
  await apiCall(applicant.page, "join applicant", `${base}/join-requests`, "POST", { requestedRole: "administrator" });

  const final = (await apiCall(owner.page, "members", `${base}/members/list`, "GET")).json as Array<{ membershipId: string; role: string; email?: string | null }>;
  const ids = {
    owner: final.find((m) => m.role === "owner_admin")?.membershipId ?? "",
    manager: final.find((m) => m.email === emails.manager)?.membershipId ?? "",
    bookkeeper: final.find((m) => m.email === emails.bookkeeper)?.membershipId ?? "",
    accountant: final.find((m) => m.role === "accountant")?.membershipId ?? "",
  };

  const states = {
    owner: JSON.stringify(await owner.context.storageState()),
    manager: "", bookkeeper: "", accountant: JSON.stringify(await accountant.context.storageState()),
    applicant: JSON.stringify(await applicant.context.storageState()),
    admin: JSON.stringify(await admin.context.storageState()),
  };
  for (const key of ["manager", "bookkeeper"] as const) {
    const who = await person(browser, emails[key]);
    states[key] = JSON.stringify(await who.context.storageState());
    await who.context.close();
  }
  await Promise.all([admin.context.close(), owner.context.close(), accountant.context.close(), applicant.context.close()]);
  return { businessId, businessName, emails, states, membershipIds: ids };
}
