# Plan A: entry and admin

LedgerHarbour UI redesign, 2026-12-07. Group A covers the landing page, login, register, `/auth/continue`, the three onboarding pages, portfolio, `/invitations/accept` and the four platform admin pages. It is built after `00-shell-foundation.md` is merged, in parallel with groups B to F.

Everything here is a decision. Section and rule numbers such as "foundation 5.6" refer to `00-shell-foundation.md`, which is binding.

## 0. How to read this plan

- Paths are relative to the repository root. Commands are those of foundation 11.3.
- Mode: app UI (Operate) for every page except the landing page (Persuade). The incumbent look is kept and moved onto the foundation tokens. The cream ground (`#f8f4ec`), the second navy (`#10283d`) and the radial glows of the entry pages are replaced by `--lh-bg`, `--lh-ink` and a flat ground, so entry and app share one palette.
- Skill notes. `impeccable` reported no `PRODUCT.md` and asked for an interview; there is no user in this run, so the code is the design authority, as in the foundation plan. `critica-de-diseno` is for work against an external reference; there is none, so only its rule "numbers come from code, never from a screenshot" was applied.
- "Phone" is under 900 px and "narrow" is under 640 px, as in the foundation.
- The landing page is in this plan because foundation 2.2 gives `src/app/page.tsx` to group A, although the brief for this plan did not list it.

## 1. Critique claims checked against the code

| Claim | Result | Evidence |
|---|---|---|
| A-register-P0-1: registration cannot be completed | **Confirmed.** No `sendEmailVerification` and no `generateEmailVerificationLink` anywhere in `src`, `scripts` or `tests`; no server-side sender exists, so the critique's caveat does not apply. | `AuthForm.tsx:112-131`, `firebase-client.ts:73-77` |
| A-auth-continue-P1-1: fix by passing `includeInactive` | **Cause wrong, symptom right.** A business request creates no membership; the membership is created in `approveBusiness` (`platform-service.ts:419-426`), and `listBusinessesForUser` is driven by active memberships (`business-service.ts:405-412`). `includeInactive` would not return the pending business. The `/onboarding` destination is also pinned by `tests/unit/auth/post-login-destination.test.ts:64`. | Fix in 6.2: keep the route, show the requests on `/onboarding`. |
| A-portfolio-P2-4: "a pending request looks like a broken business" | **Wrong for pending.** For the same reason a pending or rejected request never appears on the requester's portfolio today. "Inactive" there can only mean suspended by the platform or switched off by the owner. | Fix in 8: requests are listed in their own block. |
| A-portfolio-P2-1: use the words "Owner Admin / Administrator" | **Fix wrong.** The foundation's role words are Owner, Manager, Bookkeeper, Accountant, Viewer (`humanLabel("role")`, foundation 5.10). Those are used, and the onboarding copy uses the same words. | |
| A-admin-P2-4: make the reason optional for Approve | **Fix wrong.** Every platform route requires a reason (`reason: z.string().trim().min(1)` in the approve route, `requireReason` in `platform-service.ts` for approve, reject, suspend, reactivate, add and remove). The reason stays required. The default end date is done. | |
| A-register-P1-2: hint "At least 8 characters" | **Number not sourced.** No password rule exists in the code. Firebase's default minimum is 6 (from the Firebase documentation, not verified against this project's console). The hint says 6; see operator check 12.3. | |
| A-invitations-accept-P1-1 and A-auth-continue-P1-2: fix in `/auth/continue` | **Half is outside group A.** The bare redirect is in `src/app/(app)/layout.tsx:19` and a layout cannot read the URL, so the path must come from `src/middleware.ts`. Both are foundation files. A's half is in 4; the other half is foundation request FR-1. | |
| A-landing-P1-2, A-admin-P1-5, A-portfolio-P1-2, -P1-3, -P2-2, -P2-5, -P2-6, A-invitations-accept-P2-1, A-onboarding-P2-4 (one locale toggle) | Confirmed, and **done by the foundation** (sections 3, 6, 8). No group A work beyond using the shared components. | |
| "The emulator path" (from the brief for this plan) | **There is none.** No Firebase emulator wiring exists (`connectAuthEmulator`, `firebase.json`, `.firebaserc`: no match). The two non-production paths are the deterministic test adapter (`NEXT_PUBLIC_FIREBASE_TEST_ADAPTER`, used by the e2e server) and `authMode="development"`. | `scripts/playwright-server.ts:17` |
| All other P0 and P1 claims of the critique | Confirmed against the code. | cited per page below |

## 2. Rules that differ for pages outside a shell

Landing, login, register and the three onboarding pages have no shell. For them:

- The page renders the only `<main id="main">`. "Root is a `<div>`" (foundation 10) applies only to portfolio, invitations and the admin pages.
- Login, register and onboarding are wrapped by a new `EntryShell` (2.1). The landing page keeps its own header.
- Success after an action is `Notice tone="success"`, not a toast (foundation 5.5).
- **At most one element with `role="status"` is in the DOM at any time on login and on create-business.** Thirty specs find the login result with an unscoped `page.getByRole("status")`. `Notice` (success, info, warning) and `LoadingState` all carry that role. Each page keeps a single `notice` state slot; no `LoadingState` is used on these pages; busy states are shown on the button.
- Layout CSS lives in CSS modules listed in section 11, with tokens only: no hex colour, no `<style>` element, no rule for buttons, inputs, errors, tables or dialogs.

### 2.1 `EntryShell` (new, `src/ui/entry/EntryShell.tsx`, client component)

```ts
interface EntryShellProps {
  layout: "auth" | "flow";       // auth: login and register. flow: onboarding pages
  accountEmail?: string;         // flow only: the signed-in address
  showSignOut?: boolean;         // flow only
  children: ReactNode;
}
```

- Reads the locale with `useUrlLocale()`. Renders a `<header>` and `<main id="main">`.
- Header, all widths: the logo (`/brand/ledgerharbour-logo.png`, rendered 60 by 40 px under 900 px and 108 by 72 px above) as a link to `/` with `aria-label` `auth.login.homeLabel` ("Go to home" / "Ir al inicio"), then the foundation `LanguageSwitcher` (links "English" and "Español"). With `layout="flow"`: also the account address as text and `OnboardingSignOut`.
- Under 640 px with `layout="flow"` the header is two rows: logo and Sign out; then the address (one line, ellipsis) and the language switcher.
- `layout="auth"` at 900 px and wider: two columns, 5fr and 7fr, inside `max-width: 67.5rem`. Left: a panel on `--lh-ink` with class `lh-on-dark`, the logo at 180 by 120 px and `auth.asideNote` in `--lh-ink-inverse`. Right: header row with the language switcher, then the content, `max-width: 28rem`. The coral rule is removed. Both logo links are in the markup; CSS shows exactly one per width (`display: none` on the header logo at 900 px and wider, on the panel under 900 px), so the strict locator `getByRole("link", { name: "Go to home" })` always matches one element.
- `layout="flow"`: one column, `max-width: 40rem`, centred, padding `--lh-space-4` under 640 px and `--lh-space-8` above.
- Heights use the two-line `100vh` then `100dvh` pattern.
- `.language-switcher` is styled by the foundation. If it turns out to be scoped to `.app-shell`, the builder reports it and does not restyle it.

## 3. Login (`/login`) and register (`/register`)

Files: `src/ui/auth/AuthForm.tsx`, `src/ui/auth/auth.module.css` (new), `src/ui/auth/auth-error-key.ts` (new), `src/ui/auth/post-login-navigation.ts`, `src/modules/auth/firebase-client.ts`. The two `page.tsx` files do not change.

### 3.1 Functions today and after

| # | Today | After |
|---|---|---|
| L1 | Brand logo, not a link | `EntryShell` logo, now also the home link |
| L2 | Home icon link to `/`, name "Go to home", keeps `locale` | The logo link, same accessible name and `href` |
| L3 | Language buttons with `aria-pressed`, `router.replace` | `LanguageSwitcher` links, "English" and "Español"; path and query kept |
| L4 | Work email field, `type=email`, `autoComplete=email`, placeholder, `aria-invalid`, `aria-describedby="auth-error"` | `Field` label "Work email" + `TextInput`, same attributes. `Field` generates the error id, so `#auth-error` no longer exists; tests find the message by its text and `role="alert"` |
| L5 | Password field (firebase mode only), `current-password` or `new-password`, paste allowed, label hard-coded "Password" | `Field` label `auth.passwordLabel`, same attributes, plus a show or hide toggle |
| L6 | "Continue with email": Firebase sign-in, unverified address rejected and signed out, server action, then `/auth/continue` | Same sequence. Busy state added. Unverified shows the resend action (3.3) |
| L7 | "Continue with Google": redirect flow, pending flag, completion on return | Unchanged, busy state added |
| L8 | Divider "or" | Kept, `auth.separator` |
| L9 | Error alert, five messages | Field errors under the field for email and password problems; `Notice tone="error"` directly above the submit button for the rest. Twelve messages (3.4) |
| L10 | Status "Signed in as {email}." | `Notice tone="success"`, same text, `role="status"` |
| L11 | Link "Create an account" to `/register`, keeps the query | Unchanged |
| L12 | Aside panel with the note | `EntryShell`, 900 px and wider |
| L13 | Focus ring, reduced motion | `base.css` |
| R1 | Register: Firebase create, server `signInWithEmail` with `requireVerified: false`, server sign-out, Firebase sign-out, text "Account ready for {email}." | Same sequence, plus the verification email before the Firebase sign-out (3.2). The form is replaced by a result panel |
| R2 | Link "Sign in" to `/login` | Unchanged; also the primary button of the result panel |
| R3 | No Google button on register | A line that links to the login page for Google (3.5) |
| new | | "Forgot your password?" (3.3); "Send the link again" |

