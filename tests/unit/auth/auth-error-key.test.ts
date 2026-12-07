import { describe, expect, it } from "vitest";

import { AUTH_ERROR_CODES, AuthError } from "../../../src/modules/auth/auth-errors";
import { authErrorKey, authErrorTarget } from "../../../src/ui/auth/auth-error-key";

describe("authErrorKey", () => {
  it.each([
    ["auth/invalid-email", "invalidEmail"],
    ["auth/missing-password", "missingPassword"],
    ["auth/weak-password", "weakPassword"],
    ["auth/password-does-not-meet-requirements", "weakPassword"],
    ["auth/invalid-credential", "wrongCredentials"],
    ["auth/wrong-password", "wrongCredentials"],
    ["auth/user-not-found", "wrongCredentials"],
    ["auth/invalid-login-credentials", "wrongCredentials"],
    ["auth/email-already-in-use", "emailInUse"],
    ["auth/network-request-failed", "offline"],
    ["auth/too-many-requests", "tooManyAttempts"],
    ["auth/something-new", "providerError"],
  ])("maps the Firebase code %s to %s", (code, key) => {
    expect(authErrorKey({ code })).toBe(key);
  });

  it.each([
    [AUTH_ERROR_CODES.INVALID_EMAIL, "invalidEmail"],
    [AUTH_ERROR_CODES.EMAIL_NOT_VERIFIED, "emailNotVerified"],
    [AUTH_ERROR_CODES.MISSING_IDENTITY, "missingIdentity"],
    [AUTH_ERROR_CODES.PROVIDER_FAILURE, "providerError"],
  ] as const)("maps the LedgerHarbour code %s to %s", (code, key) => {
    expect(authErrorKey(new AuthError(code))).toBe(key);
  });

  it("falls back to providerError for anything else", () => {
    expect(authErrorKey(new Error("boom"))).toBe("providerError");
    expect(authErrorKey("nope")).toBe("providerError");
    expect(authErrorKey(undefined)).toBe("providerError");
  });

  it("places field problems on their field and the rest in a notice", () => {
    expect(authErrorTarget("invalidEmail")).toBe("email");
    expect(authErrorTarget("missingPassword")).toBe("password");
    expect(authErrorTarget("weakPassword")).toBe("password");
    expect(authErrorTarget("wrongCredentials")).toBe("notice");
    expect(authErrorTarget("emailInUse")).toBe("notice");
  });
});
