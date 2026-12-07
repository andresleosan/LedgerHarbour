# Design critique, group B "home" (dashboard, inbox, monthly, activity, explain, calendar, profile)

Audience: owners with no accounting background, mostly on a phone. Critique only; no app code was changed.

## 0. Method, limits, capture caveats (read first)

- Sources read: the seven `page.tsx` files, `src/modules/experience/ui/*` (DashboardSections, InboxItemCard, QuestionCard, ExplainLink, format.ts, experience.module.css), `calendar.module.css`, `profile.module.css`, `src/ui/AppShell.tsx` (shell, nav, all shell CSS), `StatusBadge`, `LanguageSwitcher`, `BusinessSwitcher`, `RouteStates`, `app/layout.tsx`, `(app)/layout.tsx`, `portfolio/page.tsx`, `modules/experience/{dashboard,activity,monthly,explain,registration,boundaries}.ts`, `modules/registry/shell-nav.ts`, i18n JSON (`en/experience.json`, `en/profile.json`).
- Lenses used: critica-de-diseno rubric (standard / gap / fix, severity, frequency), impeccable critique + audit + adapt + harden, WCAG 2.2.
- axe-core was NOT run (package not installed). WCAG checks were done by reading source and screenshots. Contrast ratios were computed from CSS hex values with the WCAG formula (python, no file kept).
- WebKit/Safari did NOT run. Every iOS claim is labelled "source-inferred". Android claims are also inferred from CSS except where the 412 shots show it.
- Measurements (JSON slice) are ground truth. No page has horizontal overflow, console errors, failed requests, or content hidden behind the bottom nav (`overflow: false`, `hiddenBehindNav.contentOverlapPx: 0` on all 45 keys). Those are not findings.
- Capture caveats (do not take their numbers as the page):
  - `inbox/desktop-1280` and `inbox-empty/desktop-1280` (docHeight 974 both) were taken while the page still showed "Loading..." (verified in `inbox-desktop-1280.png`). `activity-empty/desktop-1280` has the same docHeight 974 and is probably the same (not opened). The populated inbox is judged from the 390/412 shots.
  - `calendar/iphone-390` and `calendar/android-412` (docHeight 844 / 915, 14 interactive, 0 inputs under 16 px) show only "Loading the calendar" with no console error or failed request. Whether the endpoint is slow or the capture was early is undetermined; they need a re-capture. For the mobile calendar I used `calendar-empty-*` (business-2, 40 of 52 small targets, 18 inputs at 13.33 px) and the populated desktop shot (70 of 95, 33).
  - The `-empty` fixtures are not empty. `inbox-empty` has 1 item, `activity-empty` has 1 entry, `dashboard-empty` says "1 in your inbox", `calendar-empty` has about 18 obligation periods, `monthly-empty` is a true "all in order" month. The true empty states (`inbox.empty`, `activity.empty`, `calendar.empty`, `monthly.empty`, the "Nothing needs you" dashboard card) were not captured and are described from source only.
- Dev indicator ignored on desktop.

## 0.1 Shared shell (applies to all seven pages; referenced as S1 to S7)

- S1 Brand logo link to `/portfolio` (`aria-label="LedgerHarbour"`, `img alt="LedgerHarbour"`).
- S2 Language switcher `English | Español` (`nav aria-label="Language"`, `aria-current="page"`), pushes a history entry per switch.
- S3 Signed-in name and email (hidden at 650 px and below: `.shell-user span{display:none}`).
- S4 "Sign out" button (Firebase sign-out, then server action).
- S5 Business switcher "Authorized businesses": link per active business, disabled `span aria-disabled` for inactive; on mobile it is rendered after the content (`order:2`).
- S6 Primary nav `nav aria-label="Workspace"`: desktop sticky sidebar (Portfolio, Upload, Invoices / review, Documents, Movements, Year, Settings, then registry items Inbox 10, Calendar 20, Monthly check 25, Bank and cash, Sales, ..., Profile 80, Activity 90); mobile fixed bottom bar with only items flagged `mobile` (6 base items + Inbox + Calendar = 8 tabs; Portfolio hidden inside a business). `aria-current="page"` highlights the current item.
- S7 `main.shell-main` landmark, root `html lang="es"`.

### Shared shell findings (each page below points here)

**B-shell-P1-1** (D1/D2) Mobile nav cannot reach four of the seven pages
Standard: every primary destination reachable within 2 taps from any screen on a phone.
Gap: the bottom bar shows 8 tabs (Upload, Invoices / review, Documents, Movements, Year, Settings, Inbox, Calendar). Dashboard, Monthly check, Activity and Profile have no tab (`mobile:false` at `modules/experience/registration.ts:9-10`, `modules/profile/registration.ts:9`; Portfolio hidden by `.shell-nav:has(a[href*="/business/"]) .shell-nav-portfolio{display:none}`, `AppShell.tsx:279`). Dashboard = logo, then Portfolio, then "Open business" (3 taps). Monthly = only the dashboard or inbox button. Profile = only the Calendar page link. Activity = nowhere (see B-activity-P0-1). On those pages no tab is highlighted, so the owner cannot tell where they are (`dashboard-iphone-390-fold.png`, `monthly-iphone-390.png`, `activity-iphone-390-fold.png`: no highlighted tab).
Fix: keep a 5-slot bar (Home, Inbox, Upload, Calendar, More) and move every other current item into a "More" sheet listing all of them, so nothing is lost. Home = the dashboard route.
Evidence: bottomNav.items 21 (present, height 67) on every mobile key; sources above.

**B-shell-P1-2** (D3/D5) Bottom-bar labels are 9.6 px and break mid-word
Standard: text at least 11 px (rubric 16 px body; nav labels at least 11 px by common practice), never broken inside a word.
Gap: `.shell-nav a{font-size:.6rem; overflow-wrap:anywhere}` (`AppShell.tsx:279`) gives 9.6 px labels (`minTextPx: 9.6`, `textUnder12px: 13 to 15` on mobile keys). Eight tabs share 390 px ((390 - 8)/8 = 47.75 px each), so "Documents" renders as "Document / s" and "Movements" as "Movement / s" at 390 (`dashboard-iphone-390-fold.png`); at 412 "Movements" still breaks ("Movement / s", `inbox-android-412-fold.png`) while "Documents" fits.
Fix: 5 tabs (B-shell-P1-1) at `font-size:.6875rem` (11 px) with `overflow-wrap:normal; hyphens:none`; labels "Docs" / "Moves" are not needed once the bar has 5 slots.
Evidence: JSON minTextPx 9.6; the two shots above.

**B-shell-P1-3** (D6) Top-bar controls under 44 px on every screen
Standard: touch targets at least 44 x 44 px (rubric).
Gap: English 54 x 29, Español 58 x 29, Sign out 67 x 35 (`smallTargetSamples`, all 45 keys). They sit at the very top edge of every mobile screen, next to each other (`.language-switcher a{padding:6px 8px}`, `.sign-out{padding:8px 10px}`, `AppShell.tsx:117,133`).
Fix: at max-width 650 px set `min-height:44px` and `padding:12px 14px` on `.language-switcher a` and `.sign-out`. WCAG 2.5.8 (24 px) passes; the 44 px rule fails.
Evidence: JSON smallTouchTargets 3 on every non-form page.

**B-shell-P1-4** (D2/D1) Which business am I in? Only the dashboard says
Standard: persistent context for multi-business users; wrong-business entry is the costliest error in accounting.
Gap: the business name appears in the h1 of the dashboard only. Inbox, Monthly, Activity, Explain, Calendar, Profile show no business name; the only indicator is the highlighted row of the switcher, which on mobile is at the very end of each page (`.business-switcher{order:2}`, `AppShell.tsx:279`; visible at the bottom of `inbox-empty-iphone-390.png`, `profile-iphone-390.png`). A user answering bank questions or changing the profile cannot see whose books they are touching without scrolling 3,000+ px.
Fix: add the business name as a 14 px muted line above each page h1 (or in the header at max-width 650 px), keep the switcher where it is.
Evidence: screenshots listed; `AppShell.tsx:296,308`.

**B-shell-P1-5** (A11y 3.1.1, level A) Document language is Spanish for an English UI
Standard: WCAG 3.1.1 / 3.1.2, lang matches content.
Gap: `<html lang="es">` hard-coded (`app/layout.tsx:15`) while the shell defaults to English (`(app)/layout.tsx:30` `locale = "en"`) and every captured page is English. VoiceOver/TalkBack read English with a Spanish voice; the `?locale=es` mode has the opposite mismatch only if lang stays "es" (it does, always).
Fix: set `lang` from the resolved locale (en or es) per request.
Evidence: `app/layout.tsx:15`.

