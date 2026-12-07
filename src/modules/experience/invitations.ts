import { createHash, randomBytes, randomUUID } from "node:crypto";

import type { AuthIdentity } from "../auth/auth-provider";
import type { EmailSender } from "../email/sender";
import { BusinessLifecycleError, requireBusinessOperational } from "../tenancy/business-lifecycle-service";
import { resolveOnboardingActor, type OnboardingRepository } from "../tenancy/business-service";
import type { BusinessId, UserId } from "../tenancy/types";
import { requireAccess } from "./access";
import { EXPERIENCE_ERROR_CODES, ExperienceError } from "./errors";
import { INVITATION_ROLES, type InvitationRecord, type InvitationRepository, type InvitationRole } from "./invitation-repository";

/** An invitation works for seven days. */
export const INVITATION_DAYS = 7;
const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,255}\.[^\s@]{2,}$/;

export interface InvitationDependencies {
  tenancy: OnboardingRepository;
  invitations: InvitationRepository;
  email: EmailSender;
  now?: () => Date;
}

export interface InvitationView {
  id: string;
  email: string;
  role: InvitationRole;
  createdAt: string;
  expiresAt: string;
  status: "open" | "accepted" | "revoked" | "expired";
}

const hashOf = (token: string) => createHash("sha256").update(token, "utf8").digest("hex");
const nowOf = (deps: Pick<InvitationDependencies, "now">) => (deps.now ?? (() => new Date()))();

function statusOf(record: InvitationRecord, at: string): InvitationView["status"] {
  if (record.acceptedAt) return "accepted";
  if (record.revokedAt) return "revoked";
  return record.expiresAt <= at ? "expired" : "open";
}

const view = (record: InvitationRecord, at: string): InvitationView => ({
  id: record.id,
  email: record.email,
  role: record.role,
  createdAt: record.createdAt,
  expiresAt: record.expiresAt,
  status: statusOf(record, at),
});

/** CTL-1: only the owner invites, and only an accountant or a viewer. */
export async function inviteMember(
  businessId: BusinessId,
  actorId: UserId,
  input: { email: unknown; role: unknown },
  baseUrl: string | null,
  deps: InvitationDependencies,
): Promise<{ invitation: InvitationView; link: string | null; path: string }> {
  await requireAccess(businessId, actorId, deps.tenancy, "manage_general_admin");
  const email = typeof input.email === "string" ? input.email.trim().toLowerCase() : "";
  if (!EMAIL.test(email) || email.length > 320 || !INVITATION_ROLES.includes(input.role as InvitationRole)) throw new ExperienceError(EXPERIENCE_ERROR_CODES.INVALID_REQUEST);
  const role = input.role as InvitationRole;
  const now = nowOf(deps);
  const token = randomBytes(32).toString("base64url");
  const record: InvitationRecord = {
    id: randomUUID(),
    businessId,
    email,
    role,
    tokenHash: hashOf(token),
    createdBy: actorId,
    createdAt: now.toISOString(),
    expiresAt: new Date(now.getTime() + INVITATION_DAYS * 86_400_000).toISOString(),
    acceptedAt: null,
    acceptedBy: null,
    revokedAt: null,
  };
  await deps.tenancy.transaction(async (transaction) => {
    // A new invitation replaces any open one for the same address.
    await deps.invitations.revokeOpenFor(businessId, email, record.createdAt);
    await deps.invitations.create(record);
    await transaction.appendAuditEvent({ businessId, actorId, type: "member_invited", entityId: record.id, metadata: { role } });
  });
  // The address comes from configuration, never from the request. With none, no link is emailed or returned: only the path,
  // which the owner's own browser completes with the address it is already on.
  const path = `/invitations/accept?token=${encodeURIComponent(token)}`;
  const link = baseUrl === null ? null : `${baseUrl}${path}`;
  const business = await deps.tenancy.findBusiness(businessId);
  await deps.email.send({
    to: email,
    subject: `You are invited to ${business?.name ?? "a business"} on LedgerHarbour`,
    text: `You have been invited to read the books of ${business?.name ?? "a business"} as ${role === "accountant" ? "an accountant" : "a viewer"}.\n\n${link === null ? `Ask the person who invited you for the link, then sign in with this email address and open it within ${INVITATION_DAYS} days.` : `Sign in with this email address and open this link within ${INVITATION_DAYS} days:\n${link}`}\n\nIf you were not expecting this, ignore this message.`,
  });
  return { invitation: view(record, record.createdAt), link, path };
}