### 3.2 P0: the verification email (A-register-P0-1)

Three functions are added to `src/modules/auth/firebase-client.ts`. `sendEmailVerification` and `sendPasswordResetEmail` are added to its `firebase/auth` import. Nothing existing changes.

```ts
export type FirebaseMailResult = "sent" | "skipped" | "already-verified";

/** Call while the freshly created user is still signed in on the client. */
export async function sendFirebaseVerificationEmail(
  config: FirebaseClientConfig, credential: UserCredential, locale: SupportedLocale,
): Promise<FirebaseMailResult>;

/** Signs in, sends unless already verified, always signs out again. */
export async function resendFirebaseVerificationEmail(
  config: FirebaseClientConfig, email: string, password: string, locale: SupportedLocale,
): Promise<FirebaseMailResult>;

export async function sendFirebasePasswordReset(
  config: FirebaseClientConfig, email: string, locale: SupportedLocale,
): Promise<FirebaseMailResult>;
```

- Each one returns `"skipped"` first when `isTestEnvironment()` is true. The adapter's credential is not a Firebase `User`, so nothing may be called on it.
- Each sets `getAuth(firebaseApp(config)).languageCode = locale` before sending, so the email is in the page's language.
- `sendEmailVerification(credential.user)` is called with no continue URL. A continue URL would need the host in Firebase's authorised domains; without one the link opens Firebase's own confirmation page and the person returns to the login page themselves.
- `resendFirebaseVerificationEmail`: `signInWithEmailAndPassword`; if `user.emailVerified` return `"already-verified"`, else send; `signOut` in a `finally`.

Sequence in `handleEmailSubmit` for register, firebase mode:

1. `signInWithFirebaseEmail(config, email, password, true)` (unchanged).
2. `provider.signInWithEmail(...)` then `provider.signOut()` (unchanged).
3. New: `mail = await sendFirebaseVerificationEmail(config, credential, locale)` inside its own `try`. A failure sets `mail = "failed"`. It never turns a created account into an error.
4. The existing `finally` signs the Firebase client out (unchanged, and it now runs after the send).
5. The form is replaced by the result panel.

| Path | `mail` | Result panel |
|---|---|---|
| Real Firebase | `sent` | Title `register.checkEmailTitle`, body `register.checkEmailBody`, primary `ButtonLink` "Go to sign in", secondary `Button` "Send the link again" |
| Real Firebase, send failed | `failed` | The same panel with `Notice tone="warning"` `register.sendFailed` above the buttons |
| Test adapter (e2e) | `skipped` | `Notice tone="success"` `register.created` ("Account ready for {email}. You can sign in now.") and "Go to sign in". True in this path: the adapter marks every address verified |
| `authMode="development"` | not called (`isFirebase` is false) | As the adapter row |

The password stays in component state while the panel is shown, so "Send the link again" can call `resendFirebaseVerificationEmail`. Its results: `sent` gives `Notice tone="success"` `resendDone`; `already-verified` gives `alreadyVerified`; an error gives the mapped message of 3.4.

### 3.3 Login: unverified address, forgotten password, busy state

- Unverified (A-login-P1-1): the existing branch still signs out and sets `emailNotVerified`. The `Notice tone="error"` shows the text and, in its `action`, `Button variant="secondary"` "Send the link again", which calls `resendFirebaseVerificationEmail` with the email and password still in the form.
- "Forgot your password?": `Button variant="quiet"` under the password field, firebase mode only. With an empty or invalid email it sets the email field error `resetNeedsEmail` and focuses the field. Otherwise it calls `sendFirebasePasswordReset` and shows `Notice tone="success"` `resetSent`. The wording does not say whether the account exists. In the adapter path the result is `skipped` and the same notice is shown.
- Busy (A-login-P1-3): one state `busy: "email" | "google" | "resend" | "reset" | null`. While it is set, every button of the form is disabled, the active one has `busy` and its `busyLabel`, and the form has `aria-busy="true"`.
- `navigateAfterSuccessfulLogin` returns `true` when it called `replace` and `false` otherwise. After a successful login `busy` stays set only when it returned `true`. In the adapter path it returns `false`, so the form stays usable; `tests/e2e/auth/login.spec.ts` submits a second time on the same page.
- Show password (A-login-P2-5): inside the `Field`'s `children`, the input and a `Button variant="quiet"` share one row (`display: grid; grid-template-columns: 1fr auto; gap: var(--lh-space-2)`). The button reads "Show" or "Hide", has `aria-pressed` and `aria-label` `showPassword`, and switches `type` between `password` and `text`.
- Validation before any network call: only the email. An empty or malformed email gives the field error `invalidEmail`, then `focusFirstInvalid(form)`. **The password is not checked on the client**: the e2e adapter path renders the password field, and the shared `signIn` helper and `login.spec.ts` leave it empty, so a client check would break every sign-in in the suite. Firebase reports a missing or weak password and table 3.4 maps it.

### 3.4 Error messages (A-login-P1-2, A-register-P1-2, A-login-P2-6)

`src/ui/auth/auth-error-key.ts` exports the pure `authErrorKey(error: unknown): AuthErrorKey`. It reads `error.code` when it is a string, otherwise falls back to `toAuthError(error).code`.

| Input | Key | Shown |
|---|---|---|
| `auth/invalid-email`, `AUTH_INVALID_EMAIL` | `invalidEmail` | email field |
| `auth/missing-password` | `missingPassword` | password field |
| `auth/weak-password`, `auth/password-does-not-meet-requirements` | `weakPassword` | password field |
| `auth/invalid-credential`, `auth/wrong-password`, `auth/user-not-found`, `auth/invalid-login-credentials` | `wrongCredentials` | notice |
| `auth/email-already-in-use` | `emailInUse` | notice, with `action` a `ButtonLink variant="secondary"` `signInInstead` to `/login` (a `Field` error is a plain string and cannot hold a link) |
| `auth/network-request-failed` | `offline` | notice |
| `auth/too-many-requests` | `tooManyAttempts` | notice |
| `AUTH_EMAIL_NOT_VERIFIED` | `emailNotVerified` | notice with the resend action |
| `AUTH_MISSING_IDENTITY` | `missingIdentity` | notice |
| anything else | `providerError` | notice |

`developmentUnavailable` keeps its key. A server rate-limit error still arrives as `providerError`; the server action does not expose a code and is not changed.

### 3.5 Layout

- 390 and 412: header 56 px (logo, language switcher). Then `PageHeader` (h1 28 px, description), the form in one column with `--lh-space-4` between fields, the submit button full width, the divider, the Google button full width (A-login-P2-2), the footer line. No navy block (A-login-P2-4). At 390 the Google button ends above the fold of 844 px.
- 1280: `EntryShell` `layout="auth"` (2.1). The form column is 28rem wide.
- Order inside the form: email field; password field (input with the Show button beside it) and, on register, the hint; "Forgot your password?" (login); the error notice; the submit button. Both labels sit 8 px above their inputs through `Field` (A-login-P2-1).
- Register adds under the button: `register.nextStep` (14 px, `--lh-ink-muted`), then "Have a Google account?" with the link `register.googleAction` to `/login` (A-register-P2-1). The Google redirect completes only on the login page (`AuthForm.tsx:62`), so the button itself is not copied to register.
- Primitives: `Field`, `TextInput`, `Button` (primary for submit, secondary for Google and resend, quiet for forgot and show), `ButtonLink`, `Notice`, `PageHeader`, `focusFirstInvalid`.

### 3.6 Copy (`auth` section of `en.json` and `es.json`)

Removed keys: `languageLabel`, `localeEnglish`, `localeSpanish`, `login.eyebrow`, `register.eyebrow`, `register.status`.

