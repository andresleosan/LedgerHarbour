# Design critique, group E: year and reports

Date: 2026-12-07. Pages: year, year-end, reports, filings, ledger (5 pages).
Method: `critica-de-diseno` rubric (Standard / Gap / Fix with a current and a target value), impeccable critique/audit/adapt/harden lenses, WCAG 2.2.

## Limits of this review (read first)

- axe-core was not run (package not installed). WCAG checks below come from reading source, CSS values and screenshots. Contrast ratios were computed from the hex values in the CSS with the WCAG formula.
- WebKit/Safari did not run. Every iOS claim is labelled "source-inferred".
- Measurement fields (`smallTouchTargets`, `inputsUnder16px`, `overflowOffenders`, `docHeight`, `minTextPx`) come from `/tmp/claude-0/-root/f7f006ee-425f-4f5e-abba-6bd869c593e3/scratchpad/slices/E-year-reports.json`. The `overflow` field is `false` on every page and viewport, so no page-level horizontal overflow is reported. `overflowOffenders` (filings 408 px, ledger 517 px) means a table is wider than its scroll wrapper, so its last columns are clipped inside the wrapper.
- `filings-empty-android-412.png` was captured while the page still said "Loading..." (docHeight 915 against 3393 on iPhone). It is inconclusive, not an Android difference. The iPhone empty shot is used for the empty state.
- Source line numbers: `AppShell.tsx` selectors are cited by line in that file (nav media query at 279, `.year-actions a` at 280, `.page-input` at 144, `.tertiary-button` at 151, `.shell-aside` at 119, `.page-back` at 139, `.page-card` at 140). CSS module lines are counted inside their own file.
- Screens at 390 and 412 in the full-page captures show the fixed bottom nav floating mid-page. That is a capture artefact of `position: fixed`; the fold shots show it at the real bottom.
- Where measurement (`overflowOffenders` empty on Android for filings) and screenshot (Prepare button clipped at 412) disagree, the screenshot shows the user-visible truth: the table scrolls inside its wrapper and the Action column is partly cut on both phones.

## Shell facts used by all five pages

- Bottom nav on phones (`AppShell.tsx:279`) is fixed, 67 px high (`bottomNav.height`), 8 items, labels at `.6rem` = 9.6 px (`minTextPx` 9.6, `textUnder12px` 13-14 on phones).
- Items registered with `mobile: false` get `display: none` on phones (`.shell-nav .shell-nav-desktop-only`, line 279). Reports, ledger (Books), year-end, filings, monthly and activity are all `mobile: false` (`registry` registrations: `reports/registration.ts:4`, `ledger/registration.ts:9`, `yearend/registration.ts:17`, `filings/registration.ts:45`). Only Inbox and Calendar are `mobile: true`.
- Every page except year-end renders its own `<main>` inside the shell's `<main className="shell-main">` (`year/page.tsx:225`, `reports/page.tsx:110`, `filings/page.tsx:407`, `ledger/page.tsx:245`; shell at `AppShell.tsx:317`). Duplicate main landmark (WCAG 1.3.1 / ARIA landmark rules).
- `src/app/layout.tsx` hard-codes `<html lang="es">` and one Spanish `<title>`/description for every page, while these screens render English (locale `en` from `(app)/layout.tsx`). WCAG 3.1.1 and 2.4.2.

---

# Page: year (`year/page.tsx`)

## 1. Purpose for the owner
Show what the accountant's workbook holds for a financial year, whether it can be downloaded yet, and the totals by account and by heading, with the file download.

## 2. Functions on the page (inventory)
- F1. Breadcrumb link "LedgerHarbour / Your year" to `/invoices` (line 227). The label says Year but the target is invoices.
- F2. Eyebrow, h1 "Your year", description.
- F3. State messages: forbidden (`page-empty`), load error (`role="alert"`), no financial year with link "Money accounts and year" to `/settings/accounts` (lines 232-234).
- F4. Financial-year select `#year-picker`: years sorted open first then newest; option text differs for closed years; disabled while loading; change reloads the whole page data (line 238).
- F5. Workbook card. If blocked: h3, hint, list of blocker sentences, each with a fix link: uncoded movements to `/movements/import`, unusable heading to `/movements`, account sheet missing or shared to `/settings/accounts`, no/unreadable/not-writable template to `/settings/workbook`; capacity exceeded and year-not-found have no link; unknown blocker fallback text.
- F6. If ready: sentence with row count (singular/plural), "Download workbook" (`a.primary-button`, `download`), "Download annex" (`a.tertiary-button`), list of sheets with rows written / capacity.
- F7. "Tell your accountant" card (only when a template was read): defect sentences (broken references, truncated column, stale closing balance, unconsolidated sheets, unusable heading totals, blank heading), plus unconsolidated-transfer count and "opening balances need a trial-balance entry".
- F8. Accounts card: one article per money account with opening, money in, money out, closing (`dl`).
- F9. Totals by code: one article per heading group (income, cost of sales, expenses, assets, liabilities, equity) with rows and a subtotal; empty text `totalsEmpty`.
- F10. Count list: "Waiting for a code: N movements" (link to `/movements/import`, plain text at 0); "Invoices not paid yet: N" (link to `/invoices&status=unpaid`, always a link, line 215); "Paid with your own money: N" (text). Hidden if the annex call fails.
- F11. Status line "Figures loaded at HH:MM" (`role="status"`, `aria-live="polite"`) and "Refresh" button, both at the very bottom (line 258-260).
- F12. Data calls: `financial-years`, then in parallel `summary`, `export/report`, `money-accounts?yearId`, `headings`, `movements?yearId`, then `annex?format=json` (optional). Any 403 sets one forbidden flag; any other failure sets one generic load error.

## 3. What works
- Blockers come with a sentence plus a direct fix link (F5), e.g. "6 movements have no code yet. Give them a code" (`year-iphone-390-fold.png`). This is the best "what is wrong and where do I fix it" pattern in the group.
- No horizontal overflow, no console errors, no failed requests on all six captures (`overflow` false, `consoleErrors` [], `failedRequests` []).
- The year picker has a real `<label for>`; the status line is a polite live region; `.movement-balance` uses `dl` pairs that wrap (`AppShell.tsx:253`), so the amounts stay readable at 390 (`year-iphone-390.png`).
- Figures use `tabular-nums` and `nowrap`, so £ columns align.

## 4. Problems

### P0
None on this page. The in-page dead end (no way forward to year-end or reports) is covered by E-year-end-P0-1.

### P1
- **E-year-P1-1**
  - Standard: after an input changes, the result must appear where the input is (WCAG 3.2.2 predictable, 4.1.3 status messages); show a busy state next to the control.
  - Gap: changing the year (F4) keeps the previous year's figures on screen. The only "Loading..." text is the status line at the bottom of the page (`year/page.tsx:258`, 2650 px tall on iPhone, `docHeight` 2650). `load()` never clears `data` (line ~80-90).
  - Fix: on year change set `data` to null (or dim the cards with `aria-busy="true"` and a "Loading year..." line directly under the select) and keep the bottom status line only for refresh.
  - Evidence: `year-iphone-390.png` (status line at the end of the page), source above.
- **E-year-P1-2**
  - Standard: plain words for owners with no accounting background (impeccable clarify; the product intro says "plain words").
  - Gap: "code", "workbook", "template", "heading", "trial balance", "consolidated" are used without explanation. Examples on screen: "6 movements have no code yet", "The template has a heading with no name", "enter the opening balances in the trial balance; the workbook only shows them on each account sheet" (`year-iphone-390.png`).
  - Fix: rewrite the three advice sentences and the blocker sentences with the same words used on the Movements page ("category" or "label") and name the person who acts ("your accountant"). Keep the technical words only inside the accountant card.
  - Evidence: `year-desktop-1280.png`, F5, F7.
