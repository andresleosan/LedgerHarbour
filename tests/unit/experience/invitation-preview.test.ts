import { randomUUID } from "node:crypto";

import { describe, expect, it } from "vitest";

import type { AuthIdentity } from "../../../src/modules/auth/auth-provider";
import { createFakeEmailSender } from "../../../src/modules/email/sender";
import { EXPERIENCE_ERROR_CODES } from "../../../src/modules/experience/errors";
import { invitationRepositoryFor } from "../../../src/modules/experience/invitation-repository";
import { previewInvitation } from "../../../src/modules/experience/invitation-preview";
import { acceptInvitation, inviteMember, revokeInvitation, type InvitationDependencies } from "../../../src/modules/experience/invitations";
import { createPersistenceContext } from "../../../src/modules/persistence/repository-factory";
import type { BusinessId } from "../../../src/modules/tenancy/types";
import { createApprovedBusiness } from "../../helpers/business-fixtures";

const identity = (name: string, emailVerified = true): AuthIdentity => ({ providerUserId: `${name}-${randomUUID().slice(0, 8)}`, email: `${name}-${randomUUID().slice(0, 8)}@Example.test`, displayName: name, emailVerified });
const tokenOf = (path: string) => new URL(path, "https://app.example.test").searchParams.get("token")!;

async function world(now: () => Date = () => new Date()) {
  const persistence = createPersistenceContext({ mode: "memory" });
  const owner = identity("owner");
  const business = await createApprovedBusiness(persistence.tenancyRepository, `Preview ${randomUUID().slice(0, 6)}`, owner);
  const ownerId = await persistence.tenancyRepository.upsertUser(owner);
  const deps: InvitationDependencies = { tenancy: persistence.tenancyRepository, invitations: invitationRepositoryFor(persistence), email: createFakeEmailSender(), now };
  return { deps, businessId: business.id as BusinessId, businessName: business.name, ownerId };
}

describe("previewInvitation", () => {
  it("returns the business name, the role and whether the signed-in address may accept, and writes nothing", async () => {
    const { deps, businessId, businessName, ownerId } = await world();
    const invitee = identity("viewer");
    const { path } = await inviteMember(businessId, ownerId, { email: invitee.email, role: "viewer" }, null, deps);
    const before = JSON.stringify(await deps.invitations.listForBusiness(businessId));

    const preview = await previewInvitation(tokenOf(path), invitee, deps);

    expect(preview).toEqual({ businessName, role: "viewer", emailMatches: true });
    expect(JSON.stringify(preview)).not.toContain(invitee.email.toLowerCase());
    expect(JSON.stringify(await deps.invitations.listForBusiness(businessId))).toBe(before);
  });

  it("says the address does not match for another or an unverified account", async () => {
    const { deps, businessId, ownerId } = await world();
    const invitee = identity("accountant");
    const { path } = await inviteMember(businessId, ownerId, { email: invitee.email, role: "accountant" }, null, deps);

    expect((await previewInvitation(tokenOf(path), identity("someone"), deps)).emailMatches).toBe(false);
    expect((await previewInvitation(tokenOf(path), { ...invitee, emailVerified: false }, deps)).emailMatches).toBe(false);
  });

  it("refuses an unknown, used, revoked or expired token with the codes acceptInvitation uses", async () => {
    let clock = new Date("2026-12-07T10:00:00Z");
    const { deps, businessId, ownerId } = await world(() => clock);
    const used = identity("used");
    const usedInvite = await inviteMember(businessId, ownerId, { email: used.email, role: "viewer" }, null, deps);
    await acceptInvitation(tokenOf(usedInvite.path), used, deps);
    const revoked = identity("revoked");
    const revokedInvite = await inviteMember(businessId, ownerId, { email: revoked.email, role: "viewer" }, null, deps);
    await revokeInvitation(businessId, ownerId, revokedInvite.invitation.id, deps);
    const late = identity("late");
    const lateInvite = await inviteMember(businessId, ownerId, { email: late.email, role: "viewer" }, null, deps);
    clock = new Date("2026-12-20T10:00:00Z");

    await expect(previewInvitation("x".repeat(40), used, deps)).rejects.toMatchObject({ code: EXPERIENCE_ERROR_CODES.INVITATION_NOT_FOUND });
    await expect(previewInvitation("short", used, deps)).rejects.toMatchObject({ code: EXPERIENCE_ERROR_CODES.INVITATION_NOT_FOUND });
    await expect(previewInvitation(tokenOf(usedInvite.path), used, deps)).rejects.toMatchObject({ code: EXPERIENCE_ERROR_CODES.INVITATION_USED });
    await expect(previewInvitation(tokenOf(revokedInvite.path), revoked, deps)).rejects.toMatchObject({ code: EXPERIENCE_ERROR_CODES.INVITATION_REVOKED });
    await expect(previewInvitation(tokenOf(lateInvite.path), late, deps)).rejects.toMatchObject({ code: EXPERIENCE_ERROR_CODES.INVITATION_EXPIRED });
  });
});
