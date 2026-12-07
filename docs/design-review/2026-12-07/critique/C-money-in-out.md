# Group C, money in and out: design critique (2026-12-07)

Pages: movements, movements-import, bank, upload, documents, invoices, invoice-detail, contacts (8 pages).
Source root: `/root/LedgerHarbour-ss-ui-critique/src`. Page sources under `src/app/(app)/business/[businessId]/`.

## Method and limits

- axe-core was NOT run (package not installed). WCAG 2.2 checks were done by reading source, CSS values, and the screenshots. Contrast ratios below were computed from the CSS hex values with the WCAG formula.
- WebKit/Safari did NOT run. Every iOS claim is labelled "source-inferred". Chrome-based Android shots stand in for Chrome and Samsung Internet; Samsung-specific claims are also source-inferred.
- Measurement JSON field names in the file: `smallTouchTargets` is a count, `ofInteractive` is the total interactive elements on the page, `smallTargetSamples` lists up to 6. The `input#statement-file.sr-only` 1x1 sample on movements-import is a visually hidden file input driven by a visible 44px button: a false positive, not a defect.
- Measurement summary for all 45 captures: no horizontal overflow, 0 inputs under 16 px, 0 content overlap behind the bottom nav, no console errors, no failed requests, no alerts. Mobile `minTextPx` 9.6 and `textUnder12px` 13-14 on every page. `smallTouchTargets` per page: movements 4, import 5, bank 3, upload 4, documents 5, invoices 13, invoice-detail 4, contacts 4.
- Not captured in any screenshot (reviewed from source only): inline edit form, validation errors, split coding lines, payment panel, supplier merge card (needs 2+ suppliers), loan list with data, rules with data, upload queue items, failed documents, approved/voided invoice.
- No screenshot-vs-source contradiction found. One capture artefact: `bank-empty-android-412.png` was taken while the bank accounts were still loading (see C-bank-P2-2).
- The repository has no PRODUCT.md or DESIGN.md, so there was no project design brief to check vocabulary and navigation against.

---

## Shell (applies to all eight pages)

Source: `src/ui/AppShell.tsx`, `src/ui/BusinessSwitcher.tsx`, `src/ui/LanguageSwitcher.tsx`, `src/ui/RouteStates.tsx`, `src/app/(app)/layout.tsx`. The shell injects all CSS in one `<style>` block (AppShell.tsx:102-288); mobile rules are one line at AppShell.tsx:279 (breakpoint 650 px).

### Shell inventory (S1-S11; every page keeps these)
- S1 Brand logo link to /portfolio (aria-label "LedgerHarbour").
- S2 Language switcher: nav with English and Español links, `aria-current`, rewrites `?locale=`.
- S3 Signed-in name and email (hidden at 650 px and below, AppShell.tsx:279).
- S4 Sign out form button (Firebase sign-out then server action).
- S5 Business switcher: list of businesses, active ones are links with `aria-current`, inactive are disabled spans, role text and Active/Inactive badge.
- S6 Workspace nav: Portfolio, Admin (platform admins), Upload, Invoices / review, Documents, Movements, Year, Settings, plus registry items (Inbox, Calendar flagged mobile; Monthly check, Bank and cash, Sales, Contacts and others desktop-only). Locale preserved in every href.
- S7 Mobile fixed bottom nav at 650 px and below: same links with short labels, `aria-current`, Portfolio and desktop-only items hidden, `padding-bottom: calc(96px + env(safe-area-inset-bottom))` on the body (AppShell.tsx:279).
- S8 Route-level loading skeleton (`role=status`) and route error card (`role=alert`, "Try again" button) from `(app)/loading.tsx` and `(app)/error.tsx`.
- S9 Focus ring: 3 px `#8b452f`, offset 3 px, on buttons, links, inputs, textareas, selects, summaries (AppShell.tsx:135, 265); white ring on dark hero (136).
- S10 `prefers-reduced-motion` handling (AppShell.tsx:288).
- S11 Shared button, input and card classes (`primary-button`, `secondary-button`, `tertiary-button`, `page-input`, `page-card`, `status-badge`).

### Shell findings

**C-shell-P1-1** Bottom nav: 8 destinations, 9.6 px labels that break mid-word.
- Standard: legible labels (D3), WCAG 1.4.4 text resize, iOS HIG max 5 tab destinations.
- Gap: `.shell-nav a` font-size `.6rem` (9.6 px), `letter-spacing -.02em`, `overflow-wrap: anywhere`, 8 equal columns (about 48 px each at 390). "Documents" and "Movements" wrap as "Document / s" and "Movement / s" at 390; at 412 "Documents" fits but "Movement / s" still breaks.
- Fix: cap the bar at 5 items (Upload, Invoices, Movements, Inbox, More) with a More sheet for the rest; label size 11 px minimum (`.6875rem`); replace `overflow-wrap: anywhere` with `overflow-wrap: normal; hyphens: none`.
- Evidence: AppShell.tsx:279; `minTextPx` 9.6 and `textUnder12px` 14 (movements/iphone-390); `movements-iphone-390-fold.png`, `movements-android-412-fold.png`.

**C-shell-P1-2** The business switcher sits at the very bottom of every mobile page.
- Standard: navigation findable (H6 recognition), D1.
- Gap: `.business-switcher { order: 2 }` and `.shell-content { order: 1 }` put "Authorized businesses" after the content. On movements the page is 6516 px tall, so switching business means scrolling to the end.
- Fix: at 650 px and below show the active business name as a one-line button in the header that opens the list; keep the card for desktop.
- Evidence: AppShell.tsx:279; all `*-iphone-390.png` end with "AUTHORIZED BUSINESSES"; `docHeight` 6516.

**C-shell-P1-3** Two `<main>` landmarks on 6 of 8 pages.
- Standard: WCAG 1.3.1 Info and Relationships (landmark structure); one `main` landmark per page is the ARIA rule.
- Gap: AppShell.tsx:314 renders `<main className="shell-main">`; movements (page.tsx:335), import (:250), bank (:529), upload (:129), invoices (:49), invoice-detail (:336) render a second `<main>`. documents and contacts use `<div>` and are correct.
- Fix: change the page-level `<main>` to `<div>` on those six pages.
- Evidence: the file:line above.

**C-shell-P1-4** Document language is hard-coded to Spanish.
- Standard: WCAG 3.1.1 Language of Page (level A).
- Gap: `<html lang="es">` while the default locale is `en` (`(app)/layout.tsx` passes `locale = "en"`). VoiceOver and TalkBack will read the English copy with a Spanish voice.
- Fix: set `lang` from the active locale (`en` by default, `es` when `?locale=es`), for example by setting `document.documentElement.lang` in AppShell when `activeLocale` changes.
- Evidence: `src/app/layout.tsx:15`.

**C-shell-P1-5** Form-field and secondary-button borders are too faint.
- Standard: WCAG 1.4.11 Non-text Contrast, 3:1 for the visual boundary of controls.
- Gap: `.page-input` border `#9fbab1` on white is 2.07:1; `.tertiary-button` border `#8ba6a0` is 2.61:1; `.filter-button` border `#a9c4bc` is 1.86:1; `.sign-out` border `#9bb7b0` is 2.14:1. Inputs are white on a white card, so the border is the only boundary.
- Fix: set these borders to `#758f89` (3.47:1 on white).
- Evidence: AppShell.tsx:144, 151, 183, 117 (ratios computed from those hex values).

**C-shell-P1-6** One peach button style means both "destructive" and "affirmative".
- Standard: consistent meaning of colour and style (H4), D6.
- Gap: `.secondary-button` (peach `#fff7f2`, text `#793e35`) is Delete on movements, import and tray rows, but also "Approve invoice" (invoice-detail), "Save balances" and "This account was not used then" (bank). Approve is the most important action on invoice-detail yet gets the warning look, while "Save correction" is the primary teal.
- Fix: reserve `.secondary-button` for destructive actions only; make Approve `.primary-button` and Save correction `.tertiary-button`; render the bank affirmative actions as `.tertiary-button`.
- Evidence: AppShell.tsx:149; `movements-desktop-1280.png`, `invoice-detail-desktop-1280.png`, `bank-desktop-1280.png`.

**C-shell-P1-7** Breadcrumbs name the current page but link elsewhere; seven different behaviours.
- Standard: H4 consistency, WCAG 2.4.4 link purpose.
- Gap: movements text "LedgerHarbour / Movements" links to /invoices (movements/page.tsx:337); upload "LedgerHarbour / Document upload" links to /members (upload/page.tsx:131); invoices "LedgerHarbour / Invoices" links to /members (invoices/page.tsx:51); documents and contacts link to the business home; invoice-detail links to /invoices (correct); import links to /movements (correct); bank has no back link at all. The link is 21 px tall (`smallTargetSamples` `a.page-back` 201x21).
- Fix: every top-level page links to the business home with the text "Home"; sub-pages link to their parent list with the parent's name; add the missing link on bank; give `.page-back` `min-height: 44px`.
- Evidence: the file:line above; `smallTargetSamples` on every page.