- **E-year-P1-3**
  - Standard: a page that says "the year" must lead to the next step (closing the year) (D1 hierarchy and objective).
  - Gap: no link from this page to Year end (approval) or Reports or Filings. Bottom nav item "Year" is the only year-related item on a phone.
  - Fix: add one `money-link` (min-height 44 px) under the year picker: "Close this year" to `/year-end`, and "See reports" to `/reports`. See E-year-end-P0-1.
  - Evidence: no such `Link` in `year/page.tsx` (lines 225-262); `year-iphone-390-fold.png`.

### P2
- **E-year-P2-1**
  - Standard: consistent counts list.
  - Gap: "Waiting for a code" turns to plain text at 0 but "Invoices not paid yet: 0" stays an underlined link to an empty list (line 215 vs ~211).
  - Fix: render a link only when the count is above 0.
  - Evidence: `year-iphone-390.png` (bottom list: "Invoices not paid yet: 0" underlined).
- **E-year-P2-2**
  - Standard: empty state shows only what applies.
  - Gap: with no financial year the page still shows "Figures loaded at 10:22 AM." and a full-width Refresh button; the link text "Money accounts and year" does not match the settings tab "Accounts and year" (`AppShell.tsx:22-29`).
  - Fix: hide F11 when `years` is empty; rename the link to "Accounts and year".
  - Evidence: `year-empty-iphone-390.png`.
- **E-year-P2-3**
  - Standard: heading hierarchy visible at a glance (D1).
  - Gap: card h2 is `1.15rem` (`.money-shell h2`, `AppShell.tsx:235`) against 1rem body, and sections are cards inside cards (account articles inside `page-card`). Result: five cards of equal weight, no focal point (`year-desktop-1280.png`).
  - Fix: h2 `1.3rem` with weight 800 inside `.money-shell`, and put the workbook card first with the primary button at the top (already so), then collapse the accountant card into a `details` element.
  - Evidence: `AppShell.tsx:235`, screenshot.
- **E-year-P2-4**
  - Standard: say when data is missing (harden lens).
  - Gap: if the annex call fails, the two invoice lines silently disappear (`annex ? ... : null`, line ~79); any other failed call shows one generic "could not be loaded" (line 233) and keeps stale cards.
  - Fix: show "Invoice counts are not available right now" in place of the missing lines; clear `data` on `loadError`.
  - Evidence: source lines 76-93.
- **E-year-P2-5**
  - Standard: owner needs a result for "Your year".
  - Gap: totals show income, cost of sales and expenses as three subtotals but no profit line; the profit figure lives only on `/reports` and `/year-end`, neither reachable from here (`year-desktop-1280.png`).
  - Fix: add one line "Profit so far" (income minus costs) above the three cards, with an "explain" link like year-end uses.
  - Evidence: screenshot, source F9.

## 5. Mobile-specific problems
- iOS (Safari and Chrome on iOS):
  - source-inferred: `.app-shell { min-height: 100vh }` (not `dvh`); the page is short enough that this only matters on the empty state, where the page ends above the nav (`year-empty-iphone-390.png`).
  - source-inferred: the bottom nav uses `env(safe-area-inset-bottom)` (`AppShell.tsx:279`) but no `viewport-fit=cover` was found in `src/app`, so the inset is 0 in Safari with toolbars; harmless today.
  - Select (`.page-input`, 16 px inherited, `inputsUnder16px` 0): no zoom on focus. Good.
  - Touch targets (measured, `smallTouchTargets` 4): English 54x29, Español 58x29, Sign out 67x35, breadcrumb 185x21.
- Android (Chrome and Samsung Internet):
  - At 412 the nav labels fit except "Movement s" (mid-word break, `year-android-412-fold.png`); at 390 both "Document s" and "Movement s" break (`year-iphone-390-fold.png`). Cause: `overflow-wrap: anywhere` at 9.6 px inside 1/8 of the width (`AppShell.tsx:279`).
  - Text scaling (system font 130-200%): rem sizes grow but the nav cell width does not, so every nav label would break mid-word. source-inferred.
  - Samsung Internet forced dark mode: `:root { color-scheme: light }` is set (`AppShell.tsx:103`) but all colours are hard-coded hex (`#fff` cards, `#fde8c8` badges); the logo is a PNG. Forced dark may invert pale fills unevenly. source-inferred, cannot verify here.
  - Back button: the selected year is not in the URL, so Back from `/movements/import` returns to the first year. Low impact (single year in data).
  - Keyboard covering fixed elements: not relevant on this page (one select).
- 390 vs 412: same content; only the nav label wrapping and card width differ.

## 6. Empty and error states
- Empty (`year-empty-iphone-390.png`, `year-empty-desktop-1280.png`): clear message plus link; see E-year-P2-2 for the leftover Refresh row.
- Error: one generic `role="alert"` message; forbidden text has no way out (no link back). Missing: per-card failure, a retry button inside the error (Refresh is at the page end).

---

# Page: year-end (`year-end/page.tsx`)

## 1. Purpose for the owner
Answer the closing questions for a financial year (checklist, unpaid bills and invoices, stock, assets, prepayments, tax bridge, opening position), then approve and lock the year.

## 2. Functions on the page (inventory)
- F1. h1 "Year end" and intro text; no breadcrumb, no card, no eyebrow (own CSS module `year-end.module.css`).
- F2. Financial-year select (all years, newest first); change triggers a full reload (line 116).
- F3. Approval status line: approved and locked with the first 12 characters of the hash; reopened ("earlier approval no longer stands"); not approved yet.
- F4. "Before you approve" checklist: name, badge Open/Done/Not needed, detail text; a note textarea per open check when not approved. Notes are sent with Approve.
- F5. "Unpaid on the last day": two tables (money you owe suppliers, money customers owe you) with contact, reference, date, amount; "none" text; total with explain link; mismatch warning when list and books differ; button "These lists are right" (`confirm_unpaid`).
- F6. Stock: summary line (opening, bought, closing, cost of goods sold) with two explain links; stock-at-cost input; "Save the count" (`stock`).
- F7. Assets: register table or "none" text; explain link; add-asset form (what it is, bought on, cost, depreciation %, private use %, "A car" checkbox) with "Add the asset" (`create_asset`); "An asset was sold" (choose asset, date, price) with "Record the sale" (`dispose_asset`); buttons "Work out depreciation" (`depreciation`), "Work out allowances" (`allowances`), "I have reviewed the assets" (`confirm_assets`).
- F8. Prepayments: proposals each with Confirm (`confirm_apportionment`); suggestions each with from-date, months, Save (`coverage`); "Nothing proposed" text.
- F9. Tax bridge table: profit, add-backs (each with an external official-guidance link and explain link), capital allowances, losses, taxable profit; entertaining questions with Yes/No buttons (`entertaining`) and an "unanswered" hint.
- F10. Opening position: bank balance input per money account, stock at cost, one unpaid supplier invoice (reference, date, amount), "Save the opening position" (`opening_position`), saved message with the capital figure.
- F11. Approve section: warning if checks are open; "Approve and lock the year" (`approve` with notes). After approval: "Reopen the year" with a required reason and button (`reopen`).
- F12. Error line `role="alert"` at the top (line 113). Page-level states are bare `<p>`: loading, forbidden, load failed with Reload button, no financial year.
- F13. Explain links "How was this worked out?" (`ExplainLink`, 10 uses: unpaid x2, stock x2, asset, profit, add-back, allowances, losses, taxable).
- F14. API: GET `financial-years`, GET `year-end/{id}`, GET `money-accounts`, POST `year-end/{id}` with 13 actions.

