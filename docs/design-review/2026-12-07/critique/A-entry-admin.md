# Group A: entry and admin (design critique, 2026-12-07)

Scope: landing, login, register, auth-continue, onboarding, onboarding-create-business, onboarding-join-business, portfolio, invitations-accept, admin, admin-businesses, admin-projects, admin-administrators (13 pages).

## Method and limits

- Sources read: every page file named in the brief plus `src/ui/auth/AuthForm.tsx`, `src/ui/AppShell.tsx`, `src/ui/BusinessSwitcher.tsx`, `src/ui/LanguageSwitcher.tsx`, `src/ui/OnboardingSignOut.tsx`, `src/ui/RouteStates.tsx`, `src/ui/platform/*`, `src/app/layout.tsx`, the `(app)`, `(platform)` and `onboarding` layouts, `modules/auth/*` (firebase-client, auth-errors, post-login-destination), `modules/tenancy/portfolio-service.ts`, `modules/experience/ui/experience.module.css`, `i18n/messages/{en,es}.json`.
- Measurements: `slices/A-entry-admin.json` is the ground truth for touch targets, text size, overflow, bottom nav. All CSS values below come from source (file:line), never from pixels.
- axe-core was NOT run (package not installed). WCAG 2.2 checks were done by reading source and screenshots; contrast ratios were computed with the WCAG formula (`check-contraste.py`).
- WebKit/Safari did NOT run. Every iOS claim is labelled "source-inferred".
- No `-empty` screenshots exist for this group (none are business-data pages); empty states below are judged from source, and each says so.
- No screenshot of an open admin dialog, a populated join-business result list, a register success message, or an error message exists. Findings on those states are from source only and are labelled.
- `overflow` is false on all 39 measured rows. `overflowOffenders` entries (`div.page_backgroundGrid` on landing; visually hidden `th` on admin mobile) are clipped decorative or hidden elements, not bugs. `hiddenBehindNav` is 0 everywhere. No console errors or failed requests anywhere in the group.
- One process note: a scratch text file with the measurements was created in the scratchpad directory by shell redirection (outside the repo); no other file was written besides this one.

Severity key: P0 broken or blocking; P1 confusing or inaccessible; P2 polish.

---

## 1. landing (`/`)

**Purpose for the owner**: public front door. Tells a Jersey owner in one screen what LedgerHarbour is and sends them to sign in or create an account.

**Functions on the page (inventory)**
- F1 Brand logo link to `/` (keeps `locale`), `aria-label="LedgerHarbour, inicio"` (page.tsx:31).
- F2 Nav link "How it works" to `#flujo` (page.tsx:35).
- F3 Nav link "Capabilities" to `#capacidades` (page.tsx:36).
- F4 Language links EN / ES (`/?locale=en|es`, `aria-current="page"` on active) (page.tsx:38-39).
- F5 "Enter" nav button to `/login?locale=` (page.tsx:41).
- F6 Primary CTA "Enter workspace ->" to `/login` (page.tsx:53).
- F7 Secondary CTA "Create account" to `/register` (page.tsx:54).
- F8 Reassurance line (localNote) (page.tsx:56).
- F9 Illustrative "Control flow" card: three steps (Invoice received OK / OCR proposes data OCR / Ready to review 01), "Active" live badge, "Active business: Harbour Studio" footer; `aria-label` on the card (page.tsx:59-96). Static, not interactive.
- F10 Section "A flow, not another inbox" (anchor target `#flujo`) (page.tsx:99-105).
- F11 Section "The clarity your team needs" with three numbered capability articles (anchor `#capacidades`) (page.tsx:107-121).
- F12 Footer logo and description (page.tsx:123-128).
- F13 Decorative grid background, `aria-hidden` (page.tsx:28).
- F14 Locale resolved server-side from `?locale=` (default `en`) (page.tsx:9-10, 23).
- F15 Visible focus ring (3px coral, 4px offset) on brand, nav, CTAs, footer links (page.module.css:420-427); reduced-motion override (page.module.css:505-512).

**What works**
- Pure server HTML, no JS needed; h1 > h2 > h3 order is correct (page.tsx:48, 102, 110, 116).
- Fold on iPhone 390 shows h1, description and both CTAs without scrolling (`landing-iphone-390-fold.png`); CTAs are 50px high (`.primaryAction` min-height 50px, page.module.css:184).
- Body copy `--muted` #536572 on #f8f4ec is 5.51:1; teal #0b7772 on the same paper is 4.91:1; white on teal button is 5.39:1.
- No horizontal overflow at 390 or 412 (`overflow: false`).

**Problems**

- **A-landing-P1-1** Standard: language switch must stay reachable on mobile (WCAG 3.2.6 consistent help; owners read Spanish). Gap: `.nav a:not(.navAction) { display: none }` at max-width 720px (page.module.css:470-472) also hides the EN/ES links because they are `<a>` inside `.nav`; the pill around them stays as an empty rounded box next to "Enter". Fix: at <=720px hide only the two section links (give them a class) and keep EN/ES visible at 44px height. Evidence: `landing-iphone-390-fold.png` and `landing-android-412-fold.png` (empty pill left of "Enter"); measurement `ofInteractive: 4` on mobile vs 8 on desktop.
- **A-landing-P1-2** Standard: WCAG 3.1.1 language of page. Gap: `<html lang="es">` hard-coded (layout.tsx:15) while the default locale is `en` (i18n/config.ts `defaultLocale = "en"`) and the metadata is Spanish (layout.tsx:5-6). Screen readers pronounce English with a Spanish voice; search snippet shows Spanish for an English page. Fix: derive `lang` from the resolved locale (en default) and localise `metadata`. Evidence: layout.tsx:15, measurement `h1: "Less inbox. More control."`. Applies to every page in this group.
- **A-landing-P1-3** Standard: text contrast 4.5:1 (WCAG 1.4.3). Gap, all from CSS: `.localNote` #73838a on #f8f4ec = 3.58:1 at .74rem (page.module.css:219-220); `.flowStep small` #73838a on #fffdf8 = 3.87:1 at .7rem (:293-298); `.flowIndex`/`.capabilityNumber` #91a5a5 on #fffdf8 = 2.54:1 at .68rem (:279-285); capabilities eyebrow coral #e47d6c on #f8f4ec = 2.57:1 at .72rem (:365-367). Fix: #5f6f76 (4.76:1 on #f8f4ec, 5.14:1 on #fffdf8) for the first three; #a04b3e (5.36:1) for the coral eyebrow. Evidence: measurement `minTextPx: 10.08`, `textUnder12px: 19` (mobile) / 21 (desktop).
- **A-landing-P2-1** Standard: touch target 44px (24px AA minimum, WCAG 2.5.8). Gap: "Enter" is 64x40; on desktop EN/ES links are 40x26, "How it works" 73x18, "Capabilities" 67x18. Fix: `.navAction` min-height 44px; `.localeLink` min-height 44px; nav links padding to 44px high. Evidence: `smallTargetSamples` (desktop 5 of 8; mobile 1 of 4: `a.page_navAction` 64x40).
- **A-landing-P2-2** Standard: no stray browser defaults. Gap: no `body { margin: 0 }` anywhere for this route (page.module.css has only `.page`; layout.tsx has no global CSS), so the default 8px body margin shows a lighter band around the paper-coloured page. Fix: `body { margin: 0; background: #f8f4ec }` for this route (the other pages inject this rule inline, e.g. AuthForm.tsx:193). Evidence: `landing-desktop-1280.png` and `landing-iphone-390.png` (visible band at the left and right edges).
- **A-landing-P2-3** Standard: landmarks. Gap: `<header>` and `<footer>` are children of `<main>` (page.tsx:27-129), so they lose banner/contentinfo roles; `<nav aria-label="Language">` labels the main navigation as "Language" (page.tsx:34) and the inner `<div aria-label>` has no role (page.tsx:37); brand `aria-label` is Spanish "inicio" on the English page (page.tsx:31). Fix: move header/footer outside `<main>`, `aria-label` the nav "Main", give the locale group `role="group"`, localise the brand label.
- **A-landing-P2-4** Standard: D8 anti-generic checklist. Gap: uppercase tracked eyebrow above each of three sections (page.tsx:47, 101, 109; `.eyebrow` letter-spacing .15em), identical 3-card numbered grid (page.module.css:369-380). Systemic within the group (every auth/onboarding page also opens with the same eyebrow). Fix: drop the eyebrow on the two lower sections and the "01/02/03" mono numbers; keep one eyebrow on the hero.
- **A-landing-P2-5** Standard: D1 content that earns its space. Gap: the "How it works" nav target is a section with one heading and one paragraph and about 84px padding top and bottom (`.flowSection`, page.module.css:332-338), no steps; the steps live in the hero card instead. In `landing-desktop-1280.png` roughly y=950-1300 is a heading plus a floating paragraph. Fix: move the 3-step card (F9) into that section or shorten the section to the paragraph under the hero.

**Mobile-specific problems**
- iOS (Safari and Chrome on iOS):
  - source-inferred: `.page { min-height: 100vh }` (page.module.css:12) is taller than the visible area while the Safari toolbar is shown; content is longer than a screen anyway so no visible gap.
  - source-inferred: no `viewport-fit=cover` anywhere (grep of `src` for `viewport` returns nothing), harmless on this page (no fixed bars).
  - Language switch missing: see A-landing-P1-1.