**C-shell-P1-8** Fixed bottom nav can cover the focused control (no scroll padding).
- Standard: WCAG 2.4.11 Focus Not Obscured (AA), source-inferred.
- Gap: 0 occurrences of `scroll-padding` or `scroll-margin` in AppShell.tsx; the bar is 67 px tall (`bottomNav.height` 67). Tabbing with an external keyboard or switch access to a Save button near the viewport bottom can leave it entirely behind the bar.
- Fix: at 650 px and below add `html { scroll-padding-bottom: 80px; }`.
- Evidence: `bottomNav.height` 67; grep of AppShell.tsx.

**C-shell-P2-1** Desktop sidebar clips its own menu.
- Standard: D2, discoverability.
- Gap: `.shell-aside { position: sticky; max-height: calc(100vh - 36px); overflow-y: auto }` holds the business card plus 12-14 nav items of 44 px; at 1280x800 the list is cut after "Sales" with no scroll cue. The next registry item, Contacts (order 45, right after Sales at order 40), is hidden.
- Fix: remove `max-height` and `overflow-y` from `.shell-aside` (let the page scroll), or drop `min-height` of `.shell-nav a` to 40 px at 901 px and above.
- Evidence: AppShell.tsx:119, 112; every `*-desktop-1280.png` shows the nav ending at "Sales".

**C-shell-P2-2** Signed-in identity disappears on mobile.
- Standard: H1 visibility of system status.
- Gap: `.shell-user span { display: none }` at 650 px and below; header shows only language and Sign out.
- Fix: show the display name in the More sheet proposed in C-shell-P1-1.
- Evidence: AppShell.tsx:279; `movements-iphone-390-fold.png`.

**C-shell-P2-3** Heading scale inside the money pages is flat.
- Standard: rubric D3, ratio at least 1.25 between steps.
- Gap: `.money-shell h2` is 1.15rem, `h3` is 1rem, hint text `.88rem`; ratio h2:h3 is 1.15. In shots "Bank statements", "Barclays" and body text read at nearly one weight.
- Fix: h2 `1.35rem`, h3 `1.05rem` with `font-weight: 800`.
- Evidence: AppShell.tsx:235-236, 247; `bank-desktop-1280.png`.

**C-shell-P2-4** Lists are indented 40 px by the browser default.
- Standard: D5, wasted width on mobile.
- Gap: `.settings-items` (also `.request-list`) sets `display:grid; gap; margin-top` but no `padding: 0`, so the `<ul>` keeps `padding-inline-start: 40px`. At 390 the row width is about 276 px instead of about 316 px (362 shell width, minus 2x22 card padding and borders, minus 40); the desktop shots show the list inset from its card.
- Fix: add `padding: 0; list-style: none;` to `.settings-items`.
- Evidence: AppShell.tsx:215; `movements-desktop-1280.png`, `movements-import-iphone-390.png`.

### Shell: mobile notes common to all pages
- iOS (source-inferred): body text uses default 16 px so no zoom-on-focus (`inputsUnder16px` 0 everywhere, good). `position: fixed` bottom nav with the keyboard open: iOS keeps fixed elements on the layout viewport, so the bar can float over the focused field or the Save button on long forms (movements add form, bank forms, invoice-detail). There is no `viewport-fit=cover`, so `env(safe-area-inset-bottom)` is inert; harmless in Safari.
- Android (source-inferred): font size is rem-based, but the bottom padding is in px (`96px`); with system font scale 130-200% the nav labels grow, the bar becomes taller than 96 px of reserved padding and covers the end of the page. `color-scheme: light` is declared at AppShell.tsx:103 and no dark theme exists; Samsung Internet's forced dark mode can still invert the navy hero cards (`#17313b`) and the logo PNG, which would need a real-device check.
- Back button: language switcher links and filter chips push history entries, so Back steps through each; an upload queue or unsaved invoice edits are lost on Back with no warning (no `beforeunload` anywhere in group C).
- 390 vs 412: same layout; at 412 the first invoice row stays on one line and "Documents" fits in the nav, but "Movement / s" breaks at both.

---

## 1. movements (`movements/page.tsx`)

### Purpose for the owner
Record money that moves without an invoice (takings, owner drawings, bank charges, transfers between own accounts), see each account's balance and fix or delete manual entries.

### Functions on the page (keep F1-F27; shell S1-S11 also stay)
- F1 Back link (`page-back`). F2 Eyebrow, h1 "Movements", description. F3 Link "Import bank statement".
- F4 Read-only notice when any call returns 403. F5 Load error alert (text only). F6 "Not ready" notice (no open year or no active account) with link to Settings > Money accounts and year.
- F7 Balances cards per account: opening, money in, money out, balance now (includes inactive accounts that have movements).
- F8 Add movement radio group "What happened?": in, drawings, charges, transfer. F9 Account select (transfer: From and To selects, same-account check). F10 Date `type=date`, `min`/`max` = open year, default today clamped. F11 Amount, `inputMode=decimal`, per-kind hint. F12 Code select grouped by six groups (income, cost of sales, expenses, assets, liabilities, equity); transfers prefill the suggested code from `/transfers/suggestion`. F13 Description (max 200; optional for transfers). F14 "Save movement" or "Save transfer" (POST /movements or /transfers; server codes mapped to the right field via `FIELD_FOR`; `aria-invalid`, `aria-describedby`, `role=alert` per field). F15 Save status live region. F16 "No codes" notice with link to Settings > workbook.
- F17 Account filter select ("Show"; resets paging). F18 Hint "Movements from an invoice are changed on the invoice…". F19 List newest first with origin pill (Invoice, Bank statement, Transfer, Manual) and signed amount ("+£x in" / "-£x out"). F20 Edit (manual rows only, hidden when read-only) opens an inline form (transfer edit changes both legs; PATCH). F21 Cancel edit. F22 Delete (`window.confirm`; transfer confirm says both sides go; DELETE). F23 Row error alert. F24 "Show more" (+50) with "Showing x of y". F25 List status live region. F26 Empty state "No movements yet." F27 Calls: GET financial-years, money-accounts, headings, movements, transfers/suggestion.
- Edit and Delete carry sr-only text with the row name and amount.

### What works
- Progressive disclosure: only the four "What happened?" choices show until one is picked; the radios are full-width 52 px cards (`.movement-kinds label min-height: 52px`, AppShell.tsx:251) with plain-language wording.
- Amount rows say "+£186.50 in" / "-£9.50 out": direction is carried by sign and word, not colour alone.
- Per-field errors with `aria-invalid`, `aria-describedby`, hints tied to the amount field; messages tell the owner what to type ("for example 45.00").
- Confirmation before delete and a distinct message for transfers.
- Evidence: 0 inputs under 16 px, no overflow, `hiddenBehindNav` 0; `movements-iphone-390.png`.

### Problems
**P1**
- **C-movements-P1-1** Focus is lost when Edit is pressed.
  - Standard: WCAG 2.4.3 Focus Order, 3.2.2.
  - Gap: the Edit and Delete buttons render only when `!editing` (page.tsx:321), so the focused Edit button is removed and focus drops to the page; the form opens in the row with no `focus()` call (0 in the file). Same after Save: the new row is not announced or focused.
  - Fix: on `startEdit` focus the first field of the edit form (`edit-kind` or `edit-accountId`); on Cancel or Save return focus to that row's Edit button.
  - Evidence: movements/page.tsx:316, 321; grep `.focus()` = 0.
- **C-movements-P1-2** No loading state and a dead-end load error.
  - Standard: H1 visibility of status, H9 error recovery.
  - Gap: until `loaded` is true only the hero card renders (page.tsx:342-348); no "Loading". On failure the red text `copy.loadError` has no retry button, unlike bank (which has "Try again").
  - Fix: show a `role=status` "Loading your movements…" in the hero card until loaded; add a `.tertiary-button` "Try again" next to the error that calls `load()`.
  - Evidence: movements/page.tsx:344 (`loadError`), :348 (`loaded && ready`); bank/page.tsx:63-75 for the pattern.
- **C-movements-P1-3** "Code" and the six accounting groups are meaningless to the target owner.
  - Standard: H2 match with the real world, rubric D8.
  - Gap: the label is "Code" with optgroups Assets, Liabilities, Equity. The same concept is called "category" in bank rules ("No category set") and in the invoices link "Categories", and "Code" in invoices and import. Owner with no accounting background must pick from a list of up to six groups.
  - Fix: one word everywhere ("Category"), with the existing hint "Your accountant can tell you which one" under the select; list Income and Expenses groups first and put Assets, Liabilities and Equity under a last group labelled "Ask your accountant".
  - Evidence: `movements/page.tsx:20` (`GROUPS`), movements.json `code`, bank.json `rules.noHeading`.

**P2**
- **C-movements-P2-1** Rows are very tall on mobile because each button is full width.
  - Standard: D5 density, thumb reach.
  - Gap: `.page-actions button { flex: 1 1 100% }` at 650 px stacks Edit above Delete; 21 rows make `docHeight` 6516 on iPhone vs 3902 on desktop.
  - Fix: `.movement-side .page-actions button { flex: 1 1 0 }` at 650 px so the two sit side by side (44 px each, 8 px gap).
  - Evidence: AppShell.tsx:279; `docHeight` 6516 vs 3902; `movements-iphone-390.png`.