## 3. What works
- The intro states the contract in plain words: "Each step is a question in plain words, with the reason we ask it... the app does not give tax advice" (`year-end-iphone-390-fold.png`). Each section has a `.why` sentence.
- Status badge pairs colour with a text label (Open/Done/Not needed), so state is not colour-only (1.4.1). Badge text navy on `#fde8c8` is 11.4:1.
- Open item detail sentences are specific and numeric ("£6198.17 still has no category. Give each of those payments a category.", `year-end-desktop-1280.png`).
- Mismatch warning on the unpaid lists names both numbers ("£2,556.00 ... £0.00") and the likely cause.
- Reopen is available with a mandatory reason, and the consequence is stated in the copy.
- Focus ring: `.app-shell button/input/textarea/select:focus-visible` gives a 3 px `#8b452f` outline (`AppShell.tsx:130`, `:259`); it applies to this page too.

## 4. Problems

### P0
- **E-year-end-P0-1** (applies to year-end, reports, filings, ledger)
  - Standard: every function must be reachable on a phone (task completion; WCAG 2.4.5 multiple ways).
  - Gap: on phones the bottom nav hides every item registered `mobile: false`. Year-end, Reports, Filings and Books (ledger) have no entry point on a phone: not in the nav, not linked from `/year`, not from the dashboard (`DashboardSections.tsx` links only Inbox and Monthly check). The only in-app routes are indirect (filings via an inbox task link `filings/registration.ts:23`, ledger via the back link of `/settings/chart` `settings/chart/page.tsx:154`). An owner on a phone cannot reach the approval, the reports, the returns or the books without typing a URL.
  - Fix: add one "More" item (or a 5-item mobile cap with a sheet) to the bottom nav that lists the `mobile: false` items, and add links from `/year` (see E-year-P1-3). Do not remove the desktop sidebar entries.
  - Evidence: `year-iphone-390-fold.png` and `year-android-412-fold.png` (8 items: Upload, Invoices/review, Documents, Movements, Year, Settings, Inbox, Calendar); `AppShell.tsx:279`; `registry/shell-nav.ts:41-47`; `bottomNav.items` 21 in the data includes hidden items.

### P1
- **E-year-end-P1-1**
  - Standard: labels in the user's language (impeccable clarify; WCAG 3.1.5 reading level).
  - Gap: only 3 of 13 check keys have names (`yearend.json` `checks.names`: `stock_entered`, `assets_reviewed`, `unpaid_lists_confirmed`). The other ten show the developer key as the title: `suspense_nil`, `ledger_in_step`, `unpaid_suppliers_confirmed`, `bank_reconciled`, `bank_covered`, `tray_empty`, `loans_split`, `unpaid_customers_confirmed`, `gst_periods_filed`, `payroll_tied`. This is the first block of the page.
  - Fix: add the missing keys to `checks.names` in both `en` and `es` `yearend.json` (e.g. "Uncoded payments" for `suspense_nil`); keep the `?? key` fallback only for dev.
  - Evidence: `year-end-desktop-1280.png`, `year-end-iphone-390-fold.png`; `year-end/page.tsx:103`.
- **E-year-end-P1-2**
  - Standard: feedback next to the action (WCAG 3.3.1; 4.1.3 does not require visibility but sighted users need it).
  - Gap: every failure is written into one `role="alert"` line at the top of the page (line 113), while the Approve button is the last control (line 288). The page is 6018 px tall on iPhone and 5949 px on Android (`docHeight`). The owner taps "Approve and lock the year", sees nothing, and the error is 5000+ px above. Successful actions also give no message at all (the only change is a badge near the top).
  - Fix: render a message block directly under each action row (or one `aria-live` region plus `scrollIntoView` of the message) and show "Saved" text for success (as `ledger/page.tsx` `MessageLine` already does).
  - Evidence: source 113 vs 154/163/201/288; `year-end-iphone-390.png`.
- **E-year-end-P1-3**
  - Standard: an open item should offer the way to close it, not only a justification (D1, harden lens).
  - Gap: each open check gets an empty textarea "Why is this still open? Your note is kept with the approval." (9 textareas in `year-end-desktop-1280.png`) but no link to the place that fixes it (stock check does not link to the Stock section; bank checks do not link to `/bank`; tray check not to `/movements/import`; GST not to `/gst`; payroll not to `/payroll`). Owners are asked to justify before they are told what to do.
  - Fix: for each open check add a 44 px link to its fix target; put the note field inside a `details` "Leave a note instead".
  - Evidence: source lines 125-136.
- **E-year-end-P1-4**
  - Standard: long task needs orientation (progress, jump links).
  - Gap: nine sections in one column: 4403 px on desktop, 6018 px on iPhone (`docHeight`). No count of open items at the top, no jump links, Approve at the very end.
  - Fix: add under the status line "N of M checks open" with links to each section (anchors on the h2 ids), and repeat a link "Go to approve" at the top.
  - Evidence: `year-end-iphone-390.png`.
- **E-year-end-P1-5**
  - Standard: form text at 16 px minimum on phones (iOS zoom), targets at 44 px.
  - Gap: `.field { font-size: .9rem }` and inputs use `font: inherit` (`year-end.module.css:6-7`), so selects, inputs and textareas are 14.4 px (`inputsUnder16px` 25: select 14.4, textareas 14.4). On iOS Safari this makes the page zoom on focus (source-inferred). Buttons are 37 px high (`.button` padding .45rem, `year-end.module.css:16`; measured "These lists are right" 170x37, "Save the count" 136x37); the "A car" checkbox is 13x13; `smallTouchTargets` 17.
  - Fix: `.field input/select/textarea { font-size: 1rem; min-height: 44px }`, `.button { min-height: 44px }`, checkbox `width/height: 20px` with the label as a 44 px row.
  - Evidence: `year-end` measurements on iphone-390 and android-412 (identical).
- **E-year-end-P1-6**
  - Standard: stable layout and focus while loading (WCAG 3.2.2; harden lens).
  - Gap: the loading, forbidden, failed and no-year states are bare `<p>` outside any container (lines 98-101), with no h1, no card and no link out. Changing the year select sets `state="loading"` (line 116), which replaces the whole page with `<p>Loading the year-end questions...</p>`: scroll jumps to the top and focus is lost. The no-year state says "Add a financial year first." with no link (`year-end-empty-iphone-390.png`).
  - Fix: keep the page frame mounted and show an inline busy state; give the no-year state the link to `/settings/accounts` used on `/year`.
  - Evidence: source 98-101, 116; screenshot.
- **E-year-end-P1-7**
  - Standard: say why a control is disabled (WCAG 3.3.1/3.3.3; impeccable harden).
  - Gap: "Save the count", "Add the asset", "Record the sale" are disabled until the amount parses (`penceOf` uses `parsePounds`, regex `^-?\d{1,12}(\.\d{1,2})?$`, `accounting/money.ts:11`). Typing `1,250`, `£500` or `45,50` (the decimal-comma keypad on many Android keyboards) disables the button with no message. Amount inputs also have no hint ("For example 120 or 45.50" exists on the ledger page only).
  - Fix: add the same hint line and an inline message "Use digits and a dot, for example 1250.50"; also strip `£` and thousands commas before parsing (as ledger `toPence` does for decimal commas).
  - Evidence: `year-end/page.tsx:56, 163, 184`; `ledger/page.tsx:44-52`.
- **E-year-end-P1-8**
  - Standard: show the chosen answer (D6 states).
  - Gap: tax-bridge questions render two identical outline buttons Yes/No (lines 245-246); once answered nothing shows which was picked (only the "unanswered" hint disappears), and the call sends `{action:"entertaining", allowable}` without `question.key`, so with two questions the answers are indistinguishable in the UI.
  - Fix: use `aria-pressed` toggle buttons (selected one filled) and include the question key in the request.
  - Evidence: source 242-249. Not visible in screenshots (no question in the data); source-only.