export async function listInvitations(businessId: BusinessId, actorId: UserId, deps: InvitationDependencies): Promise<InvitationView[]> {
  await requireAccess(businessId, actorId, deps.tenancy, "manage_general_admin");
  const at = nowOf(deps).toISOString();
  return (await deps.invitations.listForBusiness(businessId)).map((record) => view(record, at));
}

export async function revokeInvitation(businessId: BusinessId, actorId: UserId, invitationId: string, deps: InvitationDependencies): Promise<void> {
  await requireAccess(businessId, actorId, deps.tenancy, "manage_general_admin");
  await deps.tenancy.transaction(async (transaction) => {
    if (!(await deps.invitations.revoke(businessId, invitationId, nowOf(deps).toISOString()))) throw new ExperienceError(EXPERIENCE_ERROR_CODES.INVITATION_NOT_FOUND);
    await transaction.appendAuditEvent({ businessId, actorId, type: "member_invitation_revoked", entityId: invitationId });
  });
}

/** The owner removes an accountant or a viewer. Other roles go through the membership screen's own actions. */
export async function removeInvitedMember(businessId: BusinessId, actorId: UserId, membershipId: string, deps: Pick<InvitationDependencies, "tenancy">): Promise<void> {
  await requireAccess(businessId, actorId, deps.tenancy, "manage_general_admin");
  await deps.tenancy.transaction(async (transaction) => {
    const target = (await transaction.listMemberships(businessId)).find((membership) => membership.membershipId === membershipId);
    if (!target || (target.role !== "accountant" && target.role !== "viewer")) throw new ExperienceError(EXPERIENCE_ERROR_CODES.INVALID_REQUEST);
    await transaction.deleteMembership(target.membershipId, { isActive: target.isActive, role: target.role, status: target.status });
    await transaction.appendAuditEvent({ businessId, actorId, type: "membership_removed", entityId: target.membershipId });
  });
}

/**
 * The invited person signs in and presents the token. The email on their account must be verified and must be
 * the one invited. The token works once; an expired, revoked or used one is refused.
 */
export async function acceptInvitation(token: unknown, identity: AuthIdentity, deps: InvitationDependencies): Promise<{ businessId: BusinessId; role: InvitationRole }> {
  const record = typeof token === "string" && token.length >= 20 && token.length <= 200 ? await deps.invitations.findByTokenHash(hashOf(token)) : null;
  if (!record) throw new ExperienceError(EXPERIENCE_ERROR_CODES.INVITATION_NOT_FOUND);
  const at = nowOf(deps).toISOString();
  if (record.acceptedAt) throw new ExperienceError(EXPERIENCE_ERROR_CODES.INVITATION_USED);
  if (record.revokedAt) throw new ExperienceError(EXPERIENCE_ERROR_CODES.INVITATION_REVOKED);
  if (record.expiresAt <= at) throw new ExperienceError(EXPERIENCE_ERROR_CODES.INVITATION_EXPIRED);
  if (!identity.emailVerified || identity.email.trim().toLowerCase() !== record.email) throw new ExperienceError(EXPERIENCE_ERROR_CODES.INVITATION_EMAIL_MISMATCH);
  try {
    await requireBusinessOperational(deps.tenancy, record.businessId);
  } catch (error) {
    if (error instanceof BusinessLifecycleError) throw new ExperienceError(EXPERIENCE_ERROR_CODES.INVITATION_NOT_FOUND);
    throw error;
  }
  const userId = await resolveOnboardingActor(deps.tenancy, identity);
  await deps.tenancy.transaction(async (transaction) => {
    if (await transaction.findMembership(userId, record.businessId)) throw new ExperienceError(EXPERIENCE_ERROR_CODES.ALREADY_MEMBER);
    // The membership first: the audit event needs its actor to belong to the business. A lost race on the token undoes both.
    await transaction.createMembership({ membershipId: randomUUID(), userId, businessId: record.businessId, role: record.role, isActive: true, status: "active" });
    if (!(await deps.invitations.markAccepted(record.id, userId, at))) throw new ExperienceError(EXPERIENCE_ERROR_CODES.INVITATION_USED);
    await transaction.appendAuditEvent({ businessId: record.businessId, actorId: userId, type: "member_invitation_accepted", entityId: record.id, metadata: { role: record.role } });
  });
  return { businessId: record.businessId, role: record.role };
}