**B-shell-P1-6** (A11y 2.4.11 Focus Not Obscured, AA) Fixed bottom bar with no scroll padding
Standard: a focused control must not be fully hidden by a fixed bar.
Gap: bar height 67 px (`bottomNav.height`) and no `scroll-padding-bottom` or `scroll-margin-bottom` anywhere in `src` (grep: none). Keyboard/switch users tabbing through the 3,600 px profile form or 40 calendar rows can leave the focused select under the bar. Source-inferred; at the scroll end nothing is covered (`contentOverlapPx: 0`).
Fix: `html{scroll-padding-bottom:calc(67px + env(safe-area-inset-bottom) + 8px)}` at max-width 650 px.
Evidence: JSON hiddenBehindNav 0 at end; source grep.

**B-shell-P1-7** (D1/D2) Desktop sidebar silently clips its own list
Standard: all primary destinations visible or with a clear scroll cue.
Gap: `.shell-aside{position:sticky; max-height:calc(100vh - 36px); overflow-y:auto}` (`AppShell.tsx:119`) and the business switcher takes about 190 px. At 1280 x 800 the nav ends mid-item at "Sales" (`dashboard-desktop-1280.png`, `calendar-desktop-1280.png`). Profile (order 80) and Activity (order 90) are below that cut, with no scrollbar cue in the shot.
Fix: collapse the switcher to a one-line select when 2 or fewer businesses, or reduce `.shell-nav a` height from 44 px to 40 px on desktop so 14 items fit in 800 px; add `scrollbar-gutter` or a fade at the bottom edge.
Evidence: desktop shots; `registration.ts:10`, `profile/registration.ts:9`.

**B-shell-P1-8** (A11y 1.4.4 / adapt) Large system font breaks the bottom bar (source-inferred)
Standard: usable at 200% text size.
Gap: label `.6rem` scales with the root size; at 200% (Android font size, iOS Dynamic Type via Chrome/Safari text-size) labels reach about 19 px inside 47 to 50 px wide tabs with `overflow-wrap:anywhere`, so words split into 3 or 4 fragments and the bar grows while `.shell-body` padding-bottom stays `calc(96px + safe-area)` (fixed value), so content can end up under the bar.
Fix: use `padding-bottom: calc(var(--nav-h) + 16px)` with the bar height as a variable, and the 5-tab layout of B-shell-P1-1.
Evidence: `AppShell.tsx:279`.

**B-shell-P2-1** (D5) Mobile hides who is signed in: `.shell-user span{display:none}` (`AppShell.tsx:279`) removes name and email below 650 px. Fix: show the email in the "More" sheet. Evidence: mobile shots show only language and Sign out.

**B-shell-P2-2** (D3) Dates print in US order and UTC: `longDate` and `dateTime` use `Intl.DateTimeFormat(locale)` with locale `en` and `timeZone:"UTC"` (`experience/ui/format.ts:7-13`), producing "Dec 15, 2026" for a Jersey (UK-format) owner and, for timestamps, an hour off during British Summer Time. Fix: `en-GB` and `Europe/London` (Jersey follows UK time). Evidence: `format.ts`; `activity-iphone-390-fold.png` "Dec 7, 2026, 9:18 AM".

**B-shell-P2-3** (A11y/iOS, source-inferred) `.app-shell{min-height:100vh}` (`AppShell.tsx:107`) and no `viewport` export (no `viewport-fit=cover`, `app/layout.tsx`). On iOS Safari 100vh is the large viewport, so short pages (Activity with 1 entry, docHeight 844) scroll by the toolbar height; and `env(safe-area-inset-bottom)` in `AppShell.tsx:279` resolves to 0 without `viewport-fit=cover` (harmless in Safari tabs, no benefit). Fix: `min-height:100dvh`, add `viewport-fit=cover` only if the bar should reach the screen edge.

**B-shell-P2-4** (D6) Form control border 2.14:1: `.form input,.form select{border:1px solid #9bb7b0}` (`experience.module.css:39`) and `.page-input{#9fbab1}` against `#fff` is 2.14:1; WCAG 1.4.11 needs 3:1 for the boundary of an input. Affects the Monthly "Month" field. Fix: `#6f8f88` (about 3.4:1). Evidence: computed.

## 1. Page: dashboard (`/business/<id>`) and dashboard-pending-business

### 1.1 Purpose for the owner
Answer "how is my business today and what do I have to do" in one screen: money in the bank, profit, what needs attention, next deadlines, what to set aside for tax, plus a shortcut to add invoice photos.

For a business still awaiting platform approval the app does not render the dashboard: `getBusinessDashboard` throws a lifecycle error and `page.tsx:31-32` calls `redirect("/portfolio")`. The owner lands on the Portfolio page ("Multi-business workspace / Portfolio / Choose an authorized business to continue", `dashboard-pending-business-iphone-390.png`, state `redirected`, finalUrl `/portfolio`) with cards for the active businesses only. There is no sentence saying the business is pending.

### 1.2 Functions on the page (inventory)
- F1 Auth guard: no identity redirects to `/login`.
- F2 Access/lifecycle guard: access denied, not found or inactive business redirects to `/portfolio` (locale dropped).
- F3 Locale from `?locale=es` (EN/ES copy in the page).
- F4 Hero: eyebrow "Business overview", h1 business name, role text, StatusBadge Active/Inactive.
- F5 Primary action "Add invoice photos" to `/upload`.
- F6 Overview-failed alert (`role="alert"`, inline red box, no retry) when `loadDashboard` throws.
- F7 Metric "In the bank" with hint.
- F8 Metric "Profit this year" with date range.
- F9 "Needs you" card: count line (or "Nothing needs you right now."), top 3 attention titles (plain text, not links).
- F10 Button "Open the inbox" to `/inbox`.
- F11 Button "Do the monthly check" to `/monthly`.
- F12 "Next deadlines": up to 3 obligations (kind, due date) or "Nothing is due in the coming year."
- F13 "To set aside" card: ESTIMATE pill, intro, total, per-part rows (GST, payroll tax, Class 2, income tax, company tax) or "Nothing to set aside from what your books show."
- F14 "What this assumes" list with "Official page" external links (new tab).
- F15 "Left out" list.
- F16 Link card "Documents" count to `/documents`.
- F17 Link card "Invoices needing review" count to `/invoices`.
- F18 "Recent uploads" list (file name, ISO created time, raw status) or empty state "Nothing here yet." with hint.
- F19 Computed but never shown: `attention.unavailableSources` (`dashboard.ts:62`).
- F20 Shell S1 to S7.

### 1.3 What works
- A single primary action above the fold ("Add invoice photos", white on `#17313b` hero, 44 px `min-height`, own white focus ring `outline:3px solid #fff`, `page.tsx:53`).
- Honest estimate framing: ESTIMATE pill (`#6b5200` on `#fff8e1`, 6.98:1), "It is an estimate, not a bill", assumptions and exclusions listed with official links.
- Empty business is handled with a real empty state for uploads (`dashboard-empty-iphone-390.png`: dashed box, sentence, hint) and sensible zeros.
- Contrast is sound: muted text `#49636b` on white 6.40:1, metric figures `#0b6b66` 6.35:1, badge `#075b57` on `#d9eeea` 6.57:1.
- No overflow at 390 or 412; `overflow-wrap:anywhere` on h1 and names.
- Whole-page resilience: if the overview fails the older blocks still render (`page.tsx:35-43`).

### 1.4 Problems

**B-dashboard-P1-1** (D1) Pending business: silent redirect to an unrelated page
Standard: tell the user why they cannot open something.
Gap: `redirect("/portfolio")` (`page.tsx:32`) carries no reason and drops `?locale=`; the Portfolio shows only active cards and the hero text "Choose an authorized business to continue" (`dashboard-pending-business-iphone-390.png`). The shell then falls back to the first active business (`AppShell.tsx:64-65`), so the bottom tabs act on a business the owner did not choose. A new owner will think the app lost their business.
Fix: render a notice on the same route ("This business is waiting for approval. We will email you.") instead of redirecting, or redirect to `/portfolio?notice=pending&locale=<l>` and show it in a `role="status"` box above the cards; list the pending business as a disabled card labelled "Waiting for approval" (the Portfolio already has a disabled card style, `portfolio/page.tsx:25`).
Evidence: `page.tsx:31-32`; shots `dashboard-pending-business-*`; JSON state `redirected`.