- **E-year-end-P1-9**
  - Standard: all primary navigation visible or visibly scrollable (WCAG 2.4.5).
  - Gap: on desktop the sidebar is sticky with `max-height: calc(100vh - 36px); overflow-y: auto` (`AppShell.tsx:119`), so at 800 px height the list stops at "Sales" (`year-end-desktop-1280.png`, `year-desktop-1280.png`, `reports-desktop-1280.png`). Reports, Year end, Books and Filings are below an inner scroll with no scrollbar cue.
  - Fix: reduce item height (`.shell-nav a` min-height 44 to 40 on desktop) and add a bottom fade or `scrollbar-gutter`, or group the lower items under "Year end & filings".
  - Evidence: desktop shots above; registry orders 50-90.

### P2
- **E-year-end-P2-1**
  - Standard: one visual system (D6).
  - Gap: this page uses its own tokens: section radius 10 px and border `#d3dedb` (1.38:1 on white) at `year-end.module.css:2` against the shell `.page-card` 16 px radius (`AppShell.tsx:140`); input border `#b9c8c4` (1.73:1, below the 3:1 non-text minimum 1.4.11) at line 7 against `.page-input` `#9fbab1` (2.07:1, also below 3:1); button radius 6 px and 37 px height against `.primary-button` 9 px / 44 px. No back link, no eyebrow, h1 without `.page-title`.
  - Fix: reuse `page-card`, `page-input`, `primary-button`, `tertiary-button`, and set input border to `#6f8f87` or darker (>= 3:1).
  - Evidence: CSS above; `year-end-desktop-1280.png` against `year-desktop-1280.png`.
- **E-year-end-P2-2**
  - Standard: correct numbers format.
  - Gap: add-back rows show `-£0.00` for allowances and losses because the template prefixes a literal `-` (`year-end/page.tsx:238-239`); a positive number prints with a minus, a zero prints "-£0.00".
  - Fix: render the negative with `pounds(-value)` and show "£0.00" for zero.
  - Evidence: `year-end-desktop-1280.png` (Capital allowances -£0.00, Losses brought forward -£0.00).
- **E-year-end-P2-3**
  - Standard: tables with headers (1.3.1); unique link names (2.4.4).
  - Gap: the creditors, debtors and bridge tables have no `thead`/`caption`, so a screen reader reads four anonymous cells (lines 146, 235). Ten links read "How was this worked out?" with no figure name; font `.8rem` = 12.8 px (`experience.module.css:45`).
  - Fix: add `<caption class="sr-only">` and `scope` attributes; give each explain link `aria-label="How was <figure> worked out?"`.
  - Evidence: source lines; `ExplainLink.tsx`.
- **E-year-end-P2-4**
  - Standard: confirm destructive or irreversible actions.
  - Gap: "Approve and lock the year" is enabled even when checks are open (only a warning line, line 287) and has no confirmation or summary of what freezes; the approved line shows "Hash 3fa9..." (12 characters), meaningless to owners (`copy.status.approved`).
  - Fix: confirmation step listing open checks; replace the hash with the approval date, keep the hash behind a `details`.
  - Evidence: source 287-288, `year-end` copy.
- **E-year-end-P2-5**
  - Standard: form rows should not break unevenly.
  - Gap: `.row { display:flex; flex-wrap:wrap }` with no widths (`year-end.module.css:5`): fields take their intrinsic width, so the six-field asset row breaks raggedly (`year-end-desktop-1280.png`, asset row ends with an orphaned "A car" checkbox).
  - Fix: `.row > .field { flex: 1 1 11rem }` and button `flex: 0 0 auto`.
  - Evidence: screenshot.

## 5. Mobile-specific problems
- iOS (Safari and Chrome on iOS):
  - source-inferred: 14.4 px selects/inputs/textareas trigger focus-zoom (`inputsUnder16px` 25); the layout shifts and the user must pinch back.
  - source-inferred: `type="date"` inputs render as a 3-part native control; the asset and opening-position date fields are inside `.field` without width, so they fit but show `mm/dd/yyyy` in an en-US phone even for a Jersey owner.
  - source-inferred: with the keyboard open, the fixed nav (`position: fixed; bottom: 0`) can sit over the focused field on iOS because the visual viewport shrinks; forms with up to 10 fields (opening position) make this likely. Hide the nav while an input is focused.
  - `window.location.reload` on the failed state is fine on iOS.
- Android (Chrome and Samsung Internet):
  - Chrome Android resizes the layout viewport with the keyboard, so the 67 px nav stays above the keyboard and eats 67 px of the visible area while typing (source-inferred).
  - Decimal keypad can type a comma (see E-year-end-P1-7).
  - Samsung Internet forced dark mode: same risk as year page; also the badges `#fde8c8`/`#d3efdc` are the only state colour carriers besides text.
  - Back button: year selection and unsaved typed text are lost on Back; the notes live only in component state (line 44).
- 390 vs 412: identical measurements (`smallTouchTargets` 17, `inputsUnder16px` 25). Only nav label wrapping differs (390: "Document s", "Movement s"; 412: "Movement s").

## 6. Empty and error states
- Empty business: `year-end-empty-iphone-390.png` shows only "Add a financial year first." on a bare page with no link, no card, no explanation (E-year-end-P1-6).
- Populated empty sub-states: "No assets in the register.", "Nothing proposed.", "No loans." are fine.
- Error: server errors appear as "That did not work: <message>" at the top only (E-year-end-P1-2); forbidden is a bare sentence; failed-load has a Reload button but no explanation of what was lost.

---

# Page: reports (`reports/page.tsx`)

## 1. Purpose for the owner
Read the business's figures (profit and loss, what it owns and owes, money in and out, who owes whom, GST account), drill into a figure to see the entries, and download PDF/CSV.

## 2. Functions on the page (inventory)
- F1. Breadcrumb "LedgerHarbour / Reports" to `/invoices`.
- F2. Eyebrow, h1 "Reports", description ("Select a figure to see the entries behind it").
- F3. Six report buttons in `role="group"` with `aria-pressed`: Profit and loss, What you own and owe, Money in and out, You owe suppliers, Customers owe you, GST account.
- F4. Controls by report: financial-year select (P&L, GST, cash), From and To dates (P&L, GST), "At" date (balance sheet, suppliers, customers), checkboxes "Show last year alongside" (P&L, balance sheet) and "Show each month" (P&L).
- F5. Live status "Loading..." (`role="status"`), forbidden text, error `role="alert"`.
- F6. Report heading, subtitle, table with columns by period; row kinds heading / line / account / total; every figure with a value is a button that opens the drill-down.
- F7. Notes under the table.
- F8. "Download PDF" and "Download CSV" anchors (`download`), URL built from the current query.
- F9. Drill-down panel: title "Entries: <row>", table of narrative, date, amount (with a "Document" link per entry), total row, "Close" button; error alert `drill.loadError`.
- F10. Empty text `copy.empty` when the report has no rows.
- F11. Data calls: `financial-years`, then `reports/{name}?query` on every change (effect with cancel flag), `reports/entries?drill=...`.

## 3. What works
- Semantic table: `th scope="col"` / `scope="row"`, a screen-reader title in the corner header (line 153), `tabular-nums`, `white-space: nowrap` on figures (`reports.module.css:8`).
- The report controls show only what the selected report needs (line 123-139): a clear conditional UI.
- Race-safe loading (`current` flag, lines 68-84) and a polite status line.
- Tab group is `aria-pressed` toggle buttons with a visible selected state (fill + border + weight 600, `reports.module.css:3`), not colour only.
- Download links reflect the current filter (F8). Drill rows link to the source document.
- Figure buttons are teal `#075b57` on white: 7.95:1.

## 4. Problems

### P0
None on this page; reachability is E-year-end-P0-1.

