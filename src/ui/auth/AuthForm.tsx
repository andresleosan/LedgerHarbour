"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";

import { AUTH_ERROR_CODES, AuthError } from "@/modules/auth/auth-errors";
import {
  createAuthProviderFromActions,
  type AuthProvider,
  type AuthProviderActions,
} from "@/modules/auth/auth-provider";
import {
  getFirebaseGoogleRedirectResult,
  resendFirebaseVerificationEmail,
  sendFirebasePasswordReset,
  sendFirebaseVerificationEmail,
  signInWithFirebaseCredential,
  signInWithFirebaseEmail,
  startFirebaseGoogleRedirect,
  signOutFirebaseUser,
  type FirebaseClientConfig,
  type FirebaseMailResult,
} from "@/modules/auth/firebase-client";
import { messages } from "@/i18n/config";
import { resolveNextPath } from "@/modules/auth/post-login-next";
import EntryShell from "@/ui/entry/EntryShell";
import entry from "@/ui/entry/entry.module.css";
import { Button, ButtonLink, Field, Notice, PageHeader, TextInput, focusFirstInvalid, readDraft, writeDraft } from "@/ui/primitives";
import { useUrlLocale } from "@/ui/useUrlLocale";
import { authErrorKey, authErrorTarget, type AuthErrorKey } from "./auth-error-key";
import { navigateAfterSuccessfulLogin } from "./post-login-navigation";
import styles from "./auth.module.css";

type AuthFormMode = "login" | "register";
type Busy = "email" | "google" | "resend" | "reset" | null;
type NoticeState = { tone: "error" | "success" | "warning"; text: string; action?: "resend" | "signInInstead" } | null;
type Registered = { email: string; mail: FirebaseMailResult | "failed" } | null;

interface AuthFormProps {
  mode: AuthFormMode;
  providerActions: AuthProviderActions;
  authMode?: "development" | "firebase";
  firebaseConfig?: FirebaseClientConfig;
}