**B-dashboard-P1-2** (D1) "Needs you" is pushed below two money cards on a phone
Standard: the first screen answers the owner's main question; rubric: acting before reading.
Gap: at 390 the order is hero (name + CTA), bank card, profit card, then "Needs you"; `.metrics{grid-template-columns:1fr}` at 600 px (`experience.module.css:46-48`) stacks the two figure cards full width. The fold shot (`dashboard-iphone-390-fold.png`) shows one truncated attention item and no "Open the inbox" button; with 11 items waiting, the call to action is a scroll away.
Fix: at max-width 600 px keep `.metrics` in 2 columns (cards about 175 px wide, figure clamp is already 1.5 rem minimum) so the two cards use about half the height, or place the "Needs you" card first on mobile.
Evidence: fold shots at 390 and 412; CSS lines above.

**B-dashboard-P1-3** (D3) Money formatting: "£-552.19", no thousands separator
Standard: currency reads as people write it: `-£552.19`, `£6,198.17`.
Gap: `pounds()` = `` `£${formatPence(pence)}` `` and `formatPence` prints a leading minus (`format.ts:5`, `accounting/money.ts:22-25`), giving `£-552.19` and `£6198.17` (`dashboard-iphone-390.png`). A loss is also drawn in the same teal `#0b6b66` as a profit, with the label still "Profit this year". The Calendar page formats money with `Intl.NumberFormat` (`calendar/page.tsx:44`), so the app is inconsistent.
Fix: `new Intl.NumberFormat("en-GB",{style:"currency",currency:"GBP"})` (gives `-£552.19`, `£6,198.17`); when the value is negative switch the label to "Loss this year" and the colour to `#8b2f1f` (7.08:1 on `#fbe9e4`, or plain on white 8.2:1).
Evidence: `format.ts:5`; screenshot value "£-552.19".

**B-dashboard-P1-4** (D8) Recent uploads show machine text
Standard: plain language; the owner has no accounting or technical background.
Gap: `<small>{upload.createdAt}</small>` prints `2026-12-07T08:58:32.150Z` and `Status: needs_review` (raw enum, English even in ES) (`page.tsx:58`; `dashboard-desktop-1280.png`). Rows are not links, so tapping a file does nothing.
Fix: `dateTime(createdAt, locale)` (already in `format.ts`), status through a label map ("Needs review"), file name as a link to `/documents` (existing route).
Evidence: `page.tsx:58`; screenshots.

**B-dashboard-P1-5** (D6) Attention items look tappable and are not
Standard: affordance matches behaviour.
Gap: the three items are `li.item` boxes (1 px border, 12 px radius, white) identical to tappable cards elsewhere, but they are plain text (`DashboardSections.tsx:29`); the only way forward is the "Open the inbox" button below.
Fix: render each as a link to `item.href` with `min-height:44px` and a chevron, or strip the border so they read as a list.
Evidence: `DashboardSections.tsx:29`; `dashboard-iphone-390.png`.

**B-dashboard-P1-6** (D6/harden) False reassurance when a data source failed
Standard: error states must not read as "all clear".
Gap: `loadDashboard` returns `attention.unavailableSources` (`dashboard.ts:62`) but `DashboardSections` never renders it, so a failed source shows "Nothing needs you right now." The Inbox shows its warning for the same case (`inbox/page.tsx:57`). The overview-failed alert has no retry (`page.tsx:55`, inline style, `role="alert"` is correct).
Fix: show the Inbox sentence under "Needs you" when `unavailableSources > 0`; add a "Try again" button (`router.refresh()`) to the failed alert.
Evidence: `DashboardSections.tsx` (no reference); `page.tsx:55`.

**B-dashboard-P1-7** (D1) Two metric systems, and the minor one is louder
Standard: size proportional to importance.
Gap: the page stacks the new overview above "the old one" (`page.tsx:35` comment). The old counters use `.metric strong{font-size:clamp(2rem,5vw,3.4rem)}` and 20 px padding (inline `<style>`, `page.tsx:53`); the new money cards use `clamp(1.5rem,5vw,2.2rem)` and 16 px padding (`experience.module.css:29`). "2 Documents" renders about 54 px at 1280 against "£6198.17" at about 35 px (`dashboard-desktop-1280.png`), so counts out-shout money. On mobile the counters sit at the bottom after 2,000 px of other content.
Fix: one metric component; money cards 2.2 rem and counters 1.5 rem, grouped in one row under the bank and profit cards.
Evidence: both CSS rules; desktop shot.

**B-dashboard-P2-1** (D2) Edge misalignment on desktop: `.dashboard-page{max-width:900px}` but the nested overview `.page{max-width:880px}` (`experience.module.css:1`), so the hero and old counters end 20 px to the right of the new cards (`dashboard-desktop-1280.png`, right edges differ). Fix: one max-width (880 px) for both.

**B-dashboard-P2-2** (D1) Hero over-scaled: h1 `clamp(2.2rem,6vw,4.6rem)` with `line-height:.95` and `letter-spacing:-.065em` (`page.tsx:53`) is 73.6 px at 1280 and the hero uses about 232 px of height before data starts; at 390 the hero is about 28% of the first screen. Fix: cap at 3rem (48 px), hero padding 20 px.

**B-dashboard-P2-3** (D5) Set-aside card spacing and emphasis: the total `£919.19` is a `.sentence` (1.1 rem, `experience.module.css:23`), the same size as body, while it is the card's answer; and bare `h3` + `ul` take UA default margins, producing the large empty bands above and below "What this assumes" and "Left out" (`dashboard-iphone-390.png`). Fix: total at 2rem bold; `h3{margin:1rem 0 .25rem; font-size:1rem}`, `ul{margin:0; padding-left:1.1rem}`; put the two lists in `<details>` (closed on mobile) so the card is not the longest block on the page.

**B-dashboard-P2-4** (D8) The set-aside figures have no "How was this worked out?" link; `ExplainLink` exists but no set-aside key is in `FIGURE_KEYS` (`explain.ts:23-47`), so the assumptions list is the only trace. Fix: add keys for GST, payroll, Class 2 and link them in the part rows.

**B-dashboard-P2-5** (D6) Bank and profit cards are not links to Movements/Year reports though they look like the counters below that are (`DashboardSections.tsx:21-22` vs `a.metric`, `page.tsx:57`).

### 1.5 Mobile-specific problems
- iOS Safari and Chrome on iOS (source-inferred): B-shell-P1-3 (top controls), B-shell-P1-2 (9.6 px tabs), `min-height:100vh` (B-shell-P2-3). No inputs on this page, so no focus zoom. The fixed bar has `calc(6px + env(safe-area-inset-bottom))` padding, which is 0 without `viewport-fit=cover`.
- Android Chrome and Samsung Internet: same shell issues; text scaling (B-shell-P1-8); Samsung dark mode: `:root{color-scheme:light}` is declared only inside a `<style>` in the body (`AppShell.tsx:103`) with no `<meta name="color-scheme">`; whether Samsung Internet's forced dark mode still inverts the `#17313b` hero and white cards could not be checked (source-inferred, needs a device test).
- Difference 390 vs 412: same layout; only the tab label "Documents" stops breaking at 412 (B-shell-P1-2). docHeight 3303 vs 3219.
- Back button: language switch adds history entries (Link push), so Back after switching language returns to the previous language, not the previous page. Cards that navigate use plain `<a>` (full reload).
- Keyboard covering fixed elements: no inputs; n/a.

### 1.6 Empty and error states
- Seen: `dashboard-empty-*` (zeros, "Nothing here yet." with hint, the empty deadlines list not shown because 3 deadlines exist, the attention card says "1 in your inbox").
- From source only: attention none (`dashboard.attentionNone`), no deadlines, nothing to set aside, overview-failed alert (no retry), unavailable sources (not shown, B-dashboard-P1-6), pending business (silent redirect, B-dashboard-P1-1).
- Missing: loading state (page is server-rendered; `loading.tsx` skeleton exists via `RouteLoading`), per-section error.

## 2. Page: inbox (`/inbox`)

### 2.1 Purpose for the owner
One list of everything that needs them: bank lines turned into plain questions they answer with a tap, deadlines and invoices to check, and a short list of topics where the app deliberately stops and points to an accountant.