### P1
- **E-reports-P1-1**
  - Standard: an empty or new business must not show a permanent spinner (harden lens; WCAG 3.3.1).
  - Gap: `state` starts `"loading"` (line 42). When the business has no financial year, `from`/`to` stay `""` (lines 36-37, 51), `ready` is false (line 65) and the effect returns before any request (line 68). The page shows "Loading..." for ever on the default Profit and loss tab. The same happens if the years call fails (`if (!response.ok) return`, line 48).
  - Fix: set `state` to `"ready"` or a "No financial year yet" message when `years` loads empty, with the link to `/settings/accounts`; show an error when the years call fails.
  - Evidence: `reports-empty-iphone-390.png` ("Loading..." with empty From/To), `reports-empty-android-412.png`, `reports-empty-desktop-1280.png`; source lines above. (Other tabs such as balance sheet still work because `at` defaults to today.)
- **E-reports-P1-2**
  - Standard: key numbers visible without hidden horizontal scroll (reflow, WCAG 1.4.10; adapt lens).
  - Gap: the table sits in `.scroll { overflow-x: auto }` (`reports.module.css:5`), figures are `nowrap` and the label column wraps. At 390 px the single figure column is clipped: "£2,003.8", "£156.0", header "1 Jan 2026 to 31 Dec 202" (`reports-iphone-390.png`). There is no scroll cue, no sticky first column. With "Show last year alongside" or "Show each month" (up to 12 monthly columns plus total) most of the report is off-screen.
  - Fix: let the first column be `position: sticky; left: 0` with `max-width: 9rem`, shorten the period header to "2026", add a right-edge fade, and on `max-width: 650px` stack comparative values below the label.
  - Evidence: `reports-iphone-390.png`, `reports-android-412.png`; `reports.module.css:5, 8`.
- **E-reports-P1-3**
  - Standard: visual hierarchy of rows (D1/D2); component behaves as styled.
  - Gap: row-kind styles target `td` only (`.heading td` line 10, `.account td:first-child` line 11, `.total td` line 12) but the row label is a `th scope="row"` (page.tsx:157). So section headings ("Income", "Expenses") and totals ("Total income", "Net profit") render in regular weight, indented account rows are not indented/grey, and the top rule of a total row stops at the first cell. Visible as half-length rules and flat labels.
  - Fix: change selectors to `.heading > *`, `.total > *`, `.account > th`; keep `border-top` on every cell of the total row.
  - Evidence: `reports-desktop-1280.png` (rule under "Cost of sales" starts at the figure column; "Total income" same weight as "Sales").
- **E-reports-P1-4**
  - Standard: the answer should be in the first screen (D1).
  - Gap: the 6 report buttons wrap to 5 rows at 390 (`reports-iphone-390-fold.png`) and 3 rows at 412 (`reports-android-412-fold.png`), then year, From, To (stacked, because `.money-field` has no width), and two checkboxes: the actual report starts about 940 px down on iPhone (`docHeight` 1978). The tab buttons are 36 px high (`.tab` padding .4rem, `reports.module.css:2`; measured `button.reports_tab` 132x36 and 191x36); 21 small targets on the populated page against 12 on the empty page, the difference being the 9 figure buttons.
  - Fix: on phones make the report choice a single `select` or a one-row scroll-snap strip (min-height 44 px); put From/To side by side (`money-dates` grid, as the ledger page does); give `.figure` `min-height: 44px; display: inline-flex; align-items: center`.
  - Evidence: shots above; measurement `smallTargetSamples`.
- **E-reports-P1-5**
  - Standard: result of an action appears where the user is (focus management, WCAG 2.4.3; 3.2.2).
  - Gap: tapping a figure fills a drill panel below the whole table and the downloads (lines 175-194) with no scroll, no focus move and no live announcement; on a phone the panel is off-screen, so the tap seems to do nothing. A failed drill shows its alert at the same far position.
  - Fix: on open, `scrollIntoView` the panel and move focus to its h3 (`tabIndex={-1}`); or open it as a bottom sheet.
  - Evidence: source 89-98, 175-194.
- **E-reports-P1-6**
  - Standard: Back button returns the user to where they were (adapt lens; WCAG 3.2.x consistency).
  - Gap: report, dates, year and comparative are in component state only. Following the drill link "Document" and pressing Back reloads the page on Profit and loss with the default year.
  - Fix: store `report`, `from`, `to`, `at` and flags in the query string (`router.replace`).
  - Evidence: source lines 33-40; link at line 184.

### P2
- **E-reports-P2-1**
  - Standard: anchors styled as buttons centre their label.
  - Gap: the two `a.tertiary-button` download links are plain inline anchors with `min-height: 44px` but no flex centring, so the underlined label sits at the top edge of the box (`reports-desktop-1280.png`, `reports-iphone-390.png`). Only `.year-actions a` has the fix (`AppShell.tsx:280`). Same on filings.
  - Fix: `.downloads a { display:inline-flex; align-items:center; justify-content:center; text-decoration:none }`.
  - Evidence: screenshots, CSS.
- **E-reports-P2-2**
  - Standard: one date format.
  - Gap: reports format dates with `en-GB` ("1 Jan 2026", `reports/view.ts:40,46`); year, year-end, filings and ledger use `Intl.DateTimeFormat("en")` ("Jan 1, 2026"). Native date inputs show `mm/dd/yyyy` in an en-US browser. For a Jersey owner the right format is `dd/mm/yyyy`.
  - Fix: use `en-GB` everywhere for the `en` locale.
  - Evidence: `reports-iphone-390.png` against `year-iphone-390.png`.
- **E-reports-P2-3**
  - Standard: layout stability while loading.
  - Gap: `view` is null while `state` is `"loading"` (line 87), so on every tab or date change the table disappears, the page shrinks, then re-appears.
  - Fix: keep the last `data` visible with `aria-busy="true"` and reduced opacity.
  - Evidence: source 87.
- **E-reports-P2-4**
  - Standard: affordance of figures.
  - Gap: the only hint that figures are clickable is the sentence in the intro; the figure is underlined teal like a link but is a `button` with no chevron or "Show entries" text; the "Total cost of sales £0.00" is also a button.
  - Fix: add an `aria-label` "Show entries for Wages, salaries: £2,400.00" and a first-use hint line above the table.
  - Evidence: `reports-desktop-1280.png`.
- **E-reports-P2-5**
  - Standard: input border contrast (1.4.11).
  - Gap: report buttons' unselected border `#b8cfca` is 1.64:1 and `.page-input` border `#9fbab1` is 2.07:1 on white; text carries meaning, but the boundaries of the date and select fields are faint.
  - Fix: borders `#6f8f87` or darker.
  - Evidence: `reports.module.css:2`, `AppShell.tsx:144`.

## 5. Mobile-specific problems
- iOS (Safari and Chrome on iOS):
  - source-inferred: `input type="date"` ignores `min-height` in some Safari versions and shows a 3-segment field; here fields are 44 px wide enough, no zoom (`inputsUnder16px` 0).
  - source-inferred: the horizontal scroll area `.scroll { overflow-x: auto }` has no `-webkit-overflow-scrolling` need on modern iOS, but momentum scroll inside a vertical page conflicts with the swipe-back edge gesture when the user starts at the left edge.
  - Checkboxes are native 13 px controls inside a flex label: the row is larger than the box but the visible box is small.
- Android (Chrome and Samsung Internet):
  - Date picker opens in the system dialog; "To" before "From" is not validated (no message), the report simply returns empty.
  - Samsung Internet forced dark: tab fill `#d9eeea` and white pills may invert unevenly (source-inferred).
  - Back button: see E-reports-P1-6.
- 390 vs 412: tabs take 5 rows at 390 and 3 rows at 412; table clipping occurs at both (`reports-android-412.png`).