- Android (Chrome and Samsung Internet):
  - Same missing language switch at 412 (`landing-android-412-fold.png`). Only difference between 390 and 412 shots: hero text wraps one word later; docHeight 2598 vs 2512.
  - Forced dark mode (Samsung Internet "dark mode for websites"): this route declares no `color-scheme` (the auth/onboarding/shell pages do declare `color-scheme: light`, e.g. AuthForm.tsx:191). source-inferred: algorithmic darkening may invert the cream background and recolour the logo PNG; unverified.
  - Text scaling: sizes are rem, but `.localNote` .74rem and chips .63rem (10.08px) will stay small even at 130% font scaling.
  - Back button: all links are plain anchors, so history is normal. Anchor links `#flujo` push history entries; none on mobile because those links are hidden.

**Empty and error states**: not applicable (static page). No offline or error states needed. Locale value other than `es` silently falls back to English (page.tsx:9-10), acceptable.

---

## 2. login (`/login`)

**Purpose for the owner**: sign in to the workspace with work email and password, or with Google.

**Functions on the page (inventory)**
- F1 Brand logo (not a link) (AuthForm.tsx:246).
- F2 Home icon link to `/` with `aria-label` "Go to home" (AuthForm.tsx:247-252).
- F3 Language toggle: English / Espanol buttons, `aria-pressed`, `router.replace` keeps path and params (AuthForm.tsx:260-273; useUrlLocale.ts:18-20).
- F4 Work email field: `type=email`, `autoComplete=email`, placeholder, `noValidate` form, `aria-invalid` when invalid, `aria-describedby` to the error (AuthForm.tsx:278-290).
- F5 Password field (firebase mode only; development mode has no password): `autoComplete=current-password`, paste allowed, label hard-coded "Password" (AuthForm.tsx:291-303).
- F6 "Continue with email" submit: Firebase email+password sign-in, rejects unverified email (sign-out plus error), then server action `signInWithEmail` (rate limited via `enforceAuthRateLimit`), then `router.replace("/auth/continue")` with locale (AuthForm.tsx:105-162; post-login-navigation.ts).
- F7 "Continue with Google": Firebase redirect flow, `sessionStorage` pending flag, completion on return through `getRedirectResult` plus server action, then `/auth/continue` (AuthForm.tsx:61-98, 164-186).
- F8 Divider "or" (AuthForm.tsx:309).
- F9 Error region `role="alert"` with five messages: invalidEmail, missingIdentity, emailNotVerified, providerError, developmentUnavailable (AuthForm.tsx:304).
- F10 Success status `role="status"`: "Signed in as {email}." (AuthForm.tsx:315-319).
- F11 "Create an account" link to `/register` (keeps locale) (AuthForm.tsx:320-325).
- F12 Aside: brand panel, coral rule, aside note (hidden on mobile) (AuthForm.tsx:244-258).
- F13 Focus ring 3px coral on buttons, links, inputs (AuthForm.tsx:229); reduced-motion override (AuthForm.tsx:239-241).

**What works**
- Inputs are 50px high and 1rem (16px): `inputsUnder16px: 0` on all three viewports, so no iOS focus zoom.
- Labels are programmatically tied (`htmlFor`), errors use `role="alert"`, success uses `role="status"`; autocomplete tokens are correct, password paste is not blocked (3.3.8 satisfied; Google is an alternative).
- Single column on mobile, no overflow, no console errors. Locale change uses `router.replace`, so the back button does not step through language changes.
- Fold: on iPhone 390 the whole form down to the Google button fits (`login-iphone-390-fold.png`); only the "Create an account" link is below the fold (docHeight 924 vs 844).

**Problems**

- **A-login-P1-1** Standard: recoverable authentication (WCAG 3.3.8 plus basic task completion). Gap: no "Forgot password" and no "Resend verification email" anywhere (no `sendPasswordResetEmail` or `sendEmailVerification` in `src`); login rejects unverified accounts with "Verify your email address before signing in." (AuthForm.tsx:114-116) and gives no action to fix it. Fix: add a "Forgot password?" text link under the password field (44px high) and a "Send verification email again" button inside the `emailNotVerified` error. Evidence: AuthForm.tsx whole file; `login-desktop-1280.png` shows no recovery link.
- **A-login-P1-2** Standard: error messages say what happened (impeccable clarify, WCAG 3.3.1). Gap: any Firebase failure (wrong password, unknown user, network) goes through `toAuthError` to `PROVIDER_FAILURE` and shows "Authentication is temporarily unavailable." (AuthForm.tsx:141-150; auth-errors.ts `toAuthError`). A mistyped password looks like an outage. source-inferred (no screenshot of the error state). Fix: map Firebase `auth/invalid-credential`, `auth/wrong-password`, `auth/user-not-found` to a new "Email or password is not right." and `auth/network-request-failed` to "No connection."; keep "temporarily unavailable" for the rest.
- **A-login-P1-3** Standard: feedback on submit (WCAG 3.3 / basic system status). Gap: the submit button and Google button have no busy or disabled state (AuthForm.tsx:305, 310; `button:disabled` is not styled either); Firebase calls take seconds and the Google flow leaves the page idle until the redirect. The "Signed in as" text appears, then the screen waits for `/auth/continue`. Fix: `busy` state: disable both buttons, label "Signing in..." (and spinner-free text), `aria-busy` on the form.
- **A-login-P1-4** Standard: WCAG 1.4.11 non-text contrast (3:1 for input boundaries). Gap: input border #aabbb9 on #fff is 2.00:1 (AuthForm.tsx:216); Google button border #aabbb9 on #fffdf8 similar (AuthForm.tsx:221). The same value is used by every onboarding input; the shell and platform inputs use #9fbab1 = 2.07:1 (AppShell.tsx:144; PlatformShell.tsx:104). Fix: border #7a8f8c (3.42:1 on white) for inputs and the Google/secondary buttons. Systemic (login, register, create-business, join-business, admin form and dialog).
- **A-login-P1-5** Standard: localisation (WCAG 3.1.2 and consistency). Gap: password label is the hard-coded English string "Password" (AuthForm.tsx:293); the locale button for Spanish reads "Espanol" without the tilde in the message files (`auth.localeSpanish`, `onboarding.localeSpanish`) while the shell shows "Español" (platform.localeSpanish). A Spanish-language owner sees "Password" under "Correo de trabajo". Fix: add `auth.passwordLabel` ("Password" / "Contraseña") and correct "Español" in both namespaces.
- **A-login-P2-1** Standard: D2 proximity. Gap: email label is its own grid item with `gap: 12px` between label and input (AuthForm.tsx:214, 279-280) while the password label wraps its input with `margin-top: 7px` (AuthForm.tsx:216, 292-302). In `login-desktop-1280.png` "Work email" floats about 28px above its box, "Password" sits tight on its box. Fix: wrap both in the same `<label>` structure (label text 7px above input).
- **A-login-P2-2** Standard: D6 component consistency. Gap: the submit button is full width (grid child of `.auth-form`) but the Google button is a direct child of `.auth-content` and shrinks to its content, left-aligned (AuthForm.tsx:214, 310; `login-desktop-1280.png`, `login-iphone-390.png`). Fix: `.google-button { width: 100% }`.
- **A-login-P2-3** Standard: touch target 44px. Gap: `a.home-link` is 42x42 (AuthForm.tsx:201); measurement `smallTouchTargets: 1` on all three viewports. Fix: 44x44.
- **A-login-P2-4** Standard: D1 hierarchy on mobile. Gap: the navy aside keeps 170px of the first screen (min-height 170px, AuthForm.tsx:233) for a logo and a lone coral rule that reads as an underline of the logo (`login-iphone-390.png`, y about 128-133); the form heading starts below 300px. Fix: at <=720px hide `.aside-rule`, set aside min-height to the logo height (100px plus padding).
- **A-login-P2-5** Standard: D6 password entry for non-expert users. Gap: no "show password" control; password field has no description of rules. Fix: a 44px "Show" toggle button with `aria-pressed` that flips `type`.
- **A-login-P2-6** Standard: WCAG 3.3.1 error association. Gap: `aria-describedby` and `aria-invalid` are only wired to the email field and only for `invalidEmail` (AuthForm.tsx:288-289); other errors are announced by `role="alert"` but not tied to a field, and focus is not moved. Fix: set `aria-describedby="auth-error"` on password too; move focus to the first invalid field on submit.

**Mobile-specific problems**
- iOS (Safari and Chrome on iOS):
  - Autofill and keyboard fine (type=email, 16px inputs).
  - source-inferred: `min-height: 100vh` on `.auth-page`/`.auth-shell` (AuthForm.tsx:195, 232) sits under the Safari toolbar; the footer link may be pushed below the visible area by 60-80px. Use `100dvh`.
  - source-inferred: no fixed elements, so an open keyboard does not cover controls; Safari scrolls the focused field into view.
  - Google sign-in uses a full-page redirect (AuthForm.tsx:170); in Chrome on iOS and Safari with third-party storage blocked, `sameOriginAuthHosts` in firebase-client.ts works around it only for two production hosts; any other host (previews) may lose the result (the code throws PROVIDER_FAILURE then).
