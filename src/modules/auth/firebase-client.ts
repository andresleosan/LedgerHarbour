"use client";

import { getApps, initializeApp, type FirebaseApp } from "firebase/app";
import {
  getAuth,
  getRedirectResult,
  GoogleAuthProvider,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  signInWithRedirect,
  signOut,
  type UserCredential,
} from "firebase/auth";
import type { AuthIdentity, GoogleSignInInput } from "./auth-provider";
import type { FirebaseClientConfig } from "./firebase-config";
import { AUTH_ERROR_CODES, AuthError } from "./auth-errors";
import type { SupportedLocale } from "../../i18n/config";

export type { FirebaseClientConfig } from "./firebase-config";

// Browsers that block third-party storage lose the redirect result when authDomain is another site,
// so production hosts serve Firebase's /__/auth helpers themselves (next.config.ts rewrites).
const sameOriginAuthHosts = new Set(["ledgerharbour.vercel.app", "ledgerharbour.pages.dev"]);

function firebaseApp(config: FirebaseClientConfig): FirebaseApp {
  const authConfig = typeof window !== "undefined" && sameOriginAuthHosts.has(window.location.hostname)
    ? { ...config, authDomain: window.location.hostname }
    : config;
  return getApps()[0] ?? initializeApp(authConfig);
}

const googleRedirectResults = new Map<string, Promise<UserCredential | null>>();
const googleRedirectPendingKey = "ledgerharbour:google-redirect-pending";

export interface FirebaseGoogleCredential {
  readonly user: {
    readonly email?: string | null;
    readonly emailVerified?: boolean;
    getIdToken(): Promise<string>;
  };
}

const testEmailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const isTestEnvironment = () => process.env.NEXT_PUBLIC_FIREBASE_TEST_ADAPTER === "true";
const testToken = (email: string) => `ledgerharbour-test-firebase:${encodeURIComponent(email.trim().toLowerCase())}`;

function deterministicCredential(email: string): FirebaseGoogleCredential {
  const normalized = email.trim().toLowerCase();
  if (!testEmailPattern.test(normalized)) throw new AuthError(AUTH_ERROR_CODES.INVALID_EMAIL);
  return {
    user: {
      email: normalized,
      emailVerified: true,
      getIdToken: async () => testToken(normalized),
    },
  };
}

function firebaseConfigKey(config: FirebaseClientConfig): string {
  return `${config.authDomain}:${config.projectId}:${config.appId}`;
}

function consumeGoogleRedirectAttempt(): boolean {
  try {
    const storage = window.sessionStorage;
    const wasPending = storage.getItem(googleRedirectPendingKey) === "1";
    if (wasPending) storage.removeItem(googleRedirectPendingKey);
    return wasPending;
  } catch {
    return false;
  }
}

export async function signInWithFirebaseEmail(config: FirebaseClientConfig, email: string, password: string, register: boolean): Promise<UserCredential> {
  if (isTestEnvironment()) return deterministicCredential(email) as UserCredential;
  const auth = getAuth(firebaseApp(config));
  return register ? createUserWithEmailAndPassword(auth, email, password) : signInWithEmailAndPassword(auth, email, password);
}

export async function startFirebaseGoogleRedirect(config: FirebaseClientConfig): Promise<void> {
  if (isTestEnvironment()) return;
  const auth = getAuth(firebaseApp(config));
  try {
    window.sessionStorage.setItem(googleRedirectPendingKey, "1");
  } catch {
    // Keep Google sign-in available when tab storage is blocked.
  }
  try {
    await signInWithRedirect(auth, new GoogleAuthProvider());
  } catch (error) {
    consumeGoogleRedirectAttempt();
    throw error;
  }
}

export async function getFirebaseGoogleRedirectResult(config: FirebaseClientConfig): Promise<UserCredential | null> {
  if (isTestEnvironment()) return null;
  const auth = getAuth(firebaseApp(config));
  const key = firebaseConfigKey(config);
  const existingResult = googleRedirectResults.get(key);
  if (existingResult) return existingResult;

  const wasPending = consumeGoogleRedirectAttempt();
  const result = getRedirectResult(auth)
    .then((credential) => {
      if (!credential && wasPending) throw new AuthError(AUTH_ERROR_CODES.PROVIDER_FAILURE);
      return credential;
    })
    .finally(() => googleRedirectResults.delete(key));
  googleRedirectResults.set(key, result);
  return result;
}

export async function signInWithFirebaseCredential(
  credential: FirebaseGoogleCredential,
  signInWithGoogle: (input: GoogleSignInInput) => Promise<AuthIdentity>,
): Promise<AuthIdentity> {
  return signInWithGoogle({ idToken: await credential.user.getIdToken() });
}

export async function signOutFirebaseUser(config?: FirebaseClientConfig): Promise<void> {
  if (isTestEnvironment()) return;
  const app = getApps()[0] ?? (config ? firebaseApp(config) : null);
  if (!app) return;
  await signOut(getAuth(app));
}

export type FirebaseMailResult = "sent" | "skipped" | "already-verified";

/** Call while the freshly created user is still signed in on the client. */
export async function sendFirebaseVerificationEmail(
  config: FirebaseClientConfig,
  credential: UserCredential,
  locale: SupportedLocale,
): Promise<FirebaseMailResult> {
  if (isTestEnvironment()) return "skipped";
  getAuth(firebaseApp(config)).languageCode = locale;
  await sendEmailVerification(credential.user);
  return "sent";
}

/** Signs in, sends unless already verified, always signs out again. */
export async function resendFirebaseVerificationEmail(
  config: FirebaseClientConfig,
  email: string,
  password: string,
  locale: SupportedLocale,
): Promise<FirebaseMailResult> {
  if (isTestEnvironment()) return "skipped";
  const auth = getAuth(firebaseApp(config));
  auth.languageCode = locale;
  try {
    const { user } = await signInWithEmailAndPassword(auth, email, password);
    if (user.emailVerified) return "already-verified";
    await sendEmailVerification(user);
    return "sent";
  } finally {
    await signOut(auth);
  }
}

export async function sendFirebasePasswordReset(
  config: FirebaseClientConfig,
  email: string,
  locale: SupportedLocale,
): Promise<FirebaseMailResult> {
  if (isTestEnvironment()) return "skipped";
  const auth = getAuth(firebaseApp(config));
  auth.languageCode = locale;
  await sendPasswordResetEmail(auth, email);
  return "sent";
}