### 2.2 Functions on the page (inventory)
- F1 Client fetch `GET /api/businesses/<id>/inbox?locale=` on mount and when locale changes; states loading, forbidden (403/404), error (with "Try again" button), ready.
- F2 Header: h1 "Inbox" and intro.
- F3 Unavailable-sources warning (`role="status"`, problem style, singular/plural copy).
- F4 "Questions about your bank lines" card (shown if any): per question a sentence ("What was this £9.50 to BANK CHARGES for?"), date, a group (`role="group" aria-label=<sentence>`) of answer buttons (primary style, disabled while busy) that `POST /api/businesses/<id>/bank/suggestions` with `{confirmations:[...]}`; link "Something else" to `/movements`; "We have no suggestion for this line." when none.
- F5 "N more bank lines are waiting. See all bank lines" link to `/movements`.
- F6 Save feedback paragraph (`role="status"` "Saved. Thank you." or `role="alert"` "That could not be saved. Try again."), rendered under the header.
- F7 Reload of the whole inbox after each successful answer.
- F8 Item cards (`ul aria-label="Inbox"`): title, urgency badge (Most urgent / Soon / When you can) plus due date, "Why we ask", "If you leave it", "Open" link to `item.href` (with locale). Most urgent items get a red border and red badge.
- F9 Empty card "Nothing needs you right now." + hint (only when no items and no questions).
- F10 "Where the app stops" card: per topic title, body, "Official guidance" (external, new tab) and "Hand your books to your accountant" (API download or filings page), plus note.
- F11 Shell S1 to S7.

### 2.3 What works
- Plain-language item structure "Why we ask / If you leave it" answers the owner's two real questions (`InboxItemCard.tsx:17-20`).
- Urgency is not colour only: badge text "Most urgent" plus red border `#b4412f` (5.62:1 on white) plus red-tinted badge `#8b2f1f` on `#fbe9e4` (7.08:1).
- Answer buttons are 44 px high, full-width on mobile (`.answers .button{flex:1 1 100%}`), `disabled` while a save is in flight, each group labelled by its sentence.
- Honest "Where the app stops" boundary with official links.
- Complete error ladder in the page itself: loading, forbidden, error with retry, save error.
- Zero small targets besides the shell three; no inputs.

### 2.4 Problems

**B-inbox-P1-1** (D1) Page order contradicts its own promise "most urgent first"
Standard: first thing on the page is the highest-stakes item.
Gap: the intro says "Everything that needs you, most urgent first", but the questions card (up to 5 questions, each about 200 px tall at 390) renders before the item list (`inbox/page.tsx:58-65`). The two red "Most urgent" GST returns start below all five questions and the line "1 more bank lines are waiting" (`inbox-iphone-390.png`, docHeight 5543).
Fix: sort the page by urgency: render items flagged `MOST_URGENT` first, then questions, then the rest; or show 2 questions with "Show 3 more" (a button, not a link to Movements).
Evidence: `inbox-iphone-390.png`; `inbox/page.tsx:58-65`.

**B-inbox-P1-2** (D6) Save confirmation appears far from the tapped button
Standard: feedback next to the action.
Gap: `message` is rendered above the cards (`inbox/page.tsx:55`); an owner tapping the 4th question's answer, hundreds of pixels lower, sees the list reflow and may not see "Saved. Thank you." (visible only to screen readers via `role="status"`). No toast.
Fix: show the result inside the answered card for 2 s (`aria-live="polite"`: "Saved as Premises"), or a toast positioned `bottom: calc(67px + 8px)` above the nav.
Evidence: source line; `inbox-iphone-390.png` (questions deep in page).

**B-inbox-P1-3** (A11y 2.4.3) Focus is lost after an answer
Gap: after success `load()` replaces the data, the answered `QuestionCard` unmounts and the focused button disappears; focus falls to `<body>` and every card below shifts up (`inbox/page.tsx:45,58-63`). Keyboard and screen-reader users restart from the top.
Fix: after reload move focus to the next question's first answer, or to the feedback message with `tabIndex={-1}`.
Evidence: source.

**B-inbox-P1-4** (D6) One tap commits a ledger entry; targets 8 px apart, no undo
Standard: destructive or hard-to-reverse actions need spacing or confirmation (Fitts: 44 px targets with at least 8 px is the minimum).
Gap: answers are filled primary buttons stacked with `gap:.5rem` (8 px, `experience.module.css:22`); the intro says "Nothing is saved until you tap" (so a mis-tap saves). Three equal-weight filled choices ("Premises", "Stock bought", "Phone") give no hint which one is the likely match. No "Undo".
Fix: gap 12 px; show "Saved as <label>. Undo" for 10 s if the API supports reversal (else show the saved category on the line); style the first suggestion filled and the rest outlined.
Evidence: `inbox-android-412-fold.png`.

**B-inbox-P2-1** (A11y 2.4.4) Nine identical links "Open": every item card ends with a link named only "Open" (`InboxItemCard.tsx:21`). In-context it passes, in a links list it does not. Fix: `aria-label="Open: <title>"` (contains the visible word).

**B-inbox-P2-2** (D8) Machine phrases in titles: "Class 2 contribution: due 2026-12-15", "GST return for 2026-04-01 to 2026-06-30", "Check the invoice from LedgerHarbour Demo Supplier" appear twice (`inbox-iphone-390.png`). ISO dates inside sentences; duplicate lines are indistinguishable. Fix: "GST return, 1 Apr to 30 Jun 2026"; include an invoice number or amount in the duplicate check titles.

**B-inbox-P2-3** (D8) External link without notice: "Official guidance" opens a new tab (`target="_blank"`, `inbox/page.tsx:69`) with no icon or text; "Hand your books to your accountant" may be a file download (`/api/...handoff`) or navigation to Filings (`boundaries.ts:43`) with identical styling. Fix: add "(opens in a new tab)" in visually hidden text and an external icon; for the handoff, label it "Download a pack for your accountant" when the href is an API path.

**B-inbox-P2-4** (D1) Density: 9 cards of the same shape (title, badge, two uppercase labelled blocks, button) give 5,543 px at 390 (`inbox-iphone-390.png`). Fix: collapse "Why we ask / If you leave it" into the card title line for "Soon" and "When you can" items, keeping them fully visible on Most urgent.

**B-inbox-P2-5** (harden) Loading is bare text (`<p role="status">Loading...</p>`, `inbox/page.tsx:52`); the desktop capture was still on it with an empty page below the intro (`inbox-desktop-1280.png`), and forbidden/error give no way back (error has a retry; forbidden has none). Fix: reuse the `route-skeleton` rows from `RouteStates`, add a link "Back to the overview" to forbidden (`common.back` exists but is unused anywhere in the page set).

### 2.5 Mobile-specific problems
- iOS (source-inferred): no text inputs, so no focus zoom. The 4-answer stacks are 44 px high and scroll under the fixed bar at the end; `hiddenBehindNav` 0. Back swipe leaves the page; there is no in-page state to lose except saved answers.
- Android: same; Samsung dark mode uncertain (see 1.5). At 412 buttons are 330 px wide, at 390 about 312 px, same layout.
- Back button: answers do not change history; fine. Language switch pushes history entries.
- Keyboard: n/a (buttons only).
- 390 vs 412: only tab label wrap differs (B-shell-P1-2).

### 2.6 Empty and error states
- Seen: `inbox-empty-iphone-390.png` has 1 item, so not the true empty state. True empty (`inbox.empty` card "Nothing needs you right now." plus hint) exists in source (`inbox/page.tsx:64`), not captured. "Where the app stops" always renders, which means the empty inbox is followed by two accountant hand-off buttons, a heavy ending for "all clear".
- Error: retry only for load errors; forbidden has no link out; save error shows at the top (B-inbox-P1-2).

## 3. Page: monthly (`/monthly`)

### 3.1 Purpose for the owner
A short once-a-month checklist (statements in, nothing waiting, nothing unusual) so that the year end is a confirmation, not a rescue.

### 3.2 Functions on the page (inventory)
- F1 Client fetch `GET /api/businesses/<id>/monthly[?month=YYYY-MM]` (default = last finished month); states loading, forbidden, error (no retry), ready.
- F2 h1 and intro.
- F3 "Month" `<input type="month">`; on change, if the value matches `YYYY-MM`, refetch.
- F4 Summary line (`role="status"`): "This month is in order." (notice style) or "N steps need you." (problem style).
- F5 Step list (7 possible steps: Statements in, Nothing waiting for a category, Statements match your records, Loan repayments split, Nothing parked as unknown, Books are up to date, Pay and payments match), each with status badge (Done / Needs you / Not needed) and a detail sentence from the server.
- F6 Empty text "There are no checks to run yet." when no steps.
- F7 Primary button "Open the inbox" (only when not all done).
- F8 Shell S1 to S7.

