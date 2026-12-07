# Group F: settings and members (design critique, 2026-12-07)

Pages: settings-accounts, settings-categories, settings-chart, settings-currencies, settings-danger-zone, settings-members, settings-workbook, members, projects (9).

## Method and limits

- Inputs: source under `/root/LedgerHarbour-ss-ui-critique` (`B` below = `src/app/(app)/business/[businessId]`), screenshots in `/root/LedgerHarbour-design-shots/2026-12-07/F-settings-members/`, measurements in `.../scratchpad/slices/F-settings-members.json`.
- axe-core was NOT run (package not installed). WCAG 2.2 checks were done by reading source and screenshots; contrast ratios were computed from the CSS hex values with `check-contraste.py` (formula in rubrica.md).
- WebKit/Safari did NOT run. Every iOS Safari claim is labelled "source-inferred".
- All colour, size and spacing values quoted come from CSS (`src/ui/AppShell.tsx` inline `<style>` lines 102-289, `src/modules/experience/ui/experience.module.css`, the inline `<style>` of `projects/page.tsx:96`). Screenshots were used only for structure.
- The `-empty` screenshots are NOT empty for settings-categories, settings-currencies and settings-danger-zone (page heights identical to the populated shot: 1841, 1554, 1126 px on iphone-390). For `members` the populated and empty variants have the same page height (844 px) and the same interactive count (15), and the populated one shows zero requests, so the Approve/Reject row has never been captured. The inventories below come from source.
- Severity: one P0 (settings-danger-zone: the buttons can never succeed, proven from source). The one remaining candidate (iOS minus key, F-accounts-P1-1) is marked "candidate P0, needs a device check" because it is inferred.
- Function IDs (F1, F2 ...) are page-local. Finding IDs are `F-<page>-P<level>-<n>`; shell-level findings are `F-shell-*` and apply to all nine pages.

## Shared shell findings (apply to every page below)

### Shell functions present on every page (S1-S8, so later plans keep them)
- S1 Brand logo link to `/portfolio` (`AppShell.tsx:291`). S2 Language switcher English / Español (links keeping the other query params). S3 Sign out (Firebase sign-out then server action, `AppShell.tsx:292`). S4 Identity name and email (hidden at <= 650 px, `.shell-user span`).
- S5 Business switcher: one link per active business with role and Active badge, disabled row for inactive ones (`BusinessSwitcher.tsx`).
- S6 Main nav: Portfolio, Upload, Invoices / review, Documents, Movements, Year, Settings, plus registry items (Inbox, Calendar, Monthly check, Bank and cash, Sales ...), `aria-current`, disabled spans without a business, optional Admin.
- S7 Settings tab bar: Members, Accounts and year, Workbook, Categories, Currencies, Danger zone, shown on `/settings/*` paths with `aria-current`; no Chart tab.
- S8 Mobile variant: the main nav becomes a fixed bottom bar (short labels, desktop-only items hidden); the business switcher moves below the content.

**F-shell-P1-1** Standard: WCAG 3.1.1 Language of Page (A). Gap: `<html lang="es">` is hard-coded (`src/app/layout.tsx:15`) while the app is rendered in English by default (`src/app/(app)/layout.tsx` sets `locale = "en"`; all nine screenshots are English). Screen readers pronounce English with a Spanish voice. Fix: set `lang` from the active locale (`en` / `es`) in the root layout. Evidence: layout.tsx:15, h1 values in the JSON ("Manage members", "Categories" ...).

**F-shell-P1-2** Standard: WCAG 2.4.2 Page Titled (A). Gap: every page has the same Spanish title "LedgerHarbour | Control financiero por negocio" (`src/app/layout.tsx:5`); the nine pages are `"use client"` and none exports metadata or `generateMetadata` (grep over `src/app` finds only the root layout). On a phone the tab/history list cannot tell Members from Currencies. Fix: add a title per route, pattern "<h1> | LedgerHarbour", in the language of the page. Evidence: grep result, `src/app/layout.tsx:5`.

**F-shell-P1-3** Standard: WCAG 1.3.1 / ARIA landmarks (one `main`). Gap: `AppShell.tsx:314` renders `<main className="shell-main">` and every page renders its own `<main className="operational-page ...">` inside it (e.g. `settings/accounts/page.tsx:261`, `members/page.tsx:55`, `projects/page.tsx:95`): two nested `main` landmarks. Fix: change the page-level `<main>` to `<div>` (or `<section>`), keep one `main` in the shell. Evidence: source lines cited.

**F-shell-P1-4** Standard: legibility and touch labels (rubric: text >= 12 px for interface labels, no mid-word breaks). Gap: the mobile bottom nav label is `font-size: .6rem` = 9.6 px with `overflow-wrap: anywhere` and `letter-spacing: -.02em` (`AppShell.tsx:279`); at 390 px "Documents" and "Movements" break mid-word ("Document / s", "Movement / s", see every `*-iphone-390-fold.png`); at 412 px only "Movement / s" breaks (`settings-workbook-android-412-fold.png`). Measured: `minTextPx` 9.6, `textUnder12px` 14 (iphone/android) vs 6 on desktop, bottomNav height 67. Fix: cap the bar at 5 destinations plus a "More" item (the registry already caps extras at `MAX_MOBILE_NAV_ITEMS = 5`, `registry/index.ts:29`, but the 6 base links are not capped), then use `.6875rem` (11 px) minimum and `overflow-wrap: normal`. Evidence: fold PNGs, bottomNav.height 67, minTextPx 9.6.

**F-shell-P1-5** Standard: WCAG 1.4.11 Non-text Contrast (AA, 3:1). Gap: text-input borders are `#9fbab1` on `#fff` = 2.07:1 (`.page-input`, `AppShell.tsx:144`; `.project-input`, `projects/page.tsx:96`) and `#9bb7b0` on `#fff` = 2.14:1 (`.form input, .form select`, `experience.module.css:39`). The border is the only thing that marks the field boundary. Fix: border `#5f7f78` (4.38:1) or at least `#6b8a83` (3.76:1) on all three. Evidence: computed with check-contraste.py (FALLA 2.07 / 2.14).

**F-shell-P1-6** Standard: WCAG 2.4.11 Focus Not Obscured (AA). Gap: the mobile nav is `position: fixed` at the bottom (67 px high) and the document has no `scroll-padding-bottom`/`scroll-margin` anywhere (grep over `src` finds none); a focused field or button near the bottom edge (Add account, Create currency, Send the invitation) can sit under the bar when reached by keyboard/Switch Access/screen reader. The body only reserves `padding-bottom: calc(96px + env(safe-area-inset-bottom))` for the end of the page (`AppShell.tsx:279`). Fix: `html { scroll-padding-bottom: 88px }` inside the `max-width: 650px` block. Evidence: grep, AppShell.tsx:279. Source-inferred.

**F-shell-P1-7** Standard: reachability on mobile. Gap: desktop-only registry items (`shell-nav-desktop-only`, hidden at <= 650 px, `AppShell.tsx:279,304`) such as Monthly check, Bank and cash, Sales (listed in every desktop screenshot sidebar) have no entry in the mobile bar; iphone fold shows 8 items (Upload, Invoices / review, Documents, Movements, Year, Settings, Inbox, Calendar). Whether those pages are reachable another way is outside this group. Fix: put the overflow items behind the "More" item proposed in F-shell-P1-4. Evidence: desktop shots vs iphone folds, AppShell.tsx:279,304.

**F-shell-P2-1** Standard: touch target 44 px (rubric) / WCAG 2.5.8. Gap: settings tabs are 36 px high on mobile (`.settings-nav a { min-height: 36px }`, `AppShell.tsx:279`; sample 75x36, 128x36, 78x36), 40 px on desktop; English/Español 54x29 and 58x29, Sign out 67x35; `.page-back` links are 21 px high (sample 268x21 on members, 151x21 on projects). `smallTouchTargets` = 10 on the settings pages, 4 on members and projects. All pass 2.5.8 (24 px or spacing exception) but fail the 44 px target. Fix: tabs `min-height: 44px`; `.language-switcher a` and `.sign-out` `min-height: 44px`; `.page-back` `min-height: 44px; align-items: center`. Evidence: smallTouchTargets.

**F-shell-P2-2** Standard: navigation performance/continuity. Gap: the settings tabs and the main nav are plain `<a href>` (`AppShell.tsx:299-311`) not `next/link`, so each tab press is a full document load on a phone connection and loses scroll/state; every tab also adds a history entry. Fix: use `Link` for the six settings tab links and the main nav links. Evidence: AppShell.tsx:311.

**F-shell-P2-3** Standard: orientation. Gap: the desktop sidebar is capped at `max-height: calc(100vh - 36px)` with `overflow-y: auto` (`AppShell.tsx:119`) and no scroll cue: in the 1280x800 shots the list is cut after "Sales" (see `settings-currencies-desktop-1280.png`). Fix: add a bottom fade or reduce the group; or a visible scrollbar (`scrollbar-gutter: stable`). Evidence: desktop shots.