- Android (Chrome and Samsung Internet):
  - Forced dark mode: page declares `:root { color-scheme: light }` (AuthForm.tsx:191); source-inferred that Chrome skips auto-darkening and Samsung Internet may still darken; unverified.
  - Text scaling to 130%: headline `clamp(2.1rem, 5vw, 3.8rem)` and 48px buttons grow; no fixed heights on text, but the aside logo box is fixed 150x100 px.
  - Back button: after success the page uses `router.replace`, so Back leaves the app instead of returning to a filled form (good).
  - 390 vs 412: identical layout; docHeight 924 vs 915.

**Empty and error states**: error messages and success text exist in source (F9, F10) but no screenshot shows them. Missing: any rate-limit message (the server action throws; UI shows providerError "temporarily unavailable"), offline message, verification-resend (see A-login-P1-1).

---

## 3. register (`/register`)

**Purpose for the owner**: create an account so they can then create or request a business.

**Functions on the page (inventory)**
- F1 Brand logo, F2 home link, F3 language toggle (same as login: AuthForm.tsx:244-273).
- F4 Work email field (as login F4).
- F5 Password field (firebase mode), `autoComplete=new-password`, no rules or minimum shown (AuthForm.tsx:291-303).
- F6 "Create account" submit: Firebase `createUserWithEmailAndPassword`, then server `signInWithEmail` (`requireVerified: false`), then `provider.signOut()`, then success text; no navigation happens in register mode (`navigateAfterSuccessfulLogin` returns early when `mode !== "login"`, post-login-navigation.ts:19-26) (AuthForm.tsx:105-162).
- F7 Success status "Account ready for {email}." (messages `register.created`) (AuthForm.tsx:315-319).
- F8 Error alert (same five keys as login) (AuthForm.tsx:304).
- F9 "Sign in" link to `/login` (AuthForm.tsx:320-325).
- F10 No Google option on register (button only rendered when `isLogin`, AuthForm.tsx:307-314).
- F11 Focus ring, reduced-motion (as login F13).

**What works**
- Short: whole form fits on one iPhone screen (docHeight 844 on 390; `register-iphone-390.png`).
- Same 16px inputs and 50px buttons as login: `inputsUnder16px: 0`.
- Heading and description state the outcome ("Create an account to request access to a business workspace").

**Problems**