- **C-movements-P2-2** The add form starts after the balances cards.
  - Standard: D1, primary action in the first screen.
  - Gap: first mobile screen is hero plus about 1.5 balance cards; with 3 accounts the form is below two screens.
  - Fix: add a `.primary-button` "Add movement" in the hero that anchors to `#add-title` (scroll offset for the 80 px bar).
  - Evidence: `movements-iphone-390-fold.png`.
- **C-movements-P2-3** Invoice and bank-statement rows are dead ends.
  - Standard: H7 flexibility; no action on 6 of the 21 rows.
  - Gap: such rows show a pill and nothing else; the explanation sits in one hint above the list (F18).
  - Fix: add a text link "Open invoice" / "Open in import" on those rows (target 44 px).
  - Evidence: `movements-desktop-1280.png`, movements/page.tsx:321 (`origin === "manual"` gate).
- **C-movements-P2-4** Inline link breaks line spacing in notices.
  - Standard: D5 rhythm.
  - Gap: `.money-link` is `inline-flex; min-height: 44px`; inside a sentence it raises its line box, so the line holding "Money accounts and year" is taller than the rest (visible gap in the paragraph).
  - Fix: for links inside paragraphs use `display: inline; min-height: 0; padding-block: 12px` or put the link on its own line.
  - Evidence: AppShell.tsx:249; `movements-empty-iphone-390.png`, `movements-import-empty-iphone-390.png`.
- **C-movements-P2-5** "Save movement" is shown before anything is chosen, and the filter label is vague.
  - Standard: D1, H5 error prevention.
  - Gap: the primary button is visible under the four radios with no fields; pressing it returns "Choose what happened." The filter label is "Show".
  - Fix: render the button only after a kind is chosen; rename "Show" to "Account".
  - Evidence: movements/page.tsx:283 (button outside the `target.kind &&` block, which starts after :236), movements.json `filterLabel`; `movements-desktop-1280.png`.

### Mobile-specific problems
- iOS: `type=date` is rendered by Safari with its own picker and the device locale; the open-year `min`/`max` are enforced only by the app's `validate` (noValidate form), so the picker lets the user choose an invalid day first (source-inferred). Keyboard open: the Save button sits at the bottom of a long card and the fixed bar can overlay it (see shell).
- Android: with the keyboard open on Chrome the bar stays under the keyboard, fine; 390 vs 412 show no difference on this page. Samsung dark mode and font scale: see shell.
- Back: Edit/Delete do not change the URL, so Back leaves the page and discards an open edit form.
- iOS (source-inferred), keyboard and text scale: the add form is a long card above a 6516 px list, so with the keyboard open the fixed bar can sit over "Save movement"; Safari's text-size setting scales the rem-based amounts, and `.movement-amount` is `white-space: nowrap`, so "+£1,822.10 in" can crowd the 276 px row at larger sizes. Safe area: bar padding uses `env(safe-area-inset-bottom)`, inert without `viewport-fit=cover` but harmless.
- Android: at 200% font scale the nowrap amounts and the 8-column bar are the first things to break (source-inferred). Samsung forced dark mode inverts the pale `#edf7f3` origin pills and white cards (device check needed).

### Empty and error states
- Empty business (`movements-empty-*.png`): hero plus the "Before you record movements, open a financial year and add at least one bank or cash account" notice with a link. Works, but "Import bank statement" is still offered above it (dead end), and no loading or retry (C-movements-P1-2). List-empty text "No movements yet." has no call to action.
- Populated: no error visible; 403 read-only and load error exist only in source.

---

## 2. movements-import (`movements/import/page.tsx`)

### Purpose for the owner
Upload the bank's CSV, check the columns were understood, import the new lines, then give each imported line a category.

### Functions on the page (keep F1-F32; shell S1-S11 also stay)
- F1 Back link "Movements / Import bank statement". F2 Eyebrow, h1, description. F3 Read-only notice. F4 Load error alert. F5 Not-ready notice with link to money accounts.
- F6 Step 1 card heading "1. Account and file". F7 Account select (re-runs the preview when changed). F8 "Choose CSV file" button driving a hidden file input (`.csv`, `text/csv`; disabled until an account is chosen). F9 1 MB size check. F10 File help text and "File: {name}". F11 File error alert (too large, empty, malformed, mapping, date format…). F12 Status live region ("Reading the statement…", "N lines imported"). F13 Rejected-lines and "already imported" note (live region).
- F14 Step 2 card: column help or "we could not tell which columns" message. F15 Date column select. F16 Description column select. F17 "How the amount is shown" select (one column / two columns). F18 Amount column select, or Money in and Money out column selects. F19 Date format select (shown when needed or detected: day first / month first) with hint. F20 "First lines as they will be recorded" list with outcome pills (New, Already imported, Already recorded) and signed amounts. F21 Summary list (new, already imported, already recorded, skipped with reasons). F22 "Lines we could not use" alert with line numbers and reasons. F23 "Import N lines" button, with a blocked reason tied by `aria-describedby` (columns, date format, errors, nothing new).
- F24 Tray "Waiting for a code": heading and help text. F25 "Save all suggested" button. F26 Per line: description, date, signed amount. F27 Per line Code select (grouped, with "Suggested" pill). F28 Per line Save. F29 Per line Delete (`window.confirm`). F30 Per line error alert. F31 Show more (+50) with "Showing x of y". F32 Tray status live region and tray-empty text.
- Calls: GET financial-years, money-accounts, headings, statement-imports/tray; POST statement-imports/preview and statement-imports; PATCH and DELETE statement-imports/tray/{id}. Save and Delete carry sr-only row context.

### What works
- Numbered steps ("1. Account and file", "2. Check what we understood") explain the order; each preview change re-runs automatically.
- The disabled Import button always has a visible reason (F20) tied with `aria-describedby`.
- The file input is visually hidden but the visible 44 px button has a described-by help text; error codes are mapped to plain sentences.
- Duplicate protection is explained ("lines you already have are not added twice").
- Evidence: `movements-import-iphone-390.png`, `movements-import-desktop-1280.png`; 0 inputs under 16 px.

### Problems
**P1**
- **C-import-P1-1** After picking a file the page gives no visible sign that the preview is ready.
  - Standard: H1 visibility of status, WCAG 4.1.3 (announced, but not visible).
  - Gap: the preview card appears below the file card; status is a one-line "Reading the statement…" in the first card and `importStatus` after import; no scroll, no focus move (`.focus()`/`scrollIntoView` = 0). On a phone the owner sees the same screen and has to scroll to find step 2, then scroll again to the Import button.
  - Fix: after `runPreview` succeeds call `document.getElementById("statement-preview-title").focus()` (add `tabIndex={-1}`) with `scroll-margin-top: 16px`, and change the status text to "Ready: check the columns below."
  - Evidence: import/page.tsx:120-135 (`runPreview`), :290-291 (preview card); `movements-import-iphone-390.png`.
- **C-import-P1-2** Load error has no retry; no loading state.
  - Standard: H9.
  - Gap: `loadError` is red text only (import/page.tsx:258); before load the page shows only the hero card.
  - Fix: same as C-movements-P1-2.
  - Evidence: import/page.tsx:258.

**P2**
- **C-import-P2-1** Tray row on mobile hides the amount below the Code select and the list reflows after each Save.
  - Standard: D2 proximity, thumb stability.
  - Gap: order inside the row is description, date, Code select, then amount, Save, Delete (first column then `movement-side`); the amount that decides the category is one control away from the description. Each Save removes the row, so rows jump under the finger. Each row has 4 stacked controls.
  - Fix: at 650 px put `.movement-amount` on the same line as the description (grid area) and keep Save and Delete side by side (see C-movements-P2-1); fade the saved row out for 300 ms before reflow.
  - Evidence: import/page.tsx:380-415 (amount at :409); `movements-import-iphone-390.png`.
- **C-import-P2-2** Step numbering and jargon.
  - Standard: H4 consistency, D8 copy.
  - Gap: steps 1 and 2 are numbered, the tray ("Waiting for a code") is not; its help says "The workbook cannot be exported while a statement line has no code", meaning nothing to an owner.
  - Fix: title the tray "3. Give each line a category" and help "Lines without a category are left out of your year-end figures."
  - Evidence: movements-import-desktop-1280.png; statementImport `trayTitle`, `trayHelp`.

### Mobile-specific problems
- iOS: `<input type=file class="sr-only">` opened with `.click()` from a button works on iOS in a user gesture (source-inferred); iOS lists CSV files from Files only if the `accept` types match; `text/csv` is declared, fine. A very long select option list (50 tray rows × 1 select each) uses the iOS wheel picker: acceptable.
- Android: the file chooser may show Downloads first; no issue in source. Back leaves the page and discards the previewed file (the CSV text lives only in state).
- 390 vs 412: no difference observed.
- iOS (source-inferred), keyboard and safe area: the selects open the wheel picker (no keyboard), so the bar overlap risk is limited to the Save/Delete rows near the bottom; the bar's safe-area padding is inert without `viewport-fit=cover`. Text scale: long option text such as "One column, money out with a minus sign" wraps inside the 44 px select but is cut by the closed-select ellipsis.
- Android, dark mode and text scale: the outcome pills (New, Already imported) and the "Suggested" pill use pale tints that invert in Samsung forced dark mode; at 200% font scale each tray row grows (4 stacked controls) and the "Import N lines" blocked reason wraps to several lines (source-inferred).

