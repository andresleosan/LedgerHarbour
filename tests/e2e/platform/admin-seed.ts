import { expect } from "@playwright/test";

import type { DiagnosticBrowser } from "../fixtures";
import { browserApiRequest } from "../helpers/browser-api";
import { createBusiness } from "../helpers/design-seed";
import { signIn } from "../helpers/session";

export interface AdminSeed {
  /** A business the platform administrator has already approved, with one pending project and one active business administrator. */
  activeBusiness: { id: string; name: string };
  pendingBusiness: { id: string; name: string };
  projectName: string;
  ownerEmail: string;
  administratorEmail: string;
  adminState: string;
}

/**
 * The records every admin page shows: a pending business, an approved business with a pending project, and a business
 * administrator who joined through the owner's approval. Names carry the suffix so a shared server never confuses two runs.
 */
export async function seedAdminData(browser: DiagnosticBrowser, suffix: string): Promise<AdminSeed> {
  const ownerEmail = `admin-owner-${suffix}@example.com`;
  const administratorEmail = `admin-member-${suffix}@example.com`;
  const activeBusiness = { id: "", name: `Admin Active ${suffix}` };
  const pendingBusiness = { id: "", name: `Admin Pending ${suffix}` };
  const projectName = `Admin Project ${suffix}`;

  const ownerContext = await browser.newContext();
  const owner = await ownerContext.newPage();
  const adminContext = await browser.newContext();
  const admin = await adminContext.newPage();
  const memberContext = await browser.newContext();
  const member = await memberContext.newPage();
  try {
    await signIn(owner, ownerEmail);
    activeBusiness.id = await createBusiness(owner, activeBusiness.name);
    pendingBusiness.id = await createBusiness(owner, pendingBusiness.name);

    await signIn(admin, "platform-admin@example.com");
    const approval = await browserApiRequest(admin, `/api/platform/businesses/${activeBusiness.id}/approve`, {
      method: "POST",
      data: { serviceExpiresAt: new Date(Date.now() + 90 * 24 * 60 * 60 * 1000).toISOString(), reason: "Admin pages seed" },
    });
    expect(approval.status).toBe(200);

    const project = await browserApiRequest(owner, `/api/businesses/${activeBusiness.id}/projects`, { method: "POST", data: { name: projectName } });
    expect(project.status).toBe(201);

    await signIn(member, administratorEmail);
    const request = await browserApiRequest(member, `/api/businesses/${activeBusiness.id}/join-requests`, { method: "POST", data: { requestedRole: "administrator" } });
    expect(request.status).toBe(201);
    const review = await browserApiRequest(owner, `/api/businesses/${activeBusiness.id}/join-requests`, {
      method: "PATCH",
      data: { joinRequestId: (JSON.parse(request.body) as { id: string }).id, decision: "approved" },
    });
    expect(review.status).toBe(200);

    return { activeBusiness, pendingBusiness, projectName, ownerEmail, administratorEmail, adminState: JSON.stringify(await adminContext.storageState()) };
  } finally {
    await Promise.all([ownerContext.close(), adminContext.close(), memberContext.close()]);
  }
}