| Key | en | es |
|---|---|---|
| `login.title` | Sign in | Inicia sesión |
| `login.description` | Use the email and password of your LedgerHarbour account, or your Google account. | Usa el correo y la contraseña de tu cuenta de LedgerHarbour, o tu cuenta de Google. |
| `login.emailLabel`, `login.emailAction`, `login.googleAction`, `login.signedIn`, `login.homeLabel`, `login.registerPrompt`, `login.registerAction`, `separator`, `asideNote` | unchanged | unchanged |
| `login.emailBusy` | Signing in… | Iniciando sesión… |
| `login.googleBusy` | Opening Google… | Abriendo Google… |
| `login.forgotAction` | Forgot your password? | ¿Olvidaste tu contraseña? |
| `login.resetSent` | If {email} has an account, we have sent it a link to choose a new password. | Si {email} tiene una cuenta, le hemos enviado un enlace para elegir una contraseña nueva. |
| `login.resetNeedsEmail` | Write your email here first. | Escribe primero tu correo aquí. |
| `passwordLabel` | Password | Contraseña |
| `passwordHint` | At least 6 characters. | Al menos 6 caracteres. |
| `showPassword` / `showShort` / `hideShort` | Show password / Show / Hide | Mostrar contraseña / Mostrar / Ocultar |
| `emailNotVerified` | Confirm your email address before you sign in. Open the link we sent to {email}. | Confirma tu correo antes de iniciar sesión. Abre el enlace que enviamos a {email}. |
| `resendAction` / `resendBusy` | Send the link again / Sending… | Enviar el enlace otra vez / Enviando… |
| `resendDone` | We sent a new link to {email}. | Enviamos un enlace nuevo a {email}. |
| `alreadyVerified` | This address is already confirmed. You can sign in. | Este correo ya está confirmado. Ya puedes iniciar sesión. |
| `wrongCredentials` | The email or the password is not right. | El correo o la contraseña no son correctos. |
| `missingPassword` | Write your password. | Escribe tu contraseña. |
| `weakPassword` | That password is too short or too easy to guess. Use at least 6 characters. | Esa contraseña es demasiado corta o fácil de adivinar. Usa al menos 6 caracteres. |
| `emailInUse` / `signInInstead` | There is already an account with this email. / Sign in instead | Ya hay una cuenta con este correo. / Iniciar sesión con ella |
| `offline` | No connection. Check your internet and try again. | Sin conexión. Revisa tu internet e inténtalo de nuevo. |
| `tooManyAttempts` | Too many tries. Wait a few minutes and try again. | Demasiados intentos. Espera unos minutos e inténtalo de nuevo. |
| `providerError` | We could not sign you in right now. Try again in a moment. | No pudimos iniciar tu sesión ahora. Inténtalo de nuevo en un momento. |
| `missingIdentity` | We could not read your account details. Try again. | No pudimos leer los datos de tu cuenta. Inténtalo de nuevo. |
| `invalidEmail`, `developmentUnavailable` | unchanged | unchanged |
| `register.title` | Create your account | Crea tu cuenta |
| `register.description` | After this you can set up your business or ask to join one. | Después podrás dar de alta tu negocio o pedir unirte a uno. |
| `register.emailAction`, `register.emailLabel`, `register.loginPrompt`, `register.loginAction` | unchanged | unchanged |
| `register.emailBusy` | Creating your account… | Creando tu cuenta… |
| `register.checkEmailTitle` | Check your email | Revisa tu correo |
| `register.checkEmailBody` | We sent a link to {email}. Open it to confirm your address, then sign in. | Enviamos un enlace a {email}. Ábrelo para confirmar tu correo y luego inicia sesión. |
| `register.sendFailed` | Your account is created, but we could not send the confirmation email. Use "Send the link again". | Tu cuenta está creada, pero no pudimos enviar el correo de confirmación. Usa «Enviar el enlace otra vez». |
| `register.created` | Account ready for {email}. You can sign in now. | Cuenta lista para {email}. Ya puedes iniciar sesión. |
| `register.goToSignIn` | Go to sign in | Ir a iniciar sesión |
| `register.nextStep` | LedgerHarbour checks every new business before you can start working in it. | LedgerHarbour revisa cada negocio nuevo antes de que puedas trabajar en él. |
| `register.googlePrompt` / `register.googleAction` | Have a Google account? / Continue with Google on the sign-in page | ¿Tienes cuenta de Google? / Continúa con Google en la página de inicio de sesión |

The `publicMessages` in `auth-errors.ts` are not changed: `toAuthError` matches on them.

### 3.7 P2 not done

Terms and privacy links (A-register-P2-2): no such documents exist in the repository, so no link is invented. Only the "what happens next" line is added.

## 4. `/auth/continue`

Files: `src/app/(auth)/auth/continue/page.tsx`, `src/modules/auth/post-login-next.ts` (new), `src/app/(auth)/error.tsx` (new).

| # | Today | After |
|---|---|---|
| C1 | No session: redirect to `/login` with every query parameter | Unchanged (`next` is kept, so it survives the login) |
| C2 | Destination: platform member to `/admin`; an active business to `/portfolio`; else `/onboarding` | Unchanged. `resolvePostLoginDestination` and its unit test are not touched |
| C3 | Every query parameter copied to the destination, `locale` normalised | Same, except `next`, which is never copied |
| C4 | Server logging | Unchanged |
| new | | A valid `next` wins over C2 (A-auth-continue-P1-2) |

- `post-login-next.ts` exports the pure `resolveNextPath(raw: string | string[] | undefined): string | null`. It returns the value only when it is a single string, starts with `/`, does not start with `//`, contains no backslash and no control character, and its pathname (parsed with `new URL(raw, "http://local")`) is exactly `/invitations/accept`. That one path is the whole allowlist.
- With a session and a non-null result the page redirects to that path with its own query (the `token`) plus `locale`. Otherwise C2 applies.
- The login form needs no change: `withLocale` already carries every current parameter from `/login` to `/register` and to `/auth/continue`.
- `src/app/(auth)/error.tsx` (A-auth-continue-P2-1): a client error boundary that renders the foundation `RouteError` and, under it, `ButtonLink variant="secondary"` to `/login` with the text `auth.register.goToSignIn`.
- A-auth-continue-P1-1 is fixed on `/onboarding` (6.2).

## 5. Landing (`/`)

Files: `src/app/page.tsx`, `src/app/page.module.css`.

| # | Today | After |
|---|---|---|
| F1 | Logo link to `/`, label "LedgerHarbour, inicio" | Same link, label localised: `landing.homeLabel` |
| F2, F3 | Nav links to `#flujo` and `#capacidades` | Kept; hidden under 720 px as today |
| F4 | EN and ES links, hidden on phones by mistake | `LanguageSwitcher`, visible at every width (A-landing-P1-1) |
| F5 | "Enter" to `/login` | `ButtonLink variant="secondary"`, text "Sign in" |
| F6, F7 | CTAs to `/login` and `/register` | `ButtonLink` primary "Sign in" and secondary "Create account" |
| F8 | Reassurance line | Kept, 14 px, `--lh-ink-muted` |
| F9 | Sample "Control flow" card, three steps | Kept, inside the `#flujo` block |
| F10 | Section "A flow, not another inbox" | Heading and paragraph move into the hero's second column, above the card; `id="flujo"` on that column. The empty section is removed (A-landing-P2-5) |
| F11 | Three capability articles, `#capacidades` | Kept, without the "01 02 03" numbers and without the eyebrow (A-landing-P2-4) |
| F12 | Footer | Kept, outside `<main>` |
| F13 | Decorative grid background | Removed. It is decoration built from gradients, which the tokens exclude; it is not a function |
| F14 | Locale from `?locale=` | Unchanged |
| F15 | Focus ring, reduced motion | `base.css` |
| new | | `generateMetadata` in `page.tsx`: title `"{heroTitle} · LedgerHarbour"` |

- Structure: `<header>` (logo, nav), `<main id="main">` (hero, capabilities), `<footer>` as siblings (A-landing-P2-3). The nav is `aria-label` `landing.navLabel` ("Main" / "Principal").
- 390 and 412: header 56 px with logo, language switcher and "Sign in". Hero: h1 at `--lh-text-3xl`, description, the two buttons stacked full width (`lh-actions`), the reassurance line; then the `#flujo` column; then the capabilities in one column.
- 1280: hero in two columns (text left, `#flujo` column right), content `max-width: var(--lh-content-max)`; capabilities in three columns.
- Type and colour (A-landing-P1-3): every colour is a token (`--lh-bg` ground, `--lh-surface` cards, `--lh-ink` headings, `--lh-ink-muted` secondary text, `--lh-brand-strong` for the single hero eyebrow, which loses uppercase and letter-spacing). No size under `--lh-text-xs`. Only the hero h1 keeps its own size: `clamp(2.25rem, 6vw, 4rem)`. The monospace font is removed.
- Targets (A-landing-P2-1): every header link is at least 44 px high.
- `min-height: 100vh` gets the `100dvh` second line. `body` margin is reset by the foundation `base.css` (A-landing-P2-2); if the band is still visible the builder reports it.

Copy (`landing` section):

| Key | en | es |
|---|---|---|
| `homeLabel` (new) | LedgerHarbour, home | LedgerHarbour, inicio |
| `navLabel` (new) | Main | Principal |
| `nav.enter` | Sign in | Iniciar sesión |
| `primaryAction` | Sign in | Iniciar sesión |
| `ocrProposes` | We read the invoice for you | Leemos la factura por ti |
| `ocrDetails` | Amount, currency and category | Importe, moneda y categoría |
| chip text "OCR" (inline today) → `readChip` (new) | Read | Leída |
| `capabilitiesEyebrow`, `flowEyebrow` | removed | removed |

`heroTitle` in Spanish is corrected to "Menos bandeja de entrada. Más control." (the accent is missing today).

## 6. Onboarding (`/onboarding`, `/onboarding/create-business`, `/onboarding/join-business`)