**F-shell-P2-4** Standard: orientation on phones. Gap: the business switcher is placed after the content on mobile (`.business-switcher { order: 2 }`, `AppShell.tsx:279`), so an owner of several businesses finds it at the very bottom (after 2548 px on settings-accounts, 9586 px on settings-chart); each link also has `aria-label={business.name}`, which replaces the visible "Owner Admin / Active" text for screen readers (`BusinessSwitcher.tsx:33`). Fix: leave the order, but add the business name to the page header on mobile; drop the `aria-label` (the link text already contains the name). Evidence: iphone shots, BusinessSwitcher.tsx:33.

**F-shell-P2-5** Standard: safe-area handling. Gap: the bottom bar pads with `env(safe-area-inset-bottom)` (`AppShell.tsx:279`) but neither layout exports a viewport, so there is no `viewport-fit=cover`; on iPhones with a home indicator in standalone/landscape the inset resolves to 0 and the bar's padding does nothing (source-inferred, not run on WebKit). Fix: `export const viewport = { viewportFit: "cover" }` in `src/app/layout.tsx`. Evidence: grep for `viewport` in `src/app` returns no export.

### Shell-level mobile facts (all nine pages; each page's section 5 lists only page-specific items)
- iOS Safari and Chrome on iOS (all source-inferred, WebKit did not run): the fixed bar does not move with the keyboard, so with a field focused the bar sits under the keyboard and can cover the field below it (F-shell-P1-6); `min-height: 100vh` on `.app-shell` (`AppShell.tsx:107`) uses the large viewport but only sets a minimum, harmless; `.shell-aside { max-height: calc(100vh - 36px) }` (`AppShell.tsx:119`) is `display: contents` on mobile, so it does not clip there; `-webkit-text-size-adjust` is not set; tap highlight is the default; `.primary-button:hover { transform: translateY(-1px) }` (`AppShell.tsx:148`) can stick after a tap on touch screens.
- Android Chrome and Samsung Internet: Chrome resizes the visual viewport for the keyboard (default), so the bar stays behind the keyboard; `:root { color-scheme: light }` is declared in the inline style (`AppShell.tsx:103`) with all colours hard-coded and no `<meta name="color-scheme">`; whether Samsung Internet's "dark mode for websites" inverts the cards could not be verified (no device, source-inferred).
- Text scaling: sizes are `rem`, so the page grows with browser/OS text size; the bottom bar labels (`.6rem`, `overflow-wrap: anywhere`) are the first thing to break (F-shell-P1-4); inputs stay 16 px (`inputsUnder16px` 0 on all 9 pages).
- Back button: tab and nav links are full-page `<a href>` navigations (F-shell-P2-2), so Back steps through each tab visited; inline edit forms and the transfer panel are not history entries, so Back discards typed values.
- 390 vs 412: measurements are equal in every shared field (overflow false, same small-target counts, bottomNav height 67); in the Android shots I opened (currencies, settings-members, workbook fold) the only visible difference is the bottom bar label wrap ("Documents" fits at 412, "Movements" splits at both).

---

## 1. settings-accounts (`B/settings/accounts/page.tsx`)

### 1. Purpose for the owner
Define the financial year (open, close, reopen) and the bank/cash accounts money moves through, with opening balances, so every invoice and movement lands on the right sheet of the accountant's workbook.

### 2. Functions on the page
- F1 Back link "LedgerHarbour / Money accounts and year" (goes to `/invoices`, line 263).
- F2 Load: GET `financial-years`, GET `template`, then GET `money-accounts?yearId=<open>` (lines 53-72); load error `role="alert"` (line 269).
- F3 Read-only note, shown only after a 403 from any save (lines 81, 268).
- F4 Current year row: formatted date range, status text Open/Closed (lines 143-155).
- F5 Change dates (inline form, two required `type="date"` inputs, validation end > start, Save dates / Cancel, Escape cancels, PATCH `financial-years/:id`, lines 111-141).
- F6 Close year (`window.confirm`, PATCH status closed, line 118) and Reopen year (only when closed and no year open, line 162).
- F7 Hint "only one year can be open" (line 278).
- F8 Create / Start next year form (only when no open year; prefilled dates, POST `financial-years`, "yearEmpty"/"nextYearHint" text, lines 279-285).
- F9 Past years list with the same change-dates/reopen actions (lines 286-291).
- F10 Year status live region `role="status"` (line 293).
- F11 Accounts list: name, "kind · sheet", opening balance (only with an open year), Active/Inactive (lines 213-248).
- F12 Rename (inline, maxLength 100, autoFocus, Save/Cancel, Escape, PATCH).
- F13 Set opening balance (inline, `inputMode="decimal"`, hint text with minus-sign example, `parsePounds`, PATCH `openingBalance`).
- F14 Activate/Deactivate account (PATCH `isActive`, no confirmation, line 253).
- F15 Per-row error `role="alert"` linked by `aria-describedby`; `aria-invalid` on inputs.
- F16 Add account form: name (max 100), Kind radio Bank/Cash, Template sheet select (only unused sheets), Add account button, hint, POST `money-accounts` (lines 305-332); "no free sheet" message.
- F17 No-template message with link to `/settings/workbook` (line 301); "no open year" hint (302); "accounts empty" (303).
- F18 Accounts status live region (line 336). F19 Busy state disables the row/form controls.
- F20 Settings tab bar (shell), 6 tabs.

### 3. What works
- Plain-language hints with an example: `openingHint` ("... put a minus sign ... for example -80.50"), `sheetHint`, `yearEmpty` ("most businesses use 1 January to 31 December, but use the dates your accountant gave you").
- Real labels on every field (`<label htmlFor>`, `money-field` pattern), `aria-invalid`/`aria-describedby` wired to errors (lines 128, 233, 241), Escape cancels edits, busy disables controls, `role="alert"` and `role="status"` regions exist.
- Close year asks for confirmation with a consequence sentence (`confirmClose`). Empty state (no year, no template) tells what to do next and links to the workbook page (`settings-accounts-empty-iphone-390.png`).
- Inputs are 16 px (`inputsUnder16px` 0), no horizontal overflow, 44 px min-height on `.page-input` and buttons (`AppShell.tsx:144,146`).

### 4. Problems
**F-accounts-P1-1** Standard: usable input type for the requested value (WCAG 3.3.2 / 1.3.5 intent). Gap: the hint tells the owner to type a minus sign for an overdrawn account, but the field is `inputMode="decimal"` (line 241); the iOS decimal keypad has no minus key, so an overdrawn opening balance cannot be typed on an iPhone (Android keyboards vary). Fix: use `inputMode="text"` with `pattern="-?[0-9.,]*"`, or keep `decimal` and add a "Overdrawn" checkbox that prepends the sign. Evidence: accounts/page.tsx:241, copy `openingHint`. Source-inferred, candidate P0 for iOS, needs a device check.

**F-accounts-P1-2** Standard: feedback near the action (WCAG 4.1.3 is met for screen readers; sighted mobile users fail visibility). Gap: success messages render at the bottom of each card (`yearStatus` line 293, `accountStatus` line 336), after the whole list and the add form; on iphone-390 the page is 2548 px tall and each account row stacks three 44 px buttons, so "Account renamed" appears off-screen. Fix: render the status line directly under the row/form that triggered it, or show a toast above the bottom nav (bottom: 67 px + safe area). Evidence: lines 293, 336; `settings-accounts-iphone-390.png`.

**F-accounts-P1-3** Standard: confirm destructive/hard-to-undo actions (Nielsen 5). Gap: Deactivate account runs immediately (line 253) while Close year confirms (line 118). Deactivating frees the sheet for reuse (`usedSheets` only counts active accounts, line 194) so it changes how invoices map. Fix: `window.confirm` or inline "Are you sure" with the consequence sentence, same as `confirmClose`. Evidence: lines 118, 194, 253.

**F-accounts-P1-4** Standard: permissions shown before action (Nielsen 1, 5). Gap: `readOnly` starts `false` and only turns true after a failed save (lines 37, 81), so a viewer sees every Rename/Deactivate/Add button and learns only by an error. Fix: read the role/capability on load and set `readOnly` up front. Evidence: lines 37, 81, 268.

**F-accounts-P2-1** Standard: list density on mobile. Gap: `.page-actions button { flex: 1 1 100% }` at <= 650 px (`AppShell.tsx:279`) stacks Rename, Set opening balance and Deactivate as three full-width 44 px buttons (three 44 px buttons with 8 px gaps and an 18 px top margin per account row; docHeight 2548 on iphone-390 vs 1715 on desktop). Fix: a 2-column grid for the two safe actions with Deactivate as a text-weight button on its own row, or a per-row "More" disclosure. Evidence: `settings-accounts-iphone-390.png`, docHeight.

