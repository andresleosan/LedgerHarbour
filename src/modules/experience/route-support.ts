import { NextResponse } from "next/server";

import { resolveLocale } from "../../i18n/locale";
import type { SupportedLocale } from "../../i18n/config";
import { ERROR_STATUS, ExperienceError } from "./errors";

export { currentActorId, identityRequired, readJsonBody } from "../profile/route-support";

export function experienceErrorResponse(error: unknown): NextResponse {
  if (error instanceof ExperienceError) return NextResponse.json({ error: { code: error.code, message: error.message } }, { status: ERROR_STATUS[error.code] });
  return NextResponse.json({ error: { code: "EXPERIENCE_REQUEST_FAILED", message: "The request could not be completed." } }, { status: 500 });
}

export function invalidExperienceRequest(): NextResponse {
  return NextResponse.json({ error: { code: "INVALID_REQUEST", message: "The request is invalid." } }, { status: 400 });
}

export function localeOf(request: Request): SupportedLocale {
  return resolveLocale(new URL(request.url).searchParams.get("locale"));
}
