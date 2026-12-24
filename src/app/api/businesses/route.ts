import { NextResponse } from "next/server";
import { z } from "zod";

import { getCurrentIdentity } from "../../../modules/auth/session";
import {
  asOnboardingError,
  createBusinessRequest,
  OnboardingError,
  ONBOARDING_ERROR_CODES,
  type CreateBusinessInput,
} from "../../../modules/tenancy/business-service";
import { getPersistenceContext } from "../../../modules/persistence/repository-factory";
import { authenticatedRateLimitResponse } from "../../../modules/security/authenticated-rate-limit";

const createBusinessSchema = z.object({ name: z.string() });

function errorResponse(error: unknown): NextResponse {
  const onboardingError = asOnboardingError(error);
  if (onboardingError) {
    const { code, message } = onboardingError;
    const status = code === ONBOARDING_ERROR_CODES.BUSINESS_REQUEST_DUPLICATE ||
      code === ONBOARDING_ERROR_CODES.DUPLICATE_MEMBERSHIP ||
      code === ONBOARDING_ERROR_CODES.PENDING_REQUEST_CONFLICT ||
      code === ONBOARDING_ERROR_CODES.REPOSITORY_CONFLICT ? 409 : 400;
    return NextResponse.json({ error: { code, message } }, { status });
  }
  return NextResponse.json(
    { error: { code: "INVALID_REQUEST", message: "The request could not be completed." } },
    { status: 400 },
  );
}

export async function POST(request: Request) {
  const identity = await getCurrentIdentity();
  if (!identity) {
    return NextResponse.json(
      { error: { code: "IDENTITY_REQUIRED", message: "Sign in is required." } },
      { status: 401 },
    );
  }

  const limited = await authenticatedRateLimitResponse("business-request", request, identity);
  if (limited) return limited;

  let input: CreateBusinessInput;
  try {
    input = createBusinessSchema.parse(await request.json());
  } catch {
    return errorResponse(new OnboardingError(ONBOARDING_ERROR_CODES.INVALID_BUSINESS_NAME));
  }

  try {
    const persistence = getPersistenceContext();
    const business = await createBusinessRequest(input, identity, persistence.tenancyRepository);
    return NextResponse.json({
      id: business.id,
      name: business.name,
      status: business.status,
    }, { status: 201 });
  } catch (error) {
    return errorResponse(error);
  }
}