Files: `src/app/onboarding/layout.tsx`, `page.tsx`, `create-business/page.tsx`, `join-business/page.tsx`, `onboarding.module.css` (new), `src/modules/tenancy/own-business-requests.ts` (new).

### 6.1 Shared

- `layout.tsx` stays `force-dynamic`, reads `getCurrentIdentity()` and wraps the children in `OnboardingFirebaseConfigProvider` and `EntryShell layout="flow" accountEmail={identity?.email} showSignOut`. It does not redirect a signed-out visitor (it does not today).
- This removes from all three pages: the inline `<style>`, the page-wide `button {}` rules (A-create-business-P2-1, A-join-business-P1-2), the three copies of the language buttons, and the eyebrows "LedgerHarbour workspace", "Owner Admin" and "Administrator access".
- Sign out is the foundation's `OnboardingSignOut` (secondary `Button`, 44 px). The address in the header fixes A-onboarding-P2-2.
- Child pages start with `PageHeader` with `back={{ href: hrefFor("/onboarding"), label: copy.title }}` (A-create-business-P2-2).

### 6.2 `/onboarding`

| # | Today | After |
|---|---|---|
| O1 | Language buttons | `EntryShell` |
| O2 | Sign out (Firebase, then the server action, then `/login`) | `EntryShell`, same component |
| O3 | Eyebrow, h1 "Set up your business", description | `PageHeader`, no eyebrow |
| O4, O5 | Two card links to create and join | Two `lh-card` links, each with a chevron on the right, the whole card the target, `:active` border `--lh-brand` (A-onboarding-P2-3). No hover lift |
| O6 | ">" glyphs | The chevron icon, `aria-hidden` |
| new | | "Your requests": the visitor's own business requests that are pending or rejected (A-auth-continue-P1-1) |

- The page becomes a server component. It reads the locale from `searchParams` (`resolveLocale`) and the identity from the session, and builds its links with `withLocale(path, new URLSearchParams(params), locale)`.
- `own-business-requests.ts` exports `listOwnBusinessRequests(actor, tenancyRepository): Promise<Array<{ id; name; status: "pending" | "rejected" }>>`. It resolves the user with `resolveOnboardingActor`, calls the existing `tenancyRepository.listBusinesses()`, and keeps those with `createdBy === userId` and status `pending` or `rejected`, newest first when a date exists, else by name. No repository method is added. It reads every business, which is acceptable at this size and noted in the report.
- With one or more requests, a section "Your requests" is shown **above** the two cards: one `lh-card` per request with the name, a `Badge` (`warning` "Waiting", `negative` "Not approved") and one line (`requestPending` or `requestRejected`). With none, nothing is rendered.
- Join requests that are still waiting are not listed: no repository method lists a person's join requests across businesses, and adding one is outside group A's files. Recorded in the report.
- Layout. 390 and 412: one column, cards full width, each at least 88 px high. 1280: the two cards side by side (`grid-template-columns: 1fr 1fr`) inside the 40rem column; requests full width.

### 6.3 `/onboarding/create-business`

| # | Today | After |
|---|---|---|
| B1, B2 | Language buttons, Sign out | `EntryShell` |
| B3 | Back link "LedgerHarbour / Set up your business" | `PageHeader` back "‹ Set up your business", 44 px |
| B4 | Eyebrow "Owner Admin", h1, description | `PageHeader`, no eyebrow |
| B5 | Business name input | `Field` label "Business name", hint `businessNameHint`, `TextInput` with `name="businessName"`, `autoComplete="organization"`, `maxLength={120}` |
| B6 | "Submit request": `POST /api/businesses`, disabled and "Submitting request..." while busy, empty-name check | `Button variant="primary"`, same label, `busy` and `busyLabel` |
| B7 | Error alert for four codes, below the button | `INVALID_BUSINESS_NAME` and `BUSINESS_REQUEST_DUPLICATE` are the `Field` error. `REPOSITORY_CONFLICT`, the generic and the network error are a `Notice tone="error"` directly above the button. `aria-invalid` only for the two field errors (A-create-business-P2-3) |
| B8 | Status text with the name and the raw id; form stays active | The form is replaced by a result panel (A-create-business-P1-1) |

Result panel: `Notice tone="success" title={createdTitle}` with the body `created` (contains the business name), then `lh-actions`: `ButtonLink variant="primary"` "Back to start" to `/onboarding`, where the request now shows as waiting, and `Button variant="secondary"` "Send another request", which restores the empty form. Focus moves to "Back to start".

The id is no longer visible. Because specs of other groups still read it from the status text (section 10.3), the notice also contains `<span hidden data-testid="business-id">{id}</span>`. A `hidden` element is not shown and not announced, but Playwright's `textContent()` includes it. It is removed once those specs read the id from the response.

Layout: one `lh-card`, 40rem. Field, then the button full width under 640 px and at its natural width above.

### 6.4 `/onboarding/join-business`

| # | Today | After |
|---|---|---|
| J1 to J4 | Language, Sign out, back, eyebrow, h1, description | As 6.3 |
| J5 | Search input, label "Search by business name" | `Field` + `TextInput` with `type="search"`, `enterKeyHint="search"`, `name="businessSearch"` |
| J6 | "Search businesses": search, then one status request per result | Same requests. Results are shown only after the status requests end (A-join-business-P2-1) |
| J7 | Result rows with a state label | One `lh-card` per result: name (16 px, weight 700) and the state line `<p class="result-state">` |
| J8 | Per-result action, disabled for pending, approved, unavailable | `Button variant="secondary"` "Request to join", or "Ask again" after a rejection. For pending, approved and unavailable **no button is rendered**; the state line says it (A-join-business-P2-2) |
| J9 | Status "Request submitted." | `Notice tone="success"`, text starts with "Request submitted." and names the business. It is rendered above the results |
| J10 | Eight error messages | `invalidSearch` is the `Field` error; the others are a `Notice tone="error"` above the results |
| J11 | Empty text, shown while typing | `EmptyState` shown only when `searched !== null && results.length === 0` (A-join-business-P1-1) |
| J12 | Mobile stack | `lh-row-actions` |

- New state `searched: string | null`, set to the trimmed query when a search response arrives and to `null` when a new search starts. The empty state and the count depend on it, never on the live input value.
- The results container is not a live region. One `<p aria-live="polite">` above it carries the count (`resultsCount`) (A-join-business-P2-3). It has no `role`, so it does not collide with the status notice.
- Under the description: `joinRoleNote` with the role word from `humanLabel("role", "administrator", locale)` (A-join-business-P2-4). The permissions of the role are not described here; the role glossary is shared work (foundation 13).
- Layout. 390 and 412: field then the search button full width; result cards full width, the button full width under the text. 1280: field and button on one row (`1fr auto`, aligned to the input); in a result card the button is on the right.

### 6.5 Copy (`onboarding` section)

Only the keys used by these three pages, portfolio and the invitation page are touched. The other keys of the section (`members*`, `settings*`, `danger*`, `transfer*`, `generalAdmin*` and so on) are used by group F's pages and stay as they are. A key is deleted only when `grep -rn "<key>" src` finds no other user.

| Key | en | es |
|---|---|---|
| `title`, `createAction`, `joinAction`, `createTitle`, `joinTitle`, `businessNameLabel`, `createButton`, `creating`, `searchLabel`, `searchButton`, `searching`, `requestButton`, `signOut`, `pendingStatus`, `rejectedStatus`, `approvedStatus`, `historyUnavailable`, all error keys | unchanged | unchanged |
| `description` | Create a new business, or ask to join one that already uses LedgerHarbour. | Crea un negocio nuevo o pide unirte a uno que ya usa LedgerHarbour. |
| `createDescription` | Tell us its name. LedgerHarbour checks every new business before you can start; you will see the answer here. | Dinos su nombre. LedgerHarbour revisa cada negocio nuevo antes de que puedas empezar; verás la respuesta aquí. |
| `joinDescription` | Find the business by its name and ask its owner to let you in. | Busca el negocio por su nombre y pide a su propietario que te deje entrar. |
| `businessNameHint` (new) | The name you put on your invoices. | El nombre que pones en tus facturas. |
| `createdTitle` (new) | Request sent | Solicitud enviada |
| `created` | We have your request for {name}. When LedgerHarbour approves it, you will find the business here. | Recibimos tu solicitud para {name}. Cuando LedgerHarbour la apruebe, verás el negocio aquí. |
| `backToStart` / `createAnother` (new) | Back to start / Send another request | Volver al inicio / Enviar otra solicitud |
| `requestsTitle` (new) | Your requests | Tus solicitudes |
| `requestWaiting` / `requestNotApproved` (new, badges) | Waiting / Not approved | En espera / No aprobada |
| `requestPending` (new) | LedgerHarbour is checking it. You do not need to do anything. | LedgerHarbour la está revisando. No tienes que hacer nada. |
| `requestRejected` (new) | It was not approved. | No se aprobó. |
| `requestSubmitted` | Request submitted. The owner of {name} will decide. | Solicitud enviada. El propietario de {name} decidirá. |
| `reapplyButton` | Ask again | Pedir de nuevo |
| `alreadyMember` | You already belong to this business. | Ya perteneces a este negocio. |
| `noResultsTitle` (new) | No business with that name | No hay ningún negocio con ese nombre |
| `noResults` | Check the spelling, or ask the owner for the exact name. | Revisa cómo se escribe o pide el nombre exacto al propietario. |
| `resultsCount` / `resultsCountOne` (new) | {count} businesses found / 1 business found | {count} negocios encontrados / 1 negocio encontrado |
| `joinRoleNote` (new) | You are asking to join as {role}. | Pides unirte como {role}. |
| removed after the grep check | `workspaceLabel`, `ownerRole`, `administratorAccess`, `activeBusiness`, `businessNamePlaceholder`, `searchPlaceholder`, `languageLabel`, `localeEnglish`, `localeSpanish`, `brand` | |