### Empty and error states
- Empty business (`movements-import-empty-*.png`): hero with the not-ready notice and link; correct, with the C-movements-P2-4 spacing glitch. No tray card.
- Populated: tray with 6 rows; tray-empty text exists in source ("trayEmpty") but is not captured. File errors, rejected lines and blocked reasons exist only in source.

---

## 3. bank (`bank/page.tsx`)

### Purpose for the owner
Check each bank statement against the books, record cash counts and loans, see automatic coding rules, and review money put in or taken out.

### Functions on the page (keep F1-F44; shell S1-S11 also stay)
- F1 Eyebrow, h1, description. F2 Accounts load notice with retry. F3 "Bank statements": help text. F4 Link "Import a bank statement". F5 Per bank account: list of periods (date range, source file, opening and closing balance, difference in words, "Checked" pill, "not used" note). F6 Per period form "Enter the balances shown on the statement" (opening, closing, `typedPounds` accepts £ and commas) with F7 "Save balances" (PATCH bank/periods/{id}), status and error. F8 "Mark as checked" (disabled until balances tie, reason text). F9 No-bank-account notice with link to settings accounts. F10 Periods load notice with retry.
- F11 "Dates with no statement": help text. F12 Per account coverage list (loading, retry, "No statements imported yet", "Every date is covered"). F13 Per gap button "This account was not used then" (POST bank/coverage) with status and error.
- F14 "Cash count": help text. F15 Cash account select. F16 Date of the count. F17 Cash counted amount. F18 "Compare with my records" (POST bank/cash-counts). F19 Result list (book, counted, over/under/match; live region). F20 Error alert. F21 "No cash account" text.
- F22 "Loans": help and loading notice with retry. F23 Loan list (lender, borrowed on, borrowed, still owed or paid off) and empty text. F24 "Add a loan" form: lender, amount, date received, "Add loan" (POST bank/loans), error. F25 "Record a loan repayment" form: statement line ID (with help), loan select, capital part, interest part, "Record repayment" (POST bank/loans/repayments), error. F26 Loans status live region.
- F27 "Rules for bank lines": help, loading notice with retry, empty text. F28 Rule row: "contains" text, direction, "Goes to {heading}" or "No category set". F29 On/off switch per rule (PATCH bank/rules/{id}) with sr-only label. F30 After switching off: "Lines this rule filled in before" list (or "has not filled in any lines"). F31 Per rule status and error.
- F32 "Money you put in or took out": help. F33 From date. F34 To date (live reload once valid). F35 Invalid-range alert. F36 Loading notice with retry. F37 Lines list (description, date, pill "You put money in" / "You took money out", absolute amount) and empty text.
- F38 Calls: GET money-accounts, bank/periods, bank/coverage, bank/loans, bank/rules, headings, bank/owner-money. F39 Live regions per row and form. F40 sr-only context on "Mark as checked", "not used" and switch labels. F41 Form `aria-label` on the balances form. F42 `aria-busy` on the owner list. F43 Per-section independent loading. F44 Default dates: today for count and loan, last 12 months for owner range.

### What works
- Disabled "Mark as checked" always carries the reason ("You can mark this statement as checked once your records match it") tied by `aria-describedby`; differences are phrased in words ("shows £1,754.76 less than your records").
- Every section handles loading, failure plus retry, and empty text (`LoadNotice`); one failing section does not blank the rest.
- All inputs have labels, `inputMode=decimal` on money fields, hints, 0 inputs under 16 px.
- Evidence: `bank-desktop-1280.png`, `bank-empty-iphone-390.png`; `inputsUnder16px` 0.

### Problems
**P0**
- **C-bank-P0-1** The loan repayment form asks for a "Statement line ID" that no screen shows.
  - Standard: task completion, H6 recognition rather than recall.
  - Gap: the field expects the internal id of a movement ("Copy it from the line in your imported statement"). No page renders a movement or tray-row id (`{movement.id}`/`{row.id}` are used only as React keys, aria ids and API paths; movements list, import tray and this page show none). An owner cannot complete "Record a loan repayment".
  - Fix: replace the text field with a select of unpaid outflow lines of the chosen loan period (date, description, amount, from `bank/periods` or movements), sending the chosen `movementId`; keep the capital and interest fields and the "must add up" check.
  - Evidence: bank/page.tsx:316 (`movementId: line.trim()`), :365-367 (field); grep for rendered ids across app/modules/ui shows none (the Inbox `QuestionCard` only puts the id in a `data-movement` attribute, invisible to the owner); the server resolves the field with `findMovement(movementId)` (`src/modules/bank/loans.ts:106`), so it must be the internal id; `bank-iphone-390.png` shows the empty text box.
**P1**
- **C-bank-P1-1** The page cannot be reached from the mobile navigation.
  - Standard: task reachability on the primary device (rated P1, same as C-contacts-P1-1; it is the most severe P1 in the group).
  - Gap: the nav item is registered `mobile: false`; the bottom bar hides `.shell-nav-desktop-only`. The only link to `/bank` is an Inbox item that exists only when a statement does not tie (`modules/bank/checks.ts:91`); the dashboard links only /upload and /documents, the monthly page links only to the inbox. Cash count, loans and rules have no phone entry at all, and checking statements depends on that conditional item.
  - Fix: include Bank and cash in the More sheet (C-shell-P1-1) and add a "Check against bank" link in the movements hero and in the import success message.
  - Evidence: `src/modules/bank/registration.ts:20` (`mobile: false`), AppShell.tsx:279, :304; `bank-iphone-390-fold.png` bar has 8 items without Bank.
- **C-bank-P1-2** Seven full sections in one 3633 px page, no back link, no in-page navigation.
  - Standard: D1 hierarchy, cognitive load; H3 control.
  - Gap: statements, gaps, cash count, loans (with two forms), rules and owner money all render open with the same card weight; a first-time owner sees two loan forms before any loan exists. Page has no `page-back`.
  - Fix: show Statements and Dates with no statement open; wrap Cash count, Loans, Rules and Owner money in `<details>` (summary 44 px) closed by default with a count ("Loans: none"); add the back link (C-shell-P1-7).
  - Evidence: `docHeight` 3633 (bank/iphone-390); bank/page.tsx:529-583; `bank-iphone-390.png`.
- **C-bank-P1-3** Rule switches use an unstyled native checkbox.
  - Standard: WCAG 2.5.8 target size (24 px), 44 px guideline; source-inferred (no rules in the data, so no shot).
  - Gap: `<input type=checkbox role=switch>` inside an inline `<label>` with no CSS (no rule targets `[role=switch]`); the checkbox keeps the browser default size and the "On/Off" text is the only enlarged area.
  - Fix: `.movement-side label { display: inline-flex; align-items: center; gap: 8px; min-height: 44px; } .movement-side input[role=switch] { width: 20px; height: 20px; accent-color: #0b7772; }`.
  - Evidence: bank/page.tsx:441-446; AppShell.tsx (no switch rule).
- **C-bank-P1-4** Form errors are not tied to the field.
  - Standard: WCAG 3.3.1 Error Identification, 3.3.3.
  - Gap: cash count, add loan, repayment and balances forms show one sentence at the bottom ("Fill in who lent the money, the amount in pounds, and the date.") with no `aria-invalid` or `aria-describedby` on the input (0 `aria-invalid` in the file); movements does it per field.
  - Fix: reuse the movements pattern: set `aria-invalid` and `aria-describedby="<field>-error"` on the offending input, and focus the first invalid field on submit.
  - Evidence: bank/page.tsx:236-238 (cash), :298-307 (add loan), :309-315 (repay); grep `aria-invalid` = 0.

**P2**
- **C-bank-P2-1** The owner-money range reloads on every change.
  - Standard: H5, performance.
  - Gap: `useEffect` refetches as soon as both dates are valid; iOS and Android date pickers fire change on each spin, causing one request per spin and flicker (source-inferred).
  - Fix: apply on picker close or add a "Show" button (44 px).
  - Evidence: bank/page.tsx:476.

- **C-bank-P2-2** Sections pop in above forms while accounts load (layout shift).
  - Standard: WCAG 3.2.2 / CLS stability, H1.
  - Gap: Loans, Rules and Owner money render immediately, while Statements, Dates with no statement and Cash count render only after `accounts` arrive (`ready`); the hero shows "Loading…". The Android capture of the empty business (`bank-empty-android-412.png`) was taken in this state: only hero, Loans, Rules and Owner sections are present, which is why its `docHeight` (2329) and interactive count (25) differ from iPhone (2661, 26). A user who starts typing in "Who lent the money" gets pushed down when the sections above appear.
  - Fix: render a skeleton of the Statements and Cash cards (`RouteLoading` style, 120 px each) until `ready`, or render the whole page only after accounts resolve.
  - Evidence: bank/page.tsx:538, 548, 556 (`ready &&` on the first three sections only), :563 (Loans always rendered); `bank-empty-android-412.png` vs `bank-empty-iphone-390.png`.