const interpolate = (message: string, email: string) => message.replace("{email}", email);
/** The address just registered, for the sign-in page of this tab: it is not typed twice. */
const REGISTERED_EMAIL = "registered-email";
const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export default function AuthForm({ mode, providerActions, authMode = "firebase", firebaseConfig }: AuthFormProps) {
  const { locale, hrefFor, searchParams } = useUrlLocale();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [emailError, setEmailError] = useState<string | null>(null);
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const [notice, setNotice] = useState<NoticeState>(null);
  const [busy, setBusy] = useState<Busy>(null);
  const [registered, setRegistered] = useState<Registered>(null);
  const [provider] = useState<AuthProvider>(() => createAuthProviderFromActions(providerActions));
  const firebaseGoogleCompletionStarted = useRef(false);
  const formRef = useRef<HTMLFormElement>(null);
  const router = useRouter();
  const copy = messages[locale].auth;
  const isLogin = mode === "login";
  const loginCopy = copy.login;
  const registerCopy = copy.register;
  const isFirebase = authMode === "firebase";
  const isDeterministicFirebaseTest = isFirebase && process.env.NEXT_PUBLIC_FIREBASE_TEST_ADAPTER === "true";
  const { apiKey, authDomain, projectId, appId } = firebaseConfig ?? {};
  const googleNavigation = useRef({ locale, searchParams, router });

  useLayoutEffect(() => {
    googleNavigation.current = { locale, searchParams, router };
  }, [locale, searchParams, router]);

  // Coming back from Google with the browser's back button restores this page with the Google button still busy.
  useEffect(() => {
    const release = (event: PageTransitionEvent) => { if (event.persisted) setBusy(null); };
    window.addEventListener("pageshow", release);
    return () => window.removeEventListener("pageshow", release);
  }, []);

  useEffect(() => {
    if (authMode !== "firebase" || !apiKey || !authDomain || !projectId || !appId) return;
    let cancelled = false;

    void getFirebaseGoogleRedirectResult({ apiKey, authDomain, projectId, appId })
      .then(async (firebaseCredential) => {
        if (!firebaseCredential || cancelled) return;
        if (firebaseGoogleCompletionStarted.current) return;
        firebaseGoogleCompletionStarted.current = true;
        const identity = await signInWithFirebaseCredential(firebaseCredential, provider.signInWithGoogle);
        if (cancelled) return;
        if (!identity) {
          firebaseGoogleCompletionStarted.current = false;
          setNotice({ tone: "error", text: copy.missingIdentity });
          return;
        }
        setNotice({ tone: "success", text: interpolate(copy.login.signedIn, identity.email) });
        // The Server Action can re-render this page before returning the identity.
        const { locale, searchParams, router } = googleNavigation.current;
        const navigated = navigateAfterSuccessfulLogin({
          flow: "googleRedirectCompletion",
          mode,
          authMode,
          isDeterministicFirebaseTest,
          locale,
          currentSearchParams: searchParams,
        }, (destination) => router.replace(destination));
        if (navigated) setBusy("google");
      })
      .catch(() => {
        if (!cancelled) {
          firebaseGoogleCompletionStarted.current = false;
          setNotice({ tone: "error", text: copy.providerError });
        }
      });

    return () => { cancelled = true; };
  }, [apiKey, appId, authDomain, authMode, copy, isDeterministicFirebaseTest, mode, projectId, provider]);

  useEffect(() => {
    if (!isLogin) return;
    const address = readDraft<string>(REGISTERED_EMAIL);
    // What was typed before the page was listening wins.
    if (address && formRef.current?.querySelector<HTMLInputElement>('input[name="email"]')?.value === "") setEmail(address);
  }, [isLogin]);

  const clearFeedback = () => {
    setNotice(null);
    setEmailError(null);
    setPasswordError(null);
  };

  /** Shows the error in its own field, or in the notice above the button, and returns nothing. */
  const showError = (key: AuthErrorKey, address: string) => {
    const text = interpolate(copy[key], address);
    const target = authErrorTarget(key);
    if (target === "email") {
      flushSync(() => setEmailError(text));
      if (formRef.current) focusFirstInvalid(formRef.current);
    } else if (target === "password") {
      flushSync(() => setPasswordError(text));
      if (formRef.current) focusFirstInvalid(formRef.current);
    } else {
      setNotice({
        tone: "error",
        text,
        action: key === "emailNotVerified" ? "resend" : key === "emailInUse" ? "signInInstead" : undefined,
      });
    }
  };

  const handleEmailSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    clearFeedback();
    const address = email.trim();
    if (!emailPattern.test(address)) {
      showError("invalidEmail", address);
      return;
    }

    setBusy("email");
    let keepBusy = false;
    try {
      if (isFirebase && !firebaseConfig) throw new AuthError(AUTH_ERROR_CODES.PROVIDER_FAILURE);
      const firebaseCredential = isFirebase
        ? await signInWithFirebaseEmail(firebaseConfig!, address, password, !isLogin)
        : null;
      if (isFirebase && isLogin && firebaseCredential && !firebaseCredential.user.emailVerified) {
        await signOutFirebaseUser(firebaseConfig);
        throw new AuthError(AUTH_ERROR_CODES.EMAIL_NOT_VERIFIED);
      }
      const identity = await provider.signInWithEmail({
        email: firebaseCredential?.user.email ?? address,
        idToken: firebaseCredential ? await firebaseCredential.user.getIdToken() : undefined,
        requireVerified: isFirebase && isLogin,
      });

      if (!identity) {
        showError("missingIdentity", address);
        return;
      }

      if (!isLogin) {
        await provider.signOut();
        // A mail that cannot be sent never turns a created account into an error.
        let mail: FirebaseMailResult | "failed" = "skipped";
        if (isFirebase && firebaseCredential) {
          try {
            mail = await sendFirebaseVerificationEmail(firebaseConfig!, firebaseCredential, locale);
          } catch {
            mail = "failed";
          }
        }
        setRegistered({ email: identity.email, mail });
        writeDraft(REGISTERED_EMAIL, identity.email);
        setNotice(
          mail === "failed" ? { tone: "warning", text: registerCopy.sendFailed }
            : mail === "skipped" ? { tone: "success", text: interpolate(registerCopy.created, identity.email) }
              : null,
        );
        return;
      }

      writeDraft(REGISTERED_EMAIL, null);
      setNotice({ tone: "success", text: interpolate(loginCopy.signedIn, identity.email) });
      keepBusy = navigateAfterSuccessfulLogin({
        flow: "email",
        mode,
        authMode,
        isDeterministicFirebaseTest,
        locale,
        currentSearchParams: searchParams,
      }, (destination) => router.replace(destination));
    } catch (error) {
      showError(authErrorKey(error), address);
    } finally {
      if (!isLogin && isFirebase && firebaseConfig) {
        try {
          await signOutFirebaseUser(firebaseConfig);
        } catch {
          setRegistered(null);
          setNotice({ tone: "error", text: copy.providerError });
        }
      }
      if (!keepBusy) setBusy(null);
    }
  };

  const handleGoogleSignIn = async () => {
    clearFeedback();
    setBusy("google");
    let keepBusy = false;

    try {
      if (isFirebase && !firebaseConfig) throw new AuthError(AUTH_ERROR_CODES.PROVIDER_FAILURE);
      if (isFirebase) {
        await startFirebaseGoogleRedirect(firebaseConfig!);
        // The browser leaves for Google, so the button stays busy. The test adapter has nowhere to go.
        keepBusy = !isDeterministicFirebaseTest;
        return;
      }
      const identity = await provider.signInWithGoogle();

      if (!identity) {
        showError("missingIdentity", "");
        return;
      }
      setNotice({ tone: "success", text: interpolate(loginCopy.signedIn, identity.email) });
    } catch {
      if (isFirebase) firebaseGoogleCompletionStarted.current = false;
      showError("providerError", "");
    } finally {
      if (!keepBusy) setBusy(null);
    }
  };

  /** Sends the confirmation link again. Needs the address and password the person already typed. */
  const handleResend = async () => {
    if (!firebaseConfig) return;
    const address = registered?.email ?? email.trim();
    setNotice(null);
    setBusy("resend");
    try {
      const result = await resendFirebaseVerificationEmail(firebaseConfig, address, password, locale);
      setNotice({
        tone: "success",
        text: interpolate(result === "already-verified" ? copy.alreadyVerified : copy.resendDone, address),
      });
    } catch (error) {
      showError(authErrorKey(error), address);
    } finally {
      setBusy(null);
    }
  };

  const handleForgot = async () => {
    clearFeedback();
    const address = email.trim();
    if (!emailPattern.test(address)) {
      flushSync(() => setEmailError(loginCopy.resetNeedsEmail));
      if (formRef.current) focusFirstInvalid(formRef.current);
      return;
    }
    setBusy("reset");
    try {
      if (isFirebase && !firebaseConfig) throw new AuthError(AUTH_ERROR_CODES.PROVIDER_FAILURE);
      if (firebaseConfig) await sendFirebasePasswordReset(firebaseConfig, address, locale);
      setNotice({ tone: "success", text: interpolate(loginCopy.resetSent, address) });
    } catch (error) {
      // The answer never says whether an account exists for this address.
      const code = typeof error === "object" && error !== null && "code" in error ? (error as { code?: unknown }).code : undefined;
      if (code === "auth/user-not-found") setNotice({ tone: "success", text: interpolate(loginCopy.resetSent, address) });
      else showError(authErrorKey(error), address);
    } finally {
      setBusy(null);
    }
  };

  const sent = registered?.mail === "sent";
  // On the way to an invitation: the only page `next` may name.
  const invited = resolveNextPath(searchParams.get("next") ?? undefined) !== null;
  const formTitle = isLogin
    ? (invited ? loginCopy.inviteTitle : loginCopy.title)
    : (invited && !registered ? registerCopy.inviteTitle : registerCopy.title);
  const title = sent ? registerCopy.checkEmailTitle : formTitle;
  const description = registered
    ? (sent ? interpolate(registerCopy.checkEmailBody, registered.email) : undefined)
    : invited ? copy.inviteDescription : (isLogin ? undefined : registerCopy.description);
  const canResend = isFirebase && Boolean(firebaseConfig) && !isDeterministicFirebaseTest;
  const resendButton = (
    <Button variant="secondary" busy={busy === "resend"} busyLabel={copy.resendBusy} disabled={busy !== null} onClick={() => void handleResend()}>
      {copy.resendAction}
    </Button>
  );

  const googleButton = (
    <Button
      fullWidth
      busy={busy === "google"}
      busyLabel={loginCopy.googleBusy}
      disabled={busy !== null}
      onClick={() => void handleGoogleSignIn()}
    >
      {loginCopy.googleAction}
    </Button>
  );
  const divider = <div className={styles.divider} aria-hidden="true">{copy.separator}</div>;
  const aside = isLogin || invited ? undefined : (
    <ul className={entry.panelList}>
      {messages[locale].landing.capabilities.map((capability) => (
        <li key={capability.title}><strong>{capability.title}</strong>{capability.description}</li>
      ))}
    </ul>
  );

  return (
    <EntryShell layout="auth" aside={aside}>
      <PageHeader title={title} description={description} />
      {registered ? (
        <div className={styles.result}>
          {notice ? <Notice tone={notice.tone}>{notice.text}</Notice> : null}
          <div className="lh-actions">
            <ButtonLink href={hrefFor("/login")} variant="primary">{registerCopy.goToSignIn}</ButtonLink>
            {canResend && registered.mail !== "skipped" ? resendButton : null}
          </div>
        </div>
      ) : (
        // post: sent by the browser before the page listens, a form with no method puts the email and password in the address.
        <form ref={formRef} method="post" className={styles.form} onSubmit={handleEmailSubmit} noValidate aria-busy={busy !== null ? true : undefined}>
          {isLogin ? null : <>{googleButton}{divider}</>}
          <Field label={isLogin ? loginCopy.emailLabel : registerCopy.emailLabel} error={emailError}>
            {(control) => (
              <TextInput
                {...control}
                name="email"
                type="email"
                autoComplete="email"
                autoCapitalize="none"
                spellCheck={false}
                placeholder={isLogin ? loginCopy.emailPlaceholder : registerCopy.emailPlaceholder}
                value={email}
                onChange={(event) => setEmail(event.target.value)}
              />
            )}
          </Field>
          {isFirebase && (
            <Field label={copy.passwordLabel} hint={isLogin ? undefined : copy.passwordHint} error={passwordError}>
              {(control) => (
                <div className={styles.passwordRow}>
                  <TextInput
                    {...control}
                    name="password"
                    type={showPassword ? "text" : "password"}
                    autoComplete={isLogin ? "current-password" : "new-password"}
                    value={password}
                    onChange={(event) => setPassword(event.target.value)}
                  />
                  <Button
                    variant="quiet"
                    aria-pressed={showPassword}
                    aria-label={copy.showPassword}
                    disabled={busy !== null}
                    onClick={() => setShowPassword((current) => !current)}
                  >
                    {showPassword ? copy.hideShort : copy.showShort}
                  </Button>
                </div>
              )}
            </Field>
          )}
          {isFirebase && isLogin && (
            <div className={styles.forgot}>
              <Button variant="quiet" busy={busy === "reset"} busyLabel={copy.resendBusy} disabled={busy !== null} onClick={() => void handleForgot()}>
                {loginCopy.forgotAction}
              </Button>
            </div>
          )}
          {notice ? (
            <Notice
              tone={notice.tone}
              action={
                notice.action === "resend" && canResend ? resendButton
                  : notice.action === "signInInstead" ? <ButtonLink href={hrefFor("/login")} variant="secondary">{copy.signInInstead}</ButtonLink>
                    : undefined
              }
            >
              {notice.text}
            </Notice>
          ) : null}
          <Button
            type="submit"
            variant="primary"
            fullWidth
            busy={busy === "email"}
            busyLabel={isLogin ? loginCopy.emailBusy : registerCopy.emailBusy}
            disabled={busy !== null}
          >
            {isLogin ? loginCopy.emailAction : registerCopy.emailAction}
          </Button>
          {isLogin ? <>{divider}{googleButton}</> : null}
        </form>
      )}
      <div className={styles.footer}>
        {registered ? null : isLogin && invited ? (
          <>
            <p>{loginCopy.registerPrompt}</p>
            <ButtonLink href={hrefFor("/register")} variant="secondary" fullWidth>{loginCopy.registerAction}</ButtonLink>
          </>
        ) : (
          <p>
            {isLogin ? loginCopy.registerPrompt : registerCopy.loginPrompt}{" "}
            <Link href={hrefFor(isLogin ? "/register" : "/login")}>
              {isLogin ? loginCopy.registerAction : registerCopy.loginAction}
            </Link>
          </p>
        )}
      </div>
    </EntryShell>
  );
}
