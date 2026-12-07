import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";

const signInWithRedirect = vi.hoisted(() => vi.fn());
const getRedirectResult = vi.hoisted(() => vi.fn());
const getApps = vi.hoisted(() => vi.fn(() => [{ name: "app" }]));
const initializeApp = vi.hoisted(() => vi.fn(() => ({ name: "initialized-app" })));
const getAuth = vi.hoisted(() => vi.fn(() => "auth"));
const signOut = vi.hoisted(() => vi.fn());
const sendEmailVerification = vi.hoisted(() => vi.fn());
const sendPasswordResetEmail = vi.hoisted(() => vi.fn());
const signInWithEmailAndPassword = vi.hoisted(() => vi.fn());

vi.mock("firebase/app", () => ({
  getApps,
  initializeApp,
}));

vi.mock("firebase/auth", () => ({
  createUserWithEmailAndPassword: vi.fn(),
  getAuth,
  getRedirectResult,
  GoogleAuthProvider: class GoogleAuthProvider {},
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithRedirect,
  signOut,
}));

import {
  getFirebaseGoogleRedirectResult,
  resendFirebaseVerificationEmail,
  sendFirebasePasswordReset,
  sendFirebaseVerificationEmail,
  signInWithFirebaseCredential,
  startFirebaseGoogleRedirect,
  signOutFirebaseUser,
} from "../../src/modules/auth/firebase-client";
import { getFirebaseClientConfig } from "../../src/modules/auth/firebase-config";

const config = {
  apiKey: "api-key",
  authDomain: "example.firebaseapp.com",
  projectId: "example",
  appId: "app-id",
};

const runtimeEnv = (values: Record<string, string>) => values as NodeJS.ProcessEnv;

function mockTabStorage() {
  const storage = new Map<string, string>();
  vi.stubGlobal("window", {
    sessionStorage: {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => storage.set(key, value),
      removeItem: (key: string) => storage.delete(key),
    },
    location: { hostname: "localhost" },
  });
  onTestFinished(() => { vi.unstubAllGlobals(); });
}

describe("Firebase Google authentication", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("starts authentication with a redirect without opening a popup", async () => {
    signInWithRedirect.mockResolvedValue(undefined);

    await expect(startFirebaseGoogleRedirect(config)).resolves.toBeUndefined();
    expect(signInWithRedirect).toHaveBeenCalledOnce();
    expect(signInWithRedirect.mock.calls[0]?.[0]).toBe("auth");
  });

  it.each(["ledgerharbour.vercel.app", "ledgerharbour.pages.dev"])(
    "uses the production origin %s for Firebase redirect helpers",
    async (hostname) => {
      vi.stubGlobal("window", { location: { hostname } });
      getApps.mockReturnValueOnce([]);

      await startFirebaseGoogleRedirect(config);

      expect(initializeApp).toHaveBeenCalledWith({ ...config, authDomain: hostname });
      vi.unstubAllGlobals();
    },
  );

  it("reads the Google result after returning from the redirect", async () => {
    const credential = { user: { email: "user@example.com" } };
    getRedirectResult.mockResolvedValue(credential);

    await expect(Promise.all([
      getFirebaseGoogleRedirectResult(config),
      getFirebaseGoogleRedirectResult(config),
    ])).resolves.toEqual([credential, credential]);
    expect(getRedirectResult).toHaveBeenCalledOnce();
    expect(getRedirectResult).toHaveBeenCalledWith("auth");

    await getFirebaseGoogleRedirectResult(config);
    expect(getRedirectResult).toHaveBeenCalledTimes(2);
  });

  it("reports a missing Google result once after starting a redirect", async () => {
    mockTabStorage();
    signInWithRedirect.mockResolvedValue(undefined);
    getRedirectResult.mockResolvedValue(null);

    await expect(getFirebaseGoogleRedirectResult(config)).resolves.toBeNull();
    await startFirebaseGoogleRedirect(config);
    const results = await Promise.allSettled([
      getFirebaseGoogleRedirectResult(config),
      getFirebaseGoogleRedirectResult(config),
    ]);
    expect(results).toEqual([
      { status: "rejected", reason: expect.objectContaining({ name: "AuthError" }) },
      { status: "rejected", reason: expect.objectContaining({ name: "AuthError" }) },
    ]);
    await expect(getFirebaseGoogleRedirectResult(config)).resolves.toBeNull();
  });

  it("clears the attempt when starting the redirect fails", async () => {
    mockTabStorage();
    signInWithRedirect.mockRejectedValueOnce(new Error("Synthetic launch failure"));
    getRedirectResult.mockResolvedValue(null);

    await expect(startFirebaseGoogleRedirect(config)).rejects.toThrow("Synthetic launch failure");
    await expect(getFirebaseGoogleRedirectResult(config)).resolves.toBeNull();
  });

  it("passes the redirected ID token through the application provider", async () => {
    const getIdToken = vi.fn().mockResolvedValue("id-token");
    const signInWithGoogle = vi.fn().mockResolvedValue({ email: "user@example.com" });

    await signInWithFirebaseCredential({ user: { getIdToken } }, signInWithGoogle);

    expect(signInWithGoogle).toHaveBeenCalledWith({ idToken: "id-token" });
  });

  it("clears the Firebase client session after a registration", async () => {
    await signOutFirebaseUser(config);

    expect(signOut).toHaveBeenCalledWith("auth");
  });

  it("does not try to clear Firebase when no client app or config exists", async () => {
    getApps.mockReturnValueOnce([]);

    await expect(signOutFirebaseUser()).resolves.toBeUndefined();

    expect(signOut).not.toHaveBeenCalled();
  });

  it("derives a complete Firebase client config from server-provided public values", () => {
    expect(getFirebaseClientConfig(runtimeEnv({
      AUTH_MODE: "firebase",
      NEXT_PUBLIC_FIREBASE_API_KEY: config.apiKey,
      NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN: config.authDomain,
      NEXT_PUBLIC_FIREBASE_PROJECT_ID: config.projectId,
      NEXT_PUBLIC_FIREBASE_APP_ID: config.appId,
    }))).toEqual(config);
  });

  it("returns no Firebase client config when a public value is missing", () => {
    expect(getFirebaseClientConfig(runtimeEnv({
      AUTH_MODE: "firebase",
      NEXT_PUBLIC_FIREBASE_API_KEY: config.apiKey,
      NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN: config.authDomain,
      NEXT_PUBLIC_FIREBASE_PROJECT_ID: config.projectId,
    }))).toBeUndefined();
  });
});