## 6. Empty and error states
- Empty business: permanent "Loading..." (E-reports-P1-1). The rest of the page shows empty From/To fields (`reports-empty-iphone-390.png`).
- No rows: `copy.empty` ("There is nothing to show for this period yet.") is a plain `page-empty` line; no hint on what to do.
- Error: `page-error role="alert"` placed above the table, acceptable; drill error is far from the trigger.

---

# Page: filings (`filings/page.tsx`)

## 1. Purpose for the owner
See which returns and payments are due, prepare each as a checkable sheet (PDF/CSV), approve it, record that it was filed and paid, enter the extra figures the sheets need, record distributions, and download the accountant archive.

## 2. Functions on the page (inventory)
- F1. Back link "Back to invoices".
- F2. Eyebrow, h1 "Returns and payments", description ("You file it yourself; nothing here is sent for you").
- F3. States: forbidden, not found, load error (`role="alert"`), loading (`role="status"`), action error (`role="alert"`) and notice (`role="status"`), all in the top card (lines 414-419).
- F4. "What is due" table: Return, Period, Due, Status (pack badge To check / Approved / Out of date or "Not prepared yet" plus obligation status), Action: "Open" (if a pack exists) and "Prepare" (no pack or invalid), `disabled` while busy, text "Preparing...".
- F5. Pack panel (after Open or `?pack=` in the URL on first load): title, status badge, version, out-of-date note, identifiers masked/shown note, blockers list, warnings list, "What to pay" sentence, figures table (hidden keys removed), "What changed" rows, versions list, buttons "Approve and freeze this version" (draft only), "Prepare again from the books" (not approved), download PDF, download CSV, "Open the official page" (external), and after approval the "Record what you did" section with "Filed" and "Paid" forms (date, reference, amount for paid).
- F6. Distributions: voucher notice, table with total or empty text, form (date, shareholder, amount, notes) "Record a distribution".
- F7. "What the sheets ask you for": year select, form select (9 forms), hint, simple fields (text, pounds, percent, date, choice, lines, boolean) and row editors (add a line, remove), "Save", saved status.
- F8. "Everything for your accountant": year select and "Download the archive" link (`handoff?yearId`), `aria-disabled` when no year.
- F9. Refresh button at the end.
- F10. Data calls: GET filings, GET financial-years, GET packs/{id}, POST packs (prepare), POST packs/{id}/approve, `/filed`, `/paid`, GET/PUT inputs, GET/POST distributions, downloads.

## 3. What works
- The description states the boundary honestly: "You file it yourself; nothing here is sent for you."
- Real table with `caption` (visually hidden), `th scope`, status badge with text, and `data-testid` hooks; forms are split into small components so typing survives redraws (comment line 24).
- Forms use real `label for`, `required`, `maxLength`, `inputMode="decimal"` on amounts; `page-input` is 44 px with 16 px font (`inputsUnder16px` 0 on every filings capture).
- The pack panel gives blockers before approval and a "What changed since the version before" diff.
- Records what was filed and paid, with date and reference, and removes the form once recorded (lines 396-399).

## 4. Problems

### P0
None on this page; reachability is E-year-end-P0-1.

### P1
- **E-filings-P1-1**
  - Standard: result of "Open" or "Prepare" must appear in view and take focus (WCAG 2.4.3; 3.2.2).
  - Gap: the pack panel is rendered after the whole "What is due" table (lines 423-424). In the populated business the table has about 34 rows (`filings-desktop-1280.png`, `docHeight` 4444 desktop, 6568 phone), so pressing Open or Prepare on row 12 changes content 3000+ px below with no scroll, no focus move. Errors and the "Saved." notice are also written into the top card (lines 418-419), also off-screen. The `?pack=` parameter is read only on first load (line 263), so the opened sheet is not in the URL and Back does not close it.
  - Fix: after a successful open/prepare, `scrollIntoView` the pack panel and focus its h2; render the pack panel above the table on phones; put notices next to the action; update the URL with `?pack=`.
  - Evidence: source 249-265, 276-281, 414-424; screenshots.
- **E-filings-P1-2**
  - Standard: reflow at 320-400 px without loss of function (1.4.10; adapt lens).
  - Gap: a five-column table (Return, Period, Due, Status, Action) in `.filings-table-wrap { overflow-x: auto }` (`filings.css:1`) with `padding: 10px 8px` and `th/td` wrapping: due dates break to three lines ("Feb / 15, / 2026"), the status badge becomes a three-line oval pill ("Not prepared yet", `border-radius: 999px`, `filings.css:7`) with a second "Not started" line, and the Action column is cut off: "Pre", "Op" (`filings-iphone-390-fold.png`, `filings-android-412-fold.png`; `overflowOffenders` table right edge 408 at 390 wide). The primary action is the part that is clipped.
  - Fix: at `max-width: 650px` render each row as a card (return name + period, due date, status badge on one line, full-width Prepare/Open button 44 px).
  - Evidence: shots above; `filings.css`.
- **E-filings-P1-3**
  - Standard: prioritise what needs the owner now (D1, cognitive load).
  - Gap: the table lists every obligation for two years (about 34 rows in the populated shot: monthly "Employer return" 2026-01 to 2027-11, GST quarters, tax payments, benefits in kind), all showing "Not prepared yet / Not started". Due dates that are already past (Feb 15 2026 when the capture date is Dec 2026) look identical to future ones; there is no overdue, "due soon" or "nothing to do" signal, no grouping, no filter, and "Not prepared yet" plus "Not started" says the same twice (lines 315-318). The one sheet that was prepared (Self-employment section, "To check", button "Open") is lost mid-list (`filings-desktop-1280.png`).
  - Fix: group by "Overdue / Due in the next 60 days / Later" with the later group collapsed; sort prepared items first; show one status per row.
  - Evidence: `filings-desktop-1280.png`, `filings-iphone-390.png`; `renderRows` lines 291-336.
- **E-filings-P1-4**
  - Standard: controls must work and look the way they are (4.1.2).
  - Gap: "Download the archive" is an `<a className="primary-button">` with `href={undefined}` when no year is loaded (line 439): looks active, is not focusable, does nothing; `aria-disabled` on a link without href is not announced as a disabled link. In the empty business the year select is blank and the button looks enabled (`filings-empty-iphone-390.png`, bottom card). Same for "What the sheets ask you for" year select (blank option).
  - Fix: render a disabled `<button>` (or a text "Add a financial year first" link) when `yearId` is empty.
  - Evidence: source 437-440; screenshot.
- **E-filings-P1-5**
  - Standard: saved data should be visible (harden lens).
  - Gap: `InputsEditor` loads stored values in an effect with deps `[formKey, form]` (lines 86-94), not `yearId`. On first render `yearId` is `""` (set after the years call), so the effect exits early and does not rerun when `yearId` arrives; changing the year in the select inside this form does not reload either. Result: saved values may not prefill, and pressing Save writes the blank form over the stored one. Source-inferred, needs a runtime check; the screenshot shows the fields empty even though one self-employment sheet was prepared.
  - Fix: add `yearId` and `api` to the dependency list.
  - Evidence: `filings/page.tsx:79-94`; `filings-desktop-1280.png` (empty "Paid on earnings..." fields).
- **E-filings-P1-6**
  - Standard: put errors beside the action; no stale data.
  - Gap: `post()` clears and sets `error` on the top card (lines 267-274). Distribution errors, "Prepare" failures, "Record that I filed it" errors all appear above a 34-row table. Record forms are only shown after approval (line 393), so the owner hits them after the longest scroll.
  - Fix: inline error element in each form and each row.
  - Evidence: source 267-274, 418-419.