### Mobile-specific problems
- iOS: three `type=date` fields (cash count, loan, owner range) default to today and show the device locale format; iOS date wheel changes fire `onChange` repeatedly (see C-bank-P2-1). With the keyboard open the long forms scroll under the bar.
- Android: `inputMode=decimal` shows a numeric pad including "," on some keyboards; `typedPounds` strips commas, so "1,250.40" works; "1.250,40" would not (locale format not handled; source-inferred).
- 390 vs 412: the populated pages match (`docHeight` 3633 both); the empty-business captures differ only because the Android one was taken while accounts were still loading (C-bank-P2-2), not because of a responsive rule.
- iOS, keyboard and text scale: the three long forms (loan, repayment, cash count) sit near the bottom of a 3633 px page, so the fixed bar can float over the focused field with the keyboard open; Safari's text-size setting scales the rem-based labels and the `.movement-amount` (`white-space: nowrap`) can crowd the 276 px row (source-inferred).
- Android, dark mode and text scale: the pale tints (`#edf7f3` pills, white cards on `#f7f8f5`) invert under Samsung's forced dark mode and the teal primary `#0b7772` may become low contrast; at 200% font scale the disabled "Mark as checked" button and its reason text stack to 3 lines (source-inferred, needs a device check).

### Empty and error states
- Empty business (`bank-empty-*.png`): "You have no bank account yet. Add one in your settings…" with link, "You have no cash account yet.", then the Loans, Rules and Owner sections still render in full, leaving most of the 2661 px page as forms that cannot be used without accounts.
- Loading and per-section retry exist (LoadNotice) but are not visible in the shots.

---

## 4. upload (`upload/page.tsx`)

### Purpose for the owner
Take a photo of or choose an invoice or other paper, send it to be read, and open the review.

### Functions on the page (keep F1-F14)
- F1 Back link. F2 Eyebrow, h1, description. F3 "What is this paper?" select (invoice or receipt, loan agreement, asset purchase papers, business licence, payroll papers, accounts from a previous year, something else). F4 Hint for non-invoice types. F5 "Which year is it for?" input (numeric, 4 digits).
- F6 Dashed area with "Take photo" (hidden camera input, `capture=environment`, images) and "Choose files" (hidden multi-file input, PDF, JPG, PNG, HEIC, TIFF). F7 Limit text (10 MiB). F8 Sequential queue: per file thumbnail or extension badge, name, step `progress` (aria-hidden), status text (`role=status`, `aria-live=polite`): Waiting, Uploading, Reading invoice, Ready for review or "Filed".
- F9 Per file links: "Download {name}" and "Review invoices" (to the invoice if known). F10 Per file error messages for 19 error codes (size, format, duplicate, rate limit, OCR failure…). F11 Pre-hydration pick recovery (files chosen before React attached are queued). F12 Calls: POST /api/businesses/{id}/documents, POST /api/documents/{id}/process, GET documents (to find the invoice id).
- F13 Client checks: size above 10 MiB, year not 4 digits. F14 Object-URL previews revoked on unmount.

### What works
- Two clear primary paths for a phone: a full-width teal "Take photo" and a 44 px "Choose files" (AppShell.tsx:146, 164); `capture=environment` opens the camera on mobile.
- Each queue item announces its own status in plain words and uses a text badge when no thumbnail exists; error copy is specific (duplicate, too large, rate limit).
- Non-invoice papers get a separate year and a sentence saying they are filed, not read.
- Evidence: `upload-iphone-390.png`; `upload-iphone-390-fold.png` shows both buttons and the limit text in the first screen.

### Problems
**P1**
- **C-upload-P1-1** A failed file has no retry or remove.
  - Standard: H9, H3 user control.
  - Gap: a failed item shows red text only (upload/page.tsx:171), e.g. "Too many uploads right now. Wait a few minutes and add this file again." The owner has to find the file again; the list can neither drop a failed row nor retry it.
  - Fix: on failed items show a 44 px "Try again" (re-queue `run(item)`) and a "Remove" text button; for `RATE_LIMITED` show "Try again" disabled for 60 s with a counter.
  - Evidence: upload/page.tsx:119-123, :171.
- **C-upload-P1-2** Title and copy contradict the options, and use jargon.
  - Standard: H2 match with real world, D8 voice.
  - Gap: h1 "Upload an invoice document" while the select offers loan agreements, licences and payroll papers; eyebrow "Private document storage"; description "…waits for OCR processing"; breadcrumb "Document upload". An owner with no accounting background does not know "OCR".
  - Fix: h1 "Add a paper", description "Take a photo or choose a file. We read invoices and receipts for you; other papers are kept safe.", eyebrow "Upload".
  - Evidence: documents.json `title`, `description`, `eyebrow`; `upload-iphone-390.png`.

**P2**
- **C-upload-P2-1** "Take photo" is the primary button on desktop where it opens a file picker.
  - Standard: H4 honest affordance.
  - Gap: `capture` is ignored by desktop browsers; the primary action is mislabelled there.
  - Fix: at 1024 px and above swap the order (Choose files primary) or label it "Take photo or choose file".
  - Evidence: upload/page.tsx:156; `upload-desktop-1280.png`.
- **C-upload-P2-2** Left edge is 106 px off the other pages on desktop.
  - Standard: rubric D2 alignment across a section.
  - Gap: `.upload-shell { max-width: 760px }` is centred inside the 972 px content column, so breadcrumb and card start 106 px further right than on documents, invoices and contacts (content column 1240 - 240 - 28 = 972 px; (972 - 760) / 2 = 106 px).
  - Fix: `.upload-shell { margin-left: 0 }`.
  - Evidence: AppShell.tsx:138, 158; `upload-desktop-1280.png` vs `documents-desktop-1280.png`.
- **C-upload-P2-3** Result link says "Review invoices" but opens one invoice.
  - Standard: WCAG 2.4.4 link purpose.
  - Gap: `copy.reviewLink` is plural; when `invoiceId` is known the target is that invoice.
  - Fix: "Review this invoice"; fall back to "Review invoices" only when no id.
  - Evidence: upload/page.tsx:175; documents.json `reviewLink`.

### Mobile-specific problems
- iOS: hidden file inputs are opened by `.click()` from a tap, which Safari allows; HEIC photos are accepted (`accept` lists `.heic`, source-inferred; Safari may convert to JPEG when picking from Photos). Camera permission denial gives no in-page message.
- Android: `capture=environment` launches the camera app directly; if it is killed in the background (low memory) the page may reload and the queue is lost (queue is only in state). Back button leaves the page mid-upload and abandons the sequential queue silently.
- 390 vs 412: identical.
- iOS (source-inferred), keyboard and safe area: only the "Which year is it for?" input opens a keyboard (`inputMode=numeric`), so the bar overlap is minor; safe-area padding inert without `viewport-fit=cover`. Text scale: the 56 px thumbnails keep their size while file names wrap (`overflow-wrap: anywhere`), fine.
- Android, dark mode and text scale: the dashed drop area `#f5fbf8` with a `#8db6b0` border (2.12:1) loses its edge under forced dark mode; at 200% font scale "Take photo" and "Choose files" stay full width (`flex: 1 1 160px`), fine.

### Empty and error states
- Empty business and populated shots are identical (`upload-empty-*.png` equal in structure): the page has no data dependency. Empty queue shows nothing below the drop area; fine.
- Error states exist only in source (19 codes mapped; unknown codes fall back to the storage error, which can mislead).

---

## 5. documents (`documents/page.tsx` + `DocumentActions.tsx`)

### Purpose for the owner
See every uploaded invoice file and where its reading stands; open the review, read it again, fill it by hand, or download it.

### Functions on the page (keep F1-F12)
- F1 Back link. F2 Hero with eyebrow, h1, description, nav link "Upload an invoice". F3 Load error (`role=alert`). F4 Empty state with "No documents yet." and "Upload an invoice" button (`aria-live=polite`).
- F5 Document rows (article): file name, upload date and time (UTC), status text (Waiting to be read, Reading, Needs review, Approved, Could not be read). F6 "No reading attempts left. Fill it in by hand." F7 "Read again" (failed and retries left; POST process; router.refresh). F8 "Fill in by hand" (failed, no invoice; POST manual-invoice; redirects to the invoice). F9 "Open review" (when an invoice exists). F10 "Download" (aria-label with file name). F11 Row action error text. F12 Row action group `role=group` with aria-label.

### What works
- Rows use `<article>` with a group label per row; Download has an accessible name that includes the file name; actions wrap to full-width 44 px buttons at 650 px (`.document-actions>*{flex:1 1 100%}`).
- Failed documents offer two recovery paths (read again, fill by hand) and say when attempts run out.
- Empty state includes a button (`documents-empty-iphone-390.png`).
- Evidence: `documents-iphone-390.png`; page has no loading or fetch flicker (server-rendered).