**F-accounts-P2-2** Standard: naming consistency. Gap: tab "Accounts and year", back link and h1 "Money accounts and year", and the link goes to `/invoices` (line 263) although it reads as a breadcrumb of this page. Fix: one name ("Accounts and year") for tab, h1, back link; back link label "Back to invoices" or remove. Evidence: AppShell.tsx:24, accounts line 263, 266.

**F-accounts-P2-3** Standard: focus management (WCAG 2.4.3). Gap: after Save/Cancel the inline form unmounts and focus falls to `body` (lines 231-246). Fix: return focus to the row's Rename / Set opening balance button. Evidence: source.

**F-accounts-P2-4** Standard: spacing (rubric D5). Gap: the empty `<p class="page-feedback">` status lines (lines 293, 336) keep the default paragraph margins (default 1em top and bottom), leaving a blank band under the last control (visible under "Close year" hint and below the sheet hint in `settings-accounts-iphone-390.png`). Fix: `.page-feedback:empty { display: none }`. Evidence: lines 293, 336.

### 5. Mobile-specific problems
- iOS (Safari and Chrome on iOS):
  - `type="date"` inputs (lines 128) render with the native wheel; the input keeps `min-height: 44px`, but WebKit applies its own inner padding/appearance; check the field does not collapse to 30 px (source-inferred).
  - No minus key on the decimal keypad (F-accounts-P1-1).
  - 16 px inputs, so no focus zoom (`inputsUnder16px` 0).
- Android (Chrome, Samsung Internet):
  - 412 px vs 390 px: JSON metrics are equal (no overflow, same target counts); I did not compare this page's 412 shot visually. In the Android shots I did open (currencies, settings-members, workbook fold) the only difference is the bottom nav: "Documents" fits at 412, "Movements" still splits (F-shell-P1-4).
  - Date inputs show the device locale format (shot shows 12/31/2026 on a US-locale emulation); Jersey owners on UK/EU locales get dd/mm/yyyy, no page-side issue.
  - Samsung Internet forced dark: `:root { color-scheme: light }` (`AppShell.tsx:103`) is declared, all colours are hard-coded light hex; whether Samsung's algorithmic dark still inverts cards is not verifiable here (source-inferred, unverified).
  - Text scaling: sizes are rem-based, so 200% scaling grows buttons; the bottom nav labels (9.6 px) would wrap further (F-shell-P1-4).
  - Back button: tab links are hard navigations, so Back walks through every tab visited; open inline forms are not history states (typed values are lost on Back).

### 6. Empty and error states
- Populated vs empty: the empty variant (no year, no template) shows the Create year form, the "upload your accountant's template first" message and a link; good. Missing: after a failed load only a single red line is shown and the two cards still render their titles with no retry button (line 269-270).
- Error text is mapped per code (`errorFor`) and announced; no field-level inline message for the year dates beyond the single `page-error`.

---

## 2. settings-categories (`B/settings/categories/page.tsx`)

### 1. Purpose for the owner
Keep the short list of invoice categories (e.g. Office expenses, Travel) the owner picks from when coding invoices.

### 2. Functions on the page
- F1 Back link "LedgerHarbour / Categories" (to `/invoices`, line 83).
- F2 Load categories (GET), error line `role="alert"` (lines 30-39, 86).
- F3 Create form: sr-only label + input with placeholder "For example, Software", Create category / Creating... (POST), form `aria-describedby` the error (line 85).
- F4 List rows: name, "Inactive" tag (line 87).
- F5 Rename via `window.prompt` (line 76), PATCH name.
- F6 Deactivate via `window.confirm` (line 61), PATCH `isActive:false`, shown only for active rows.
- F7 Empty message "No categories are configured." (line 87).
- F8 Busy state disables all controls; 5 error codes mapped (lines 12-19). F9 Settings tab bar (shell S7).

### 3. What works
- Short, single-task page; create field is one line plus one button (`settings-categories-desktop-1280.png`).
- The confirm text states the consequence ("Historical invoice references will remain unchanged", `confirmDeactivate`).
- Fields have programmatic labels (sr-only), 16 px inputs, 44 px buttons, no overflow.

### 4. Problems
**F-categories-P1-1** Standard: consistent, accessible editing pattern (WCAG 3.3.2, Nielsen 4). Gap: Rename uses `window.prompt` (line 76): unstyled native box, no inline validation or error, no cancel feedback; accounts, workbook and chart use inline forms. Fix: inline rename form as in `settings/accounts/page.tsx:231-235` (label, input, Save, Cancel, Escape). Evidence: line 76 vs accounts 231.

**F-categories-P1-2** Standard: button hierarchy (rubric D6). Gap: Rename and Deactivate are both `.secondary-button` (line 87), styled coral `#fff7f2` fill, `#793e35` text, `#c48670` border (`AppShell.tsx:149`): the safe action looks as destructive as the risky one. Accounts uses `.tertiary-button` (white, teal border) for Rename. Fix: Rename `tertiary-button`, Deactivate stays `secondary-button`. Evidence: `settings-categories-iphone-390.png` (all buttons coral), lines 87.

**F-categories-P1-3** Standard: distinguish empty from failed (Nielsen 9). Gap: when the load fails the code sets `error` but `categories` stays `[]`, so the page shows the red error AND "No categories are configured." (line 87). Fix: a `loaded` flag as in accounts (`loaded`, line 36 there); show the empty text only when `loaded && length === 0 && !error`, and give the error a Retry button. Evidence: lines 26, 87.

**F-categories-P2-1** Standard: feedback after action (Nielsen 1). Gap: Create, Rename and Deactivate give no success message; the input clears and the list reloads silently (lines 51-52, 67). On a 1841 px mobile page the changed row may be out of view. Fix: a `role="status"` line under the form ("Category added: Travel"). Evidence: lines 43-58.

**F-categories-P2-2** Standard: error association (WCAG 3.3.1, 1.3.1). Gap: the form carries `aria-describedby` (line 85) but the input has no `aria-invalid` or `aria-describedby`, and the error paragraph sits outside the form. Fix: move `aria-describedby="categories-error"` and `aria-invalid` to `#category-name`. Evidence: line 85-86.

**F-categories-P2-3** Standard: ARIA naming (4.1.2). Gap: `aria-label` on a plain `<div className="settings-items">` (line 87) is not exposed (generic role). Fix: `role="list"`/`<ul>` with `role="listitem"` or `<ul>/<li>`. Evidence: line 87.

**F-categories-P2-4** Standard: no way back for deactivated categories is offered. Gap: an inactive row shows "Inactive" and only Rename (line 87: Deactivate guarded by `category.isActive`); there is no reactivate function in the source. Noted so later plans do not lose or silently add behaviour. Fix: none required unless the product wants reactivate; if kept, show the Inactive tag as a badge (`StatusBadge`) rather than 13 px grey text. Evidence: line 87.

**F-categories-P2-5** Standard: naming (see F-chart-P1-2). Gap: this page (h1 "Categories", invoice categories) and `/settings/chart` (h1 "Your categories", chart of accounts) use almost the same name for different things. Fix: rename this one "Invoice categories". Evidence: `categories.title` = "Categories"; `ledger.chart.title` = "Your categories".

### 5. Mobile-specific problems
- iOS: `window.prompt`/`confirm` are modal sheets titled with the page URL host (source-inferred); the prompt keyboard has autocorrect on; placeholder "For example, Software" disappears on typing but the label is sr-only, so after typing nothing says what the field is (F-currencies-P1-1 same pattern).
- Android: prompt/confirm look different in Chrome vs Samsung Internet (native dialogs, source-inferred). 390 vs 412: JSON metrics equal; not compared visually for this page. Rename and Deactivate stack full width (`AppShell.tsx:279`), so the 1841 px page holds only 5 rows.

### 6. Empty and error states
- The `-empty` shot is identical to the populated shot (5 categories, height 1841), so the empty text ("No categories are configured.") was never captured.
- Errors: five API codes map to sentences; all shown in one `role="alert"` line under the form. Missing: Retry, and the empty/error overlap (F-categories-P1-3).

---

## 3. settings-chart (`B/settings/chart/page.tsx`)

### 1. Purpose for the owner
Link each heading of the accountant's template to a category of the books (income, costs, assets, liabilities, equity), rename categories and add own categories.

