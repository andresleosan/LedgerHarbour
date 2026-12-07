import { createHash } from "node:crypto";

import type { AuthIdentity } from "../auth/auth-provider";
import { BusinessLifecycleError, requireBusinessOperational } from "../tenancy/business-lifecycle-service";
import { EXPERIENCE_ERROR_CODES, ExperienceError } from "./errors";
import type { InvitationRole } from "./invitation-repository";
import type { InvitationDependencies } from "./invitations";

export interface InvitationPreview {
  businessName: string;
  role: InvitationRole;
  /** True when the signed-in address is verified and is the one invited. The invited address itself is never returned. */
  emailMatches: boolean;
}

/**
 * What the invited person is about to accept: which business, which role, and whether this account may accept.
 * It follows the same checks as `acceptInvitation` and writes nothing.
 */
export async function previewInvitation(
  token: unknown,
  identity: AuthIdentity,
  deps: Pick<InvitationDependencies, "tenancy" | "invitations" | "now">,
): Promise<InvitationPreview> {
  const record = typeof token === "string" && token.length >= 20 && token.length <= 200
    ? await deps.invitations.findByTokenHash(createHash("sha256").update(token, "utf8").digest("hex"))
    : null;
  if (!record) throw new ExperienceError(EXPERIENCE_ERROR_CODES.INVITATION_NOT_FOUND);
  const at = (deps.now ?? (() => new Date()))().toISOString();
  if (record.acceptedAt) throw new ExperienceError(EXPERIENCE_ERROR_CODES.INVITATION_USED);
  if (record.revokedAt) throw new ExperienceError(EXPERIENCE_ERROR_CODES.INVITATION_REVOKED);
  if (record.expiresAt <= at) throw new ExperienceError(EXPERIENCE_ERROR_CODES.INVITATION_EXPIRED);
  try {
    await requireBusinessOperational(deps.tenancy, record.businessId);
  } catch (error) {
    if (error instanceof BusinessLifecycleError) throw new ExperienceError(EXPERIENCE_ERROR_CODES.INVITATION_NOT_FOUND);
    throw error;
  }
  const business = await deps.tenancy.findBusiness(record.businessId);
  if (!business) throw new ExperienceError(EXPERIENCE_ERROR_CODES.INVITATION_NOT_FOUND);
  return {
    businessName: business.name,
    role: record.role,
    emailMatches: identity.emailVerified && identity.email.trim().toLowerCase() === record.email,
  };
}