### Problems
**P1**
- **C-documents-P1-1** Papers filed under "other" types are not listed anywhere.
  - Standard: H1 visibility, task completion (find what I filed).
  - Gap: the list filters to `documentType === undefined` ("Other documents are … listed on their own"); only the API route lists them (`GET /api/businesses/{id}/documents?kind=other`); no page or component calls that URL (grep of `kind=other` and `listOtherDocuments` finds only the route and the service). Upload tells the owner "Filed. It is kept with your records", but no page shows the loan agreement or licence they uploaded.
  - Fix: add a second section "Other papers" on this page (name, year, type, Download) fed by `listOtherDocuments`, below the invoice list.
  - Evidence: `src/modules/documents/document-list-service.ts:37`; `src/app/api/businesses/[businessId]/documents/route.ts:108-111`; `purchases.upload.stored`.

**P2**
- **C-documents-P2-1** Status is plain muted text inside the date line.
  - Standard: D1, scan-ability.
  - Gap: "Uploaded 7 Dec 2026, 09:17 · Needs review" in `invoice-row p` (`#49636b`, `.86rem`); a failed document looks like a pending one. `.status-badge` exists and is already used on invoices.
  - Fix: show status as a badge (Needs review neutral, Approved active, Could not be read inactive/red) on its own line above the date.
  - Evidence: documents/page.tsx:57-60; AppShell.tsx:128-131, 189.
- **C-documents-P2-2** Two identical "Upload an invoice" actions in the empty state.
  - Standard: H8 minimalism.
  - Gap: hero link and the card button, 420 px apart on mobile.
  - Fix: drop the hero nav link when `documents.length === 0`.
  - Evidence: documents/page.tsx:50, 53; `documents-empty-iphone-390.png`.
- **C-documents-P2-3** Times are shown in UTC.
  - Standard: H2 match with real world; Jersey is UTC+1 in summer.
  - Gap: `timeZone: "UTC"` in the date formatter; an upload at 00:30 summer time shows the previous day and an hour early.
  - Fix: use `timeZone: "Europe/Jersey"`.
  - Evidence: documents/page.tsx:41.
- **C-documents-P2-4** Action errors use `role="status"` and the hero link is 43 px.
  - Standard: WCAG 4.1.3 (errors should be alerts), 2.5.8.
  - Gap: the red message is a polite status; `smallTargetSamples` lists the hero link "Upload an invoice" at 150x43.
  - Fix: `role="alert"` on the message; `.invoice-settings a { min-height: 44px }`.
  - Evidence: DocumentActions.tsx:72; AppShell.tsx:180; `smallTouchTargets` 5.

### Mobile-specific problems
- iOS: Download opens the PDF in Safari's viewer in the same tab (plain `<a href>` without `target` or `download`), so Back returns to the list but the filter and scroll are rebuilt (source-inferred).
- Android: same; Chrome downloads or opens the PDF viewer depending on the response headers (not verified).
- The dark hero card takes the top third of the first screen on both widths; 390 and 412 identical.
- iOS (source-inferred), keyboard and safe area: no text inputs on the page, so the keyboard does not apply; the last row's action buttons end above the 96 px reserved padding (`hiddenBehindNav` overlap 0). Text scale: row buttons are full width at 650 px and grow with the font.
- Android, dark mode and text scale: the navy hero (`#17313b`) with white text is already dark and may be double-inverted by forced dark mode (device check); at 200% font scale the status text in the date line wraps onto a third line.

### Empty and error states
- Empty (`documents-empty-iphone-390.png`): sentence plus button; good. Load error: red `role=alert` text, no retry (this is a server page; a reload is required).
- Populated shot has two documents both "Needs review"; no failed document captured.

---

## 6. invoices (`invoices/page.tsx`)

### Purpose for the owner
See the supplier invoices waiting for review and open one to check, code and approve it.

### Functions on the page (keep F1-F11)
- F1 Back link. F2 Hero: eyebrow "Invoice review", h1 "Invoices", description. F3 Hero nav links: Categories, Currencies, Accounts template, Money accounts and year (all to settings).
- F4 Filter chips: All invoices, Needs review, Approved, Not paid, Failed (each a GET form with `locale` hidden field; `aria-pressed`). F5 Filter logic: needs review, approved, unpaid (approved, not voided, unpaid), failed (document failed).
- F6 Rows: supplier (or number or id), status text, neutral badge with payment state (Paid, Not paid, Paid privately, Voided) for approved invoices. F7 "Open review" button per row. F8 Empty state "No invoices match this filter." F9 Load error alert (business unavailable). F10 Locale and status preserved in links. F11 Group `role=group` labelled "Invoices".

### What works
- The review queue is one tap from every row ("Open review", 44 px); `aria-pressed` states and `role=group` give the filters a name.
- Status vocabulary is plain ("Needs review", "Not paid").
- `invoice-row` text wraps (`overflow-wrap: anywhere`), no overflow at 390 (`overflow` false).
- Evidence: `invoices-android-412-fold.png`, `invoices-desktop-1280.png`.

### Problems
**P1**
- **C-invoices-P1-1** Rows cannot be told apart.
  - Standard: D1, H6 recognition.
  - Gap: a row holds only supplier and status; both rows in the shots read "LedgerHarbour Demo Supplier / Needs review". The invoice already has number, date, total and currency.
  - Fix: add a second line "£120.00 · 1 Aug 2026 · INV-123" (total, date, number) and move "Needs review" to a badge on the right of that line.
  - Evidence: invoices/page.tsx:57 (`invoice.supplier ?? invoice.invoiceNumber ?? invoice.id`); `invoices-desktop-1280.png`; invoice fields in invoice-detail/page.tsx:18.
- **C-invoices-P1-2** Empty state is mis-worded and glued.
  - Standard: H9, copy D8.
  - Gap: the text reads "No invoices match this filter.All invoices" (a `<strong>` followed by a `<span>` with no space); with no invoices and no filter, "this filter" is wrong and nothing suggests the next step.
  - Fix: when `filter === "all"`: "No invoices yet. Take a photo of an invoice to get started." plus a 44 px "Upload an invoice" button; otherwise "Nothing is waiting under {filter}." and drop the trailing span.
  - Evidence: invoices/page.tsx:57; `invoices-empty-iphone-390.png`.
- **C-invoices-P1-3** Filters are five GET forms, not controls.
  - Standard: usability (H3 user control, back-button behaviour) and semantics: the chips are `aria-pressed` toggle buttons that actually navigate.
  - Gap: every chip is a submit button in its own `<form method=get>` carrying `aria-pressed`; each tap reloads the page, resets scroll, and adds a history entry (Back steps through filters). The page opens on "All invoices" although this is the review queue; no counts.
  - Fix: render chips as `<a>` links with `aria-current="true"` (so Back and sharing work), default to `needs_review` when any exist, and add counts ("Needs review (3)").
  - Evidence: invoices/page.tsx:56 (forms), :17-19 (filter default).
- **C-invoices-P1-4** Four setup links crowd the queue.
  - Standard: D1 hierarchy.
  - Gap: the hero places Categories, Currencies, Accounts template and Money accounts and year (each 43 px tall, `smallTargetSamples`) in three wrapped rows at 390, pushing the first row to the fold edge (about the same point as the bottom bar). They are one-time setup tasks.
  - Fix: remove them from the hero and put a single "Setup" link to Settings; keep the hero to title, description and the Needs-review count.
  - Evidence: invoices/page.tsx:53; `invoices-iphone-390-fold.png`, `invoices-android-412-fold.png`.

**P2**
- **C-invoices-P2-1** Chips and hero links are 42-43 px.
  - Standard: 44 px target; WCAG 2.5.8 passes.
  - Gap: `.filter-button { min-height: 42px }` and `.invoice-settings a` (padding 10px 12px) give 42 and 43 px; `smallTouchTargets` 13 (5 chips, 4 hero links, 2 language, sign-out, back link).
  - Fix: `min-height: 44px` on both.
  - Evidence: AppShell.tsx:180, 183.
- **C-invoices-P2-2** Paid and Not paid use the same grey badge.
  - Standard: H1, colour as a signal; D6.
  - Gap: `status-badge-neutral` for every payment state (`#49636b` on `#e8efed`, 5.49:1); "Not paid" is the actionable state.
  - Fix: Not paid uses `status-badge-inactive` (`#793e35` on `#f4dbd2`, 6.23:1); Paid uses `status-badge-active`.
  - Evidence: invoices/page.tsx:57 (`status-badge-neutral`); AppShell.tsx:128-131.
- **C-invoices-P2-3** Names disagree: nav "Invoices / review", eyebrow "Invoice review", h1 "Invoices", breadcrumb "LedgerHarbour / Invoices".
  - Standard: H4 consistency.
  - Fix: "Invoices" in nav, h1 and breadcrumb; drop the slash.
  - Evidence: AppShell.tsx:87; invoices.json `title`, `listTitle`.