### 2. Functions on the page
- F1 Back link "LedgerHarbour / Your books" (to `/ledger`, line 154).
- F2 Loading status text and load error `role="alert"` (lines 160-161).
- F3 Template headings section: GET `headings` (only active, non-blocked), each with name, "Linked / Not linked yet", a select (None + optgroups by type excluding `bank:` keys) that saves immediately via PUT `ledger/headings/:id` (lines 166-193).
- F4 Heading status line `role="status"` and error `role="alert"` (`MessageLine`, lines 32-39, 169).
- F5 Headings empty text (line 170).
- F6 Category list grouped by 6 types (h3 per type) with name, "Standard"/"Your own", inactive marker (lines 196-231).
- F7 Rename (inline form with sr-only label, Save/Cancel, Escape, PATCH `ledger/accounts/:key`, aria-label "Rename: name") only for active rows.
- F8 List status/error line (line 197).
- F9 Add your own category: Name input, "Goes under" select (optgroups), Add category / Saving... (POST), validation "Write a name" / "Choose" (lines 233-251).
- F10 `working` (busy) disables every control on the page (line 149). F11 No settings tab is current on this page (not in the tab bar, shell S7).

### 3. What works
- Group headings (`h3 id=type-*` with `aria-labelledby` lists), explicit sr-only labels naming the heading ("Category for {heading}"), `aria-label` on Rename buttons containing the visible word ("Rename: X"), status and alert regions, Escape cancels rename.
- Add form has visible labels and a plain explanation ("It goes under an existing category and takes that category's type and place").
- Desktop version (6182 px) is a calm vertical list.

### 4. Problems
**F-chart-P1-1** Standard: findability (Nielsen 6, WCAG 3.2.3 consistent navigation). Gap: the page is not in the settings tab bar (`settingsLinks`, `AppShell.tsx:22-29` has 6 tabs, no chart), so no tab is highlighted (`settings-chart-iphone-390.png`: all tabs plain); its only inbound link is the "unmapped headings" warning on the ledger page (`B/ledger/page.tsx:258`), shown only when headings are unmapped. The back link says "Your books" and goes to `/ledger`. Fix: add a tab (name per F-chart-P1-2) and set `aria-current`; keep the ledger link. Evidence: AppShell.tsx:22-29, ledger page.tsx:258.

**F-chart-P1-2** Standard: unambiguous naming (Nielsen 2). Gap: this h1 is "Your categories" while the sibling tab "Categories" (`settings/categories`, h1 "Categories") is a different list; the owner will not know which to edit. Fix: h1 "Categories in your books" for this page and "Invoice categories" for the other, and use the same two names in the tab bar and back links. Evidence: `ledger.chart.title`, `categories.title`.

**F-chart-P1-3** Standard: scannability and cognitive load (rubric D1). Gap: the page is 9586 px tall on iphone-390 (6182 desktop, docHeight) because the template headings and then all six groups with every account (dozens of rows, each a card with a full-width Rename button) are expanded; the "Add your own category" form is the last block (line 233), after the whole page. Fix: put each type group in a `<details>` like the workbook page (`workbook/page.tsx:244`), closed by default except the first, show counts in the summary, and add an "Add category" link at the top of the list section. Evidence: docHeight 9586, `chart-top.png` crop, lines 198-231, 233.

**F-chart-P1-4** Standard: feedback proximity (Nielsen 1), WCAG 4.1.3 satisfied for AT only. Gap: choosing a category in a heading select saves immediately and the confirmation "Saved: X is now linked." appears in the `MessageLine` above the list (line 169), while the select can be several screens below it on a phone (docHeight 9586); sighted users get no visible confirmation next to the control. Fix: show the saved text inside the same row (replace "Not linked yet" with "Linked" plus a check, already toggled by `linked`, line 179) and flash the row. Evidence: lines 169, 179, 183.

**F-chart-P2-1** Standard: no global lock (Nielsen 3). Gap: `working = busy !== null` disables every select and button on the page during one save (lines 149, 183, 210, 213, 222, 239, 243); on a slow mobile connection every heading select greys out and an open native picker closes. Fix: disable only the control being saved (`busy === name`). Evidence: lines 149, 183.

**F-chart-P2-2** Standard: permission before action. Gap: no read-only state; an accountant or viewer can open every select and Rename and learns only from the error "no permission" (`errorText`, line 22). Fix: as F-accounts-P1-4. Evidence: lines 19-30.

**F-chart-P2-3** Standard: redundancy (rubric D1). Gap: each heading row repeats the state twice, "Not linked yet" under the name and "Not linked" as the select's value (lines 179, 184). Fix: keep the select, show only a "Linked" badge when linked. Evidence: `chart-top.png`.

