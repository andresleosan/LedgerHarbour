import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { createTestDatabase } from "../../../src/db/test-database";
import type { AuthIdentity } from "../../../src/modules/auth/auth-provider";
import { createFakeEmailSender } from "../../../src/modules/email/sender";
import { INVITATION_DAYS, acceptInvitation, inviteMember, listInvitations, removeInvitedMember, revokeInvitation, type InvitationDependencies } from "../../../src/modules/experience/invitations";
import { invitationRepositoryFor } from "../../../src/modules/experience/invitation-repository";
import { createPersistenceContext, type PersistenceContext } from "../../../src/modules/persistence/repository-factory";
import type { BusinessId, UserId } from "../../../src/modules/tenancy/types";
import { createApprovedBusiness } from "../../helpers/business-fixtures";

const identity = (name: string, emailVerified = true): AuthIdentity => ({ providerUserId: `${name}-${randomUUID().slice(0, 8)}`, email: `${name}-${randomUUID().slice(0, 8)}@Example.test`, displayName: name, emailVerified });
/** The token of an invitation, from the path the owner is given. */
const tokenOf = (path: string) => new URL(path, "https://app.example.test").searchParams.get("token")!;

function describeInvitations(mode: "memory" | "postgres") {
  describe(`member invitations (CTL-1): ${mode}`, () => {
    let database: Awaited<ReturnType<typeof createTestDatabase>> | undefined;
    // Made before the tests: applying every migration in PGlite takes seconds that the first test's 5 s budget cannot spare.
    beforeAll(async () => { if (mode === "postgres") database = await createTestDatabase(); }, 60_000);
    afterAll(async () => { await database?.close(); });

    async function world(now: () => Date = () => new Date()) {
      const persistence: PersistenceContext = createPersistenceContext(mode === "postgres" ? { mode, database: database!.db } : { mode });
      const owner = identity("owner");
      const business = await createApprovedBusiness(persistence.tenancyRepository, `Invites ${randomUUID().slice(0, 6)}`, owner);
      const ownerId = await persistence.tenancyRepository.upsertUser(owner);
      const email = createFakeEmailSender();
      const deps: InvitationDependencies = { tenancy: persistence.tenancyRepository, invitations: invitationRepositoryFor(persistence), email, now };
      return { persistence, deps, email, businessId: business.id as BusinessId, ownerId };
    }

    it("lets the owner invite an accountant: the email is sent, only a hash is stored, and the invitee joins with that role", async () => {
      const { deps, email, businessId, ownerId, persistence } = await world();
      const invitee = identity("accountant");
      const { invitation, link, path } = await inviteMember(businessId, ownerId, { email: ` ${invitee.email} `, role: "accountant" }, "https://app.example.test", deps);
      expect(invitation).toMatchObject({ email: invitee.email.toLowerCase(), role: "accountant", status: "open" });
      expect(link).toBe(`https://app.example.test${path}`);
      expect(email.sent).toHaveLength(1);
      expect(email.sent[0].to).toBe(invitee.email.toLowerCase());
      expect(email.sent[0].text).toContain(link);
      const stored = (await deps.invitations.listForBusiness(businessId))[0];
      expect(stored.tokenHash).toMatch(/^[0-9a-f]{64}$/);
      expect(JSON.stringify(stored)).not.toContain(tokenOf(path));
      expect(new Date(stored.expiresAt).getTime() - new Date(stored.createdAt).getTime()).toBe(INVITATION_DAYS * 86_400_000);

      const joined = await acceptInvitation(tokenOf(path), invitee, deps);
      expect(joined).toEqual({ businessId, role: "accountant" });
      const userId = await persistence.tenancyRepository.upsertUser(invitee);
      expect(await persistence.tenancyRepository.findMembership(userId, businessId)).toMatchObject({ role: "accountant", status: "active", isActive: true });
      const events = (await persistence.tenancyRepository.listAuditEvents(businessId)).map((event) => event.type);
      expect(events).toEqual(expect.arrayContaining(["member_invited", "member_invitation_accepted"]));
      expect((await listInvitations(businessId, ownerId, deps))[0].status).toBe("accepted");
    });

    it("sends no link when the app has no configured address, and returns only the path for the owner's own screen", async () => {
      const { deps, email, businessId, ownerId } = await world();
      const invitee = identity("nolink");
      const result = await inviteMember(businessId, ownerId, { email: invitee.email, role: "viewer" }, null, deps);
      expect(result.link).toBeNull();
      expect(result.path.startsWith("/invitations/accept?token=")).toBe(true);
      expect(email.sent[0].text).not.toContain(tokenOf(result.path));
      expect(email.sent[0].text).not.toMatch(/https?:\/\//);
      // The invitation exists and works.
      await expect(acceptInvitation(tokenOf(result.path), invitee, deps)).resolves.toMatchObject({ role: "viewer" });
    });

    it("works once, only for the invited verified address, and never after it expires or is withdrawn", async () => {
      let clock = new Date("2026-12-07T10:00:00Z");
      const { deps, businessId, ownerId } = await world(() => clock);
      const invitee = identity("viewer");
      const { path } = await inviteMember(businessId, ownerId, { email: invitee.email, role: "viewer" }, "https://app.example.test", deps);
      const token = tokenOf(path);

      await expect(acceptInvitation(token, identity("someoneelse"), deps)).rejects.toMatchObject({ code: "INVITATION_EMAIL_MISMATCH" });
      await expect(acceptInvitation(token, { ...invitee, emailVerified: false }, deps)).rejects.toMatchObject({ code: "INVITATION_EMAIL_MISMATCH" });
      await expect(acceptInvitation("not-a-real-token-at-all-xx", invitee, deps)).rejects.toMatchObject({ code: "INVITATION_NOT_FOUND" });
      await expect(acceptInvitation(undefined, invitee, deps)).rejects.toMatchObject({ code: "INVITATION_NOT_FOUND" });
      await acceptInvitation(token, invitee, deps);
      await expect(acceptInvitation(token, invitee, deps)).rejects.toMatchObject({ code: "INVITATION_USED" });

      const late = identity("late");
      const second = await inviteMember(businessId, ownerId, { email: late.email, role: "viewer" }, "https://app.example.test", deps);
      clock = new Date(clock.getTime() + (INVITATION_DAYS * 86_400_000 + 1000));
      await expect(acceptInvitation(tokenOf(second.path), late, deps)).rejects.toMatchObject({ code: "INVITATION_EXPIRED" });
      expect((await listInvitations(businessId, ownerId, deps)).find((entry) => entry.email === late.email.toLowerCase())?.status).toBe("expired");

      const gone = identity("gone");
      const third = await inviteMember(businessId, ownerId, { email: gone.email, role: "accountant" }, "https://app.example.test", deps);
      await revokeInvitation(businessId, ownerId, third.invitation.id, deps);
      await expect(acceptInvitation(tokenOf(third.path), gone, deps)).rejects.toMatchObject({ code: "INVITATION_REVOKED" });
      await expect(revokeInvitation(businessId, ownerId, third.invitation.id, deps)).rejects.toMatchObject({ code: "INVITATION_NOT_FOUND" });
    });

    it("replaces an open invitation to the same address, and refuses someone who already has access", async () => {
      const { deps, businessId, ownerId } = await world();
      const invitee = identity("again");
      const first = await inviteMember(businessId, ownerId, { email: invitee.email, role: "viewer" }, "https://app.example.test", deps);
      const second = await inviteMember(businessId, ownerId, { email: invitee.email.toUpperCase(), role: "accountant" }, "https://app.example.test", deps);
      await expect(acceptInvitation(tokenOf(first.path), invitee, deps)).rejects.toMatchObject({ code: "INVITATION_REVOKED" });
      await acceptInvitation(tokenOf(second.path), invitee, deps);
      const third = await inviteMember(businessId, ownerId, { email: invitee.email, role: "viewer" }, "https://app.example.test", deps);
      await expect(acceptInvitation(tokenOf(third.path), invitee, deps)).rejects.toMatchObject({ code: "ALREADY_MEMBER" });
      // The refused acceptance did not use the invitation up.
      expect((await listInvitations(businessId, ownerId, deps)).find((entry) => entry.id === third.invitation.id)?.status).toBe("open");
    });

    it("lets only the owner invite, only as accountant or viewer, and lets the owner remove such a member", async () => {
      const { deps, businessId, ownerId, persistence } = await world();
      const bookkeeperIdentity = identity("bookkeeper");
      const bookkeeper = await persistence.tenancyRepository.upsertUser(bookkeeperIdentity);
      await persistence.tenancyRepository.createMembership({ membershipId: randomUUID(), userId: bookkeeper, businessId, role: "administrator", isActive: true, status: "active" });
      for (const actor of [bookkeeper, await persistence.tenancyRepository.upsertUser(identity("stranger"))] as UserId[]) {
        await expect(inviteMember(businessId, actor, { email: "a@b.test", role: "viewer" }, "https://x.test", deps)).rejects.toMatchObject({ code: actor === bookkeeper ? "INSUFFICIENT_CAPABILITY" : "BUSINESS_ACCESS_DENIED" });
        await expect(listInvitations(businessId, actor, deps)).rejects.toBeDefined();
      }
      for (const role of ["administrator", "owner_admin", "general_admin", "", undefined]) await expect(inviteMember(businessId, ownerId, { email: "a@b.test", role }, "https://x.test", deps)).rejects.toMatchObject({ code: "INVALID_REQUEST" });
      await expect(inviteMember(businessId, ownerId, { email: "not an email", role: "viewer" }, "https://x.test", deps)).rejects.toMatchObject({ code: "INVALID_REQUEST" });

      const invitee = identity("leaving");
      const { path } = await inviteMember(businessId, ownerId, { email: invitee.email, role: "viewer" }, "https://x.test", deps);
      await acceptInvitation(tokenOf(path), invitee, deps);
      const inviteeId = await persistence.tenancyRepository.upsertUser(invitee);
      const membership = (await persistence.tenancyRepository.listMemberships(businessId)).find((entry) => entry.userId === inviteeId)!;
      await expect(removeInvitedMember(businessId, bookkeeper, membership.membershipId, deps)).rejects.toMatchObject({ code: "INSUFFICIENT_CAPABILITY" });
      const bookkeeperMembership = (await persistence.tenancyRepository.listMemberships(businessId)).find((entry) => entry.userId === bookkeeper)!;
      await expect(removeInvitedMember(businessId, ownerId, bookkeeperMembership.membershipId, deps)).rejects.toMatchObject({ code: "INVALID_REQUEST" });
      await removeInvitedMember(businessId, ownerId, membership.membershipId, deps);
      expect(await persistence.tenancyRepository.findMembership(inviteeId, businessId)).toBeNull();
    });
  });
}

describeInvitations("memory");
describeInvitations("postgres");
