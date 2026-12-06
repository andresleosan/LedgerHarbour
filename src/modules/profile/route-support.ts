import { NextResponse } from "next/server";

import { getCurrentIdentity } from "../auth/session";
import { getPersistenceContext } from "../persistence/repository-factory";
import { resolveOnboardingActor } from "../tenancy/business-service";
import type { UserId } from "../tenancy/types";
import { PROFILE_ERROR_CODES, ProfileError } from "./errors";

const STATUS: Record<string, number> = {
  [PROFILE_ERROR_CODES.BUSINESS_ACCESS_DENIED]: 404,
  [PROFILE_ERROR_CODES.PERIOD_NOT_FOUND]: 404,
  [PROFILE_ERROR_CODES.INSUFFICIENT_CAPABILITY]: 403,
  [PROFILE_ERROR_CODES.INACTIVE_BUSINESS]: 403,
  [PROFILE_ERROR_CODES.INVALID_ANSWER]: 400,
  [PROFILE_ERROR_CODES.INVALID_REQUEST]: 400,
  [PROFILE_ERROR_CODES.INVALID_RANGE]: 400,
  [PROFILE_ERROR_CODES.INVALID_TRANSITION]: 409,
  [PROFILE_ERROR_CODES.GST_SCHEME_NOT_ALLOWED]: 409,
};

export function profileErrorResponse(error: unknown): NextResponse {
  if (error instanceof ProfileError) return NextResponse.json({ error: { code: error.code, message: error.message } }, { status: STATUS[error.code] ?? 400 });
  return NextResponse.json({ error: { code: "PROFILE_REQUEST_FAILED", message: "The profile request could not be completed." } }, { status: 500 });
}

export function invalidProfileRequest(): NextResponse {
  return NextResponse.json({ error: { code: PROFILE_ERROR_CODES.INVALID_REQUEST, message: "The profile request is invalid." } }, { status: 400 });
}

/** The signed-in user's id, or null when nobody is signed in. */
export async function currentActorId(): Promise<UserId | null> {
  const identity = await getCurrentIdentity();
  return identity ? resolveOnboardingActor(getPersistenceContext().tenancyRepository, identity) : null;
}

export function identityRequired(): NextResponse {
  return NextResponse.json({ error: { code: "IDENTITY_REQUIRED", message: "Sign in is required." } }, { status: 401 });
}

export async function readJsonBody(request: Request): Promise<{ ok: true; body: unknown } | { ok: false }> {
  try {
    return { ok: true, body: await request.json() };
  } catch {
    return { ok: false };
  }
}