**F-chart-P2-4** Standard: spacing. Gap: the add form ends with an empty `.page-feedback` paragraph (`MessageLine`, line 249) leaving a blank band below Add category (the empty paragraph's default margins) (`chart-bot.png`). Fix: `.page-feedback:empty { display: none }`. Evidence: line 35, 249.

### 5. Mobile-specific problems
- iOS: 11 `<select>` with optgroups open the iOS wheel; `onChange` saves on selection with no explicit confirm step, so a mis-tap on the wheel is saved at once (source-inferred). The `working` lock closes the picker during the save (F-chart-P2-1). 16 px selects, no focus zoom.
- Android: Chrome opens a modal list per select; selection saves on tap, consistent. 412 px shot structurally equal to 390.
- Both: 9586 px scroll with no in-page navigation; back button leaves the page and loses a half-typed Add form; the fixed bar (67 px) can cover the Add category button when reached by keyboard (F-shell-P1-6).

### 6. Empty and error states
- Populated vs `-empty`: the empty shot shows the headings section with "There are no headings to link yet." and a shorter list (docHeight 7911 vs 9586); clear and honest. Missing: the empty text does not say how to get headings (upload the template on the workbook page); add a link to `/settings/workbook`.
- Load failure: `state === "error"` shows only the red line (line 161); no retry. Per-section errors use `MessageLine`.

---

## 4. settings-currencies (`B/settings/currencies/page.tsx`)

### 1. Purpose for the owner
See and add the currencies invoices can be in; LedgerHarbour keeps the original currency and never converts it.

### 2. Functions on the page
- F1 Back link "LedgerHarbour / Currencies" (to `/invoices`, line 79).
- F2 Load currencies (GET), error `role="alert"` (lines 30-39, 82).
- F3 Create form: Currency name, Symbol, Decimal places (`type="number" min 0 max 6`, default 2), ISO code (optional), Create currency (POST) (line 81); labels are sr-only, placeholders show name/symbol/ISO; form `aria-describedby` the error.
- F4 List rows: "Name (symbol)", "ISO · Standard/Custom · Inactive" (line 83).
- F5 Deactivate with `window.confirm` (line 62), PATCH `isActive:false`, only for active rows (offered on GBP, EUR and USD standard rows too).
- F6 Empty message, busy state, 6 error codes mapped (lines 12-19). F7 Settings tab bar (shell S7).

### 3. What works
- Clear one-sentence purpose ("never converts them automatically").
- Confirm sentence states the consequence ("Existing invoice values will remain unchanged").
- Responsive grid for the create row: 5 columns, 2x2 at <= 900 px, 1 column at <= 650 px (`AppShell.tsx:223,278,279`); no overflow (`overflow` false).

### 4. Problems
**F-currencies-P1-1** Standard: visible labels (WCAG 3.3.2 Labels or Instructions; 2.5.3 intent). Gap: all four inputs have `className="sr-only"` labels and rely on placeholders (lines 81); the Decimal places field shows only a bare "2" with no placeholder or unit (`settings-currencies-iphone-390.png`, `settings-currencies-desktop-1280.png`); once a value is typed in the others the hint is gone; at 1280 px the ISO placeholder is clipped ("ISO code (optic", `.currency-create` columns `2fr 1fr 1fr 1fr auto`, `AppShell.tsx:223`). An owner without accounting background cannot know "2" is decimal places. Fix: visible labels above each field using the `money-field` pattern (`AppShell.tsx:242-243`), helper text under Decimal places ("2 for pounds and pence"), and a layout of 2 columns at desktop so labels fit. Evidence: line 81, screenshots, AppShell.tsx:223.

**F-currencies-P1-2** Standard: distinguish empty from failed (Nielsen 9). Gap: same as F-categories-P1-3: `currencies` is `[]` on load failure, so error and "No currencies are configured." show together (line 83). Fix: `loaded` flag. Evidence: lines 24, 83.

**F-currencies-P2-1** Standard: guard against footguns (Nielsen 5). Gap: the Standard GBP/EUR/USD rows all carry Deactivate (line 83; GBP is the default currency of the accounts page, `pounds()` uses GBP, `settings/accounts/page.tsx:95`), with only a generic confirm. Fix: name the currency in the confirm text ("Deactivate British Pound?"); hide Deactivate for the business's base currency if that rule exists server-side (unverified). Evidence: screenshots show three Deactivate buttons.

**F-currencies-P2-2** Standard: feedback after action. Gap: after Create the form clears and the new row appears at the end of the list; no status message (lines 49-55). Fix: `role="status"` line "Currency added: ...". Evidence: lines 43-59.

**F-currencies-P2-3** Standard: error association. Gap: errors are not tied to the offending input and no field gets `aria-invalid` (line 81 attaches `aria-describedby` only to the decimals input). Fix: map `INVALID_CURRENCY` to the field. Evidence: line 81.

**F-currencies-P2-4** Standard: input type for a small integer. Gap: `type="number"` shows spin buttons on desktop and the iOS number pad; it accepts "e" and negative signs from the keyboard on some Android keyboards. Fix: `inputMode="numeric" pattern="[0-6]"` with `type="text"`, or a select 0-6. Evidence: line 81.

### 5. Mobile-specific problems
- iOS: 16 px inputs (no zoom). `type="number"` brings the numeric pad, which is fine for decimals. Placeholders are the only labels (F-currencies-P1-1); the symbol field accepts £/€ only if the user switches keyboard, no hint.
- Android: Chrome numeric keyboard for the decimals field includes "e" on some keyboards; no layout difference between 390 and 412. Samsung Internet autofill may offer addresses for "Currency name" (no `autocomplete="off"` on these fields, line 81), source-inferred.
- Both: 44 px buttons; rows stack Deactivate full width.

### 6. Empty and error states
- The `-empty` shot equals the populated shot (three standard currencies, height 1554), so "No currencies are configured." was never captured.
- Errors via one `role="alert"` line; the empty/error overlap and no retry (F-currencies-P1-2).

---

## 5. settings-danger-zone (`B/settings/danger-zone/page.tsx`)

### 1. Purpose for the owner
Deactivate the whole business (soft, reversible) or reactivate it, after typing the business name to confirm.

### 2. Functions on the page
- F1 Back link "LedgerHarbour / Danger zone" (to `/settings/members`, line 32).
- F2 Warning blocks: description and `danger-warning` ("soft lifecycle change ... blocked until the Owner Admin reactivates", line 33).
- F3 Business name confirmation input (`<label>` wraps `.page-input`, line 35).
- F4 Deactivate business button (`.secondary-button.danger-action`), disabled while busy or the field is empty; PATCH `lifecycle {action: "deactivate", confirmationName}` (line 36). The API always answers 403 (see F-danger-P0-1).
- F5 Reactivate business button (`.primary-button`), shown only after a successful deactivate in the same page session (`inactive` state, lines 15, 36).
- F6 Error (`role="alert"`) for 3 cases: no permission, wrong name, generic; status `role="status"` after success (lines 24-25, 34).
- F7 Busy state. F8 Settings tab bar (shell S7).

### 3. What works
- (UI only; the action itself fails, F-danger-P0-1.) Typed confirmation, disabled destructive button until typing, danger colours with text (eyebrow `#913f35` on white 7.08:1, warning text `#6e382f` on `#fff1eb` 8.39:1), and a plain description of what is preserved ("Data, members, invoices, documents, and audit records are preserved").
- Error and status announced; the label wraps the input so it is programmatically associated.

### 4. Problems
**F-danger-P0-1** Standard: the function must work (Nielsen 9, task completion). Gap: both buttons PATCH `/lifecycle`, and `createBusinessLifecycleService` rejects every deactivate and every reactivate call unconditionally with `PLATFORM_ADMIN_REQUIRED` (`src/modules/tenancy/business-lifecycle-service.ts:62-75`: `void actor; void confirmationName; throw ...`). The route turns it into HTTP 403 (`src/app/api/businesses/[businessId]/lifecycle/route.ts:23`), and the page only maps `INSUFFICIENT_CAPABILITY` and `CONFIRMATION_REQUIRED` (`danger-zone/page.tsx:24`), so the owner sees "We could not update the business lifecycle. Please try again." (`onboarding.lifecycleError`) after typing the exact name; retrying can never work. The page copy ("until the Owner Admin reactivates this business") promises an action the owner cannot perform; the existing sentence "Only a platform administrator can change business lifecycle." (`business-lifecycle-service.ts:30`) is never shown. Fix: either implement the owner path, or tell the truth on the page and map `PLATFORM_ADMIN_REQUIRED` to that sentence and hide the typed-confirmation form. Evidence: the three cited files; not visible in screenshots (no click was made).

**F-danger-P1-1** Standard: recognition over recall; error prevention (Nielsen 6, 5). Gap: the confirmation field asks for "Business name confirmation" but the page never shows the business name (h1 "Danger zone", no business name in the card; `settings-danger-zone-iphone-390.png`); the API error text says "Enter the exact current business name and reauthenticate within five minutes" (`onboarding.confirmationError`) but no reauthentication step exists in the UI. Fix: put the business name in bold in the label ("Type Harbour Bakes to confirm") and show a Reauthenticate step or drop the sentence. Evidence: lines 33-35, `onboarding.confirmationError`.

**F-danger-P1-2** Standard: state must reflect the server (Nielsen 1). Gap: `inactive` starts `false` and is never loaded (line 15); the Reactivate button exists only in the session that just deactivated, so after a reload an inactive business shows only "Deactivate". The shell also drops business navigation for an inactive business (`AppShell.tsx:64`: `activeBusiness` requires `isActive`), so the tabs are not shown. Fix: read the business status on load and render Reactivate when inactive. Evidence: lines 15, 36; AppShell.tsx:64. Matters only once F-danger-P0-1 is resolved.

**F-danger-P2-1** Standard: copy coherence. Gap: eyebrow says "Irreversible-risk area" (`onboarding.dangerEyebrow`) while the warning says the change is soft and reactivable. A worried owner reads two opposite messages. Fix: eyebrow "Reversible, but stops work". Evidence: en.json dangerEyebrow vs dangerWarning, `settings-danger-zone-iphone-390.png`.

**F-danger-P2-2** Standard: disabled state needs a reason (Nielsen 1). Gap: the Deactivate button is faded (opacity .58, `AppShell.tsx:153`) until text is typed, with no hint why (line 36). Fix: a one-line hint under the field "Type the exact name to enable the button". Evidence: line 36.

**F-danger-P2-3** Standard: anti-slop (rubric checklist). Gap: `.danger-warning` uses a 4 px coloured left stripe (`border-left: 4px solid #bb584b`, `AppShell.tsx:275`). Fix: a full 1 px border `#bb584b` (4.55:1 on white) with an icon, no side stripe. Evidence: AppShell.tsx:275.

**F-danger-P2-4** Standard: autofill. Gap: the confirmation input has no `autoComplete="off"`, so Samsung/Safari autofill may suggest a saved name or address (line 35). Fix: add `autoComplete="off" autoCapitalize="none"`. Evidence: line 35.

### 5. Mobile-specific problems
- iOS: the input keeps 16 px (no zoom). The disabled button is directly under the field, so with the keyboard open the button is covered; the fixed bar sits under the keyboard on iOS (source-inferred). Autocapitalize is on by default, so a name typed in lower case may be capitalised; the match is "exact" (copy), a trap.
- Android: Chrome resizes the visual viewport, the bar stays hidden behind the keyboard; Samsung keyboard autocorrect can alter the typed name. 390 vs 412: JSON metrics equal, not compared visually.
- Back button: leaves the page without losing anything important (no persisted state).

### 6. Empty and error states
- Not applicable for empty; the `-empty` shot is identical (height 1126).
- Errors: three sentences, `role="alert"`; success `role="status"`. Missing: error does not mark the field `aria-invalid`.

---

## 6. settings-members (`B/settings/members/page.tsx` + `InvitationsSection.tsx`)

### 1. Purpose for the owner
Decide who has access to the business: roles, removing access, transferring ownership, inviting an accountant or a viewer, and downloading the archive.

### 2. Functions on the page
- F1 Back link "LedgerHarbour / Manage members" (goes to `/members`, the join requests, line 73).
- F2 Load members (GET `members/list`), error `role="alert"`, status `role="status"` (lines 26-35, 75).
- F3 Member rows: raw `userId` and role label (Owner Admin / General Admin / Administrator / Accountant / Viewer, lines 76).
- F4 Make General Admin (PATCH `set_general_admin`), only when the row has the capability.
- F5 Remove General Admin (PATCH `remove_general_admin`).
- F6 Transfer ownership: opens a panel with confirmation name input, Confirm transfer (POST `ownership/transfer`, body includes `reauthenticatedAt: new Date()` created in the browser), Cancel (line 83).
- F7 Remove access for accountant/viewer (DELETE `invited-members/:id`, no confirmation, line 80).
- F8 Remove Administrator (PATCH `remove_administrator`, line 81).
- F9 Invitations section (only when some member has `invite_members` and GET `invitations` is OK): email (required) and role select (Accountant/Viewer) with role help text, Send the invitation (POST) (InvitationsSection lines 57-71).
- F10 Created-invitation notice with the link in a `<code>` block and "The link is shown once" (line 73).
- F11 Pending invitations list with status text (Open until {date} / Accepted / Withdrawn / Expired) and Withdraw for open ones (DELETE) (lines 74-81).
- F12 Message line ok/error (role status/alert, line 72); "No invitations yet." (line 75).
- F13 Archive download link (`/api/businesses/:id/archive`, line 84) with description.
- F14 Busy state disables buttons. F15 Settings tab bar (shell S7).

### 3. What works
- Role help text is excellent plain language ("Can read every report ... cannot see pay numbers"), and the invite form has visible labels, `type="email"`, `required`, 44 px controls (`experience.module.css:39`).
- Capability-driven buttons: only valid actions appear per row; transfer needs typed confirmation.
- The invite flow acknowledges the email path may fail and offers the link ("Send this link ... if the email does not arrive").
- No overflow; 16 px inputs.

### 4. Problems
**F-smembers-P1-1** Standard: recognition (Nielsen 6). Gap: each member row shows the raw `userId` ("user-1", line 76; `member.userId` is the identifier) instead of a name or email; with two or more people the owner cannot tell whom Remove access or Transfer ownership will affect. Evidence: `settings-members-iphone-390.png` ("user-1 / Owner Admin"). Fix: show display name and email (fall back to the id in small grey text) in `.member-id`; add the name to every button's accessible name ("Remove access: Ana Perez").

**F-smembers-P1-2** Standard: confirm destructive actions (Nielsen 5). Gap: Remove access, Remove Administrator and Remove General Admin run on a single tap (lines 78, 80, 81); only transfer asks for confirmation. On a phone the button sits under the thumb. Fix: inline confirmation ("Remove access for Ana? This cannot be undone here" + Confirm/Cancel), keep the 44 px buttons. Evidence: lines 78-81.

**F-smembers-P1-3** Standard: consistent vocabulary (Nielsen 4). Gap: three vocabularies on one page: row labels "Owner Admin / General Admin / Administrator" (`onboarding.*Role`, line 76), the same roles as "Owner / Manager / Bookkeeper" in `experience.json` `members.roles`, and the buttons "Make General Admin / Remove Administrator"; invite roles "Accountant / Viewer". The business switcher also shows "Owner Admin". Fix: one set of owner-facing words (for example Owner, Manager, Bookkeeper, Accountant, Viewer) used in rows, buttons, switcher and invite. Evidence: en.json onboarding vs `src/i18n/messages/en/experience.json` members.roles.

**F-smembers-P1-4** Standard: proximity and focus after action (rubric D2, WCAG 2.4.3). Gap: tapping Transfer ownership opens the panel after the whole member list (line 83), not under the tapped row; focus and scroll do not move to it; the `div.transfer-panel` has `aria-labelledby` but no role (line 83), so it is not announced as a region; the business name to type is not shown (same gap as F-danger-P1-1); the submit sends a client-made `reauthenticatedAt` (line 63) while the error text promises reauthentication. Fix: render the panel inside the selected row, move focus to the input, show the business name, and either perform real reauthentication or remove that sentence. Evidence: lines 63, 83.

**F-smembers-P1-5** Standard: copying a one-time secret on mobile (Nielsen 7). Gap: the invitation link is shown once in a `<code>` (13.6 px monospace, `experience.module.css:43`) with `user-select: all` and no Copy or Share button (InvitationsSection line 73); a long URL must be selected by long-press, and the "shown once" text raises the stakes. Fix: a "Copy link" button using `navigator.clipboard.writeText` plus a "Share" button via `navigator.share` when available, with a `role="status"` "Link copied". Evidence: InvitationsSection.tsx:73, css line 43.

**F-smembers-P1-6** Standard: discoverability (Nielsen 6). Gap: the join-request approval screen is reached through the page-back link on this page (the upload page also links there, `B/upload/page.tsx:131`), labelled "LedgerHarbour / Manage members" and pointing to `/members` (line 73); it looks like a breadcrumb for this very page, and no pending count is shown. Fix: a visible "Join requests (n)" item at the top of this page (and a tab) with a badge. Evidence: line 73, `members-iphone-390.png`.

**F-smembers-P2-1** Standard: visual consistency (rubric D6). Gap: the invitation card uses a different dialect: `.card` radius 14 px, padding 1rem 1.1rem, no shadow (`experience.module.css:5`) vs `.page-card` radius 16 px, padding clamp(22px, 4vw, 34px), shadow (`AppShell.tsx:140`); and the two cards touch (no gap rule for `.settings-members-shell`; `.page-card + .page-card` margin exists only for workbook/money shells, `AppShell.tsx:225,234`). Visible in `settings-members-desktop-1280.png` where the two cards meet. Fix: wrap with `page-card` and add `.settings-members-shell .page-card + .page-card { margin-top: 18px }`. Evidence: the cited lines.

**F-smembers-P2-2** Standard: form control styling. Gap: the invite `select` has no background or `appearance` styling, so it renders as the browser's grey button (screenshot desktop and iphone) while inputs are white (`.form input, .form select`, `experience.module.css:39`). Fix: `background: #fff` plus the F-shell-P1-5 border. Evidence: screenshots, css line 39.

**F-smembers-P2-3** Standard: information architecture. Gap: "Your archive" (download of all documents and entries) is nested in the "Invite someone" card (InvitationsSection lines 82-84) and only shown to people who can invite. Fix: its own card titled "Download your records". Evidence: lines 58, 82.

**F-smembers-P2-4** Standard: spacing. Gap: member rows always render `.page-actions` (margin-top 18 px, line 76) even when empty, so an 18 px margin is added under "Owner Admin" with nothing in it (`settings-members-iphone-390.png`). Fix: render the actions block only when it has buttons. Evidence: line 76.

**F-smembers-P2-5** Standard: native validation. Gap: `type="email" required` without `noValidate` shows the browser's own bubble in the browser language (InvitationsSection line 62), while other forms use inline messages. Fix: `noValidate` plus an inline message. Evidence: line 62.

### 5. Mobile-specific problems
- iOS: email field type `email` gives the right keyboard; add `autoCapitalize="none"` (not set, line 62) or Safari capitalises the first letter. The invite link must be long-pressed (F-smembers-P1-5). With the keyboard open on the email field, the Send button is below the visible area and the fixed bar floats at the layout bottom (source-inferred). Confirm dialogs: none used here.
- Android: no Share action exists (`navigator.share` not used), so the invite link can only be copied by selecting text. 390 vs 412: same layout in the screenshots I compared (`settings-members-android-412.png`).
- Both: after Send the link block appears below the form while focus stays on the button; the live region (`role="status"`, line 73) announces it. Archive link is an `<a href>` styled as a button; on iOS the ZIP opens a share/preview sheet.

### 6. Empty and error states
- Populated vs `-empty`: both show one member ("user-1"); the empty one shows "No invitations yet." (`settings-members-empty-iphone-390.png`); fine. No empty state for "only me" (a prompt like "You are the only person with access. Invite your accountant.").
- Errors: generic "That could not be done. Check the address and try again." for every invitation failure (`members.error`), no distinction between invalid email, duplicate invite and server error.

---

## 7. settings-workbook (`B/settings/workbook/page.tsx`)

### 1. Purpose for the owner
Upload the accountant's Excel template, read what it contains, see what to tell the accountant, and name or switch on/off the template's headings.

### 2. Functions on the page
- F1 Back link "LedgerHarbour / Accounts template" (to `/invoices`, line 196).
- F2 Load: GET `template` + GET `headings` (line 83); load error `role="alert"`.
- F3 Template card: current file name and upload date, or the empty explanation (line 206).
- F4 Upload / Replace template button (replace asks `window.confirm`, line 96); hidden file input `.xlsx` with `aria-label` (line 209); POST FormData; `role="status"` text while uploading; mapped errors (too large, not a workbook, not the expected template, no access, inactive, generic; lines 24-31).
- F5 Import result counts (inserted/updated/unchanged/missing) (line 215).
- F6 Sheets read list "Current Account: room for 30 rows" (line 219).
- F7 "What to tell your accountant" section: sentences derived from 6 defect kinds, or "nothing" message (lines 44-63, 224-234).
- F8 "Chart of accounts" in 6 `<details>` groups with counts, first two open (line 244).
- F9 Heading rows: name, "In the template: ..." with trailing-space dot markers, Active/Inactive/blocked reason (lines 153-171).
- F10 Rename (inline form, Save/Cancel, Escape, PATCH, maxLength 100).
- F11 Activate/Deactivate (not for blocked headings).
- F12 Per-row error `role="alert"` with `aria-describedby`.
- F13 Actions hidden after a 403 (`readOnly`), with no message (lines 181, 207).
- F14 Chart empty text (line 238). F15 Settings tab bar (shell S7).

### 3. What works
- The "What to tell your accountant" block turns technical template defects into plain sentences, and says "Nothing in this template changes your figures" when none (the best copy in the group).
- Explicit empty state with what a template is ("the Excel workbook your accountant uses for your annual accounts", `settings-workbook-empty-iphone-390.png`).
- `details/summary` with `min-height: 44px` (`AppShell.tsx:229`), sr-only text for trailing spaces (line 168), file input labelled.
- Replace is guarded with a consequence sentence (`confirmReplace`).

### 4. Problems
**Measurement check (hiddenBehindNav, contentOverlapPx 771 on iphone-390, 753 on android-412): measurement artefact, not a real overlap.** Evidence: (a) the four "covered controls" are `button.secondary-button` / `button.tertiary-button` with empty text, i.e. Rename/Deactivate pairs with no rendered text; (b) the number appears only in the populated workbook state (the `-empty` variant, with no headings and no `<details>`, reports 0) and not on accounts/chart pages, which have the same bottom bar; (c) the page has closed `<details>` groups (`open={index < 2}`, line 244: Expenses, Assets, Liabilities, Equity), whose contents are not shown to the user; (d) CSS reserves `padding-bottom: calc(96px + env(safe-area-inset-bottom))` on `.shell-body` (`AppShell.tsx:279`), larger than the 67 px bar, and the last visible block "Authorized businesses" is clear in `settings-workbook-iphone-390.png`. The full-page PNG paints the fixed bar in the middle of the page (at 1/4 height), which is a capture artefact of full-page screenshots, not the layout. Conclusion: the listed controls are inside closed `<details>` groups and are never visible to the user, so nothing is hidden behind the bar. The values differ by width (771 at 390, 753 at 412), so the checker measured real geometry of those hidden nodes; the exact mechanism was not proven because the capture script was not available to me. Remaining real risk: when a group is opened and the user tabs to its last row, the bar may cover it (F-shell-P1-6).

**F-workbook-P1-1** Standard: jargon for a non-accountant (rubric D8, Nielsen 2). Gap: "Accounts template", "headings", "room for 30 rows", "Numbered headings are spare lines your accountant has not named yet", "Chart of accounts" (lines 219, copy `chartHint`) assume knowledge of the workbook layout. Fix: say what the owner needs to do ("Upload the Excel file your accountant gave you"), rename "room for 30 rows" to "30 lines available", and explain "spare lines" with one example. Evidence: `settings-workbook-iphone-390.png`, `workbookSettings.chartHint`.

**F-workbook-P1-2** Standard: file picker after a dialog (platform behaviour). Gap: `chooseFile` calls `window.confirm` and then `fileInputRef.current?.click()` (lines 95-98). WebKit may treat the programmatic click after a blocking dialog as without user activation and ignore it (source-inferred, not run). Fix: replace the `confirm` with an inline confirm step that then renders a native `<label for=file>` button; or open the file picker first and confirm after selection. Evidence: lines 95-98. Needs a device check.

**F-workbook-P1-3** Standard: permission before action. Gap: for a read-only user the Upload, Rename, Deactivate buttons disappear after a failed attempt with no explanation (`readOnly` only set on 403, lines 74, 111, 138; there is no `readOnly` message key in `workbookSettings`, unlike `moneySettings.readOnly`, en.json:369). Fix: set `readOnly` from the role on load and show a one-line note. Evidence: lines 181, 207.

**F-workbook-P2-1** Standard: list density on mobile. Gap: every heading row is a card with Rename + Deactivate stacked full width (Rename 44 px, Deactivate 44 px, 8 px gap and 18 px margin per row; docHeight 2939 with four of six groups closed). Expenses (6 rows, likely the most edited group) is collapsed by default. Fix: open the group with the most rows, or open all with a "Expand all" control; two-column action layout as in F-accounts-P2-1. Evidence: `settings-workbook-iphone-390.png`, line 244.

**F-workbook-P2-2** Standard: unexplained marker. Gap: `In the template: Sundry income·` shows middle dots for trailing spaces (line 168, `aria-hidden`) to sighted users with no legend. Fix: replace by the text "(has a trailing space)" in grey, visible to all. Evidence: screenshot row "Sundry income", line 168.

**F-workbook-P2-3** Standard: upload feedback and limits (Nielsen 1, 9). Gap: only text "Uploading..." and no size limit stated before choosing (errors for 413/415 exist, line 25); no progress for large files. Fix: state the limit and accepted type under the button ("Excel .xlsx, up to N MB") from the same constant the server uses. Evidence: lines 24-31, 213.

### 5. Mobile-specific problems
- iOS: file input `accept=".xlsx,application/vnd..."` opens Files/iCloud; programmatic click after `confirm` (F-workbook-P1-2). `<details>` summaries are 44 px (`AppShell.tsx:229`). Heading rename input autoFocus raises the keyboard inside the user gesture, fine.
- Android: 390 vs 412: the first-screen folds differ only in the bottom nav labels (compared `settings-workbook-android-412-fold.png` with the iphone fold).
- Both: the 2939 px page has no jump links; back button leaves the page after a partial rename (value lost).

### 6. Empty and error states
- Populated vs `-empty`: the empty one (height 1206 vs 2939) shows the template explanation and "Upload the template to see its headings." with a primary Upload template button: clear.
- Errors: six upload messages, five heading messages, load error; per-row errors with `aria-describedby`. Missing: retry after load failure; no message for read-only.

---

## 8. members (`B/members/page.tsx`)

### 1. Purpose for the owner
Approve or reject people who asked to join the business as Administrator.

### 2. Functions on the page
- F1 Back link "LedgerHarbour / Set up your business" (to the business home, line 57).
- F2 Load join requests (GET `join-requests`), error mapped to 5 sentences (`messageForError`, lines 11-18), `role="alert"` (line 59).
- F3 Pending request rows: "Request from {id}" and a fixed role label "Administrator" (line 60).
- F4 Approve request (PATCH decision `approved`), Reject request (`rejected`) (lines 41-52, 60); the row is removed locally.
- F5 Status after decision (`role="status"`, line 59).
- F6 Empty message "There are no pending requests." (line 60).

### 3. What works
- Very short page; one decision per row with two clear verbs; row removed after success and a status sentence announced.
- 16 px text, 44 px buttons (`primary-button`, `secondary-button`), no overflow, `alert`/`status` regions present.

### 4. Problems
**F-members-P1-1** Standard: correct labels and orientation (Nielsen 2, 6). Gap: the breadcrumb says "LedgerHarbour / Set up your business" (`onboarding.title`, the onboarding page title, line 57) on an approvals page and links to the business home; the eyebrow reads "OWNER ADMIN / ADMINISTRATOR ACCESS" (line 58), internal role jargon, 11.84 px uppercase (`.page-eyebrow` .74rem, `AppShell.tsx:141`). Fix: back label "Back to business"; eyebrow "People"; h1 "People asking to join". Evidence: `members-iphone-390.png`, line 57-58.

**F-members-P1-2** Standard: identify who is asking (Nielsen 6). Gap: each row shows "Request from {requesterId}" with the raw id (line 60) and always the fixed label "Administrator" (`copy.administratorRole`, not read from the request), so the owner cannot decide whom to approve and the role may be wrong. Fix: show name and email plus the requested role from data. Evidence: line 60.

**F-members-P1-3** Standard: unambiguous controls and double-submit protection (WCAG 2.4.6 / 3.3.4, Nielsen 5). Gap: every row repeats the labels "Approve request" and "Reject request" with no `aria-label` naming the person; the buttons have no `disabled`/busy state (lines 41-52, 60) so a double tap sends two PATCHes (the second returns an error); Reject (permanent for the requester) has no confirmation; after the row is removed focus is lost. Fix: `aria-label="Approve request from Ana"`, disable both buttons while the request is in flight, confirm on Reject, move focus to the status line. Evidence: lines 41-60. Populated state not captured in any screenshot (source only).

**F-members-P1-4** Standard: reachability and orientation. Gap: the page sits outside `/settings/`, so `isCurrent` (`AppShell.tsx:98`) highlights nothing in the nav, the settings tabs do not appear (`pathname.includes("/settings/")`, line 309), and nothing in the shell links here; the only inbound link is the back link on settings/members (F-smembers-P1-6) and the back link on the upload page (`B/upload/page.tsx:131`). Fix: link from the Members tab area with a pending badge and mark Settings as current. Evidence: AppShell.tsx:98,309, `members-iphone-390.png` (no highlighted item in the bar).

**F-members-P1-5** Standard: distinguish empty from failed (Nielsen 9). Gap: on a load error `requests` stays `[]`, so the alert and "There are no pending requests." appear together (line 59-60). Fix: a `loaded` flag and a Retry button. Evidence: lines 23, 59-60.

**F-members-P2-1** Standard: spacing. Gap: the page is 844 px high on iphone-390 and shows a large empty band between the description and the empty text (`.request-list` margin-top 22 px plus the default paragraph margins) and the "Authorized businesses" card follows. Fix: collapse the margin when empty; use a short empty state with the next step ("People you invite appear on Manage members"). Evidence: `members-iphone-390.png`.

### 5. Mobile-specific problems
- iOS: nothing keyboard-related; both buttons full width stacked at <= 650 px (`AppShell.tsx:279`). A double tap on Approve is likely on iOS because there is no pressed/disabled state (source-inferred).
- Android: 390 vs 412: JSON metrics equal (overflow false, 4 small targets), not compared visually. The hardware Back leaves to the previous settings page.
- Both: `textUnder12px` 16 on this page vs 8 on desktop: the eyebrow (11.84 px), business-switcher meta (11.2 px) and nav (9.6 px).

### 6. Empty and error states
- Both shots show the empty state ("There are no pending requests."): readable, but no guidance. The request row, the approve/reject statuses and the errors were not captured visually.
- Errors: 5 mapped sentences (network, access, conflict, invalid transition, hidden request); no retry, and the empty/error overlap (F-members-P1-5).

---

## 9. projects (`B/projects/page.tsx`)

### 1. Purpose for the owner
Ask for a project (a way to split the business's work) and see whether the request was approved.

### 2. Functions on the page
- F1 Back link "Workspace / Projects" (to the business home, line 97).
- F2 Load projects (GET `projects`, `cache: "no-store"`), error line `project-error` with `role="alert"` (line 106).
- F3 Request form: Project name input with placeholder "e.g. North region" (label wraps the input), Submit request / Submitting... (POST), client validation "Enter a project name." (line 74), `noValidate` (lines 102-105).
- F4 Project list `<ul>`: name (h2), subtitle = `statusReason` or `createdAt` (line 107), status pill Pending approval / Active / Rejected / Suspended (color + text).
- F5 Empty message "No project requests yet." (line 107).
- F6 Local en/es copy object (lines 16-51); inline `<style>` with its own responsive rules at <= 600 px (line 96).

### 3. What works
- Compact, one purpose, the description states the rule ("stay pending until a platform administrator approves them").
- Status uses text plus colour; pill contrast computed: `#315b60` on `#e8efed` 6.44:1 (pending), `#075b57` on `#d9eeea` 6.57:1 (active), `#793e35` on `#f4dbd2` 6.23:1 (rejected/suspended).
- Mobile form: button 100% width, 44 px height (`.project-input`, `.project-button`), own focus rings `3px solid #8b452f` (7.02:1 on white).

### 4. Problems
**F-projects-P1-1** Standard: reachability (Nielsen 6). Gap: no link to `/projects` exists in the shell, settings tabs or any other page of the app (grep for `/projects` outside the page itself, platform admin and persistence files finds nothing); the Settings item is not highlighted here (`isCurrent`, `AppShell.tsx:98`). Fix: add a navigation entry (tab or registry nav item). Evidence: grep, `projects-iphone-390.png` (no highlighted bar item).

**F-projects-P1-2** Standard: human-readable data (rubric D8). Gap: the list subtitle prints the raw ISO timestamp "2026-12-07T09:18:07.694Z" (`project.statusReason ?? project.createdAt`, line 107; `projects-iphone-390.png`); when a reason exists it replaces the date, so the two meanings share one slot. Fix: show "Requested 7 Dec 2026" via `Intl.DateTimeFormat(locale)`, and the reason as a separate second line. Evidence: line 107.

**F-projects-P1-3** Standard: distinguish empty from failed (Nielsen 9). Gap: on load error `projects` stays `[]`, so the red message and "No project requests yet." show together (lines 69, 106-107). Fix: a `loaded` flag and retry. Evidence: lines 58, 69, 106-107.

**F-projects-P1-4** Standard: non-text contrast (WCAG 1.4.11). Gap: `.project-input` border `#9fbab1` on white = 2.07:1 (line 96). Fix: `#5f7f78` (4.38:1). Evidence: computed.

**F-projects-P2-1** Standard: design-system consistency (rubric D6). Gap: the page redefines its own input, button and card CSS in an inline `<style>` with literal hex values (line 96) instead of `.page-input`/`.primary-button`/`.settings-item`; radii (9 px, 12 px) and font weights (750/800/850) differ slightly from the shell classes, so future token changes will miss this page. Fix: use the shell classes and delete the inline block (keep `.project-page { max-width: 900px }` as `page-shell`). Evidence: line 96 vs `AppShell.tsx:144-148`.

**F-projects-P2-2** Standard: text size. Gap: `.project-status { font-size: .74rem }` = 11.84 px (< 12) and `.project-row p` .84rem (13.4 px) (line 96). Fix: `.8125rem` (13 px) for the pill. Evidence: line 96, textUnder12px 16.

**F-projects-P2-3** Standard: error association. Gap: the "Enter a project name." message is outside the form and the input has no `aria-invalid` / `aria-describedby` (lines 74, 103, 106). Fix: id the message and link it; focus the input. Evidence: source.

**F-projects-P2-4** Standard: plain language and naming. Gap: back link "Workspace / Projects", h1 "Request a project" although the page is also the list, and "platform administrator" is internal vocabulary. Fix: h1 "Projects", sub-heading "Request a project", "LedgerHarbour approves new projects" or the real approver. Evidence: lines 97, 100-101.

**F-projects-P2-5** Standard: feedback after submit. Gap: after a successful POST the input clears and a new row appears; no `role="status"` message (lines 83-84). Fix: "Request sent. We will show it as Pending approval." Evidence: lines 77-84.

### 5. Mobile-specific problems
- iOS: 16 px input (no zoom); the label wraps the input, tap on the label focuses the field. After submitting, the keyboard stays open and the new row is below the fold (source-inferred).
- Android: Chrome/Samsung Internet autofill may suggest values in "Project name" (no `autocomplete="off"`, line 103); this is general browser behaviour, not verified. 390 vs 412: JSON metrics equal, not compared visually.
- Both: the page back link is 21 px high (F-shell-P2-1); long project names wrap (`overflow-wrap: anywhere` on h2).

### 6. Empty and error states
- Populated (2 pending projects) vs empty ("No project requests yet.", 862 px vs 1073 px): works; empty text has no next step.
- Error: a single generic sentence "The project request could not be completed." for load and submit; the empty/error overlap (F-projects-P1-3). Rejected/Suspended states show the reason only if the server sends `statusReason`; not visible in the shots.

---

## Cross-page observations from this group

- Shared state-handling gap (settings-categories, settings-currencies, members, projects; accounts and chart do it right): lists default to `[]`, so a failed load shows the red error and the "nothing here yet" text together; no retry anywhere. Fix pattern: a `loaded` flag, empty text only when loaded and no error, a Retry button (see F-categories-P1-3, F-currencies-P1-2, F-members-P1-5, F-projects-P1-3).
- Row actions on mobile (settings-accounts, settings-categories, settings-currencies, settings-workbook, settings-chart, settings-members): `.page-actions button { flex: 1 1 100% }` (`AppShell.tsx:279`) stacks every action as a full-width 44 px button, so each row carries two or three stacked 44 px buttons and pages reach 2548 px (accounts), 2939 (workbook), 9586 (chart). Use a 2-column action grid or one visible action plus "More"; group long lists in `<details>`.
- Inconsistent edit/confirm patterns (settings-categories uses `window.prompt` and `confirm`; currencies and close-year use `confirm`; accounts, workbook, chart use inline forms; accounts Deactivate and settings-members Remove access use nothing; danger zone and transfer use typed confirmation). Destructive and safe buttons share the coral `.secondary-button` on categories/currencies/danger-zone while accounts/workbook use `.tertiary-button` for safe actions. Define one rule: safe edit = tertiary inline form; destructive = secondary + inline confirmation sentence.
- Name and vocabulary collisions (settings-chart vs settings-categories; settings-members vs members; roles "Owner Admin/Owner", "General Admin/Manager", "Administrator/Bookkeeper"; tab "Accounts and year" vs h1 "Money accounts and year"; the back-link breadcrumb on seven pages repeats the h1 and points elsewhere, e.g. to `/invoices` from accounts, categories, currencies and workbook). Needs one glossary and a real "Back to ..." link.
- Navigation model (all nine pages): `lang="es"` on English pages, one Spanish document title, nested `<main>`, hard `<a>` tabs, settings tabs missing the chart page, and no highlight for `/members` and `/projects`; the mobile bar uses a 9.6 px label with mid-word breaks and hides the desktop-only items. Fix at the shell once (F-shell-P1-1 to P1-7).
- Form fields and tokens (settings-currencies, settings-members, projects, settings-accounts): input borders 2.07:1 to 2.14:1 against white (three CSS sources: `AppShell.tsx:144`, `experience.module.css:39`, `projects/page.tsx:96`), placeholder-only labels in currencies and categories, grey UA select in the invite form, two card dialects (`.page-card` vs `experience.module.css .card`) on one page, and empty `.page-feedback` paragraphs leaving blank bands. A single field token set (border `#5f7f78`, white background, visible label) removes all of these.
- Permission clarity (settings-accounts, settings-chart, settings-workbook, settings-members): read-only state is learned only after a 403 (accounts) or never explained (workbook, chart); the settings tabs show Danger zone and Members to every role. Resolve the capability on load and show a one-line note.