describe("Firebase verification and reset emails", () => {
  const authObject = () => ({ languageCode: null as string | null });

  beforeEach(() => {
    vi.clearAllMocks();
    vi.unstubAllEnvs();
    getAuth.mockImplementation((() => authObject()) as never);
  });

  afterEach(() => {
    getAuth.mockImplementation(() => "auth");
  });

  it("sends the verification email to the freshly created user", async () => {
    const auth = authObject();
    getAuth.mockReturnValueOnce(auth as never);
    const user = { email: "owner@example.com" };

    await expect(sendFirebaseVerificationEmail(config, { user } as never, "es")).resolves.toBe("sent");

    expect(sendEmailVerification).toHaveBeenCalledWith(user);
    expect(auth.languageCode).toBe("es");
  });

  it("skips every mail in the deterministic test adapter and calls nothing", async () => {
    vi.stubEnv("NEXT_PUBLIC_FIREBASE_TEST_ADAPTER", "true");

    await expect(sendFirebaseVerificationEmail(config, { user: {} } as never, "en")).resolves.toBe("skipped");
    await expect(resendFirebaseVerificationEmail(config, "a@b.co", "pw", "en")).resolves.toBe("skipped");
    await expect(sendFirebasePasswordReset(config, "a@b.co", "en")).resolves.toBe("skipped");

    expect(sendEmailVerification).not.toHaveBeenCalled();
    expect(sendPasswordResetEmail).not.toHaveBeenCalled();
    expect(signInWithEmailAndPassword).not.toHaveBeenCalled();
    expect(getAuth).not.toHaveBeenCalled();
  });

  it("resend signs in, sends, and signs out", async () => {
    const auth = authObject();
    getAuth.mockReturnValueOnce(auth as never);
    const user = { emailVerified: false };
    signInWithEmailAndPassword.mockResolvedValue({ user });

    await expect(resendFirebaseVerificationEmail(config, "a@b.co", "pw", "en")).resolves.toBe("sent");

    expect(signInWithEmailAndPassword).toHaveBeenCalledWith(auth, "a@b.co", "pw");
    expect(sendEmailVerification).toHaveBeenCalledWith(user);
    expect(signOut).toHaveBeenCalledWith(auth);
  });

  it("resend does not send to a verified address", async () => {
    signInWithEmailAndPassword.mockResolvedValue({ user: { emailVerified: true } });

    await expect(resendFirebaseVerificationEmail(config, "a@b.co", "pw", "en")).resolves.toBe("already-verified");

    expect(sendEmailVerification).not.toHaveBeenCalled();
    expect(signOut).toHaveBeenCalledOnce();
  });

  it("resend signs out even when the send throws", async () => {
    signInWithEmailAndPassword.mockResolvedValue({ user: { emailVerified: false } });
    sendEmailVerification.mockRejectedValue(new Error("auth/too-many-requests"));

    await expect(resendFirebaseVerificationEmail(config, "a@b.co", "pw", "en")).rejects.toThrow("auth/too-many-requests");

    expect(signOut).toHaveBeenCalledOnce();
  });

  it("sends the password reset email for the given address", async () => {
    const auth = authObject();
    getAuth.mockReturnValueOnce(auth as never);

    await expect(sendFirebasePasswordReset(config, "a@b.co", "es")).resolves.toBe("sent");

    expect(sendPasswordResetEmail).toHaveBeenCalledWith(auth, "a@b.co");
    expect(auth.languageCode).toBe("es");
  });
});
