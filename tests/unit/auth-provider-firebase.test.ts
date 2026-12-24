import { describe, expect, it, vi } from "vitest";

import { openSession } from "../../src/modules/auth/closed-sessions";
import {
  FirebaseAuthProvider,
  type FirebaseAdminAuth,
  type FirebaseSessionStore,
} from "../../src/modules/auth/firebase-auth-provider";

const decoded = {
  uid: "firebase-user-1",
  email: "user@example.com",
  name: "Example User",
  email_verified: true,
};

function setup() {
  // Every test uses the same cookie, and some of them sign out.
  openSession("signed-session-cookie");
  let session: string | null = null;
  const verificationCalls: Array<[string, boolean | undefined]> = [];
  const sessionCookieCalls: Array<{ idToken: string; expiresIn: number }> = [];
  const auth: FirebaseAdminAuth = {
    verifyIdToken: async (idToken, checkRevoked) => {
      verificationCalls.push([idToken, checkRevoked]);
      return decoded;
    },
    createSessionCookie: async (idToken, options) => {
      sessionCookieCalls.push({ idToken, expiresIn: options.expiresIn });
      return "signed-session-cookie";
    },
    verifySessionCookie: async () => decoded,
  };
  const sessions: FirebaseSessionStore = {
    set: async (value) => { session = value; },
    get: async () => session,
    clear: async () => { session = null; },
  };
  return { auth, sessions, verificationCalls, sessionCookieCalls };
}

describe("FirebaseAuthProvider", () => {
  it("verifies an email token and stores an HttpOnly session through the boundary", async () => {
    const { auth, sessions, verificationCalls, sessionCookieCalls } = setup();
    const provider = new FirebaseAuthProvider({ auth, sessions });

    await expect(provider.signInWithEmail({ email: "user@example.com", idToken: "id-token" })).resolves.toEqual({
      provider: "firebase",
      providerUserId: "firebase-user-1",
      email: "user@example.com",
      displayName: "Example User",
      emailVerified: true,
    });
    await expect(sessions.get()).resolves.toBe("signed-session-cookie");
    expect(verificationCalls).toEqual([["id-token", true]]);
    expect(sessionCookieCalls).toEqual([{ idToken: "id-token", expiresIn: 432000000 }]);
  });

  it("rejects a missing token or an email mismatch", async () => {
    const { auth, sessions } = setup();
    const provider = new FirebaseAuthProvider({ auth, sessions });

    await expect(provider.signInWithEmail({ email: "user@example.com" })).rejects.toMatchObject({ code: "AUTH_PROVIDER_FAILURE" });
    await expect(provider.signInWithEmail({ email: "other@example.com", idToken: "id-token" })).rejects.toMatchObject({ code: "AUTH_PROVIDER_FAILURE" });
  });

  it("rejects an unverified email login before creating a session cookie", async () => {
    const { auth, sessions, sessionCookieCalls } = setup();
    auth.verifyIdToken = async () => ({ ...decoded, email_verified: false });
    const provider = new FirebaseAuthProvider({ auth, sessions });
    await sessions.set("stale-session-cookie");

    await expect(provider.signInWithEmail({
      email: "user@example.com",
      idToken: "id-token",
      requireVerified: true,
    })).rejects.toMatchObject({ code: "AUTH_EMAIL_NOT_VERIFIED" });
    await expect(sessions.get()).resolves.toBeNull();
    expect(sessionCookieCalls).toHaveLength(0);
  });

  it("never gives a session to an address nobody has confirmed, even when the browser does not ask for that check", async () => {
    const { auth, sessions, sessionCookieCalls } = setup();
    auth.verifyIdToken = async () => ({ ...decoded, email_verified: false });
    const provider = new FirebaseAuthProvider({ auth, sessions });

    await expect(provider.signInWithEmail({ email: "user@example.com", idToken: "id-token" })).resolves.toMatchObject({ email: "user@example.com", emailVerified: false });
    await expect(provider.signInWithGoogle({ idToken: "id-token" })).resolves.toMatchObject({ emailVerified: false });
    expect(sessionCookieCalls).toHaveLength(0);
    await expect(sessions.get()).resolves.toBeNull();
  });

  it("does not accept a session given out before the address was confirmed", async () => {
    const { auth, sessions } = setup();
    auth.verifySessionCookie = async () => ({ ...decoded, email_verified: false });
    await sessions.set("older-session-cookie");
    await expect(new FirebaseAuthProvider({ auth, sessions }).getCurrentIdentity()).resolves.toBeNull();
  });

  it("closes the session on the server: a copy of the cookie opens nothing after signing out", async () => {
    const { auth, sessions } = setup();
    const provider = new FirebaseAuthProvider({ auth, sessions });
    await provider.signInWithGoogle({ idToken: "id-token" });
    const copy = (await sessions.get())!;
    await provider.signOut();
    await sessions.set(copy);
    await expect(new FirebaseAuthProvider({ auth, sessions }).getCurrentIdentity()).resolves.toBeNull();

    // Signing in again works, also when the new cookie is the same one.
    await provider.signInWithGoogle({ idToken: "id-token" });
    await expect(provider.getCurrentIdentity()).resolves.toMatchObject({ providerUserId: "firebase-user-1" });
  });

  it("loads and clears the Firebase session without using the development cookie", async () => {
    const { auth, sessions } = setup();
    const provider = new FirebaseAuthProvider({ auth, sessions });
    await provider.signInWithGoogle({ idToken: "id-token" });

    await expect(provider.getCurrentIdentity()).resolves.toMatchObject({ providerUserId: "firebase-user-1" });
    await provider.signOut();
    await expect(provider.getCurrentIdentity()).resolves.toBeNull();
  });

  it("logs only the error code when a stored session is rejected", async () => {
    const { auth, sessions } = setup();
    await sessions.set("signed-session-cookie");
    auth.verifySessionCookie = async () => {
      throw Object.assign(new Error("decoding signed-session-cookie for user@example.com"), { code: "auth/session-cookie-revoked" });
    };
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);

    await expect(new FirebaseAuthProvider({ auth, sessions }).getCurrentIdentity()).resolves.toBeNull();

    expect(warn).toHaveBeenCalledWith("firebase session rejected", "auth/session-cookie-revoked");
    expect(JSON.stringify(warn.mock.calls)).not.toMatch(/signed-session-cookie|example\.com/);
    warn.mockRestore();
  });
});
