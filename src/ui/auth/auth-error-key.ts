import { AUTH_ERROR_CODES, toAuthError } from "@/modules/auth/auth-errors";

export type AuthErrorKey =
  | "invalidEmail"
  | "missingPassword"
  | "weakPassword"
  | "wrongCredentials"
  | "emailInUse"
  | "offline"
  | "tooManyAttempts"
  | "emailNotVerified"
  | "missingIdentity"
  | "providerError";

const keyByCode: Record<string, AuthErrorKey> = {
  "auth/invalid-email": "invalidEmail",
  [AUTH_ERROR_CODES.INVALID_EMAIL]: "invalidEmail",
  "auth/missing-password": "missingPassword",
  "auth/weak-password": "weakPassword",
  "auth/password-does-not-meet-requirements": "weakPassword",
  "auth/invalid-credential": "wrongCredentials",
  "auth/wrong-password": "wrongCredentials",
  "auth/user-not-found": "wrongCredentials",
  "auth/invalid-login-credentials": "wrongCredentials",
  "auth/email-already-in-use": "emailInUse",
  "auth/network-request-failed": "offline",
  "auth/too-many-requests": "tooManyAttempts",
  [AUTH_ERROR_CODES.EMAIL_NOT_VERIFIED]: "emailNotVerified",
  [AUTH_ERROR_CODES.MISSING_IDENTITY]: "missingIdentity",
};

/** Which part of the form an error belongs to: its own field, or a notice above the button. */
export function authErrorTarget(key: AuthErrorKey): "email" | "password" | "notice" {
  if (key === "invalidEmail") return "email";
  if (key === "missingPassword" || key === "weakPassword") return "password";
  return "notice";
}

/** Maps a Firebase or LedgerHarbour auth error to the key of its user-facing text. */
export function authErrorKey(error: unknown): AuthErrorKey {
  const rawCode = typeof error === "object" && error !== null && "code" in error
    ? (error as { code?: unknown }).code
    : undefined;
  const code = typeof rawCode === "string" ? rawCode : toAuthError(error).code;
  return keyByCode[code] ?? "providerError";
}