### P2
- **E-filings-P2-1**
  - Standard: anchors as buttons centred (same as E-reports-P2-1).
  - Gap: `a.tertiary-button` download links and `a.primary-button` "Download the archive" have the label at the top of the box (`filings-desktop-1280.png`, bottom "Download the archive").
  - Fix: `display:inline-flex; align-items:center; justify-content:center; text-decoration:none`.
  - Evidence: screenshots.
- **E-filings-P2-2**
  - Standard: plain period labels.
  - Gap: Period column shows machine keys "2026-01", "2026-Q1", "2026" (line 312).
  - Fix: format as "Jan 2026", "Jan-Mar 2026", "Year 2026".
  - Evidence: `filings-desktop-1280.png`.
- **E-filings-P2-3**
  - Standard: warn about new tabs (3.2.5, advisory).
  - Gap: "Open the official page" uses `target="_blank"` with no text or icon saying it opens a new tab (line 391).
  - Fix: append "(opens in a new tab)" visually hidden text.
  - Evidence: source.
- **E-filings-P2-4**
  - Standard: confirm freezing.
  - Gap: "Approve and freeze this version" is one tap without confirmation and sits next to "Prepare again from the books" (lines 384-385).
  - Fix: add a confirm step (`dialog`) naming the version.
  - Evidence: source.
- **E-filings-P2-5**
  - Standard: order by importance.
  - Gap: the forms (distributions, sheet inputs, accountant archive) sit after the long table; on a phone the archive card is about 5800 px down.
  - Fix: move F8 above the table or add anchor links under the intro.
  - Evidence: `filings-iphone-390.png`.
- **E-filings-P2-6**
  - Standard: header text size.
  - Gap: `.filings-table th` is `.8rem` (12.8 px) at weight 800 in `--lh-muted` (6.4:1 passes) but the badge (`.8rem`) and `.money-hint` at `.88rem` are the smallest text on the page.
  - Fix: header `.9rem`.
  - Evidence: `filings.css:5,7`.

## 5. Mobile-specific problems
- iOS (Safari and Chrome on iOS):
  - The Action column is clipped at 390 (`filings-iphone-390-fold.png`) and the table is flagged by `overflowOffenders` (table, thead, tr right edge 408).
  - source-inferred: four date inputs and many selects at 16 px: no focus zoom.
  - source-inferred: `type="date"` with `required` shows a native bubble on submit that Safari renders differently; no inline error text exists.
- Android (Chrome and Samsung Internet):
  - At 412 the table fits its wrapper by 4 px but the Prepare button is still cut ("Prepar", `filings-android-412-fold.png`); the measurement reports no overflow offender here, but the user sees the clipped button.
  - Forced dark mode: status badges use pale fills `#d6efdc`, `#f6d6d6` with `--lh-navy` text; uncertain behaviour (source-inferred).
  - Back button: opened sheet and selected year are not in history (E-filings-P1-1).
  - Keyboard covering: forms are long; the fixed nav stays above the keyboard and reduces the visible form area (source-inferred).
- 390 vs 412: same layout; at 412 the date wraps to three lines instead of four. `filings-empty-android-412.png` is inconclusive (captured during loading).

## 6. Empty and error states
- Empty business (`filings-empty-iphone-390.png`): 7 rows (manpower, tax payments, self-employment) listed as "Not prepared yet", "No distribution is recorded yet.", then a year select with no option and a "Save" button greyed out, "Download the archive" looking active (E-filings-P1-4). No sentence explains that a financial year or business type must be set first.
- Error states: forbidden, not found, load error present and specific; action errors map codes to sentences (`copy.errors`), but placement is the issue (E-filings-P1-6). No retry button inside the load error (Refresh is at the page end, line 442, only when `ready`).

---

# Page: ledger (`ledger/page.tsx`)

## 1. Purpose for the owner
See the balance of each category for a period, fix mistakes by hand (move an amount between categories, record something not in the bank), and close or reopen a period.

## 2. Functions on the page (inventory)
- F1. Back/breadcrumb "LedgerHarbour / Your books" to `/invoices`.
- F2. Eyebrow "Books", h1 "Your books", description.
- F3. Notice (`role="region"`) listing headings from the accounts template not linked to a category, hint and link "Link headings to categories" to `/settings/chart`.
- F4. "Balances by category" form: From, To dates (fieldset with sr-only legend), "Show balances" (disabled while loading), live status "Balances updated.", error `role="alert"`, empty text; one table per account type with caption, columns Category / At the start / Money moved / At the end; sign flipped for income, liability, equity.
- F5. "Move an amount from one category to another": from and to selects (optgroups by type), amount (hint "For example 120 or 45.50"), date, explanation (hint), submit "Move amount"; validation messages; success message; balances reload.
- F6. "Record something that is not in the bank": category select, radio "A cost / Income", amount, date, explanation, "Record it".
- F7. "Close a period": From, To, kind select (Month / GST period / Year), reason, "Close period".
- F8. "Reopen a closed period": From, To, reason, "Reopen period" (`secondary-button`), `window.confirm` before sending; owner-only message on 403.
- F9. Category load error alert (line 295), per-form status line (`MessageLine`: polite status for success, alert for error), all controls disabled while any POST runs (`working`).
- F10. Data calls: GET `ledger/trial-balance?from&to`, GET `ledger/accounts`, POST `ledger/adjustments` (kind move / off_bank), POST `ledger/locks`, POST `ledger/locks/unlock`.

## 3. What works
- Best form craft in the group: every field has a `label for`, hints are tied with `aria-describedby`, amounts use `inputMode="decimal"` and accept `45,50` (`ledger/page.tsx:44-52`), 16 px inputs (`inputsUnder16px` 0), errors and success next to the submit, `noValidate` with explicit messages.
- Table captions and `scope` attributes; `.tableWrap` scroll and `tabular-nums`.
- Latest-request guard (`latest` ticket, line 100-106) avoids stale balances.
- Radio choice as full-width 52 px tiles with checked state (`.movement-kinds label`, `AppShell.tsx:251-252`) gives a large target.
- Reopen is visually quieter (secondary, coral) than Close and requires a native confirm; the owner-only rule is explained before the form.

## 4. Problems

### P0
None on this page; reachability is E-year-end-P0-1.

### P1
- **E-ledger-P1-1**
  - Standard: reflow without losing the key column (1.4.10).
  - Gap: `.table { min-width: 30rem }` (`ledger.module.css:35`) = 480 px plus padding, measured table right edge 517 px (`overflowOffenders`) in a 390/412 viewport. The tail columns "Money moved" and "At the end" (the bold, meaningful number, `ledger.module.css:67`) are off-screen; up to six separate tables each scroll independently; no scroll hint (`ledger-iphone-390.png` shows "At the start" and a cut "Money mo", and "£2,003" truncated).
  - Fix: at `max-width: 650px` drop `min-width`, hide "At the start" and "Money moved" into a second line under the name, or turn each row into a card (name, end balance bold, start and moved in small text).
  - Evidence: `ledger-iphone-390.png`, `ledger-android-412.png`; `ledger.module.css:28-38`.
- **E-ledger-P1-2**
  - Standard: owner-readable names (impeccable clarify).
  - Gap: bank accounts appear as raw keys: "bank:275e9ff0-a1ce-4cff-8f10-a79a61d19ae6" and "bank:39e0a03f-927f-4c64-9cac-5923fc0db669" in the "What the business has" table. `trial-balance.ts:29` falls back to `name: key` for accounts the chart does not list, and the money-account name (Barclays, Till cash) is never looked up. The same group also shows "Not yet sorted" (-£6,198.17) without saying what to do.
  - Fix: resolve `bank:<id>` to the money-account name server-side; label the suspense row "Not yet sorted: needs a category" with a link to `/movements/import`.
  - Evidence: `ledger-desktop-1280.png`, `ledger-iphone-390.png`.