- **A-register-P0-1** Standard: a primary task (create account, then sign in) must be completable. Gap: after registration the user is signed out and shown "Account ready for {email}." (AuthForm.tsx:129-131), but login for email+password users requires `emailVerified === true` (AuthForm.tsx:114-116) and the app never sends a verification email (no `sendEmailVerification` anywhere in `src`; `createUserWithEmailAndPassword` in firebase-client.ts does not send one) and offers no resend (see A-login-P1-1). A new owner who registers with email and password is told the account is ready and then cannot sign in; Google sign-in is the only way round, and it is not offered on this page. Fix: call `sendEmailVerification(user)` right after create, change the success text to "Check {email} for a verification link, then sign in" with a "Go to sign in" button (44px), and add a resend button. Caveat: if verification mail is sent by a service outside this repository, downgrade to P1; the message is still wrong. Evidence: AuthForm.tsx:112-131; `grep sendEmailVerification src` returns no match; messages `auth.register.created`.
- **A-register-P1-1** Standard: D1 next step after success. Gap: success text is a plain line below the form (class `.feedback` .86rem, #0b6663) with no next action; the form stays enabled and filled (email not cleared), so a second tap tries to register the same email again. Fix: replace the form with a success panel (title, email, "Go to sign in" primary button) or disable the form after success. Evidence: AuthForm.tsx:315-319, no `register-*` success screenshot exists (source-only).
- **A-register-P1-2** Standard: WCAG 3.3.2 labels/instructions; error clarity. Gap: no password rules or minimum length are shown (AuthForm.tsx:291-303); a too-short password is returned by Firebase as `auth/weak-password` and falls to PROVIDER_FAILURE: "Authentication is temporarily unavailable." (see A-login-P1-2). An already-used email gives the same text. Fix: helper text "At least 8 characters" under the field (use the Firebase minimum or the app's rule) and map `auth/weak-password` and `auth/email-already-in-use` to specific messages with a "Sign in instead" link.
- **A-register-P2-1** Standard: consistency of auth methods. Gap: login offers Google, register does not; an owner who signed up with Google cannot tell that "Continue with Google" on the login page also creates their account. Fix: add the Google button to register (same handler) or add a line "Use Google" link back to login. Evidence: AuthForm.tsx:307.
- **A-register-P2-2** Terms, privacy and a short "what happens next" (approval by the platform before using a business) are absent; the description says "request access" without saying who approves. Fix: one line under the button, 12.8px minimum, #536572. Evidence: `register-iphone-390.png`.
- Shared with login (not repeated): A-login-P1-3 (no busy state), A-login-P1-4 (input border contrast), A-login-P1-5 (English "Password" label, "Espanol"), A-login-P2-1 (label spacing), A-login-P2-3 (home link 42px), A-login-P2-4 (aside on mobile), A-login-P2-5 (show password), A-landing-P1-2 (`lang="es"`).

**Mobile-specific problems**
- iOS: as login (source-inferred `100vh`). A password manager prompt for "new password" relies on `autoComplete="new-password"` (present). source-inferred: iOS offers "Strong Password" only when the field is clearly a new-password field and the form has a recognisable submit (present).
- Android: Samsung Internet forced dark: same as login. Back button after success returns to the filled form because registration does not navigate. 390 vs 412: identical.

**Empty and error states**: success and error strings exist (F7, F8) but no screenshot; missing: weak-password, email-in-use, offline, verification-sent states (see P0-1, P1-2).

---

## 4. auth-continue (`/auth/continue`)

**Purpose for the owner**: invisible hop after signing in; decides where to send them. It never renders UI; screenshots show the destination (portfolio for the test user).

**Functions on the page (inventory)**
- F1 Reads the session (`getCurrentIdentity`); no session redirects to `/login` keeping all query params (page.tsx:36-38).
- F2 Resolves destination: platform member to `/admin`; one or more active businesses to `/portfolio`; none to `/onboarding` (post-login-destination.ts:15-33).
- F3 Preserves every incoming query param, normalises `locale` (page.tsx:13-27).
- F4 Server logging only (`console.info`).

**What works**: single hop, query and locale preserved, deterministic rules (measurement `state: redirected`, `finalUrl: /portfolio?locale=en`, no failed requests).

**Problems**

- **A-auth-continue-P1-1** Standard: D1 status visibility; no dead loops. Gap: `listUserBusinesses` is called without `includeInactive` here (post-login-destination.ts:29 calls it with two arguments; filter at portfolio-service.ts:70 keeps only `status === "active"`), so an owner whose business request is still pending has zero active businesses and is sent back to `/onboarding` ("Set up your business") on every sign-in, with no sign that a request is waiting. source-inferred. Fix: when the user has any pending request, route to a "Request received, waiting for approval" screen (or portfolio with the pending card) instead of the creation choice.
- **A-auth-continue-P1-2** Standard: no lost intent. Gap: an invited person who opens `/invitations/accept?token=...` while signed out is redirected by `(app)/layout.tsx:19` to bare `/login` (no `token`, no return path); after sign-in this page sends them to `/portfolio` or `/onboarding`, never back to the invitation. Fix: pass `next=` (validated, same-origin) through login to `/auth/continue` and honour it for `/invitations/accept`. Evidence: app/(app)/layout.tsx:19; page.tsx:13-27 has no `next` handling.
- **A-auth-continue-P2-1** Standard: harden. Gap: no `error.tsx` or `loading.tsx` exists for `(auth)` or the root (only `(app)` and `(platform)` have them), so a persistence error here shows the framework default error page without a retry or a link to login. Fix: add `error.tsx` with the existing `RouteError` and a "Back to sign in" link.

**Mobile-specific problems**
- iOS: source-inferred: sign-in finishes with `router.replace`, so the history entry for the login form is gone; fine. A cold deep link into this URL is a 307 redirect chain; Safari shows a blank page until done (no `loading.tsx`).
- Android: Back button after redirect lands on the previous site, not the form (good). 390 vs 412 shots are identical (portfolio).

**Empty and error states**: no UI for either; see A-auth-continue-P2-1. Screens listed under this name are the portfolio (see section 8).

---

## 5. onboarding (`/onboarding`)

**Purpose for the owner**: first screen for a signed-in user with no business. Choose to create a new business request or ask to join an existing one.

**Functions on the page (inventory)**
- F1 Language toggle English / Espanol (`aria-pressed`) (page.tsx:41-55).
- F2 Sign out: client `signOutFirebaseUser` then server action `signOutAction` (redirect `/login`) (OnboardingSignOut.tsx:10-24; actions.ts).
- F3 Eyebrow, h1 "Set up your business", description (page.tsx:56-60).
- F4 Card link "Create a new business" to `/onboarding/create-business` (page.tsx:62-65).
- F5 Card link "Request to join an existing business" to `/onboarding/join-business` (page.tsx:66-69).
- F6 Decorative ">" arrows `aria-hidden` (page.tsx:64, 68).
- F7 Hover lift and focus ring 3px coral (page.tsx:32, 36); reduced-motion (page.tsx:38).
- F8 Layout provides Firebase config to the sign-out (onboarding/layout.tsx).

**What works**
- Two clear choices, each card a single large link (`min-height` 170-210px), no horizontal overflow, stacks to one column at <=650px (`onboarding-iphone-390.png`).
- Description under the heading states the goal; sign-out is always reachable.
- Text is >=12.16px (`minTextPx: 12.16`).

**Problems**

- **A-onboarding-P1-1** Standard: D8 voice for owners without accounting background (impeccable clarify). Gap: jargon and an unexplained wait: eyebrow "LedgerHarbour workspace", "Operational access starts only after platform approval", "Request to join ... Search by name and request Administrator access", and on the next page "Owner Admin". No statement of who approves, how long, or what the owner can do meanwhile. Fix: copy such as "Create a business. We check new businesses before you can start; you will see the status here." and "Join a business that already uses LedgerHarbour". Evidence: messages `onboarding.createDescription`, `joinDescription`, `ownerRole`; `onboarding-desktop-1280.png`.
- **A-onboarding-P2-1** Standard: touch target 44px. Gap: locale buttons 59x32 and 64x32, Sign out 69x34 (page.tsx:23, 25). Measurement `smallTouchTargets: 3` on all three viewports. Fix: `min-height: 44px` on `.locale-button` and `.sign-out`.
- **A-onboarding-P2-2** Standard: D2/D6 orientation. Gap: no logo, no signed-in email anywhere on this page (the toolbar has only language and sign-out), so on a phone the user cannot tell which account they are using (matters for invitations and Google vs email accounts). Fix: show the email as small text in the toolbar, #536572, truncating. Evidence: `onboarding-iphone-390.png`.
- **A-onboarding-P2-3** Standard: D6 affordance. Gap: the choice cards signal "link" with a text glyph ">" at the bottom-left (page.tsx:64, 68; `.choice-arrow` 800 weight) and a hover lift that does not exist on touch. Fix: place a right-aligned chevron icon in the card header and add `:active` state (border #0b7772). Evidence: `onboarding-iphone-390.png` (">" under the text).
- **A-onboarding-P2-4** Standard: tokens. Gap: language label reads "Espanol" (see A-login-P1-5) and ".locale-button" padding 7px 9px differs from the auth page (6px 7px) for the same control (page.tsx:23 vs AuthForm.tsx:208). Fix: one shared locale toggle component. Systemic.

**Mobile-specific problems**
- iOS: source-inferred `min-height: 100vh` (page.tsx:20). Sign out is a `form` with `onSubmit` preventing default then awaiting Firebase; if it fails midway the `finally` still signs out the server (good).
- Android: forced dark: `color-scheme: light` declared (page.tsx:16). Back button after sign out goes to `/login` (server redirect), not to this page. 390 vs 412: identical (docHeight 844 vs 915 = viewport height).

**Empty and error states**: none rendered; no state for "you already have a pending request" (see A-auth-continue-P1-1).

---

## 6. onboarding-create-business (`/onboarding/create-business`)

**Purpose for the owner**: ask for a business workspace by giving its name.

**Functions on the page (inventory)**
- F1 Language toggle; F2 Sign out (same as onboarding F1, F2) (page.tsx:66).
- F3 Back link "LedgerHarbour / Set up your business" to `/onboarding` (page.tsx:67).
- F4 Eyebrow "Owner Admin", h1 "Create your business", description (page.tsx:69-71).
- F5 Business name input (`aria-invalid` when any error, placeholder example, no maxLength, no autocomplete) (page.tsx:73).
- F6 Submit "Submit request" to `POST /api/businesses {name}`; disabled and label "Submitting request..." while busy; client check for empty name (page.tsx:28-55, 74).
- F7 Error alert for INVALID_BUSINESS_NAME, BUSINESS_REQUEST_DUPLICATE, REPOSITORY_CONFLICT, generic (page.tsx:13-18, 76).
- F8 Success status: "Request submitted and awaiting platform approval: {name}. Business ID: {id}"; input cleared (page.tsx:48-49, 77).
- F9 Focus rings; reduced-motion (page.tsx:62-63).

**What works**
- One field, one button, one purpose; 16px input 52px high (`inputsUnder16px: 0`); disabled and wait cursor on submit (page.tsx:62-63); `role="alert"` and `role="status"` used correctly (`onboarding-create-business-iphone-390.png`).

**Problems**

- **A-create-business-P1-1** Standard: D1 next step; error recovery. Gap: after success the only change is a line of text under the form; the form stays active (so a second tap creates a duplicate request or hits BUSINESS_REQUEST_DUPLICATE), there is no link to anywhere, and the text exposes a raw "Business ID: {id}" meaningless to an owner (page.tsx:77; messages `onboarding.created`). Fix: replace the card content with "Request sent for {name}. We will approve it before you can start" plus a "Back to start"/"Sign out" action; drop the ID or show it as small secondary text. Evidence: source only (no success screenshot exists).
- **A-create-business-P2-1** Standard: D6 state hygiene (no leaking global CSS). Gap: the page-wide rule `button { min-height: 50px; background: #0b7772; color: white; ... } button:hover { background: #095f5b }` (page.tsx:62-63) also hits the toolbar buttons. Locale buttons render 50px tall (`onboarding-create-business-desktop-1280.png`, tall pills), and on hover the unselected locale button gets #095f5b with text #4c6270 (1.17:1) and the Sign out button #095f5b with text #315b60 (1.00:1) because `button:hover` (0,1,1) outranks `.sign-out` and `.locale-button` (0,1,0). iOS leaves `:hover` stuck after a tap, so a tapped Sign out stays unreadable until navigation. Fix: scope to `form button` or `.flow-card button`. Evidence: page.tsx:62-63.
- **A-create-business-P2-2** Standard: touch target and wayfinding. Gap: the back link is a 268x21 line of text "LedgerHarbour / Set up your business" (measurement `a.back` 268x21) that reads as a brand/breadcrumb, not "Back". Fix: "Back" with a chevron, `min-height: 44px`.
- **A-create-business-P2-3** Standard: form guidance. Gap: the only hint for the name is the placeholder (disappears on typing); no maxLength, no `autocomplete="organization"`; an error is shown below the button, not by the field, and `aria-invalid` is set for server errors too (page.tsx:73, 76). Fix: helper text "The name you use on invoices" under the label; place the error under the field with `aria-describedby`.
- Shared: A-login-P1-4 (input border #aabbb9 = 2.00:1), A-onboarding-P1-1 (jargon "Owner Admin"), A-onboarding-P2-1 (locale/sign-out targets), A-onboarding-P2-2 (no account shown), A-landing-P1-2.

**Mobile-specific problems**
- iOS: source-inferred: submitting with the keyboard open keeps the "Submit request" in view; the success message appears below the card (card bottom at y=529 of 844) and is not scrolled into view when the keyboard is up. source-inferred: sticky `:hover` as in P2-1.
- Android: Samsung forced dark as login. Back button returns to `/onboarding` (client Link). 390 vs 412 identical.

**Empty and error states**: error and success exist only in source; no duplicate-name guidance that links to the existing request.

---

## 7. onboarding-join-business (`/onboarding/join-business`)

**Purpose for the owner**: find an existing business by name and ask for Administrator access.

**Functions on the page (inventory)**
- F1 Language toggle; F2 Sign out (page.tsx:85).
- F3 Back link (page.tsx:86).
- F4 Eyebrow "Administrator access", h1, description (page.tsx:88).
- F5 Search input (label "Search by business name", placeholder, empty check) (page.tsx:89).
- F6 "Search businesses" submit: `GET /api/businesses/search?q=`, then one `GET /api/businesses/{id}/join-requests?mine=true` per result (page.tsx:35-57).
- F7 Results list (`aria-live="polite"`): business name plus state label (Active business, Request pending., Request rejected., Membership approved., Request status unavailable.) (page.tsx:91-96).
- F8 Per-result action: "Request to join" (`POST /api/businesses/{id}/join-requests {requestedRole:"administrator"}`), "Reapply for Administrator access" after rejection, disabled for pending/approved/unavailable (page.tsx:59-67, 94).
- F9 Status line "Request submitted." (page.tsx:65, 90).
- F10 Errors: invalidSearch, invalidRole, businessUnavailable, alreadyMember, pendingStatus, conflict, network, generic (page.tsx:15-23, 90).
- F11 Empty text "No active businesses match that search." (page.tsx:91).
- F12 Focus rings, disabled cursor, reduced-motion (page.tsx:72-83); mobile stack (form to one column, full-width result buttons).

**What works**
- Search and result actions disable while busy and label changes to "Searching..." (page.tsx:89).
- Results are `<article>`s with the action next to the business name; on mobile the button goes full width under the text (page.tsx:72, 75-78).
- Different request states have different labels; rejected users can reapply.

**Problems**

- **A-join-business-P1-1** Standard: empty state shown only when true. Gap: the empty message renders when `results.length === 0 && query.trim() && !busy` (page.tsx:91). `query` updates on every keystroke, so "No active businesses match that search." appears after the first typed character, before any search was submitted. Fix: track `searched` (the query string last submitted) and show the empty text only when `searched === query.trim()` and the response was an empty list. Evidence: source (page.tsx:91); the shipped screenshots show the pre-typing state only.
- **A-join-business-P1-2** Standard: D6 component integrity. Gap: this page's CSS has no `.sign-out` rule (compare create-business page.tsx:62), so Sign out inherits the global `button` rule: filled teal primary, `min-height: 50px`, and at <=650px `button { width: 100% }` (page.tsx:72). Result on 390: language buttons stretched to about 100px and Sign out squeezed onto two lines (`onboarding-join-business-iphone-390.png`); on desktop the destructive/secondary action is the strongest button on the screen, competing with "Search businesses" (`onboarding-join-business-desktop-1280.png`, top right). Fix: copy the `.sign-out` and `.locale-button` rules from create-business and scope `button { width: 100% }` to `form button` and `.result button`. Measurement does not catch it (`smallTouchTargets: 1`): the buttons are large, the issue is layout.
- **A-join-business-P2-1** Standard: loading states without wrong controls. Gap: `setResults(payload)` runs before the per-result status requests resolve (page.tsx:44-55), so for a moment rows show "Active business" with an enabled "Request to join" even if a pending request exists; N extra requests for N results. Fix: render rows with a "Checking..." disabled state until `requestStates[id]` exists, or return the status in the search response.
- **A-join-business-P2-2** Standard: copy. Gap: the disabled button repeats the status text: for pending, `stateLabel` and `actionLabel` are both `copy.pendingStatus` ("Request pending.") (page.tsx:93-94), shown twice in each row; "Request status unavailable." is a button label. Fix: keep the state line; use a short button label ("Pending") or hide the button.
- **A-join-business-P2-3** Standard: `aria-live` hygiene. Gap: the entire results container is `aria-live="polite"` (page.tsx:91), so every row is re-read after each status change. Fix: put a single count message ("3 businesses found") in the live region.
- **A-join-business-P2-4** Fixed role. The role is always "administrator" (page.tsx:62); the owner cannot see the permissions it implies. Fix: one line under the description describing what an Administrator can do.
- Shared: A-login-P1-4, A-onboarding-P1-1, A-onboarding-P2-1, A-onboarding-P2-2, A-create-business-P2-1 (hover contrast), A-create-business-P2-2 (back link 21px).

**Mobile-specific problems**
- iOS: source-inferred: the results appear below the keyboard and the user must dismiss it; no `enterKeyHint="search"` or `type="search"` on the input (page.tsx:89), so the keyboard key says "return". Search form submit works with Enter.
- Android: same missing `enterKeyHint`; Samsung forced dark as login. Back button returns to `/onboarding`. 390 vs 412 identical.

**Empty and error states**: the empty text is wrong (P1-1); errors exist in source only; no screenshot of populated results was provided.

---

## 8. portfolio (`/portfolio`)

**Purpose for the owner**: pick which business to work in (the multi-business entry point, also where a signed-in user lands).

**Functions on the page (inventory)**
Page body:
- F1 Hero: eyebrow, h1 "Portfolio", description (page.tsx:26).
- F2 Business cards grid: name, "Role: {role}", Active/Inactive badge, "Open business" link to `/business/{id}?locale=` (active) or an "Inactive" span with `aria-disabled` (inactive) (page.tsx:27).
- F3 Empty state: dashed card "You do not have any authorized businesses yet." (no action) (page.tsx:27).
- F4 Page copy localised (en/es) from `?locale=`; no session returns `null` (page.tsx:9-21).
Shell (AppShell.tsx, rendered by `(app)/layout.tsx`):
- F5 Header: logo link to `/portfolio`, EN/ES links (LanguageSwitcher), signed-in name and email (hidden at <=650px), Sign out (client Firebase then server action) (AppShell.tsx:291-292).
- F6 "Authorized businesses" switcher: link per active business (aria-label = name, `aria-current`), disabled span for inactive, role text, status badge (BusinessSwitcher.tsx).
- F7 Workspace nav: Portfolio, Admin (platform admins only), Upload, Invoices / review, Documents, Movements, Year, Settings, plus registered extra items per business profile (Inbox, Calendar, Monthly check, Bank and cash, Sales, ...); on /portfolio all business links point to the first active business (AppShell.tsx:64-65, 297-306).
- F8 Mobile: fixed bottom nav, 67px, safe-area padding, items without `mobile` flag hidden, Portfolio item hidden once business links exist (AppShell.tsx:279).
- F9 Route loading skeleton and route error with "Try again" (`(app)/loading.tsx`, `error.tsx`, RouteStates.tsx); redirect to `/login` when signed out (`(app)/layout.tsx`:17-20).

**What works**
- Cards use `auto-fit minmax(220px, 1fr)`, stack at <=650px; business names use `overflow-wrap: anywhere` (page.tsx:25).
- Active/Inactive is text plus colour (badge), not colour alone.
- Content is not hidden behind the bottom nav (`hiddenBehindNav: 0`, body padding `calc(96px + env(safe-area-inset-bottom))`, AppShell.tsx:279).
- The shell has proper loading and error routes with localised text.

**Problems**

- **A-portfolio-P1-1** Standard: touch target 44px and D1 primary action. Gap: the one action on each card, "Open business", is a 21px-high text link (`.business-card-link`, no padding, page.tsx:25); the card itself is not clickable. Fix: make the whole `article` a link (stretched `::after` on the link) or `min-height: 44px; display: inline-flex; align-items: center` on the link. Evidence: measurement `a.business-card-link` 320x21 (390), 342x21 (412), 401x21 (1280); `portfolio-iphone-390-fold.png`.
- **A-portfolio-P1-2** Standard: bottom navigation legibility (WCAG 1.4.4 resize, impeccable adapt). Gap: eight bottom-nav items with labels at `.6rem` (9.6px; `letter-spacing: -.02em`) and `overflow-wrap: anywhere` (AppShell.tsx:279). Measurement `minTextPx: 9.6`, `textUnder12px: 16`. Labels split mid-word: "Movement/s" at both 390 and 412, "Document/s" at 390 (`portfolio-iphone-390-fold.png`, `portfolio-android-412-fold.png`). Fix: at most 5 primary items with a "More" sheet for the rest, labels 11px or larger, shorter label ("Invoices" for "Invoices / review"), `overflow-wrap: normal`.
- **A-portfolio-P1-3** Standard: wrong-tenant safety (accounting data). Gap: on `/portfolio` nothing is selected, yet Upload, Invoices, Documents, Movements, Year, Settings and extras are enabled and link to the first active business (`activeBusiness = ... pathname === "/portfolio" ? businesses.find(isActive)`, AppShell.tsx:64-65). On mobile the Portfolio item is then hidden (`.shell-nav:has(a[href*="/business/"]) .shell-nav-portfolio { display: none }`, AppShell.tsx:279), so from the bottom nav there is no way back to the picker, and a multi-business owner can tap "Upload" believing they are in a business they chose. Fix: on `/portfolio` keep business items disabled (the `shell-nav-disabled` state already exists) or show the target business name; keep the Portfolio item in the mobile bar. Evidence: `portfolio-desktop-1280.png` (all items enabled next to two businesses) and `portfolio-iphone-390-fold.png` (bar starts at Upload).
- **A-portfolio-P2-1** Standard: copy consistency. Gap: role printed as a raw code: `business.role.replace("_", " ")` gives "owner admin" lowercase on the cards (page.tsx:27) while the sidebar switcher shows "Owner Admin" through `text-transform: capitalize` (BusinessSwitcher.tsx:36; AppShell.tsx:127); in Spanish the role stays English. `replace` also only affects the first underscore. Fix: translate roles through a message map (same words as onboarding "Owner Admin"/"Administrator").
- **A-portfolio-P2-2** Standard: D2 duplication. Gap: the page shows the same businesses twice: cards and the "Authorized businesses" switcher (order 2 on mobile, `.business-switcher { order: 2 }`, AppShell.tsx:279; a sidebar block on desktop). On the iPhone fold the second list begins under the cards (`portfolio-iphone-390-fold.png`). Fix: hide the switcher when `pathname === "/portfolio"`.
- **A-portfolio-P2-3** Standard: D5 density. Gap: cards have `min-height: 180px` with name and badge at the top and the link at the bottom, leaving a blank band of about 80px (`portfolio-iphone-390-fold.png`, `portfolio-desktop-1280.png`). Fix: `min-height: 0`, put role and badge on one line, link below with 12px gap, or show one useful fact (for example "N invoices to review" from the existing dashboard summary).
- **A-portfolio-P2-4** Standard: D6 state clarity. Gap: an inactive (pending, suspended) business appears as an "Inactive" badge plus the word "Inactive" again as a non-link (`<span aria-disabled="true">`, page.tsx:27); no reason ("Waiting for approval") and `aria-disabled` on a span without a role has no effect. A pending request thus looks like a broken business. Fix: show the real status text and one explanatory line; drop the duplicate word. Evidence: source (no inactive business in the shots).
- **A-portfolio-P2-5** Standard: shell layout. Gap: the desktop sidebar is `position: sticky; max-height: calc(100vh - 36px); overflow-y: auto` (AppShell.tsx:119) with 13+ nav items, so the list is clipped at "Sales" with an inner scroller (`portfolio-desktop-1280.png`, bottom of sidebar at y about 915). Fix: let the nav be natural height and make only the switcher scroll, or group registered items under headings.
- **A-portfolio-P2-6** Standard: navigation performance and back button. Gap: all shell navigation links are plain `<a href>` (AppShell.tsx:291-305), not `Link`, so every tap is a full page load with a skeleton flash on 4G. Fix: use `next/link`. Same on PlatformShell.tsx:73-81.
- **A-portfolio-P2-7** Standard: D5 content width. Gap: `.portfolio-page { max-width: 900px }` inside a 1240px shell leaves an empty strip at the right on desktop (`portfolio-desktop-1280.png`, hero ends at x about 1188 vs header at 1260). Fix: 100% of the content column.
- Shared: A-landing-P1-2 (`lang`), A-login-P1-4 (input contrast not used here), header small targets: language links 54x29 and 58x29, Sign out 67x35 (measurement `smallTargetSamples`).

**Mobile-specific problems**
- iOS (Safari and Chrome on iOS):
  - source-inferred: `env(safe-area-inset-bottom)` is used in the bottom nav (AppShell.tsx:279) but `viewport-fit=cover` is not set (grep `viewport` finds nothing), so in Safari the inset resolves to 0 in standard mode and the bar sits flush above the Safari toolbar; in a home-screen web app the bar may sit under the home indicator.
  - source-inferred: fixed bottom bar with the keyboard open: no inputs on this page, so no issue here; applies to other shell pages.
  - Identity (name and email) is hidden at <=650px (`.shell-user span { display: none }`, AppShell.tsx:279): on a phone the user never sees which account is signed in.
- Android (Chrome and Samsung Internet):
  - The mid-word break persists at 412 for "Movements" (`portfolio-android-412-fold.png`); 412 gives about 3px more per item than 390, not enough.
  - Forced dark: shell declares `color-scheme: light` (AppShell.tsx:103); fixed white bottom bar with #49636b labels: unverified under forced dark.
  - Text scaling to 130%: bottom-nav labels at .6rem would still be about 12.5px but `min-height: 54px` items clip two-line labels; the nav height is not content-driven for three-line wraps.
  - Back button: shell links are full navigations; Back works but re-renders the whole page.
  - 390 vs 412: same layout; the cards are 22px wider at 412.

**Empty and error states**
- Empty (no businesses) is in source: dashed card with sentence only, no link to `/onboarding` (page.tsx:27). No `-empty` screenshot exists.
- Error and loading: `RouteError` ("This page could not load" and Try again) and skeleton exist (RouteStates.tsx). No screenshots.

---

## 9. invitations-accept (`/invitations/accept?token=...`)

**Purpose for the owner**: an invited accountant or viewer accepts access to a business. (The page the user lands on from an invitation email.)

**Functions on the page (inventory)**
- F1 App shell (header, language links, identity, Sign out, business switcher, nav) as portfolio F5-F8.
- F2 h1 "Accept your invitation" and intro: "You were invited to read the books of a business. Sign in with the email address that was invited, then accept." (page.tsx:32, 38).
- F3 Token read from the URL (`useSearchParams`, wrapped in `Suspense` with no fallback) (page.tsx:15, 47-49).
- F4 "Accept" button: `POST /api/invitations/accept {token}`; disabled while busy or when the token is empty (page.tsx:20-28, 40).
- F5 Error alert with seven coded messages: INVITATION_NOT_FOUND, EXPIRED, REVOKED, USED, EMAIL_MISMATCH, ALREADY_MEMBER, GENERIC (messages `members.accept.errors`) (page.tsx:25, 39).
- F6 Success: status "You now have access." plus link "Open the business" to `/business/{id}?locale=` (page.tsx:35-37). The result also contains `role` (accountant or viewer) which is not shown.

**What works**
- Single decision, one 44px primary button (`.button` min-height 44px, experience.module.css); errors are specific and say what to do ("Ask the owner for a new one").
- Alert and status roles used correctly; locale preserved on the success link.
- Desktop shows the signed-in email in the header (`invitations-accept-desktop-1280.png`), which the intro text relies on.

**Problems**

- **A-invitations-accept-P1-1** Standard: no lost intent. Gap: a signed-out invitee is redirected to `/login` with no token or return path (`(app)/layout.tsx:19`), and after sign-in `/auth/continue` sends them to `/portfolio` or `/onboarding` ("Set up your business"), not back to the invitation; a brand-new invitee is invited to create a business instead. Reopening the email link works as a workaround, hence P1. Fix: see A-auth-continue-P1-2. Evidence: source as cited.
- **A-invitations-accept-P1-2** Standard: informed consent and D1. Gap: the page never says which business invited you, by whom, or which access (read-only accountant or viewer); the button is a bare "Accept" (`members.accept.button`), and the success text "You now have access." omits the business and role although `role` is returned (page.tsx:11, 35). On mobile the signed-in email is hidden (`.shell-user span { display: none }`, AppShell.tsx:279) while the intro asks the user to be signed in with the invited address, so a mismatch is only discovered after tapping (EMAIL_MISMATCH). Evidence: `invitations-accept-iphone-390-fold.png` (no email) vs `invitations-accept-desktop-1280.png` (email visible). Fix: have the API return business name and role for GET with the token; show "Accept access to {business} as {role}" and "You are signed in as {email}" inside the card.
- **A-invitations-accept-P1-3** Standard: harden missing input. Gap: with no `token`, the Accept button is disabled (`token === ""`, page.tsx:40) but no message explains it; the user sees a dead button. Fix: show "This link is incomplete. Open the link from your invitation email again." instead of the button.
- **A-invitations-accept-P2-1** Standard: empty states. Gap: the shell's "Authorized businesses" card renders with heading and nothing under it for a user with zero businesses (BusinessSwitcher.tsx:25-52 has no empty branch). `invitations-accept-desktop-1280.png` (y about 150-208) and `invitations-accept-iphone-390-fold.png` (y about 352-409) show an empty box. Fix: return `null` or "No businesses yet" when the list is empty.
- **A-invitations-accept-P2-2** Standard: error recovery. Gap: EMAIL_MISMATCH and ALREADY_MEMBER end with text only; no "Sign out and use another email" or "Open the business" action near the message (page.tsx:39). Fix: add a secondary button that calls the shell sign-out or links to the business.
- **A-invitations-accept-P2-3** Standard: tokens. Gap: this page uses a different component set (experience.module.css: radius 14px cards, 10px buttons, `#cbd9d5` borders) from the shell's own `.page-card`/`.primary-button` (radius 16/9px). Fix: map to the shell classes when the pages are unified.
- Shared: A-portfolio-P1-2 (bottom nav legibility, only "Portfolio" present here so not visible), header targets (language 54x29, 58x29; Sign out 67x35: `smallTargetSamples`).

**Mobile-specific problems**
- iOS: source-inferred: opening from Mail on iOS uses an in-app or default browser; no session there means the sign-in redirect loses the token (P1-1). The Accept button is auto-width and left-aligned (80px) rather than full width at 390.
- Android: Samsung Internet opening from Gmail in the same situation. Back button after accept goes to the email client (no history entry added by the fetch). 390 vs 412: identical.

**Empty and error states**: error and success in source; no screenshots of them. Empty switcher card: see P2-1.

---

## 10. admin (`/admin`), overview

**Purpose for the platform operator** (Luis's team, not shop owners): approve or reject new businesses and projects, suspend or reactivate them, manage business administrators and platform administrators, across all workspaces.

**Functions on the page (inventory)**
Shell (PlatformShell.tsx):
- F1 Brand link to `/admin` ("LH" mark; label hidden at <=650px) (PlatformShell.tsx:73-76).
- F2 Nav: Overview, Businesses, Projects, Administrators, `aria-current` (PlatformShell.tsx:77-82); wraps to a second row and scrolls horizontally at <=900px (PlatformShell.tsx:68).
- F3 Language switcher EN/ES links (PlatformShell.tsx:84).
- F4 Signed-in name and email (hidden at <=650px) and Sign out (client then server) (PlatformShell.tsx:85-88).
- F5 Redirect to `/login` if signed out and to `/portfolio` if not a platform member (`(platform)/layout.tsx:16-30`; `admin-data.ts` repeats the guard).
Panel (PlatformAdminPanel.tsx):
- F6 h1 "Platform administration", description.
- F7 Status filter `<select>`: All statuses, Pending, Active, Suspended, Rejected, Revoked; filters all tables client-side (PlatformAdminPanel.tsx:35, 223-233).
- F8 Four summary cards: Businesses (total, pending), Projects, Administrators, Platform administrators (lines 235-240).
- F9 Feedback `role="status"` ("Action saved.") and error `role="alert"` (lines 241-242).
- F10 Businesses table: name + id, requester id, status badge, activated and service-expires dates, actions Approve/Reject (pending), Suspend (active), Reactivate (suspended) (lines 244-258).
- F11 Projects table: name + id, business id, requester id, status, created/activated/reviewed, actions as F10 (lines 260-275).
- F12 Platform administrators: add form (email required, reason required, "Add platform administrator" to `POST /api/platform/administrators`) (lines 283-291); table with email, status, user id or "Unlinked; claim pending", Remove (`DELETE`) (lines 292-300).
- F13 Business administrators table: administrator, business id + business status, role, status, actions Approve (pending), Suspend and Revoke (active) (lines 301-314).
- F14 Action dialog (ActionDialog.tsx): `role="dialog"`, `aria-modal`, `aria-labelledby`; focus to first control, Tab trap, Escape closes unless busy, focus restored on close; fields: service expiration date (required; only for approving a business), reason textarea (required, max 1000); Cancel and Confirm ("Saving..." when busy); backdrop does not close on click.
- F15 Row action buttons carry `aria-label` "{Action} {name}" (line 132).
- F16 Empty row "No records match this filter." (lines 249, 265, 294, 303).
- F17 Section count badges (businesses, projects, administrators).
- F18 `router.refresh()` after success; API mapping: business/project `approve|reject|suspend|reactivate`; administrators `approve|suspend` (revoke is sent as `suspend` with `action` in the body); platform administrators `DELETE` (lines 60-99).
- F19 Mobile: tables become cards, `thead` visually hidden, `data-label` as row labels (css:215).
- F20 Route skeleton and route error (`(platform)/loading.tsx`, `error.tsx`).

**What works**
- The dialog is solid for keyboard users: focus on open, trap, Escape, restore, `aria-modal`, busy lock.
- Action buttons are named after the record ("Approve Pending Pastries") and destructive actions (Reject, Suspend, Revoke, Remove) are visually separate (coral outline) from primary (teal) (`admin-desktop-1280.png`).
- Status is text plus colour. No overflow at any viewport (`overflow: false`), no console errors, and dates use a fixed UTC format.
- Desktop tables are readable and grouped (`admin-desktop-1280.png`); mobile card tables keep every column's data.

**Problems**

- **A-admin-P1-1** Standard: error visibility in modals (WCAG 3.3.1, 4.1.3). Gap: when the API rejects an action, `submitAction` calls `setError` (PlatformAdminPanel.tsx:95) which renders at the top of the page body (line 242) while the dialog stays open (the `setDialog(null)` is only in the success path, line 91). `ActionDialog` has no error slot and its backdrop (`position: fixed; inset: 0; background rgba(23,49,59,.48); z-index: 20`, PlatformShell.tsx:53) covers the page, so the operator sees the dialog stop "Saving..." and revert, with the failure message behind the overlay. source-inferred (no open-dialog screenshot exists). Fix: pass `error` to `ActionDialog` and render it `role="alert"` above the buttons.
- **A-admin-P1-2** Standard: D1/D8 decisions need names, not ids. Gap: tables show internal ids as the main content: "business-1", "user-1", `administrator.userId`, `administrator.businessId`, `project.businessId`, `requesterId` (PlatformAdminPanel.tsx:250-253, 267-268, 306-307). With real data these are opaque ids; the operator cannot approve a business without knowing who asked. `admin-desktop-1280.png`, `admin-projects-iphone-390.png`. Fix: add requester email and business name to the summary DTO, show them as the primary text with the id as small secondary text.
- **A-admin-P1-3** Standard: mobile card-table alignment. Gap: each `td` becomes a 2-column grid (label column 34% and content) with the `::before` label as first child (css:215); cells with two or more children (`<strong>` + `<small>`, or several `<small>` date lines) push the second child into the label column of the next grid row, so "business-1", "Requester / owner", "Service expires: ..." and "Activated: / Reviewed:" sit under the labels instead of beside the values. `admin-businesses-iphone-390.png`, `admin-projects-iphone-390.png`, `admin-administrators-iphone-390.png`. Fix: wrap each cell's content in one `<div>` (or `td > :not(:first-child) { grid-column: 2 }`).
- **A-admin-P1-4** Standard: correct labels. Gap: the status column header and its mobile row label read "Filter by status" (`copy.statusFilter` used for `th` and `data-label`, PlatformAdminPanel.tsx:248, 252, 264, 269, 293, 296, 302, 309). `admin-desktop-1280.png` shows the heading "FILTER BY STATUS" over badges. Fix: add `platform.status` ("Status"/"Estado") and use it.
- **A-admin-P1-5** Standard: locale persistence. Gap: shell links are `href="/admin"`, `/admin/businesses`, `/admin/projects`, `/admin/administrators` without `?locale=` (PlatformShell.tsx:73, 78-81); the language switcher sets `?locale=es` but the next click returns to English because pages read the locale only from the query string. Fix: build hrefs with the active locale, as AppShell's `hrefFor` does.
- **A-admin-P1-6** Standard: iOS input zoom (16px). Gap: measurement `inputsUnder16px: 3` on `/admin` (1 on the single-section pages) and on mobile. Source: the status select inherits `.platform-filter` font-size .78rem = 12.48px (css:183-184, `font: inherit`), the email and reason inputs inherit `.platform-field` .86rem = 13.76px (PlatformShell.tsx:57-58), and the dialog textarea and date input do too. source-inferred: iOS Safari zooms the page on focus. Fix: `font-size: 1rem` on `select`, `input`, `textarea` in `.platform-filter` and `.platform-field`.
- **A-admin-P1-7** Standard: touch target 44px for consequential actions. Gap: measurement `smallTouchTargets: 25` of 29 interactive elements on `/admin` (12 of 13 on businesses and projects, 17 of 21 on administrators). Row actions are `min-height: 36px; font-size: .76rem` (12.2px) with a 6px gap between Approve and Reject (css:207-208); nav links 40px (PlatformShell.tsx:37); language links 29px high; Sign out 35px; brand mark 34x34. Approve and Reject sit side by side in one row (`admin-projects-iphone-390.png`). Fix: at <=650px actions 44px high, 12px apart, stacked full width; nav links 44px.
- **A-admin-P1-8** Standard: D1 page identity. Gap: all four routes render the same `PlatformAdminPanel`: same h1 "Platform administration", same status filter, and all four summary cards before the section's own table (css:185-240; `admin-businesses-iphone-390.png`: the Businesses table starts at about y=865, below the 844px iPhone fold; `admin-projects-iphone-390.png` identical). The selected tab "Businesses" is not echoed in the heading. Fix: set the h1 to the section name, show only the relevant summary card (or a one-line count) on section routes and put the filter inside the section header.
- **A-admin-P2-1** Standard: D2 grid. Gap: four summary cards in `grid-template-columns: repeat(3, 1fr)` leave "Platform administrators 9" alone on a second row (`admin-desktop-1280.png`, css:185). On mobile four full-width cards use about 480px. Fix: `repeat(4, 1fr)` at desktop, `repeat(2, 1fr)` at <=650px.
- **A-admin-P2-2** Standard: workflow. Gap: no way to jump to what needs a decision: summary cards say "1 pending" but are not links; lists are not ordered pending-first; no search, sort or pagination (all rows rendered, docHeight up to 5538 on 390). Fix: make the pending counts links that set the filter; default order pending first.
- **A-admin-P2-3** Standard: filter correctness. Gap: the one filter has options (Rejected, Revoked) that do not apply to some tables and lacks "Inactive" used by platform administrators (`matchesStatus(administrator.isActive ? "active" : "inactive")`, PlatformAdminPanel.tsx:150), so inactive platform administrators can only be seen with "All". Fix: add the option or filter each table on its own status set.
- **A-admin-P2-4** Standard: dialog friction. Gap: `requiresReason: true` for every action including Approve (PlatformAdminPanel.tsx:55), and a business approval also requires a typed date with no suggested default (ActionDialog.tsx:92-97). The backdrop has no max-height or scrolling (PlatformShell.tsx:53), `aria-describedby` is not set for the description (ActionDialog.tsx:88). source-inferred: with the keyboard open on iPhone/Android the textarea and buttons can fall under the keyboard. Fix: reason optional for Approve, default expiry (+12 months) editable, `max-height: 100dvh; overflow: auto` on the dialog.
- **A-admin-P2-5** Standard: contrast. Gap: `.platform-no-actions` #738783 on #fff = 3.80:1 at .78rem (css:209); table heading `th` #55716f on white is 5.28:1 (ok). Fix: #5a6e6b (5.42:1).
- **A-admin-P2-6** Standard: copy accuracy (empty states). Gap: the business administrators table shows "No records match this filter." with "All statuses" selected (`admin-desktop-1280.png`, bottom), which is wrong: the list is empty, not filtered. Count badge says 0 for "Administrators" while 9 platform administrators are listed under the same heading. Fix: "No business administrators yet." when the filter is "All"; label the badge with what it counts.
- **A-admin-P2-7** Standard: robust semantics on mobile. Gap: `display: block` on `table, thead, tbody, tr, td` removes table semantics in Safari/VoiceOver (css:215); thead hidden with clip. source-inferred. Fix: add `role="table"`, `role="row"`, `role="cell"`, or switch to a `<ul>` of cards on mobile.
- **A-admin-P2-8** Standard: overflow cue. Gap: at <=900px the nav is a single scrolling row without a fade or arrow (PlatformShell.tsx:68); the four English labels just fit at 390 (`admin-iphone-390-fold.png`); the Spanish labels ("Administradores") are longer and will hide the last tab. source-inferred.
- Shared: A-landing-P1-2 (`lang="es"`), A-login-P1-4 (input border #9fbab1 = 2.07:1 on the add form, filter select and dialog fields), A-portfolio-P2-6 (full page loads).

**Mobile-specific problems**
- iOS (Safari and Chrome on iOS):
  - Input zoom on focus for the filter and add-administrator inputs (P1-6), source-inferred.
  - source-inferred: the dialog uses `position: fixed; inset: 0` and `place-items: center` (PlatformShell.tsx:53); iOS keeps the layout viewport when the keyboard opens, so the reason field may be covered; no `dvh`/scroll handling.
  - Hardware: no bottom bar here (platform shell has none; `bottomNav.present: false`), so no safe-area problem; the page has no fixed elements besides the dialog.
- Android (Chrome and Samsung Internet):
  - Same dialog and keyboard issue (Chrome 108+ default `resizes-visual`), source-inferred.
  - Forced dark: shell sets `color-scheme: light` (PlatformShell.tsx:28); unverified under Samsung forced dark; coral and teal status chips (#76500a on #fff0ce = 6.37:1) rely on their own backgrounds, so inversion would change them.
  - Text scaling: header row wraps; nav row scrolls; table cards grow.
  - Back button: nav links are full loads (A-portfolio-P2-6), so Back reloads and resets the filter select to "All statuses".
  - 390 vs 412: iPhone docHeight 5538 vs Android 5445; same layout; `th` overflow entries (right 457 or 407) are the visually hidden header, not visible overflow.

**Empty and error states**
- Filter-empty row exists in all four tables (wording wrong when the table is truly empty: P2-6). Loading skeleton and route error exist. No `-empty` screenshot (no business data).
- Action failure shows inside the page but behind the dialog (P1-1); no network-failure text other than `copy.actionError` ("The action could not be completed.") with no reason.

---

## 11. admin-businesses (`/admin/businesses`)

**Purpose**: same panel with only the businesses table (approve or reject new businesses, suspend, reactivate).
**Functions**: F1-F9 and F14-F20 from section 10 (shell, filter, four summary cards, feedback, dialog); F10 Businesses table only; F17 count badge. Not present: F11, F12, F13.
**What works**: the single section keeps the page short (docHeight 962 desktop, 2165 on 390); card rows show status, dates and actions together (`admin-businesses-iphone-390.png`).
**Problems**: all apply from section 10: A-admin-P1-2 (ids as content), A-admin-P1-3 (mobile cells misaligned: business-1 and "Service expires" under the labels), A-admin-P1-4 (status label), A-admin-P1-5, A-admin-P1-6 (1 input under 16px), A-admin-P1-7 (12 of 13 targets small), A-admin-P1-8 (heading and cards above table; the table begins below the fold). Specific: **A-admin-businesses-P2-1** Standard: D1. Gap: the "Requester / owner" column shows the id `user-1` and repeats the column name as a small line under every row (PlatformAdminPanel.tsx:251), tripling the mobile card height (`admin-businesses-iphone-390.png`). Fix: show requester email once; drop the repeated caption.
**Mobile-specific**: iOS and Android as section 10; this route has 1 input under 16px (the filter select). 390 vs 412: docHeight 2165 vs 2093.
**Empty and error states**: filter-empty row only; same dialog error gap (A-admin-P1-1).

---

## 12. admin-projects (`/admin/projects`)

**Purpose**: same panel with only projects (approve or reject project requests; suspend, reactivate).
**Functions**: F1-F9, F14-F20 from section 10; F11 Projects table only (project name + id, business id, requester id, status, created/activated/reviewed, actions).
**What works**: dates per record are labelled (Created, Activated, Reviewed) so the operator sees the lifecycle (`admin-projects-iphone-390.png`).
**Problems**: A-admin-P1-2 (business shown as `business-1`, not its name), A-admin-P1-3 (second and third date lines fall into the label column: "Activated: -" and "Reviewed: -" appear under the labels, `admin-projects-iphone-390.png`), A-admin-P1-4, A-admin-P1-5, A-admin-P1-6, A-admin-P1-7, A-admin-P1-8. Specific: **A-admin-projects-P2-1** Standard: D5 density. Gap: three date lines per project, two of which are "-" for pending items, take 3 lines of 12-13px text per card; Fix: show only dates that have a value; pending projects show "Requested {date}".
**Mobile-specific**: as section 10. 390 vs 412: docHeight 1733 both; `th` overflow right 457 is the hidden header.
**Empty and error states**: filter-empty row only.

---

## 13. admin-administrators (`/admin/administrators`)

**Purpose**: add and remove platform operators; review and act on business administrator access.
**Functions**: F1-F9, F14-F20 from section 10; F12 add-platform-administrator form and table; F13 business administrators table.
**What works**: the add form groups email and reason with an explicit explanation ("claim access once with verified Firebase identity") (`admin-administrators-iphone-390.png`); unlinked users show a status line.
**Problems**: A-admin-P1-1 (dialog errors; critical here because Remove is irreversible), A-admin-P1-2, A-admin-P1-3 (email wraps mid-word: "platform-/admin@example.com", user id under label column, `admin-administrators-iphone-390.png`), A-admin-P1-4, A-admin-P1-6 (3 inputs under 16px: filter, email, reason), A-admin-P1-7 (17 of 21 small; Remove is a 36px button), A-admin-P2-6 (misleading empty row and 0 badge over 9 rows). Specific:
- **A-admin-administrators-P1-1** Standard: destructive action safety and form labelling. Gap: the "Remove" for a platform administrator opens the generic dialog with a required reason but no warning that it ends their platform access; titles read "Confirm action: Remove" with the same "This change is authorized on the server and recorded in the audit trail." text for every action (messages `platform.confirmDescription`). Fix: per-action description ("{email} will lose platform access immediately") and a danger-styled Confirm button for remove, reject, suspend, revoke.
- **A-admin-administrators-P2-1** Standard: D2 structure. Gap: two tables with two different meanings ("Platform administrators" and business "Administrators") share one section heading with a count badge that counts only the second table (0 vs 9 rows). Fix: split into two headed sections with their own counts.
**Mobile-specific**: as section 10; add form switches to 2 columns at <=850px then 1 button full row (css:214), inputs are 13.76px (zoom). 390 vs 412: docHeight 3466 vs 3445.
**Empty and error states**: platform admin list populated; business administrators empty with wrong wording (P2-6); add-form success shows "Action saved." at the top of the page, out of view after submit when the form sits lower on a phone (no scroll into view).

---

## Cross-page observations from this group

- **Fragmented styling, no shared tokens** (login, register, onboarding x3, landing, portfolio, shell, platform, invitations): every page injects its own `<style>` block (AuthForm.tsx:190, onboarding/page.tsx:15, create-business page.tsx:59, AppShell.tsx:102, PlatformShell.tsx:27) with near-duplicate values (input border #aabbb9 vs #9fbab1 vs #9bb7b0; button radius 9/10px; navy #10283d vs #17313b; page background #f8f4ec vs #f7f8f5). Two palettes (paper-cream for entry, off-white for app) already diverge at login to portfolio. Leaks follow: the generic `button {}` rule in create-business and join-business hits locale and sign-out buttons (A-create-business-P2-1, A-join-business-P1-2).
- **Input and control contrast and size** (login, register, create-business, join-business, admin, shell): input borders 1.9-2.1:1 (A-login-P1-4); text under 12px (landing 10.08px, bottom nav 9.6px, admin 10.88px); touch targets under 44px for language toggles, sign-out, row actions and links (landing, onboarding x3, portfolio, invitations, admin x4); inputs under 16px in admin (A-admin-P1-6).
- **Language handling is inconsistent** (all pages): `<html lang="es">` with English default (A-landing-P1-2); three different locale toggles (links on landing, buttons on auth/onboarding, links on shell, "Espanol" without the tilde on auth/onboarding, "Español" in the shell); the platform shell drops the locale on navigation (A-admin-P1-5); portfolio copy is localised but its role strings are not (A-portfolio-P2-1); hard-coded English "Password" (A-login-P1-5).
- **Shell and navigation on mobile** (portfolio, invitations-accept; the same shell wraps every `(app)` page): 8-item bottom bar with 9.6px labels and mid-word breaks (A-portfolio-P1-2), identity hidden at <=650px, business-scoped items enabled on a page with no business chosen (A-portfolio-P1-3), plain anchors instead of `Link`, no `viewport-fit=cover` so `env(safe-area-inset-bottom)` is inert (source-inferred). The platform shell uses a different pattern (top scrolling tabs, no bottom bar), so admins and owners learn two navigation models.
- **No next step after a state change** (register, create-business, join-business, invitations-accept, admin dialog): success text appears but forms stay active and no action is offered (A-register-P1-1, A-create-business-P1-1, A-invitations-accept-P2-2); errors can be out of view (A-admin-P1-1); post-login routing ignores pending requests and invitation tokens (A-auth-continue-P1-1, -P1-2).
- **Tables and cards on mobile** (admin x4, portfolio): the card-table pattern is applied to a multi-child cell structure and misaligns (A-admin-P1-3); ids shown instead of names (A-admin-P1-2); four summary cards plus a filter push the actual list below the fold (A-admin-P1-8); portfolio cards leave blank bands (A-portfolio-P2-3).