### Mobile-specific problems
- iOS: filter chips reload the whole page, so the scroll position returns to the top and Safari's back-swipe goes filter by filter (source-inferred).
- Android: back button steps through filter history; 390 vs 412: at 412 row 1's supplier fits one line, at 390 it wraps to two.
- iOS (source-inferred), keyboard and safe area: no text inputs; safe-area padding inert. Text scale: the five chips wrap in rows of 42 px that grow with `font: inherit`, pushing the first row lower on the fold.
- Android, dark mode and text scale: the active chip (`#d7eee8` fill, `#075b57` text) and the neutral badges are pale tints that invert in forced dark mode; at 200% font scale the hero's four 43 px setup links take more than half of the first screen.

### Empty and error states
- Empty (`invoices-empty-*.png`): filter chips plus the glued sentence (C-invoices-P1-2); no CTA. Populated: two rows. Load error: red `role=alert` text, no retry (server page).

---

## 7. invoice-detail (`invoices/[invoiceId]/page.tsx`)

### Purpose for the owner
Check what was read from an invoice, correct it, choose how to code it, and approve it (with how it was paid), or void it.

### Functions on the page (keep F1-F41; shell S1-S11 also stay)
- F1 Back link. F2 Error banner (`role=alert`, assertive). F3 Success status (`role=status`). F4 h1 "Original document" card with file name. F5 "Download original document" link. F6 h2 "Extracted fields". F7 Voided banner.
- F8 Document type radios (Invoice, Credit note) with help. F9 Supplier. F10 Invoice number. F11 Invoice date. F12 Due date. F13 Subtotal. F14 Tax amount. F15 Total. F16 Currency. F17 Notes (textarea). F18 Low-confidence tag with percentage and highlighted field (below 80%).
- F19 Code select (grouped by six groups; suggested from the last invoice from this supplier, with hint). F20 GST treatment select. F21 "Split between codes". F22 Split lines (up to 20), each with Code, GST treatment, Amount. F23 Remove line. F24 Add line. F25 "Left to assign" live hint. F26 No-codes notice with link to settings workbook.
- F27 "Save correction" (PATCH review; coding validated: complete, sums to total, no duplicate codes). F28 "Approve invoice" (opens the payment step). F29 Payment fieldset: From a business account (Account select, Date paid, Amount taken, foreign-currency hint), Not paid yet, With my own money. F30 Payment step "Approve" or "Save payment" and "Cancel". F31 No-account hint with link to settings accounts. F32 Blocking reasons list (`role=status`) for GST and coding.
- F33 After approval: payment title and summary. F34 "Mark as paid" or "Change payment". F35 "Void invoice" (`window.confirm`; POST void).
- F36 Error mapping to coding, payment, GST or generic message. F37 Approved and voided states disable every control (`fieldset disabled`, `disabled`). F38 Calls: GET review, headings, money-accounts, financial-years, lines; PATCH review, payment; POST void. F39 Superseded-load guard (`active` flag). F40 Stored coding keeps a deactivated heading visible. F41 `aria-live` on the left-to-assign hint.

### What works
- Low-confidence values are marked by both text ("Low confidence (75%)", `#8d4d2d` on `#fff7ed`, 6.12:1) and a coloured field; not colour alone.
- The payment step is a proper fieldset with legend and radios of 44 px (`.review-choice > label { min-height: 44px }`); the foreign-currency hint explains the amount.
- Coding errors are specific ("The amounts must add up to the invoice total"); "Left to assign" is a live region; blockers are listed before approval.
- Evidence: `invoice-detail-iphone-390.png`, `invoice-detail-desktop-1280.png`.

### Problems
**P1**
- **C-detail-P1-1** The "Original document" card shows no document.
  - Standard: H6 recognition; the point of review is comparing fields to the original.
  - Gap: the card holds the file name and a download button; on desktop it stretches to the full height of the form (`.review-preview min-height: 500px` plus grid stretch) as an empty navy slab; the owner must download and switch apps to compare numbers.
  - Fix: embed the file in the card (`<img>` for images, `<iframe>`/`<object>` for PDF, from `documentDownloadUrl`) with `height: min(80vh, 900px)`; on mobile put it in a `<details open>` above the fields.
  - Evidence: invoice-detail/page.tsx:341; AppShell.tsx:193; `invoice-detail-desktop-1280.png`.
- **C-detail-P1-2** While loading, the page prints an error message; a failed load has no retry.
  - Standard: H1, H9.
  - Gap: the filename line is `payload?.document.originalFileName ?? copy.reviewError`, so before the response arrives the owner and screen readers see "We could not load or save this invoice review." as if it failed. After a real failure the empty "Extracted fields" card remains with no "Try again".
  - Fix: separate states: a `RouteLoading` skeleton while `payload === null && !loadErrorCode`, and an error card with a "Try again" button that re-runs the fetches.
  - Evidence: invoice-detail/page.tsx:341; no loading flag in state.
- **C-detail-P1-3** Approve does not send unsaved edits.
  - Standard: H5 error prevention, data integrity.
  - Gap: the approval request body is `{ action: "approve", payment }` (page.tsx:227) and excludes `values` and `coding`; Save correction is a separate button. An owner who fixes a total and presses Approve approves the stored (old) values silently. Approve is not disabled when the form is dirty. Server behaviour not verified.
  - Fix: track a `dirty` flag; if dirty, run `save()` first and approve only when it succeeds, or disable Approve with the hint "Save your changes first".
  - Evidence: invoice-detail/page.tsx:224-229, :400.
- **C-detail-P1-4** Messages appear at the top, buttons at the bottom.
  - Standard: H1, WCAG 4.1.3 and 3.3.1 for sighted users.
  - Gap: the error banner and the "Correction saved" status render above the grid (page.tsx:339-340) while Save and Approve are at the end of a 2024 px page (`docHeight`); after tapping Save on a phone nothing visible changes in the viewport. Field-level errors show only for coding and payment.
  - Fix: render the status and error `<p>` directly above the action buttons (inside `.review-actions`) and call `scrollIntoView({ block: "nearest" })` on error.
  - Evidence: invoice-detail/page.tsx:339-340 (messages), :400 (buttons); `invoice-detail-iphone-390.png`.
- **C-detail-P1-5** The payment panel opens above the pressed button and focus is dropped.
  - Standard: WCAG 2.4.3, 3.2.2.
  - Gap: `paymentStep === "approve"` inserts the question inside `.review-fields`, before the action buttons; Approve then becomes `disabled`, so keyboard focus is lost; `id="payment-step"` exists but nothing focuses it (0 `.focus()` in the file). On a phone the panel appears off-screen above.
  - Fix: after `openPayment` focus the fieldset legend (`tabIndex={-1}`) and `scrollIntoView`.
  - Evidence: invoice-detail/page.tsx:272 (`id="payment-step"`), :400 (Approve disabled when `paymentStep !== null`).
- **C-detail-P1-6** The page does not say what invoice or which state.
  - Standard: D1 hierarchy; H1 visibility.
  - Gap: the h1 is "Original document" and the h2 "Extracted fields", both `.page-title` (`clamp(1.85rem, 4vw, 3.1rem)`), same size; the review state (Needs review, Approved, Voided) is only visible as disabled buttons; supplier and total are not in any heading.
  - Fix: h1 "Review: {supplier} · £{total}" plus a state badge; make "Original document" and "Extracted fields" `h2` at 1.15rem.
  - Evidence: invoice-detail/page.tsx:341-342; AppShell.tsx:142; `invoice-detail-desktop-1280.png`.
- **C-detail-P1-7** Amount and date fields are plain text inputs.
  - Standard: form usability (right keyboard and control per field, H7); iOS keyboard, source-inferred.
  - Gap: the nine fields come from one `<input>` template with no `inputMode` or `type` (the payment amount and split amounts do set `inputMode="decimal"`). Subtotal, Tax amount and Total open the full QWERTY keyboard on iOS; Invoice date and Due date show "2026-08-01" with no format hint.
  - Fix: `inputMode="decimal"` on subtotal, taxAmount, total; `type="date"` on invoiceDate and dueDate (stored as ISO).
  - Evidence: invoice-detail/page.tsx:349 (the `fields.map` input); `invoice-detail-iphone-390.png`.

**P2**
- **C-detail-P2-1** Approve looks like a warning and Void looks like a normal action.
  - Standard: H4, C-shell-P1-6.
  - Gap: Approve is peach `.secondary-button`; "Void invoice" is a `.tertiary-button` next to "Change payment", though the confirm text says "This cannot be undone".
  - Fix: Approve as primary; Void as its own danger button (`#793e35` text, `#bb584b` border) separated by 16 px.
  - Evidence: invoice-detail/page.tsx:400 (Approve), :388 (Void); AppShell.tsx:149-151.
- **C-detail-P2-2** Radios are browser blue.
  - Standard: D6 consistency.
  - Gap: `.review-choice input[type=radio]` sets size but no `accent-color`; `.money-kind input` uses teal `#0b7772`; the shots show blue radios.
  - Fix: add `accent-color: #0b7772`.
  - Evidence: AppShell.tsx:207 vs 246; `invoice-detail-desktop-1280.png`.