- **E-ledger-P1-3**
  - Standard: lead with the page purpose (D1).
  - Gap: the first thing under the title is a coral box with an 11-item bullet list of unlinked headings (Sales, Sundry income, Stock bought, ... Owner drawings) and the sentence "These headings from your accounts template are not linked to a category yet". On 412 it fills the first screen (`ledger-android-412-fold.png`); balances start below it. The vocabulary ("headings", "accounts template", "category") is internal.
  - Fix: collapse to "11 items from your accountant's file are not linked yet" with the link, and the list in a `details`.
  - Evidence: `ledger-android-412-fold.png`, `ledger-desktop-1280.png`; `ledger/page.tsx:253-260`.
- **E-ledger-P1-4**
  - Standard: dangerous defaults and confirmation (harden lens; error prevention).
  - Gap: "Close a period" starts with From 01/01 and To 12/31 of the current calendar year (`thisYear()`, line 25 and 93) but the kind select defaults to "Month". One tap on "Close period" with only a reason closes the whole year labelled as a month. Unlock asks `window.confirm`; lock asks nothing. Four unrelated tasks (read balances, move amount, add off-bank entry, lock/unlock) share one 5371 px page, with the high-risk lock after the long forms.
  - Fix: default dates to the last full month and keep kind in sync with the range; confirm before closing, naming the range; move lock/unlock to a collapsed "Close and reopen periods" section.
  - Evidence: `ledger-desktop-1280.png` (Close a period: 01/01/2026 to 12/31/2026, Month); source line 93, 199-203, 208.

### P2
- **E-ledger-P2-1**
  - Standard: group titles must stay visible.
  - Gap: the table caption (6 per page, e.g. "Balances by category from Jan 1, 2026 to Dec 31, 2026 - Income") is inside the scrolling wrapper and truncated at 390: "...from Jan 1, 2026 to De" (`ledger-iphone-390.png`). It repeats the date range six times.
  - Fix: show the range once above the tables and keep only the type name as caption.
  - Evidence: `ledger/page.tsx:285-287`.
- **E-ledger-P2-2**
  - Standard: period defaults match the business.
  - Gap: range defaults to the calendar year (`thisYear()`), not the financial year, and there is no year select like reports have.
  - Fix: take the open financial year from `/financial-years`.
  - Evidence: source 25, 81.
- **E-ledger-P2-3**
  - Standard: keep focus when a control is disabled.
  - Gap: every control (including the submit button that has focus) is `disabled={working}` during any POST (lines 217, 228...), so focus falls to the body and keyboard or screen-reader users lose their place.
  - Fix: use `aria-disabled` plus ignoring clicks on the submit; keep fields enabled.
  - Evidence: source 214-241, 304.
- **E-ledger-P2-4**
  - Standard: native confirm vs designed confirm.
  - Gap: `window.confirm` (line 208) is unstyled, may be suppressed after "prevent more dialogs" on iOS Safari and Chrome (source-inferred) and its text is only as good as `books.unlock.confirm`.
  - Fix: use a `dialog` element.
  - Evidence: source line 208.
- **E-ledger-P2-5**
  - Standard: input contrast 1.4.11 (see E-year-end-P2-1).
  - Gap: `.page-input` border `#9fbab1` = 2.07:1.
  - Fix: darken to >= 3:1.
  - Evidence: `AppShell.tsx:144`.
- **E-ledger-P2-6**
  - Standard: form alignment.
  - Gap: in `.money-dates` the amount input and the date input differ in height (date control taller) so baselines do not line up (`ledger-desktop-1280.png`, Move/Record forms).
  - Fix: `.money-dates .page-input { height: 48px }`.
  - Evidence: screenshot.

## 5. Mobile-specific problems
- iOS (Safari and Chrome on iOS):
  - Balances tables clipped (E-ledger-P1-1); `overflowOffenders` table, caption, thead right 517 px.
  - source-inferred: 7 date inputs on the page; iOS shows a date wheel and keeps the page unzoomed at 16 px.
  - source-inferred: `window.confirm` blocking dialog on iOS.
  - source-inferred: a 5371 px form-heavy page with a fixed bottom nav; keyboard overlap likely on the last two forms.
- Android (Chrome and Samsung Internet):
  - Same clipping at 412 (`ledger-android-412.png`).
  - Decimal-comma keypad works here thanks to `toPence` (good); year-end and filings do not (E-year-end-P1-7).
  - Samsung Internet forced dark: the coral notice `#fff6ef` and the secondary "Reopen period" button `#fff7f2` rely on pale fills; may invert (source-inferred).
  - Back button: range selection is lost.
- 390 vs 412: identical content; at 412 the notice list fits 11 items without wrapping the title to a fourth line (`ledger-android-412-fold.png`); at 390 the page is 46 px taller (`docHeight` 5371 against 5325).

## 6. Empty and error states
- Empty (`ledger-empty-desktop-1280.png`, `ledger-empty-iphone-390-fold.png`): "Nothing has been recorded for these dates yet." in grey under a green "Balances updated." (success tone for an empty result). The forms below stay fully available, with category selects possibly empty.
- Error: category-load error shown as a standalone alert between cards (line 295); balances error next to the form; submit errors next to the button: placement good. Missing: retry button on the balances error.

---

## Cross-page observations from this group

- **Mobile navigation hides whole areas (year-end, reports, filings, ledger).** Bottom nav shows 8 items, all `mobile: false` entries are `display: none` at 650 px, and no page links onward. Features unreachable on a phone; desktop sidebar scrolls inside itself at 800 px height and cuts the list at "Sales". Pages: year, year-end, reports, filings, ledger (E-year-end-P0-1, E-year-end-P1-9). Bottom nav labels at 9.6 px break mid-word at 390 ("Document s", "Movement s") and at 412 ("Movement s") (`AppShell.tsx:279`).
- **Tables are not designed for phones.** Reports (single figure column clipped), filings (Action column clipped, three-line dates, oval status pill), ledger (min-width 30rem, last column off-screen, six independent scrollers), year-end (header-less 4-column tables). Common fix: a card layout at 650 px with the key figure or action visible without scrolling. Pages: reports, filings, ledger, year-end.
- **Feedback far from the action.** Year-end writes every error at the top of a 6018 px page, filings writes errors and "Saved." into the top card above a 34-row table, reports opens drill details below the table, year shows "Loading..." at the bottom. Ledger is the model (message under each submit). Pages: year, year-end, reports, filings.
- **Forms and tokens drift.** Year-end has its own CSS (14.4 px inputs: `inputsUnder16px` 25; 37 px buttons; 10 px radius; borders 1.73:1) while the others use `.page-input` (16 px, 44 px). Input borders `#9fbab1` (2.07:1) fail 1.4.11 everywhere. Anchors styled as buttons are only centred under `.year-actions` (reports, filings downloads have the label stuck to the top). Amount fields: ledger accepts `45,50`, year-end and filings silently reject `1,250` or `£500`. Pages: year-end, reports, filings, ledger.
- **Raw identifiers and jargon leak into the UI.** Check keys (`suspense_nil`...), `bank:<uuid>` account names, period keys `2026-Q1`, 12-character approval hash, and words "code", "workbook", "template", "heading", "trial balance". Pages: year, year-end, filings, ledger.
- **Document-level a11y defects shared by all five pages.** `<html lang="es">` and one Spanish `<title>` over English screens (WCAG 3.1.1, 2.4.2); duplicate `<main>` on four pages (year-end has none of its own); breadcrumb labelled with the page name goes to `/invoices`; date format `en-GB` on reports against `en-US` ("Jan 1, 2026", `mm/dd/yyyy`) elsewhere; empty-business states are inconsistent (reports spins for ever, year-end shows a bare sentence without link, filings shows an enabled-looking download). Pages: all five.