### 3.3 What works
- The checklist is short, each row is title + status + one sentence of evidence ("6 statement lines are waiting for a code", `monthly-iphone-390.png`).
- Status carried by text, not colour only; "Needs you" red-tinted badge `#8b2f1f` on `#fbe9e4` 7.08:1.
- The month field is 44 px high and inherits the body font size (`.form input{min-height:44px; font:inherit}`), so no iOS focus zoom (`inputsUnder16px: 0` on this page).
- `monthly-empty` shows a clean all-done state ("This month is in order." in teal notice) with every row "Not needed" or "Done".

### 3.4 Problems

**B-monthly-P1-1** (D6) "Needs you" rows are dead ends
Standard: every flagged problem has the next action beside it.
Gap: all seven rows are non-interactive; the only action is one generic "Open the inbox" button after the list (`monthly/page.tsx:46`). "Statements match your records: 1 statement period is not reconciled" and "Pay and payments match: 1 pay run is not posted yet" are not inbox items.
Fix: add a link per open step to the screen that resolves it (existing routes: `/movements` for statements and reconciliation, `/inbox` for the category tray); keep the bottom button.
Evidence: `monthly-iphone-390.png`; `monthly/page.tsx:41-47`.

**B-monthly-P1-2** (harden) Out-of-order responses can show the wrong month
Gap: `load()` has no cancellation (unlike Activity's `current` flag) and the view stays in `ready` while the next month loads (`monthly/page.tsx:19-28`). Changing the month twice quickly can paint the older response last while the input shows the newer month; there is no loading indicator on a month change.
Fix: add the `current` guard used in `activity/page.tsx:21-34`, set `state="loading"` (or dim the list) while fetching.
Evidence: source comparison.

**B-monthly-P1-3** (D8, source-inferred) Step sentences are probably English-only in Spanish: the fetch sends no locale (`monthly/page.tsx:21`) and `loadMonthly(businessId, actor, month, deps)` takes none (`monthly.ts`, signature); step titles and statuses come from `t(locale, ...)` but `step.detail` is built server-side. Needs an ES capture to confirm. Fix: pass `locale` and translate details.

**B-monthly-P2-1** (D6) Month picker support: `type="month"` has native pickers on iOS Safari and Chrome Android but is a plain text box in desktop Firefox with no format hint (source-inferred); no "previous month / next month" buttons; typing re-fetches on every valid value. Fix: add visible `‹ ›` buttons (44 px) beside the field, and `placeholder="YYYY-MM"`.

**B-monthly-P2-2** (D4) Tone: "4 steps need you." uses the same red `.problem` box as an error (`monthly/page.tsx:40`, `experience.module.css:26`); a normal to-do is styled like a failure. Fix: amber or neutral box; keep red for errors.

**B-monthly-P2-3** (D6) "Done" and "Not needed" use the same teal badge (`.badge`, no modifier; `monthly-empty-iphone-390.png`); only the word differs. Fix: grey badge `#e8efed`/`#49636b` for "Not needed".

**B-monthly-P2-4** (A11y 1.3.1) Step titles are `<p>`, so a screen-reader heading list has only the h1; make them `h2` (the same applies to Inbox cards, Activity entries).

**B-monthly-P2-5** (harden) Error state has no retry (`monthly/page.tsx:36`) while Inbox has one.

### 3.5 Mobile-specific problems
- iOS (source-inferred): `<input type="month">` shows the native wheel; the field is full width at 390 (326 px). Month value is not in the URL, so a swipe-back or reload resets to the default month.
- Android Chrome/Samsung Internet: native month picker; same URL issue. Month field border `#9bb7b0` is 2.14:1 (B-shell-P2-4).
- 390 vs 412: same layout, docHeight 1455 both.
- Keyboard covering fixed elements: the only field is at the top; no issue.
- Page is reachable only via dashboard or inbox on phone (B-shell-P1-1).

### 3.6 Empty and error states
- Seen: `monthly-empty-*` is an all-done month (good).
- Source only: `monthly.empty` ("There are no checks to run yet."), forbidden, error without retry.

## 4. Page: activity (`/activity`)

### 4.1 Purpose for the owner
An audit trail: who did what, and when, in their books.

### 4.2 Functions on the page (inventory)
- F1 Client fetch `GET /api/businesses/<id>/activity?locale=&category=` on mount and on every filter change (race-safe `current` flag); states loading, forbidden, error (no retry), ready.
- F2 h1 and intro "Who did what, and when."
- F3 Filter chips (`role="group" aria-label="Show"`, `aria-pressed`): Everything, Entries, Approvals, Closing, Reopening, Rules, Profile, Downloads, Other.
- F4 Entry list (newest first): label sentence, actor ("You", a role, or an email for managers), `<time dateTime>` formatted date and time (UTC).
- F5 Empty text "Nothing has happened yet."
- F6 Server limits: at most 200 entries (`PAGE_SIZE`, `activity.ts:77,92`), payroll/identifier events only for authorised roles.
- F7 Shell S1 to S7.

### 4.3 What works
- The chips are proper toggle buttons with `aria-pressed`, 44 px high (`.filter{min-height:44px}`), selected state is a dark fill `#17313b` with white text (13.65:1), not colour alone (`activity-iphone-390-fold.png`).
- `<time dateTime>` markup, newest first, race guard on fetch.
- Event labels are written as sentences for the owner, never the stored type.

### 4.4 Problems

**B-activity-P0-1** (D1/D2) Not reachable on a phone
Standard: every function reachable on mobile (the whole task is mobile-first).
Gap: Activity is registered `mobile:false` (`modules/experience/registration.ts:10`) so it renders with class `shell-nav-desktop-only`, hidden at 650 px and below (`AppShell.tsx:279,304`). No page links to `/activity` (grep of `src` for `/activity` finds only the registration). On a phone there is no path to it except typing the URL. On desktop it is below the clipped sidebar (B-shell-P1-7).
Fix: add it to the "More" sheet of B-shell-P1-1 and a "See activity" link at the foot of the dashboard.
Evidence: source above; mobile shots show no Activity tab (`activity-iphone-390-fold.png` shows the page but no highlighted tab).

**B-activity-P1-1** (D8) Entries that say nothing
Standard: an audit log names the action and the object.
Gap: unknown event types fall back to the category sentence (`activity.ts:90`): four consecutive rows read "Something else changed." with the same timestamp "You · Dec 7, 2026, 9:18 AM" (`activity-iphone-390-fold.png`); "Someone was invited to the business." gives no name. The page's job ("who did what") is lost for those rows.
Fix: add sentences for every audited type and append the object (invoice number, member email, period) as a second muted line; as a floor show the raw event name in muted small text for the "other" category.
Evidence: screenshot; `activity.ts:88-90`.

**B-activity-P1-2** (D3) Times are UTC, not Jersey time
Standard: users read local time.
Gap: `dateTime()` formats with `timeZone:"UTC"` (`format.ts:11-13`). Jersey is UTC+1 from late March to late October, so summer entries are an hour early and entries near midnight fall on the wrong day.
Fix: `timeZone:"Europe/London"` (same rules as Jersey) and locale `en-GB`.
Evidence: `format.ts`; `activity/page.tsx:49`.

**B-activity-P1-3** (harden) Silent 200-entry cap: the server stops at 200 (`activity.ts:92`) with no "showing the latest 200" line and no "Load more". On a long-lived business older events cannot be seen. Fix: show a count line and a "Show older" button (cursor by `at`).

**B-activity-P2-1** (D2/adapt) Filter chips take three rows: 9 chips wrap to 3 rows (about 150 px) before the first entry at 390 (`activity-iphone-390-fold.png`). Fix: at max-width 600 px use a single full-width `<select>` with the same 9 values (44 px high, 16 px font) so the first entry appears in the first screen.

**B-activity-P2-2** (harden) Changing a filter sets `loading`, which removes the list entirely and collapses the page height; the scroll position jumps (`activity/page.tsx:22,42-45`). Filter and results are also not in the URL, so Back or reload resets it. Fix: keep the old list dimmed during the fetch; store `?category=` in the URL.

**B-activity-P2-3** (D5) 200 uniform cards, no day grouping (`activity-iphone-390.png`, docHeight 4673). Fix: sticky day headings ("Today", "Yesterday", "Mon 30 Nov") and remove the repeated "You ·" prefix inside the group.

**B-activity-P2-4** (harden) Error has no retry (`activity/page.tsx:44`).

### 4.5 Mobile-specific problems
- iOS (source-inferred): chips are 44 px; a fixed bar of 67 px covers the last entry until the end; `min-height:100vh` makes the 1-entry page scroll (B-shell-P2-3). Edge-swipe Back leaves Activity and loses the filter.
- Android: Back button same; Samsung dark mode uncertain; at 200% font the chips grow in height (no fixed height) and wrap onto 4 rows.
- 390 vs 412: same, docHeight 4673 both.

### 4.6 Empty and error states
- `activity-empty-iphone-390.png` has one entry, so the real empty ("Nothing has happened yet.", plain muted paragraph, no illustration or next step) was not captured. It would be a bare line under the chips.
- Forbidden/error: text only, no retry or way back.

## 5. Page: explain, figure gst.box.6 (`/explain/gst.box.6`)

### 5.1 Purpose for the owner
"How did the app get this number?": one plain sentence and the official rule behind it, reached from a computed figure on the GST, year-end and payroll screens through `ExplainLink`.

### 5.2 Functions on the page (inventory)
- F1 Client fetch `GET /api/businesses/<id>/explain/<figureKey>?locale=`; states loading, missing (404/403, "There is nothing to explain for this figure."), error (no retry), ready.
- F2 h1 "How was this worked out?" (static).
- F3 Sentence card (`data-testid="explain-sentence"`): "Box 6 is the GST on your sales, at the standard rate of 5%."
- F4 Primary button "Official page" (external, new tab) to the first rule's source.
- F5 "The rules behind it": per rule a name, a definition list Value / From / Read on, and a link "Official page" (external).
- F6 Footnote "...It is not tax advice."
- F7 Entry point only through `ExplainLink` ("How was this worked out?", `.explainLink` 12.8 px) beside a figure; unknown keys render nothing.
- F8 Shell S1 to S7.

### 5.3 What works
- One-sentence-first structure: the answer is the first thing on the screen (`explain-gst-box-6-iphone-390.png`).
- Source and read-on date make the rule auditable; uppercase `dt` labels in `#49636b` (6.4:1).
- Not-advice disclaimer present and visible.
- Both captures (business-1, business-2) are identical, as expected.

### 5.4 Problems

**B-explain-P1-1** (D8) Raw rule keys and a fraction shown to the owner
Standard: plain language; consistency between sentence and detail.
Gap: rule cards print the register key as the title (`gst.standard_rate`, `gst.return_due`) and the value `5/100`, while the sentence above says "5%" (`explain.ts:62,77`: `asRule(rule, name)` with `name` = key; `ratePhrase` is used only for the sentence). The second rule's value is a long prose rule ("last day of the month after the period; 30 days after the period end when it does not end at a month end", `explain-gst-box-6-iphone-390.png`).
Fix: map keys to titles ("GST standard rate", "GST return due date") and run `ratePhrase` on values in the detail too.
Evidence: screenshot; `explain.ts`.

**B-explain-P1-2** (D1/D2) Dead end with no back link and no figure name
Standard: a detail page names what it explains and offers a way back.
Gap: `common.back` = "Back to the overview" exists in `experience.json` but this page renders no link (`explain/page.tsx:30-56`); the h1 is generic and "Box 6" appears only inside the sentence. `ExplainLink` is a plain `<a>` (full reload) so the origin screen state is lost. On a phone the owner relies on the browser Back button.
Fix: link "Back" at the top (`?from=` the origin path from `ExplainLink`), and a muted line above the h1 with the figure label ("GST return, box 6").
Evidence: source; screenshot (no link before or after the cards).

**B-explain-P2-1** (D6) Duplicate and unlabeled external actions: a primary "Official page" button and, per rule, an "Official page" link (same name; the first rule shares the button's URL), all `target="_blank"` without notice (`explain/page.tsx:39,51`). Fix: keep one per rule, label "Read the rule on gov.je" style with the source host, add the new-tab hint.

**B-explain-P2-2** (D5) The footnote and cards use different measures; the h1 (`clamp(1.6rem,5vw,2.2rem)`, 1.6 rem at 390) is smaller than the dashboard h1 and the Calendar/Profile h1 (`.page-title` 1.85 rem), so heading sizes drift between pages in this group. Fix: one h1 token.

**B-explain-P2-3** (harden) Error state has no retry; missing state has no link back.

### 5.5 Mobile-specific problems
- iOS (source-inferred): external links open in a new tab; Safari keeps the app tab, Back from the new tab returns correctly. No inputs.
- Android: same; `target="_blank"` opens a new Chrome tab and the Back button closes it (expected).
- 390 vs 412: same, docHeight 1289 both.
- Page unreachable from nav on a phone; reachable only from the three screens that show `ExplainLink` (not in this group).

### 5.6 Empty and error states
- Seen: only the ready state. Missing figure copy exists (`explain.notFound`), shown with `role="alert"` red box; error shows "This could not be loaded. Try again in a moment." with no retry button.

## 6. Page: calendar (`/calendar`)

### 6.1 Purpose for the owner
Every filing and payment due in date order, with a way to mark each as filed or paid, and early warnings when sales approach GST or scheme limits.

### 6.2 Functions on the page (inventory)
- F1 Client fetch `GET /api/businesses/<id>/obligations`; states loading ("Loading the calendar"), error, forbidden (no retry on either).
- F2 Eyebrow "What is due", h1 "Calendar", intro.
- F3 Watch warnings (per kind and level): message, "Sales in the last 12 months: £x. Limit: £y.", action pills ("Continue with this app", "Export a pack for my accountant", "Read the official GST guidance"), rendered as `span` badges, not links.
- F4 Button "Send today's reminders" to `POST .../obligations/reminders`; success text "N reminders sent." (`role="status"`); no failure branch.
- F5 Link "Change the business profile" to `/profile`.
- F6 Period list (`h2` title built from kind + period key; due date; "Overdue" text and red border when due date passed and not filed/paid; status badge; "Where" authority; fee; annual-confirmation window; filed/paid date and reference).
- F7 Per-period form: status `<select>` (Not started, Books incomplete, Ready to review, Approved, Filed, Paid); date input "Filed on" when Filed; date input "Paid on" when Paid; text input "Reference" (max 200) when Filed or Paid; "Save" button (`PATCH .../obligations`); inline `role="status"` "Saved." or error with reason code.
- F8 Empty text "Nothing falls due in this period."
- F9 Disclaimer "Not tax advice. See the official page for the rule."
- F10 Shell S1 to S7.

### 6.3 What works
- Order and grouping are by date as promised; overdue is shown by border `#b4412f` plus the word "Overdue" (5.62:1), not colour only.
- Status badge, authority and fee are in one meta row (`calendar-empty-iphone-390.png`).
- Conditional fields appear only when relevant (filed date and reference only for Filed/Paid).
- Per-row result messages are `role="status"`.
- Locale-correct money with `Intl.NumberFormat` and `narrowSymbol` (`calendar/page.tsx:44`).

### 6.4 Problems

**B-calendar-P1-1** (D6/A11y) Bare browser controls, 19 to 21 px high, 13.33 px text
Standard: touch targets at least 44 px; inputs at least 16 px on iOS.
Gap: `calendar.module.css` styles layout only; `select`, `button` and `input` get UA defaults. JSON: "Send today's reminders" 156 x 21, status `select` 128 x 19, "Save" 46 x 21; 40 of 52 interactive elements under 44 px at 390 (business-2) and 70 of 95 at 1280 (business-1); 18 selects at 13.3333 px at 390 (33 at 1280). WCAG 2.5.8 (24 px) is literally missed at 19 to 21 px; it may pass through the spacing exception (not verified). The grey default buttons also clash with the app's teal buttons (`calendar-desktop-1280.png`).
Fix: reuse the existing classes, `.tertiary-button` and `.page-input` (`AppShell.tsx:144-151`), or `.form select,.form input,.form button{min-height:44px; font-size:1rem}`.
Evidence: JSON keys `calendar-empty/iphone-390`, `calendar/desktop-1280`; CSS.

**B-calendar-P1-2** (D1/D2) 40-row flat list, each with its own form
Standard: show what matters now first; progressive disclosure.
Gap: all periods are rendered in one list with the full form open on each (`calendar/page.tsx:105-140`): docHeight 4515 at 390 and 5459 at 1280. The next due date and the overdue items are not marked out; finished items stay expanded; the status form is on every card though most are "Not started" for next year.
Fix: sections "Overdue", "Next 30 days", "Later" (collapsed, with a count) and one "Update status" button per row that opens the existing form inside a `<details>`; keep all fields.
Evidence: `calendar-empty-iphone-390.png`, `calendar-desktop-1280.png`.

**B-calendar-P1-3** (D8) Raw period keys in titles
Gap: `label()` appends the key: "Class 2 contribution 2026-12", "Employer return 2026-11", "GST return 2026-Q4", "Manpower return (no employees) 2027-1" and "...2027-2" (`calendar/page.tsx:52-56`; screenshots). On a phone "2026-12" wraps at the hyphen ("2026-" / "12", `calendar-empty-android-412-fold.png`). H2 titles are the UA default 1.5 em (24 px) because no size is set (`calendar.module.css:5`), nearly the h1 size (`.page-title` 1.85 rem = 29.6 px at 390; ratio 1.23, rubric asks at least 1.25).
Fix: "Class 2 contribution, December 2026", "GST return, Oct to Dec 2026", "Manpower return, first half 2027"; set the h2 to 1.1 rem.
Evidence: screenshots; source.

**B-calendar-P1-4** (harden) Silent failures and no busy state
Gap: `remind()` has no `else` and no `catch` (`calendar/page.tsx:76-79`): a failed send shows nothing. `save()` has no `catch` for network errors and no disabled state (`:60-74`), so offline taps do nothing visible and a second tap can double-submit. Success replaces nothing visible except "Saved." after the whole list reloads.
Fix: wrap both in try/catch, set `disabled` and "Saving..." while pending, show `role="alert"` on failure.
Evidence: source.

**B-calendar-P1-5** (A11y 2.4.6 / voice control) 40 identical "Status" and "Save" controls: `copy.calendar.setStatus` = "Status" and "Save" repeat for each period with no period in the name (`calendar/page.tsx:126,134`). Screen-reader and voice-control users cannot tell them apart ("click Save" is ambiguous). Fix: `aria-label="Save, <period title>"` (contains the visible word) and `aria-describedby` to the row h2.

**B-calendar-P1-6** (D6, source only; no warning in either capture) Warning "actions" are not actions: `warning.actions.map(... <span className={styles.badge}>)` (`calendar/page.tsx:97`) renders "Export a pack for my accountant" and "Read the official GST guidance" as pills that cannot be activated. Fix: render the export pill as a link to the filings hand-off and the guidance pill as an external link; "Continue with this app" as a dismiss button.

**B-calendar-P2-1** (D6) Filed/paid date prefilled with today (`draftOf`, `calendar/page.tsx:57`): picking "Filed" and saving records today's date even when the filing was weeks ago; the field is a date input so a hurried tap saves it. Fix: leave it empty and required, or label "Filed on (today)" with a visible default.

**B-calendar-P2-2** (D8) "Send today's reminders" has no explanation of who receives what, and sits beside the unrelated profile link in one wrapping row (`calendar.module.css:14`; `calendar-empty-android-412-fold.png`). Fix: one sentence under the button ("Emails the business members about items due soon"), if accurate.

**B-calendar-P2-3** (A11y 1.3.1) Two `<main>` landmarks: the page renders `<main className="operational-page settings-page">` (`calendar/page.tsx:82`) inside the shell's `<main className="shell-main">` (`AppShell.tsx:314`); each warning `<section aria-label>` becomes an extra region landmark. Fix: change the page root to `div`, the warnings to `div role="status"`.

**B-calendar-P2-4** (D5) Calendar uses its own card geometry (10 px radius, `#d7e3e0` border, 0.9/1 rem padding, `calendar.module.css:2`) different from the experience cards (12 px, 14 px) used on the sibling pages.

### 6.5 Mobile-specific problems
- iOS Safari and Chrome on iOS (source-inferred): focusing any of the 18 selects (13.33 px) triggers the browser's focus zoom, and the page often stays zoomed after blur; `type="date"` inputs render in the device locale. The status select is 128 px wide, 19 px high: very small to open with a thumb.
- Android Chrome and Samsung Internet: native select sheet is fine, but 19 px targets remain; Samsung dark mode uncertain (see 1.5); at 200% text the `.head` flex wraps and the title wraps to 3 lines.
- Back button: no history entries for status edits; reload drops unsaved drafts (`drafts` state). 
- Keyboard covering fixed elements: opening the reference text field near the bottom of the viewport on Android: Chrome keeps the fixed bar at the layout viewport, so the keyboard covers it; no scroll padding (B-shell-P1-6).
- 390 vs 412: same layout; 412 shows "Class 2 contribution 2026-/12" wrap; the populated mobile captures were still loading (see section 0).

### 6.6 Empty and error states
- Seen: loading text only on the mobile populated captures (`calendar-iphone-390.png`: "Loading the calendar" in the card above the switcher, nothing else).
- Source only: `calendar.empty` "Nothing falls due in this period." (muted line, no next step); error and forbidden are `role="alert"` text with no retry or link back.

## 7. Page: profile (`/profile`)

### 7.1 Purpose for the owner
Tell the app what kind of business this is (legal form, GST, staff, how they are paid) so it prepares the right filings and dates; also store tax identifiers securely.

### 7.2 Functions on the page (inventory)
- F1 Client fetch `GET /api/businesses/<id>/profile`; states loading, error, forbidden (no retry).
- F2 Result box (`role="status"`): "Your profile: Sole trader registered for GST" with "The app can prepare your filings." or, when unsupported, a red variant with reason and help.
- F3 "Applies from" date (required, default today).
- F4 Section "The business": financial year end (two number inputs, month 1 to 12, day 1 to 31), legal form select, trading name text, start date, "I hold a business licence" yes/no select.
- F5 Section "GST": registered, scheme (Invoice, Cash, Retail, Annual), return frequency (Quarterly, Monthly), approved for customs deferment.
- F6 Section "People": "I have employees or paid directors".
- F7 Section "Company": incorporation date, Jersey tax resident, what the company does for tax, economic-substance activity, shareholders above threshold, retailer, "Retail turnover in pence".
- F8 Section "How you are paid": takings methods (4 checkboxes: bank transfer, card terminal, cash, online), "I hold stock", vehicles, home use.
- F9 Section "Things the app does not support": 7 yes/no selects.
- F10 Section "Renewal dates": business name renewal date, business licence renewal date.
- F11 Section "Reminders": "Remind me this many days before (for example 30,7)".
- F12 Section "Identifiers": 6 text inputs (TIN, GST number, Social Security, Employer reference, Business licence reference, Company registry number) with masked stored value as placeholder; "Remove" toggle button for stored values (sends null on save); help text.
- F13 "Save answers" (`PUT`), result message `role="status"` ("Saved." or error with reason code); only changed non-empty answers, a changed year end and changed identifiers are sent.
- F14 Link "Calendar" to `/calendar`.
- F15 Shell S1 to S7.

### 7.3 What works
- Correct semantics for grouping: each section is a `fieldset` with `legend`, takings methods are a nested fieldset (`profile-iphone-390.png`), every control has a visible label.
- Plain, owner-friendly question wording ("I hold stock", "I use my home for the business").
- Derived result box at the top makes the consequence of the answers visible ("The app can prepare your filings", `profile-empty-iphone-390-fold.png`).
- Identifiers are masked, `autocomplete="off"`, stored encrypted per the help text; sensible `maxLength`.
- Single column on mobile, two columns on desktop via `auto-fit minmax(16rem,1fr)`; no overflow.

### 7.4 Problems

**B-profile-P1-1** (D6/A11y) Bare browser controls, 41 to 21 px, 13.33 px text
Standard: 44 px targets; 16 px input text on iOS.
Gap: `profile.module.css` has no rule for input, select or button. JSON: 43 of 61 interactive elements under 44 px at 390 (45 of 61 at 412); 38 inputs/selects at 13.3333 px; samples: date 316 x 21, year-end month and day inputs 41 x 21; "Save answers" and "Remove" default grey buttons (`profile-desktop-1280.png`).
Fix: `.field select,.field input{min-height:44px; font-size:1rem; padding:0 12px; border:1px solid #6f8f88; border-radius:9px}`; buttons with `.primary-button` and `.tertiary-button` (`AppShell.tsx:146-151`).
Evidence: JSON keys `profile/iphone-390`, `profile/android-412`.

**B-profile-P1-2** (D1) One 3,600 px form with a single Save at the bottom, plus irrelevant sections
Standard: cognitive load; relevance.
Gap: about 35 controls in 8 fieldsets (docHeight 3607 at 390, 2380 at 1280); "Save answers" is at the very end (`profile-iphone-390.png`); no unsaved-changes cue; the result box that reflects the saved profile is at the top, out of view after saving. A sole trader sees the whole "Company" section (incorporation date, economic substance, large shareholders, retailer) (`profile-empty-iphone-390-fold.png` shows legal form "Not answered" and all sections visible).
Fix: collapse every section after "The business" and "GST" into `<details>` (summary shows "N answered"); hide "Company" unless Legal form = Company (keep values); sticky "Save answers" bar at `bottom: calc(67px + 8px)` on mobile that shows when a field is dirty; move the result box next to Save after saving.
Evidence: screenshots; `profile/page.tsx:129-144`.

**B-profile-P1-3** (D6/data) An answer can never be cleared, yet "Saved." is shown
Gap: submit filters out empty values (`profile/page.tsx:71`: `value !== ""`). Choosing "Not answered" in a select, or emptying Trading name or a date, is dropped silently; the page then shows "Saved." (`:77-78`). The user believes the answer was removed. Yes/No changes work, so the task is not blocked.
Fix: send an explicit clear for fields changed to empty (needs API support; confirm) or hide "Not answered" once answered and show "Cannot be cleared" on empty text fields.
Evidence: source lines.

**B-profile-P1-4** (D8) Units and keyboards that fight the question
Gap: (a) "Retail turnover in pence" (`en/profile.json` fields.retail_turnover_pence) makes a non-accountant type £250,000 as `25000000` into a free text box (`inputMode="numeric"`, no validation, `profile/page.tsx:105`). (b) "Remind me this many days before (for example 30,7)" asks for a comma list but uses the same `inputMode="numeric"` (`TEXTS`, `:16,105`); the iOS numeric keypad has digits only, so "30,7" cannot be typed on iPhone (source-inferred; Android numeric pads usually include a comma). A single value still works.
Fix: (a) label "Retail turnover (£)" and convert on submit; (b) `inputMode="text"` with `pattern="[0-9, ]+"` or two small "days before" fields.
Evidence: `profile-iphone-390.png`; source.

**B-profile-P1-5** (D6/A11y) Identifier "Remove" is hidden state with polluted label
Gap: the button sits inside the `<label>` (`profile/page.tsx:150-153`), so the input's accessible name becomes "Tax reference (TIN) Remove". Pressing it clears and disables the input but the button text stays "Remove" and nothing says "will be removed when you save"; pressing again silently restores. The stored value lives only in the placeholder (`******56C`), default placeholder grey about 4.6:1, which disappears on typing. Risk: a stored tax number is deleted by a half-seen toggle.
Fix: move the button out of the label; when armed show a text "Will be removed when you save" and change the button to "Keep it"; show the masked value as text next to the label, not as a placeholder.
Evidence: source; `profile-desktop-1280.png` (masked placeholders, grey Remove buttons).

**B-profile-P2-1** (D8) Takings methods print as raw lowercase enums ("bank transfer", "card terminal") through `method.replace(/_/g," ")` (`profile/page.tsx:100`); they are not in the i18n files, so Spanish users see English. Fix: add labels to `en/es profile.json` options.

**B-profile-P2-2** (D2) Desktop grid glitch: "I hold stock" shares a row with the taller takings fieldset and its select stretches to about 40 px while its neighbours are 20 px (`profile-desktop-1280.png`; `.field{display:grid}` in a stretched grid row, `profile.module.css:18-19`). Fix: `.grid{align-items:start}`.

**B-profile-P2-3** (D6) Year end is two bare number inputs 41 x 21 px with spinners ("Month 12 Day 31"); typing month 13 or day 31 for February is accepted until the server rejects it. Fix: two selects (month names, days 1 to 31) at 44 px.

**B-profile-P2-4** (D8) "Applies from" is the first field, required and defaulted to today, with only a sentence in the intro explaining it (`profile/page.tsx:128`). Fix: move it next to "Save answers" with one line: "These answers apply from this date".

**B-profile-P2-5** (A11y 1.3.1) Nested `<main>` (`profile/page.tsx:112` inside `AppShell.tsx:314`); `role="status"` on the static result box makes it announce on every load.

**B-profile-P2-6** (harden) Loading/error/forbidden have no retry or way back (`profile/page.tsx:118-120`).

### 7.5 Mobile-specific problems
- iOS Safari and Chrome on iOS (source-inferred): 38 controls at 13.33 px trigger focus zoom on each focus and the page typically stays zoomed after blur, which on a 3,600 px form is disorienting; date inputs show device format (`mm/dd/yyyy` in the captured en-US environment) while the rest of the app prints "Dec 7, 2026". `inputMode="numeric"` has no comma (B-profile-P1-4).
- Android Chrome and Samsung Internet: native pickers fine; Samsung dark mode uncertain (see 1.5); at 200% font size, labels wrap and the grid stays one column (fine).
- Back button and reload: unsaved edits are lost with no warning (no `beforeunload`, no draft).
- Keyboard covering fixed elements: the Save row sits at the page end; when the keyboard opens for the last identifier fields, Chrome Android keeps the fixed bar behind the keyboard and iOS does not resize; both let the user scroll. The sticky save bar proposed in B-profile-P1-2 must account for the keyboard (hide when an input is focused).
- 390 vs 412: same layout; docHeight 3607 vs 3548.

### 7.6 Empty and error states
- Seen: `profile-empty-*` is the "Sole trader, not registered for GST" profile with all fields "Not answered": the first-visit state is a blank 35-field form with no guidance on which answers matter first.
- The unsupported-profile variant (red result with reason, `resultBad` border `#b4412f`, text colour kept dark `#17313b` on `#fff3f0` 12.56:1) exists in source, not captured.
- Load error, forbidden: text only; save error: "The answers could not be saved: <reason code>" shows a raw code (`profile/page.tsx:81`).

## 8. Cross-page observations from this group

- Shell and navigation (dashboard, inbox, monthly, activity, explain, calendar, profile): the mobile bar carries 8 tabs at 9.6 px and omits Dashboard, Monthly, Activity and Profile (B-shell-P1-1, -2, B-activity-P0-1); no tab is highlighted on four of the seven pages; the business name appears only on the dashboard (B-shell-P1-4); `<html lang="es">` for an English UI (B-shell-P1-5); `main` nested in calendar and profile.
- Controls (calendar, profile, monthly, shell header): unstyled native `select`, `input`, `button` at 13.33 px and 19 to 41 px high (JSON: calendar 40/52, profile 43/61 small targets; 18 and 38 inputs under 16 px) while the experience pages use 44 px buttons and a `.form` rule; the three styling systems (`experience.module.css`, `calendar/profile.module.css`, shell `.primary-button` family) should collapse into one set. Input borders are 2.14:1 where styled (monthly).
- Raw machine text reaches owners (dashboard upload timestamps and `needs_review`, explain rule keys and `5/100`, calendar period keys `2026-12`, inbox ISO dates in titles, profile takings enums, profile "pence", activity "Something else changed"): add one format layer (dates `en-GB` + `Europe/London`, money via `Intl`, enum label maps) used by all seven pages.
- Money and dates formatting: `£-552.19`, no thousands separator, US-order `Dec 15, 2026`, UTC timestamps (dashboard, inbox, monthly steps, activity, explain, calendar uses a different `Intl` money formatter).
- Loading, error and empty handling is uneven: loading is bare text on five client pages (a skeleton exists in `RouteStates`), retry exists only on Inbox (inbox has it; monthly, activity, explain, calendar, profile do not), forbidden has no way back; the `-empty` fixtures are not empty so the real empty states were never captured; the dashboard hides `unavailableSources`.
- Long mobile pages with no in-page orientation (inbox 5,543 px, activity 4,673 px, calendar 4,515 px, profile 3,607 px, dashboard 3,303 px): no day grouping, no collapsible sections, no sticky action, and the business switcher is last, so every page ends with a switcher instead of a next step.