- **C-detail-P2-3** Split-coding line has four children in a three-column grid.
  - Standard: D2.
  - Gap: `.coding-line { grid-template-columns: minmax(0,1fr) minmax(0,9rem) auto }` but each line renders Code, GST treatment, Amount and Remove, so Remove wraps below Code on desktop (source-inferred; split state not captured).
  - Fix: `grid-template-columns: minmax(0,1fr) minmax(0,1fr) minmax(0,8rem) auto` above 650 px.
  - Evidence: AppShell.tsx:202; invoice-detail/page.tsx:364-373.
- **C-detail-P2-4** The approval error is generic.
  - Standard: WCAG 3.3.3.
  - Gap: `INVOICE_INVALID_FOR_APPROVAL` shows "Complete required fields and correct low-confidence values before approval." at the top without naming the field.
  - Fix: return and show the offending field names next to each input.
  - Evidence: invoice-detail/page.tsx:28; invoices.json `approvalRequired`.

### Mobile-specific problems
- iOS: three money fields and two date fields give the wrong keyboard (C-detail-P1-7). Native confirm for void is acceptable. The page is 2024 px tall with Save/Approve at the end; no sticky action bar, and the fixed nav is under the keyboard when a field near the bottom is focused (source-inferred).
- Android: Back after editing discards unsaved fields with no warning; the destructive "Void invoice" sits one tap from "Change payment".
- 390 vs 412: `docHeight` 2024 vs 2005; layout identical.
- iOS (source-inferred), safe area and text scale: safe-area padding inert without `viewport-fit=cover`; the nine fields and `textarea` scale with Safari's text size, and the low-confidence tag (`.78rem`) stays smaller than the label.

### Empty and error states
- Only the "needs review" populated state is captured. No empty state applies. Approved, voided, load-failed and payment-error states exist only in source (see C-detail-P1-2).

---

## 8. contacts (`contacts/page.tsx` + `ContactMerge.tsx`)

### Purpose for the owner
See the suppliers remembered from approved invoices, with GST number and usual GST treatment, and merge duplicates.

### Functions on the page (keep F1-F8)
- F1 Back link. F2 Hero: eyebrow "Who you buy from", h1 "Suppliers", description. F3 Load error alert. F4 Empty state "No suppliers yet. They appear here once you approve an invoice." F5 Supplier rows: name, GST number or "No GST number yet", usual GST treatment or "No usual GST treatment yet" (customers are filtered out).
- F6 Merge card (only with 2+ suppliers): "Same supplier, two names?", two selects (merge this, into this), "Merge suppliers" (POST contacts/merge), `role=alert` and `role=status` messages, router.refresh. F7 Merge validation (two different suppliers). F8 Merge error mapping (not found, access, network).

### What works
- Supplier rows are compact and read cleanly at 390 (`contacts-iphone-390.png`); GST values are labelled.
- Merge selects have labels and a plain-language intro ("Same supplier, two names?").
- Evidence: `smallTouchTargets` 4 (all shell), `overflow` false.

### Problems
**P1**
- **C-contacts-P1-1** The page is not reachable on mobile.
  - Standard: task reachability.
  - Gap: nav item `contactsNavItem` is `mobile: false`; the bottom bar hides it (`.shell-nav-desktop-only`); no link elsewhere. On desktop it sits beyond the clipped sidebar (C-shell-P2-1).
  - Fix: put Suppliers in the More sheet and add a link from the invoice-detail Supplier field ("See supplier").
  - Evidence: `src/modules/purchases/registration.ts:13`; AppShell.tsx:279, 304; `contacts-iphone-390-fold.png` bar has no Contacts.
- **C-contacts-P1-2** Merge runs on one click, with no confirmation, and the copy does not say it cannot be undone.
  - Standard: H5 error prevention (irreversible action), H3.
  - Gap: `merge()` posts immediately; help text says "the duplicate disappears from this list"; invoices are moved. Delete and void elsewhere in the app use `window.confirm`. The merge card is not in any shot (needs 2+ suppliers).
  - Fix: before the POST call `window.confirm("Merge {from} into {into}? Their invoices move to {into} and this cannot be undone.")` and name both suppliers in the success message.
  - Evidence: contacts/ContactMerge.tsx:25-37; contacts.json `mergeHelp`.

**P2**
- **C-contacts-P2-1** The merge card's heading is page-title size.
  - Standard: D1 hierarchy.
  - Gap: `<h2 className="page-title">` gives it `clamp(1.85rem, 4vw, 3.1rem)`, as large as the h1; same for its description class.
  - Fix: use a 1.15rem heading class.
  - Evidence: ContactMerge.tsx:54; AppShell.tsx:142.
- **C-contacts-P2-2** Placeholders and the empty state offer no action.
  - Standard: H9, D8.
  - Gap: "No GST number yet" and "No usual GST treatment yet" give no way to add one; the empty state says to approve an invoice but links nowhere.
  - Fix: empty state gets a 44 px "Upload an invoice" button; placeholder rows link to the latest invoice from that supplier.
  - Evidence: `contacts-empty-iphone-390.png`, `contacts-desktop-1280.png`; contacts/page.tsx:46-47.
- **C-contacts-P2-3** Three names for the same page: nav "Contacts", h1 "Suppliers", breadcrumb "Suppliers".
  - Standard: H4.
  - Fix: nav label "Suppliers".
  - Evidence: purchases.json `contacts.nav` vs `title`.

### Mobile-specific problems
- iOS: the two merge `<select>` elements use the native wheel picker listing all suppliers; for long lists there is no search (source-inferred).
- Android: same native list picker; the page is 845-915 px tall (`docHeight`), so the "Authorized businesses" card and the fixed bar fill the screen under the single row.
- 390 vs 412: identical.
- iOS (source-inferred), keyboard, safe area, text scale: the two merge selects use the wheel picker; no text inputs; safe-area padding inert; supplier names wrap (`overflow-wrap: anywhere`) as the text scales.
- Android, dark mode and text scale: the navy hero and white rows are the only surfaces; forced dark mode is unlikely to break contrast on rows (`#49636b` on `#fff`, 6.4:1) but the navy hero needs a device check; at 200% font scale the hero description takes the whole first screen.

### Empty and error states
- Empty (`contacts-empty-iphone-390.png`): text only, no action (C-contacts-P2-2). Populated: one supplier with two grey placeholders. Error: red `role=alert` text, no retry.

---

## Cross-page observations from this group

- **Navigation and reachability (all 8 pages)**: the mobile bar carries 8 items with 9.6 px labels that split mid-word, while Bank and Contacts are not in it and the business switcher is at the very bottom of every page (C-shell-P1-1, C-shell-P1-2, C-bank-P1-1, C-contacts-P1-1). Breadcrumbs are inconsistent in label and target on 7 pages (C-shell-P1-7).
- **Page templates and hierarchy (movements, import, bank vs documents, invoices, contacts, invoice-detail)**: two header patterns (light card vs dark navy hero) and `.page-title` reused for secondary headings (invoice-detail h2, contacts merge h2), while the real section headings on money pages are only 1.15 rem (C-shell-P2-3, C-detail-P1-6, C-contacts-P2-1). The hero in the three list pages takes the first screen on 390 wide.
- **Forms (movements, import, bank, invoice-detail, upload)**: no focus management anywhere (`.focus()` count 0 in all group C files), errors shown away from the action (invoice-detail) or not tied to fields (bank), inputs with 2.07:1 borders (C-shell-P1-5), plain text inputs for numbers and dates (C-detail-P1-7), and no load or retry states on client-fetched pages other than bank (C-movements-P1-2, C-import-P1-2, C-detail-P1-2).
- **Lists on mobile (movements, import, bank, documents, invoices)**: rows stack full-width buttons and are indented by the browser's `ul` padding, giving 6516 px for 21 rows on the iPhone; invoice rows omit the fields that tell them apart (C-movements-P2-1, C-shell-P2-4, C-invoices-P1-1).
- **Semantics (all pages)**: the shared peach button means both delete and approve (C-shell-P1-6); nested `<main>`, `lang="es"` and the bottom bar covering focused controls are shell-wide (C-shell-P1-3, -4, -8). Vocabulary drifts: Code vs category, Contacts vs Suppliers, Invoices vs Invoice review, OCR in copy (C-movements-P1-3, C-contacts-P2-3, C-upload-P1-2).
- **Touch size**: language links 54x29 and 58x29, Sign out 67x35, breadcrumb 21 px tall, filter chips 42 px and hero links 43 px (measurement `smallTargetSamples`, AppShell.tsx:117, 133, 180, 183); all pass WCAG 2.5.8 (24 px) but miss the 44 px rule.

## Finding counts

- P0: 1 (C-bank-P0-1).
- P1: 33 (shell 8, movements 3, import 2, bank 4, upload 2, documents 1, invoices 4, invoice-detail 7, contacts 2).
- P2: 30 (shell 4, movements 5, import 2, bank 2, upload 3, documents 4, invoices 3, invoice-detail 4, contacts 3).
