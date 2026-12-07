import { NextResponse } from "next/server";
import { z } from "zod";

import { getCurrentIdentity } from "../../../../../../modules/auth/session";
import {
  createMembershipService,
  MembershipAdministrationError,
  MEMBERSHIP_ERROR_CODES,
} from "../../../../../../modules/tenancy/membership-service";
import type { BusinessId } from "../../../../../../modules/tenancy/types";
import { resolveOnboardingActor } from "../../../../../../modules/tenancy/business-service";
import { getPersistenceContext } from "../../../../../../modules/persistence/repository-factory";
import { refuseReadOnlyMember } from "../../../../../../modules/permissions/read-only-guard";

const actionSchema = z.object({
  action: z.union([
    z.literal("set_general_admin"),
    z.literal("remove_general_admin"),
    z.literal("remove_administrator"),
  ]),
});

type RouteContext = { params: Promise<{ businessId: string; membershipId: string }> };

function errorResponse(error: unknown): NextResponse {
  if (error instanceof MembershipAdministrationError) {
    const status = error.code === MEMBERSHIP_ERROR_CODES.MEMBER_NOT_FOUND ? 404 :
      error.code === MEMBERSHIP_ERROR_CODES.INSUFFICIENT_CAPABILITY ? 403 :
      error.code === MEMBERSHIP_ERROR_CODES.INACTIVE_BUSINESS || error.code === MEMBERSHIP_ERROR_CODES.INVARIANT_CONFLICT || error.code === MEMBERSHIP_ERROR_CODES.REPOSITORY_CONFLICT ? 409 : 400;
    return NextResponse.json({ error: { code: error.code, message: error.message } }, { status });
  }
  return NextResponse.json({ error: { code: "REQUEST_FAILED", message: "The membership change could not be completed." } }, { status: 400 });
}

async function identityOr401() {
  return getCurrentIdentity();
}

export async function GET(_request: Request, context: RouteContext) {
   const actor = await identityOr401();
   if (!actor) return NextResponse.json({ error: { code: "IDENTITY_REQUIRED", message: "Sign in is required." } }, { status: 401 });
   const { businessId } = await context.params;
  try {
     const persistence = getPersistenceContext();
     const members = await createMembershipService(persistence.tenancyRepository).listMemberships(businessId as BusinessId, actor);
     // Addresses are shown only for the caller's own row and for people the caller can act on:
     // the owner sees every address, a manager sees the bookkeepers they can remove.
     const callerId = await resolveOnboardingActor(persistence.tenancyRepository, actor);
     const withPeople = await Promise.all(members.map(async (member) => {
       const isSelf = member.userId === callerId;
       const email = isSelf || member.capabilities.length > 0
         ? (await persistence.tenancyRepository.findUserById?.(member.userId))?.email ?? null
         : null;
       return { ...member, email, isSelf };
     }));
    return NextResponse.json(withPeople);
  } catch (error) {
    return errorResponse(error);
  }
}

export async function PATCH(request: Request, context: RouteContext) {
  const readOnly = await refuseReadOnlyMember(context);
  if (readOnly) return readOnly;
   const actor = await identityOr401();
   if (!actor) return NextResponse.json({ error: { code: "IDENTITY_REQUIRED", message: "Sign in is required." } }, { status: 401 });
  const { businessId, membershipId } = await context.params;
  let input: z.infer<typeof actionSchema>;
  try {
    input = actionSchema.parse(await request.json());
  } catch {
    return errorResponse(new MembershipAdministrationError(MEMBERSHIP_ERROR_CODES.INVALID_ACTION));
  }

  try {
    const persistence = getPersistenceContext();
    const service = createMembershipService(persistence.tenancyRepository);
    if (input.action === "set_general_admin") {
       const membership = await service.setGeneralAdmin({ businessId: businessId as BusinessId, membershipId }, actor);
      return NextResponse.json(membership);
    }
    await service.removeAdministrator(
      { businessId: businessId as BusinessId, membershipId },
       actor,
      input.action === "remove_general_admin" ? "general_admin" : "administrator",
    );
    return NextResponse.json({ ok: true });
  } catch (error) {
    return errorResponse(error);
  }
}
