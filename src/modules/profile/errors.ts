export const PROFILE_ERROR_CODES = {
  BUSINESS_ACCESS_DENIED: "BUSINESS_ACCESS_DENIED",
  INSUFFICIENT_CAPABILITY: "INSUFFICIENT_CAPABILITY",
  INACTIVE_BUSINESS: "INACTIVE_BUSINESS",
  INVALID_ANSWER: "INVALID_ANSWER",
  INVALID_REQUEST: "INVALID_REQUEST",
  INVALID_RANGE: "INVALID_RANGE",
  INVALID_TRANSITION: "INVALID_TRANSITION",
  PERIOD_NOT_FOUND: "PERIOD_NOT_FOUND",
} as const;
export type ProfileErrorCode = (typeof PROFILE_ERROR_CODES)[keyof typeof PROFILE_ERROR_CODES];

export class ProfileError extends Error {
  readonly name = "ProfileError";
  constructor(readonly code: ProfileErrorCode, message = code) {
    super(message);
  }
}