## 7. Invitation (`/invitations/accept`)

Files: `src/app/(app)/invitations/accept/page.tsx`, `src/app/api/invitations/accept/route.ts`, `src/modules/experience/invitation-preview.ts` (new).

| # | Today | After |
|---|---|---|
| I1 | App shell | Foundation shell (two tabs when no business is open) |
| I2 | h1 "Accept your invitation", intro | `PageHeader`; intro only when the preview is not available |
| I3 | Token from the URL, in `Suspense` with no fallback | Unchanged; the fallback stays empty, so no second `role="status"` appears |
| I4 | "Accept": `POST /api/invitations/accept`, disabled while busy or with no token | `Button variant="primary"` "Accept invitation", `busy`. With no token the button is not rendered (A-invitations-accept-P1-3) |
| I5 | Seven coded errors | Same seven texts, read from `members.accept.errors.*` (group F's section, read only), in a `Notice tone="error"` directly above the button |
| I6 | Status "You now have access." and link "Open the business" | `Notice tone="success"` naming the business, then `ButtonLink variant="primary"` "Open {business}" |
| new | | Preview: which business, which role, which account (A-invitations-accept-P1-2). Actions after an error (A-invitations-accept-P2-2) |

- `invitation-preview.ts` exports `previewInvitation(token, identity, deps): Promise<{ businessName: string; role: InvitationRole; emailMatches: boolean }>`. It hashes the token with SHA-256 exactly as `acceptInvitation` does, finds the record with `deps.invitations.findByTokenHash`, and throws the same `ExperienceError` codes for not found, used, revoked and expired, and not found for a business that is not operational. `emailMatches` uses the same test as `acceptInvitation`: the identity's email is verified and equals the invited one. It never returns the invited address. It writes nothing.
- `GET /api/invitations/accept?token=…` in the existing route file: identity required (401 without one). It always answers 200: `{ valid: true, businessName, role, emailMatches, email: identity.email }`, or `{ valid: false, code }` for an invitation error. A 4xx here would be logged by the browser as a console error and fail the diagnostics fixture on a page that works as designed. The POST is unchanged.
- Page states, in one `lh-card`:
  1. No token: `Notice tone="warning"` `missingToken`. No button.
  2. Loading the preview: the text `checking` in a plain `<p>`.
  3. Preview loaded: the line `previewLine` ("{business} invites you as {role}.", the role through `humanLabel("role")`), the line `roleNote`, the line `signedInAs` with the `email` of the GET response. When `emailMatches` is false: `Notice tone="warning"` `mismatch` and the button is not rendered. Otherwise the button.
  4. Preview answered `valid: false`: the code's text in `Notice tone="error"`, no button. If the preview request itself fails (network, 5xx), the page falls back to today's behaviour: the intro and the button, and the POST reports the error. For `ALREADY_MEMBER` after an accept attempt: a `ButtonLink` to `/portfolio`.
  5. Accepted: I6. The business name comes from the preview.
- Layout. 390 and 412: card full width, the button full width. 1280: card `max-width: 36rem`, the button at its natural width.
- The page stops importing `experience.module.css` (A-invitations-accept-P2-3).

Copy, new sub-object `onboarding.invitation` (group A does not edit `experience.json`):

| Key | en | es |
|---|---|---|
| `title` | Accept your invitation | Acepta tu invitación |
| `intro` | You were invited to read the books of a business. | Te invitaron a ver los libros de un negocio. |
| `checking` | Checking your invitation… | Comprobando tu invitación… |
| `previewLine` | {business} invites you as {role}. | {business} te invita como {role}. |
| `roleNote` | You will be able to read its books. | Podrás ver sus libros. |
| `signedInAs` | You are signed in as {email}. | Has iniciado sesión como {email}. |
| `mismatch` | This invitation is for a different email address. Sign out, then sign in with the address that received it. | Esta invitación es para otro correo. Cierra sesión y entra con el correo que la recibió. |
| `missingToken` | This link is incomplete. Open the link in your invitation email again. | Este enlace está incompleto. Abre de nuevo el enlace de tu correo de invitación. |
| `button` / `busy` | Accept invitation / Accepting… | Aceptar invitación / Aceptando… |
| `done` | You now have access. You can open {business}. | Ya tienes acceso. Puedes abrir {business}. |
| `open` | Open {business} | Abrir {business} |
| `toPortfolio` | Go to your businesses | Ir a tus negocios |

`tests/e2e/experience/members.spec.ts` (not group A's) clicks `getByRole("button", { name: "Accept" })`, a substring match that "Accept invitation" satisfies, and then expects a status containing "You now have access." (line 36), which the `done` text still contains. It only uses a valid token with the invited address, so the preview shows the button.

## 8. Portfolio (`/portfolio`)

Files: `src/app/(app)/portfolio/page.tsx`, `portfolio.module.css` (new). It reuses `own-business-requests.ts`.

| # | Today | After |
|---|---|---|
| P1 | Hero: eyebrow, h1 "Portfolio", description | `PageHeader`, no eyebrow, no dark hero block |
| P2 | Card per business: name, "Role: {role}" raw, badge, link "Open business" 21 px high | `lh-card`: name (h2), `Badge`, "Your role: {role}" through `humanLabel("role")`, and `ButtonLink` full width in the card, text "Open business" plus `<span class="sr-only">: {name}</span>` (A-portfolio-P1-1, -P2-1) |
| P2 | Inactive: badge and the word "Inactive" as a span | `Badge tone="neutral"` "Inactive" and the line `inactiveNote`. No link, no `aria-disabled` span |
| P3 | Empty: a sentence | `EmptyState` with the action `ButtonLink` to `/onboarding` |
| P4 | Locale from `?locale=`; `null` without a session | Unchanged. The inline `copy` object moves to `onboarding.portfolio` |
| P5 to P9 | Shell functions | Foundation (section 8 of its plan) |
| new | | "Waiting for approval": the visitor's own pending and rejected requests, the same cards as 6.2, under the business cards. This also answers group B's finding that a pending business "disappears" |

- `ButtonLink` variant: `primary` when exactly one active business is listed, `secondary` otherwise, so a view never has two primary buttons.
- The `EmptyState` is shown only when there are no businesses **and** no requests. With requests only, the requests block is shown alone.
- Layout. 390 and 412: one column of cards, `--lh-space-3` apart; no `min-height` on cards (A-portfolio-P2-3); name and badge on the first row, role under it, the button last. 1280: `grid-template-columns: repeat(auto-fill, minmax(18rem, 1fr))` at the full content width (A-portfolio-P2-7).
- The h1 stays "Portfolio" because the foundation's nav label for this page is "Portfolio" (foundation 3.2 label rule). A plainer pair, "Your businesses" / "Tus negocios", is suggested to the foundation owner in the report; this plan does not rename it.

Copy, new sub-object `onboarding.portfolio`:

| Key | en | es |
|---|---|---|
| `title` | Portfolio | Portfolio |
| `description` | Choose the business you want to work in. | Elige el negocio en el que quieres trabajar. |
| `open` | Open business | Abrir negocio |
| `roleLine` | Your role: {role} | Tu rol: {role} |
| `active` / `inactive` | Active / Inactive | Activo / Inactivo |
| `inactiveNote` | This business is switched off, so it cannot be opened. | Este negocio está desactivado y no se puede abrir. |
| `emptyTitle` | No businesses yet | Aún no tienes negocios |
| `emptyBody` | Create a business or ask to join one to start. | Crea un negocio o pide unirte a uno para empezar. |
| `emptyAction` | Set up your business | Configura tu negocio |
| `waitingTitle` | Waiting for approval | Esperando aprobación |

## 9. Platform admin (`/admin`, `/admin/businesses`, `/admin/projects`, `/admin/administrators`)

Files: `src/ui/platform/PlatformAdminPanel.tsx`, `src/ui/platform/AdminActionDialog.tsx` (new), `src/ui/platform/admin.module.css` (new), the four `page.tsx` files, `src/modules/platform/platform-summary.ts`. `src/ui/platform/ActionDialog.tsx` is deleted. `platform-date.ts` and `admin-data.ts` are unchanged.

### 9.1 Functions today and after

| # | Today | After |
|---|---|---|
| F1 to F5 | Shell: brand, four tabs, language, identity, Sign out, the two redirects | Foundation (3.7) |
| F6 | h1 "Platform administration" on all four routes, eyebrow | `/admin`: "Platform administration". Section routes: "Businesses", "Projects", "Administrators" (A-admin-P1-8). No eyebrow |
| F7 | One status `<select>` for every table | `Chips` per table, with that table's own statuses (9.3). On `/admin` there is no filter: it lists only what is waiting |
| F8 | Four summary cards on every route | `/admin` only: four cards, each a link to its section (A-admin-P2-2) |
| F9 | Feedback and error at the top of the page | Success is a toast. Errors are in the dialog or above the form button (A-admin-P1-1) |
| F10 | Businesses table, all statuses, on `/admin` and `/admin/businesses` | `/admin/businesses`: all, filterable. `/admin`: the pending ones |
| F11 | Projects table | `/admin/projects`: all. `/admin`: the pending ones |
| F12 | Add platform administrator form and table | `/admin/administrators`, section "Platform administrators" |
| F13 | Business administrators table | `/admin/administrators`, section "Business administrators". `/admin`: the pending ones |
| F14 | `ActionDialog`: focus, trap, Escape, restore, required date and reason | `AdminActionDialog` on `ConfirmDialog` (9.4) |
| F15 | Row buttons named "{Action} {name}" | Unchanged `aria-label` |
| F16 | One empty text | Two: nothing yet, nothing with this status (A-admin-P2-6) |
| F17 | Section count badges | A count in each section heading, counting that table's rows (A-admin-administrators-P2-1) |
| F18 | API mapping and `router.refresh()` | Unchanged, moved verbatim |
| F19 | Card table on phones | `DataTable` (A-admin-P1-3, -P2-7) |
| F20 | Route skeleton and error | Foundation |

Every action remains available: actions on records that are not pending moved from `/admin` to the section route.

### 9.2 Routes

- The four pages pass `section` as today and also `initialStatus`, read from `searchParams.status` and accepted only when it is one of that section's statuses.
- `/admin`, top to bottom: `PageHeader` (title, description); the four summary links in a grid (two columns under 640 px, four above; A-admin-P2-1), each showing the total, the name and "{n} waiting", linking to the section with `?status=pending` and the locale; then the section "Waiting for a decision" with up to three `DataTable`s (businesses, projects, business administrators), each rendered only when it has pending rows; with none at all, one `EmptyState` `nothingWaiting`.
- Section routes: `PageHeader` (the section name, its description); `Chips`; the `DataTable`.
- `/admin/administrators`: two `lh-card` sections, each with an h2 and its count. "Platform administrators": description, the add form, chips (All, Active, Inactive; A-admin-P2-3), table. "Business administrators": chips, table.
- Rows are ordered pending first, then by name.

### 9.3 Tables

All through `DataTable` with a visible caption equal to the section name ("Businesses", "Projects", "Platform administrators", "Administrators"), so `getByRole("table", { name })` keeps working. Where the caption would repeat the heading directly above it (the section routes), `captionHidden` is set. Statuses through `labelFrom(statusMap, value, copy.statusUnknown)`, where `statusMap` is built from the existing `platform` keys `pending`, `active`, `suspended`, `rejected`, `revoked`, `inactive`; badge tone: pending `warning`, active `positive`, inactive `neutral`, the rest `negative`. Roles through `humanLabel("role")`. Dates through the existing `formatPlatformDate`, and a date line is shown only when the date exists (A-admin-projects-P2-1).

| Table | Columns (primary first) | Filter statuses |
|---|---|---|
| Businesses | Business (name); Requested by; Status; Dates ("Activated {d}", "Service ends {d}"; for pending the text `waitingDecision`); actions | All, Pending, Active, Suspended, Rejected |
| Projects | Project (name); Business (name); Requested by; Status; Dates ("Requested {d}", "Activated {d}", "Reviewed {d}"); actions | All, Pending, Active, Suspended, Rejected |
| Platform administrators | Email; Status; Sign-in ("Has signed in" or "Has not signed in yet"); actions | All, Active, Inactive |
| Business administrators | Person (email, else `unknownPerson`); Business (name, and the business's status when it is not active); Role; Status; actions | All, Pending, Active, Suspended, Revoked |

- Names instead of ids (A-admin-P1-2, A-admin-businesses-P2-1): no internal id is rendered. Business names for projects and administrators are looked up in `summary.businesses` by id; a missing one shows `unknownBusiness`. "Requested by" is the email from a new field `requesters: Record<string, string>` (user id to email) added to `PlatformSummaryDto` in `platform-summary.ts`. It is filled with the existing optional `tenancyRepository.findUserById?.(id)` for each distinct `requesterId` of businesses and projects. A missing one shows `unknownPerson`. The field is additive; `/api/platform/summary` returns it too.
- The status column header is `platform.status` ("Status"), not "Filter by status" (A-admin-P1-4).
- Actions per row are at most two and sit in `lh-row-actions`: Approve `primary`; Reactivate `secondary`; Reject, Suspend, Revoke and Remove `secondary` (the danger tone is in the dialog, where the action happens). 44 px high (A-admin-P1-7). A row with no action shows nothing in the cell.
- Empty: with the filter on "All", `EmptyState` with the section's `empty…` text; otherwise `emptyFiltered` with the action "Show all", which resets the chips.

### 9.4 `AdminActionDialog`

A controlled `ConfirmDialog` (foundation 5.6) with children.

- `title`: `dialog.<action>.title` with the record's name, a question: "Approve {name}?".
- `body`: `dialog.<kind>.<action>` (table 9.6), one sentence saying what happens.
- `confirmLabel`: the action's verb (`platform.approve` and so on). `tone="danger"` for reject, suspend, revoke and remove; `"default"` for approve and reactivate.
- Children: for approving a business, `Field` "Service expiration date" with `TextInput type="date"`, **prefilled with today plus 12 months** (A-admin-P2-4) and carrying `autoFocus`; always, `Field` "Reason" with `Textarea maxLength={1000}` and the hint `reasonHint`, carrying `autoFocus` when there is no date field.
- `error`: the server's message, or `actionError`. The dialog stays open with the error above its buttons (A-admin-P1-1, A-admin-administrators-P1-1).
- `busy` while the request runs. `ConfirmDialog` has no busy label, so `confirmLabel` is `busy ? copy.saving : verb`.
- Validation is in `onConfirm`, because the native `required` check went away with the `<form>`: an empty reason sets the reason field error `reasonRequired`, an empty date sets `dateRequired`, and no request is sent.

Changes of behaviour, all accepted: a tap on the backdrop now cancels (it did not), except while busy; on a phone the buttons stack with Confirm first.

### 9.5 Add platform administrator

`Field` Email (`TextInput type="email"`, `maxLength={320}`, `autoComplete="off"`) and `Field` Reason (`TextInput`, `maxLength={1000}`), then `Button variant="primary"` "Add platform administrator". Empty fields give `Field` errors; a server error is a `Notice tone="error"` directly above the button; success clears the form and shows a toast. Under 640 px: one column, button full width. 640 px and wider: the two fields on one row, the button under them at its natural width. Inputs are 16 px through the primitives (A-admin-P1-6).

### 9.6 Copy (`platform` section)

| Key | en | es |
|---|---|---|
| `status` (new) | Status | Estado |
| `statusUnknown` (new) | Unknown status | Estado desconocido |
| `filterLabel` (new, the chips' label) | Show | Mostrar |
| `description` | Approve new businesses and projects, and manage who has access. | Aprueba negocios y proyectos nuevos y gestiona quién tiene acceso. |
| `waitingTitle` / `nothingWaiting` (new) | Waiting for a decision / Nothing is waiting for a decision. | Pendiente de decisión / No hay nada pendiente de decisión. |
| `waitingCount` (new) | {count} waiting | {count} en espera |
| `waitingDecision` (new) | Waiting for a decision | Pendiente de decisión |
| `requestedBy` (new; replaces `requesterOwner`) | Requested by | Solicitado por |
| `requested` (new) | Requested | Solicitado |
| `serviceExpires` | Service ends | El servicio termina |
| `unknownPerson` / `unknownBusiness` (new) | Unknown person / Unknown business | Persona desconocida / Negocio desconocido |
| `signIn` (new, column) | Sign-in | Acceso |
| `linked` (new) / `unlinked` | Has signed in / Has not signed in yet | Ya ha entrado / Aún no ha entrado |
| `businessAdministrators` (new, h2) | Business administrators | Administradores de negocios |
| `platformAdministratorSectionDescription` | Add a person by email. They get access the first time they sign in with that confirmed address. | Añade a una persona por su correo. Tendrá acceso la primera vez que entre con esa dirección confirmada. |
| `businessSectionDescription` | Every business, who asked for it and until when its service runs. | Todos los negocios, quién los pidió y hasta cuándo dura su servicio. |
| `projectSectionDescription` | Project requests from active businesses. | Solicitudes de proyectos de negocios activos. |
| `administratorSectionDescription` | People who manage a business, across all businesses. | Personas que gestionan un negocio, en todos los negocios. |
| `emptyBusinesses` / `emptyProjects` / `emptyPlatformAdministrators` / `emptyAdministrators` (new) | No businesses yet. / No projects yet. / No platform administrators yet. / No business administrators yet. | Aún no hay negocios. / Aún no hay proyectos. / Aún no hay administradores de plataforma. / Aún no hay administradores de negocios. |
| `emptyFiltered` / `showAll` (new; replace `empty`) | Nothing has this status. / Show all | No hay nada con este estado. / Mostrar todo |
| `reasonHint` | Say why. It is saved in the audit trail. | Di por qué. Queda guardado en la auditoría. |
| `reasonRequired` / `dateRequired` (new) | Write a reason. / Choose the date the service ends. | Escribe un motivo. / Elige la fecha en que termina el servicio. |
| `dialog.title.approve` … `.remove` (new, six) | Approve {name}? / Reject {name}? / Suspend {name}? / Reactivate {name}? / Revoke access for {name}? / Remove {name}? | ¿Aprobar {name}? / ¿Rechazar {name}? / ¿Suspender {name}? / ¿Reactivar {name}? / ¿Revocar el acceso de {name}? / ¿Quitar a {name}? |
| `dialog.business.approve` | The business becomes active and its owner can start working. | El negocio pasa a estar activo y su propietario puede empezar a trabajar. |
| `dialog.business.reject` | The request is turned down. The business is not opened. | La solicitud se rechaza. El negocio no se abre. |
| `dialog.business.suspend` | Nobody can work in this business until it is reactivated. Its data is kept. | Nadie puede trabajar en este negocio hasta que se reactive. Sus datos se conservan. |
| `dialog.business.reactivate` | The business becomes active again. | El negocio vuelve a estar activo. |
| `dialog.project.approve` / `.reject` / `.suspend` / `.reactivate` | The project becomes active. / The request is turned down. / Nobody can work on this project until it is reactivated. / The project becomes active again. | El proyecto pasa a estar activo. / La solicitud se rechaza. / Nadie puede trabajar en este proyecto hasta que se reactive. / El proyecto vuelve a estar activo. |
| `dialog.administrator.approve` / `.suspend` / `.revoke` | This person gets access to the business. / This person cannot enter the business until access is given back. / This person loses access to the business. | Esta persona obtiene acceso al negocio. / Esta persona no puede entrar en el negocio hasta que se le devuelva el acceso. / Esta persona pierde el acceso al negocio. |
| `dialog.platformAdministrator.remove` | {name} loses access to platform administration at once. | {name} pierde de inmediato el acceso a la administración de plataforma. |
| unchanged | `title`, `dashboard`, `businesses`, `projects`, `administrators`, `platformAdministrators`, the six status words, the six action verbs, `business`, `project`, `administrator`, `role`, `email`, `dates`, `activated`, `reviewed`, `actions`, `reason`, `serviceExpiration`, `cancel`, `saving`, `saved`, `actionError`, `addAdministrator`, and every key `PlatformShell` reads | |
| removed after the grep check | `eyebrow`, `statusFilter`, `allStatuses` (the chips use `showAll`), `requesterOwner`, `created`, `globalOperators`, `empty`, `noActions`, `confirmAction`, `confirmDescription`, `confirm`, `pendingQueue` | |

### 9.7 P2 not done

Search, sort controls and pagination (part of A-admin-P2-2): not built. Pending-first order and the status filter cover the decision queue; the rest is a new feature. A-admin-P2-8 (overflow cue on the platform tabs) is the foundation's file.

## 10. Tests

### 10.1 New unit tests

| File | Asserts |
|---|---|
| `tests/unit/firebase-client.test.ts` (extended; add `sendEmailVerification` and `sendPasswordResetEmail` to its `firebase/auth` mock) | `sendFirebaseVerificationEmail` calls `sendEmailVerification` with the credential's user and returns `"sent"`; with `NEXT_PUBLIC_FIREBASE_TEST_ADAPTER=true` it returns `"skipped"` and calls nothing. `resendFirebaseVerificationEmail` signs in, sends, signs out; returns `"already-verified"` without sending when the user is verified; signs out even when the send throws. `sendFirebasePasswordReset` calls `sendPasswordResetEmail` with the email |
| `tests/unit/auth/auth-error-key.test.ts` | every row of table 3.4 |
| `tests/unit/auth/post-login-next.test.ts` | accepts `/invitations/accept?token=abc`; rejects `//evil.example/invitations/accept`, `https://evil.example`, `/portfolio`, `/invitations/accept/../admin`, a value with a backslash, an array, `undefined` |
| `tests/unit/auth/post-login-continuation.test.ts` (extended) | `next` is never copied onto `/admin`, `/portfolio` or `/onboarding`; it is kept on the redirect to `/login` |
| `tests/unit/auth/post-login-navigation.test.ts` (extended) | returns `true` when it navigated, `false` in the adapter path and in register mode |
| `tests/unit/tenancy/own-business-requests.test.ts` | with the in-memory repository: a pending request of the actor is listed; one of another user is not; an approved one is not; a rejected one is |
| `tests/unit/experience/invitation-preview.test.ts` | a valid token returns the business name, the role and `emailMatches`; the same error codes as `acceptInvitation` for unknown, used, revoked and expired; nothing is written |
| `tests/unit/platform/platform-summary.test.ts` | `requesters` maps each requester id to an email |

`tests/unit/auth/post-login-destination.test.ts` must pass unchanged.

### 10.2 New browser tests

`tests/e2e/entry/entry-390.spec.ts`, `entry-412.spec.ts`, `entry-1280.spec.ts` and `tests/e2e/platform/admin-gates-390.spec.ts`, `admin-gates-412.spec.ts`, `admin-gates-1280.spec.ts`: one file per viewport with a shared body, as the foundation does. Each uses the `browserWithDiagnostics` fixture (no console error, page error or failed request) and `runUiGates(page, width)` on: `/`, `/login`, `/register`, `/onboarding`, `/onboarding/create-business`, `/onboarding/join-business`, `/portfolio`, `/invitations/accept` (no token), and the four admin routes, seeded with `design-seed.ts`. The gates are those of foundation 11.2: no sideways overflow, every target at least 44 by 44 px at 390 and 412, every input at least 16 px, no text under 12 px, one `main`, one `h1`, `html lang`, a page title that is not the default, no raw id. The 390 files also run each page once with `?locale=es`.

Function-preservation assertions, in the same bodies:

- Login: the label "Work email", the buttons "Continue with email" and "Continue with Google", a status containing "Signed in as", the link "Go to home" with `href="/?locale=en"`, the link "Create an account" with the locale kept. `page.getByRole("status")` matches exactly one element after sign-in. A malformed email shows "Enter a valid email address." in an element with `role="alert"` and the field has `aria-invalid="true"`. Signing in with the password left empty succeeds (the adapter path). "Forgot your password?" with an empty email focuses the email field; with an email it shows the reset notice. The Show button switches the field's `type`.
- Register: submitting a new address shows "Account ready for" and the link "Go to sign in"; the form fields are gone; `page.getByRole("status")` matches one element.
- Onboarding: both card links carry the locale; Sign out ends on `/login`; the header shows the signed-in address. After a business request, `/onboarding` lists the name with "Waiting", and `/auth/continue` still lands on `/onboarding`.
- Create business: the label "Business name" and the button "Submit request"; after submit a status contains the name and "Request sent", the name field is gone, "Back to start" leads to `/onboarding`; no visible text matches `business-`.
- Join business: typing without searching shows no empty text; a search with no match shows "No business with that name"; a match shows "Request to join"; after the request a status contains "Request submitted" and the row has no button.
- `/auth/continue?next=%2Finvitations%2Faccept%3Ftoken%3D<token>` with a session lands on `/invitations/accept?token=<token>&locale=en`; with `next=%2F%2Fevil.example` it lands on the normal destination and the final URL has no `next`.
- Invitation: with no token the text "This link is incomplete" is shown and no Accept button; with a valid token the business name and the role word are shown before accepting; after accepting, the link "Open {business}" leads to the dashboard.
- Portfolio: each active business has a link whose accessible name contains "Open business" and its name, 44 px high, to `/business/<id>?locale=en`; the role reads "Owner", not "owner admin".
- Admin: `/admin` shows the four summary links and the pending records; each section route has its own `h1`; the tables are found by `getByRole("table", { name })`; Approve on a pending business opens a dialog with a prefilled date and focus inside the dialog; confirming with an empty reason shows "Write a reason." and sends no request; a failed request (route fulfilled with a 409 in the test, with `allowConsoleError(/409/)` on the diagnostics fixture) shows its message inside the dialog; a successful one closes it and `expectToast(page, "Action saved.")`; the language is kept when moving between tabs (foundation, asserted here once).

### 10.3 Existing specs

Group A updates these, which are pinned to things this plan changes:

| Spec | Change |
|---|---|
| `tests/e2e/auth/login.spec.ts` | headings ("Sign in", "Create your account", "Inicia sesión"); language through `getByRole("link", { name: "Español" })` and "English"; the description text; `#auth-error` becomes `getByRole("alert")` |
| `tests/e2e/auth-onboarding/locale.spec.ts` | headings; `.locale-button` and `[aria-pressed]` become the two links with `aria-current`; the back link is found by its new name "Set up your business" |
| `tests/e2e/onboarding/logout.spec.ts` | heading only if it names a changed one |
| `tests/e2e/production/no-demo-copy.spec.ts` | landing links "ES" and "EN" become "Español" and "English"; the "Espanol" buttons become the link; the Spanish heading gets its accent ("Más control.") |
| `tests/e2e/smoke/app-starts.spec.ts:21` | the same Spanish heading with its accent |
| `tests/e2e/tenancy/onboarding.spec.ts` | `.flow-card`, `.back` and `p.result-state` selectors (the last becomes `.result-state`); "Business ID" becomes "Request sent"; the id is read with `page.waitForResponse` on `POST /api/businesses`; "Espanol" |
| `tests/e2e/platform/*.spec.ts` (six files) | the id from the response; `[data-testid='business-record']` and `[data-testid='platform-admin-record']` become `getByRole("row").filter({ hasText })`; the dialog's confirm button is found by its verb ("Approve", "Reject", "Suspend", "Reactivate", "Revoke", "Remove"); `toBeFocused()` on the date field stays valid through `autoFocus`, and if the primitive moves focus to a button the assertion becomes "the focused element is inside the dialog"; `admin-panel.spec.ts` looks for all-status tables on the section routes; `admin-mobile.spec.ts` uses the "Español" link and checks the three section headings on their own routes |

Accessible names the shared helpers depend on (foundation step 8): **all five are kept**: label "Work email", button "Continue with email", a status containing "Signed in as"; label "Business name", button "Submit request". Also kept, because other groups' specs use them: label "Search by business name", buttons "Search businesses" and "Request to join", a status containing "Request submitted", a button whose name contains "Accept", and the success status of create-business still containing the business name.

Not group A's files, listed in the report: `tests/e2e/tenancy/membership-administration.spec.ts:48,210` (group F) and `tests/e2e/helpers/business.ts:19` (foundation) read `business-…` from the status text. They keep passing through the hidden span of 6.3.

### 10.4 Manual checks that cannot be automated here

The e2e server runs the test adapter, so no browser test can prove that an email is sent. The unit tests of 10.1 prove the calls; the operator check in 12.3 proves the delivery.

## 11. Files the group A builder may edit

Pages and components:
- `src/app/page.tsx`, `src/app/page.module.css`
- `src/app/(auth)/auth/continue/page.tsx`, new `src/app/(auth)/error.tsx`
- `src/ui/auth/AuthForm.tsx`, `src/ui/auth/post-login-navigation.ts`, new `src/ui/auth/auth-error-key.ts`, new `src/ui/auth/auth.module.css`
- new `src/ui/entry/EntryShell.tsx`, new `src/ui/entry/entry.module.css`
- `src/app/onboarding/layout.tsx`, `src/app/onboarding/page.tsx`, `src/app/onboarding/create-business/page.tsx`, `src/app/onboarding/join-business/page.tsx`, new `src/app/onboarding/onboarding.module.css`
- `src/app/(app)/portfolio/page.tsx`, new `src/app/(app)/portfolio/portfolio.module.css`
- `src/app/(app)/invitations/accept/page.tsx`
- `src/app/(platform)/admin/page.tsx`, `businesses/page.tsx`, `projects/page.tsx`, `administrators/page.tsx`
- `src/ui/platform/PlatformAdminPanel.tsx`, new `src/ui/platform/AdminActionDialog.tsx`, new `src/ui/platform/admin.module.css`; delete `src/ui/platform/ActionDialog.tsx`

Logic and API routes:
- `src/modules/auth/firebase-client.ts` (three added exports and two added imports only)
- new `src/modules/auth/post-login-next.ts`
- new `src/modules/tenancy/own-business-requests.ts`
- new `src/modules/experience/invitation-preview.ts`
- `src/modules/platform/platform-summary.ts` (the added `requesters` field only)
- `src/app/api/invitations/accept/route.ts` (the added GET only)

Messages: the sections `landing`, `auth`, `onboarding` (only the keys of 6.5, 7 and 8) and `platform` of `src/i18n/messages/en.json` and `es.json`, both locales in the same commit, without reordering or reformatting the files.

Tests: the specs of 10.3's first table; new `tests/e2e/entry/*`, `tests/e2e/platform/admin-gates-*.spec.ts`; the unit tests of 10.1.

Not edited by group A: every file of foundation 2.1 (among them `src/app/layout.tsx`, `src/app/(app)/layout.tsx`, `src/app/(platform)/layout.tsx`, `src/middleware.ts`, `AppShell`, `PlatformShell`, `LanguageSwitcher`, `OnboardingSignOut`, `BusinessSwitcher`, the primitives, the style files, `ui.json`, `tests/e2e/helpers/*`); `src/modules/auth/auth-errors.ts`, `post-login-destination.ts`; `src/i18n/messages/*/experience.json`; `src/modules/experience/invitations.ts`; `src/modules/experience/ui/experience.module.css`; the two `(auth)` `page.tsx` files for login and register; `src/app/onboarding/actions.ts`; `src/ui/platform/platform-date.ts`; `src/app/(platform)/admin/admin-data.ts`.

## 12. Requests, steps and checks

### 12.1 Requests to the foundation owner

- **FR-1 (needed for A-invitations-accept-P1-1).** In `src/middleware.ts`, next to `x-lh-locale`, set the request header `x-lh-path` to `pathname + search`. In `src/app/(app)/layout.tsx`, when there is no session and that header's pathname is `/invitations/accept`, redirect to `/login?next=<encodeURIComponent(header)>` instead of `/login`. Group A's half (section 4) is harmless without it: the behaviour is then as today.
- **FR-2.** Confirm that the final gate's raw-id check reads visible text only (`innerText`, not `textContent`): the hidden span of 6.3 holds `business-…`. After group F's spec and `helpers/business.ts` read the business id from the response, tell group A's owner, who then removes the hidden span of 6.3.
- **FR-3 (suggestion).** Rename the nav label and the `h1` "Portfolio" to "Your businesses" / "Tus negocios".

### 12.2 Step list for the builder

Each step ends with its check.

1. Copy the two untracked Playwright helpers (foundation step 0). Check: `tests/e2e/foundation` runs.
2. `EntryShell` and its CSS module. Check: it renders on `/login` at 390 and 1280 with one `main`.
3. `firebase-client.ts` additions, `auth-error-key.ts`, their unit tests. Check: the unit files pass.
4. `AuthForm` on the primitives with sections 3.2 to 3.5; `auth` messages. Check: `tests/e2e/auth` after the edits of 10.3.
5. `post-login-next.ts`, `/auth/continue`, `(auth)/error.tsx`. Check: the three `tests/unit/auth/post-login-*` files.
6. `own-business-requests.ts`, the onboarding layout and three pages, `onboarding` messages. Check: `tests/e2e/tenancy/onboarding.spec.ts`, `tests/e2e/onboarding`, `tests/e2e/auth-onboarding`, and `tests/unit/auth/protected-layouts-dynamic.test.ts` (the onboarding layout keeps `export const dynamic = "force-dynamic"`).
7. Portfolio. Check: `tests/e2e/navigation` still passes.
8. `invitation-preview.ts`, the GET route, the invitation page. Check: `tests/e2e/experience/members.spec.ts` passes unchanged at each of its viewports.
9. `platform-summary.ts`, `AdminActionDialog`, `PlatformAdminPanel`, the four pages, `platform` messages. Check: `tests/e2e/platform`.
10. Landing. Check: `tests/e2e/production`, `tests/e2e/smoke`.
11. The new gate specs of 10.2, one viewport file at a time. Then `tests/unit/i18n/message-parity.test.ts`, the whole unit suite and `corepack pnpm lint`.
12. `grep -rn "<style\|#[0-9a-fA-F]\{3,6\}\b\|window.confirm\|100vh" src/app/page.tsx src/app/page.module.css "src/app/(auth)" src/app/onboarding "src/app/(app)/portfolio" "src/app/(app)/invitations" "src/app/(platform)/admin" src/ui/auth src/ui/entry src/ui/platform/PlatformAdminPanel.tsx src/ui/platform/AdminActionDialog.tsx src/ui/platform/admin.module.css` returns only `100vh` lines that are followed by a `100dvh` line.
13. Run `node /root/.claude/skills/impeccable/scripts/detect.mjs --json` once over the files of step 12 and fix what it reports in group A's files.

### 12.3 Operator checks (real Firebase project, cannot be run on this machine)

1. Register with a new address on a deployed build: the email arrives, in the page's language; its link confirms the address; the login then succeeds.
2. On the login page with an unconfirmed address: "Send the link again" delivers a second email.
3. "Forgot your password?" delivers a reset email.
4. Confirm the project's password policy in the Firebase console. If the minimum is not 6, change the number in `auth.passwordHint` and `auth.weakPassword`.
5. If email enumeration protection is on in the Firebase project, `auth/email-already-in-use` is never returned and the `emailInUse` message never shows; nothing breaks.
6. On an iPhone and an Android phone: no zoom when a field of these pages gets focus; the admin dialog's reason field stays visible with the keyboard open.

### 12.4 Noticed, not changed

- `src/app/(platform)/admin/projects/project-queue.tsx` is imported nowhere. It carries inline styles and English-only text. It is left in place for the cleanup step of the foundation.
- `/onboarding` can be opened without a session (the layout has no redirect); the API calls then answer 401. Not changed here.
