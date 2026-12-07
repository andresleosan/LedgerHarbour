import { expect } from "@playwright/test";

import type { DiagnosticBrowser } from "../fixtures";
import { browserApiRequest } from "../helpers/browser-api";
import { createBusiness } from "../helpers/design-seed";
import { signIn } from "../helpers/session";

export interface EntrySeed {
  ownerEmail: string;
  ownerState: string;
  active: { id: string; name: string };
  pending: { id: string; name: string };
  /** Two invitations to the active business, each for its own address. Paths look like /invitations/accept?token=... */
  accept: { email: string; path: string };
  next: { email: string; path: string };
}

/** An owner with one approved business and one request still waiting, and two open invitations. Names carry the suffix. */
export async function seedEntry(browser: DiagnosticBrowser, suffix: string): Promise<EntrySeed> {
  const ownerEmail = `entry-owner-${suffix}@example.com`;
  const active = { id: "", name: `Entry Active ${suffix}` };
  const pending = { id: "", name: `Entry Waiting ${suffix}` };
  const ownerContext = await browser.newContext();
  const owner = await ownerContext.newPage();
  const adminContext = await browser.newContext();
  const admin = await adminContext.newPage();
  try {
    await signIn(owner, ownerEmail);
    active.id = await createBusiness(owner, active.name);
    pending.id = await createBusiness(owner, pending.name);
    await signIn(admin, "platform-admin@example.com");
    const approval = await browserApiRequest(admin, `/api/platform/businesses/${active.id}/approve`, {
      method: "POST",
      data: { serviceExpiresAt: new Date(Date.now() + 90 * 24 * 60 * 60 * 1000).toISOString(), reason: "Entry pages seed" },
    });
    expect(approval.status).toBe(200);
    const invite = async (email: string) => {
      const response = await browserApiRequest(owner, `/api/businesses/${active.id}/invitations`, { method: "POST", data: { email, role: "accountant" } });
      expect(response.status).toBe(201);
      const json = JSON.parse(response.body) as { path?: string };
      expect(json.path).toBeTruthy();
      return { email, path: json.path as string };
    };
    const accept = await invite(`entry-invitee-${suffix}@example.com`);
    const next = await invite(`entry-next-${suffix}@example.com`);
    return { ownerEmail, ownerState: JSON.stringify(await ownerContext.storageState()), active, pending, accept, next };
  } finally {
    await Promise.all([ownerContext.close(), adminContext.close()]);
  }
}
