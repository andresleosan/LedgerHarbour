# Design critique, group D: sales, GST and payroll

Pages: `sales`, `sales-invoice-detail`, `gst`, `payroll`. All source paths below are under `/root/LedgerHarbour-ss-ui-critique`. Short names: `PAGE_SALES` = `src/app/(app)/business/[businessId]/sales/`, `PAGE_GST` = `.../gst/page.tsx`, `PAGE_PAY` = `.../payroll/page.tsx`, `SHELL` = `src/ui/AppShell.tsx`.

## Method and limits (read first)

- axe-core was NOT run (package not installed). WCAG 2.2 checks were done by reading source, the measurement JSON and screenshots. Contrast ratios below are computed from the CSS hex values with the WCAG formula, not read from pixels.
- WebKit/Safari did NOT run. Every iOS Safari claim is labelled "source-inferred".
- Screenshots exist only for the default state of each page. The Takings, Payouts and Written off tabs of Sales, and the non-default states of the invoice detail actions (void, written off, relief, credit note), have no screenshot; their inventory comes from source only.
- Screenshot vs measurement conflict: `sales-iphone-390.png` and `sales-android-412.png` are 705 px wide (the other mobile captures are exactly 390 or 412 wide), and the measurement JSON for both says `overflow: false` with the offender `table.sales_table` at `right: 769`. A full-page capture is as wide as the document scroll width, so the capture suggests the populated Sales page can be panned sideways at the page level, while the script says it cannot. Resolved by the capture author after this review: the screenshot is right and the first measurement was wrong. Chromium shrinks an overflowing mobile page to fit, so `innerWidth` grew to 705 and the check read false; measurements.json is corrected to `overflow: true` (expected width 390 and 412, scrollWidth 705). The Sales page does pan sideways at page level on a phone (D-sales-P1-6).
- Dates in the shots show `mm/dd/yyyy` and `Nov 28, 2026`; the first is the headless browser locale, the second is real app behaviour (see D-shell-P2-4).

---

## Page 1: sales (`/business/<id>/sales`)

### 1. Purpose for the owner
One place to list invoices sent to customers and raise a new one, record till takings, record payouts from the card provider, and see invoices written off as lost. The first question it must answer: "who still owes me money?" (`Still owed to you: £1,366.50`).

### 2. Functions on the page (inventory, nothing may be lost)

Page frame (`PAGE_SALES/page.tsx`)
- F1 Back link "LedgerHarbour / Sales" to the business dashboard (`page.tsx:56`).
- F2 Eyebrow, h1 "Sales", description (`page.tsx:58-60`).
- F3 Load invoices: `GET /api/businesses/<id>/sales/invoices` on mount and whenever `businessId` changes; also re-run after an invoice is created (`page.tsx:31-39`).
- F4 States: loading (`role=status`), load error (`role=alert`), read-only notice (`role=status`, set only after any write returns 403) (`page.tsx:61-63`).
- F5 Tablist "Sales sections" with 4 tabs: Invoices, Takings, Payouts, Written off. Roving tabindex, ArrowLeft/ArrowRight/Home/End, `aria-selected`, `aria-controls`; panel is `role=tabpanel` with `aria-labelledby` (`page.tsx:64-90`). Tab state is React state only (not in the URL).

Invoices tab (`InvoicesSection.tsx`)
- F6 Total "Still owed to you: £x" (shown only when there is at least one invoice).
- F7 Invoices table, newest first (issue date then serial): Number (credit notes show "CN-" plus the small label "Credit note"), Customer, Date, Due ("None" if empty), Total (negative for credit notes), Still owed, Status, Actions. Table wrapper is a focusable scroll region with `aria-label`; the caption is screen-reader only.
- F8 Status pill: Cancelled / Written off / Issued (credit note) / Paid / Part paid / Unpaid, three tones (green, amber, red-brown).
- F9 Row link "View" (to invoice detail, with hidden invoice number) and "PDF" (`/sales/invoices/<id>/pdf`, new tab, announced as "opens in a new tab").
- F10 Empty state "No invoices yet. Create the first one below."
- F11 New invoice form (hidden once `readOnly`): Customer name (max 200), Invoice date (type=date, default today), Payment due by (optional date). Validation on submit: customer required, issue date required, due date not before issue date, each line needs description and an amount above zero. Errors are `role=alert`, linked with `aria-invalid` + `aria-describedby`. The form is `noValidate`.
- F12 Line items: "Line n" boxes with Description (max 300) and Amount before GST (decimal keypad, hint "For example 120.50"); "Add another line"; "Remove line n" (only when more than one line).
- F13 Live line "Total before GST: £x" and GST note ("If your business is registered for GST, it is added for you...").
- F14 Create invoice: `POST /sales/invoices` with an idempotency `clientKey` (one per invoice being made, renewed after success); button shows "Working..." and every field is disabled while busy; server error codes mapped to plain sentences (`errors` in `sales.json`); success sentence "Invoice INV-000n created for X: net, GST, total" in a polite status region; form reset (date kept), list reloaded; 403 flips the page to read-only.

Takings tab (`TakingsSection.tsx`)
- F15 Load takings, money accounts and headings in parallel (`GET /sales/takings`, `/money-accounts`, `/headings`); load error alert.
- F16 Takings table: Date, Paid by (cash, card, bank transfer, other), Type (sales, service charge, tips, deposits; service charge shows "compulsory/optional, passed to staff: how"), Amount, GST in it, Status ("Cancelled" pill only on cancelled rows; blank otherwise), Actions (hidden when read-only). Empty state "No takings recorded yet."
- F17 "Cancel takings" per row: native `window.confirm`, `POST /sales/takings/<id>/void`, success or error message under the table (`role=status` / `role=alert`); all buttons disabled while one request runs.
- F18 Record takings form: Date; rows each with Paid by (select), Type (select), Amount taken GST included (decimal), Note (optional); tip hint; for service charge a Yes/No radio "Is it compulsory?" with hint, and a required text "How is it passed to staff?"; "Add another row" / "Remove row n".
- F19 Cash fields appear only when any row is Cash: Cash account select (auto-selected when only one), "File the cash under" income category select (auto-selected when only one); when none exist, an inline message with links to settings/accounts or settings/workbook.
- F20 Submit with idempotency key, validation per field, "Takings recorded." message, reload.

Payouts tab (`PayoutsSection.tsx`)
- F21 `GET /sales/settlements`; table: Date, Card provider, Reference, Card takings covered, Fees, Refunds, Paid to you, Status, Actions; empty state; load error.
- F22 "Cancel payout": `window.confirm`, `POST .../settlements/<id>/void`, message.
- F23 Record a payout form: Date, Card provider, Reference (optional), Card takings covered, Fees, Refunds (both optional, hint "Leave empty if there were none"), live "You should receive: £x", validation including fees+refunds greater than takings.
- F24 Import a payout report: Card provider + CSV file (`.csv`, read in the browser, `POST /settlements/import`); result "Payouts recorded: n"; list of rejected lines with reason (two server reasons are translated by string-matching English text, `PayoutsSection.tsx:116`); file input cleared on success.

Written off tab (`WrittenOffSection.tsx`)
- F25 Table of invoices with `writtenOffOn`: Number, Customer, Written off on, Lost before GST, GST waiting, GST relief ("Accepted on d" / "Not accepted yet" / "No GST to claim back"), "Open" link to the invoice; empty state; intro explaining the loss and the GST relief.

Shell (applies to all four pages, see cross-page section): header with logo, language switcher, user, sign out; business switcher; sidebar / fixed bottom navigation.

### 3. What works
- Plain-language copy and a clear error map: every server code has a human sentence (`sales.json` `errors`), and errors are tied to fields (`aria-invalid`, `aria-describedby`, `role=alert`). Idempotency keys on create invoice, record takings (`InvoicesSection.tsx:34`, `TakingsSection.tsx:37`) protect against double taps.
- Real tab semantics with keyboard support (`page.tsx:41-48,64-82`); table caption, `scope` on headers, row headers, hidden row context on every link ("View INV-0003").
- Form fields are all >= 44 px high and none is under 16 px: `inputsUnder16px: 0` on every shot, so iOS will not zoom on focus. `inputMode="decimal"` on amounts.
- Row actions are 44 px high (`.rowActions a, button { min-height: 44px }`, `sales.module.css:314`).
- Text colours pass: muted text `#49636b` on white is 6.4:1; status pills 5.5 to 6.8:1; tab text `#315b60` on white 7.5:1; selected tab `#075b57` on `#d7eee8` 6.5:1.
- Empty business is usable: the empty shot (`sales-empty-iphone-390.png`) leads straight to the form with a one-line empty message.
- No console errors, no failed requests on any Sales shot.

### 4. Problems

**P0**: none found.

**P1**

- D-sales-P1-1
  - Standard: owners on phones must see the key facts of each row without panning (WCAG 1.4.10 Reflow; the essential content here is "how much, still owed, paid or not").
  - Gap: at 390 px the invoices table is 769 px wide (`overflowOffenders: table.sales_table right 769`), so Total, Still owed, Status and the PDF link are off-screen; only Number, Customer, Date and part of Due show. Nothing signals that the table scrolls (no shadow, no cue); rows are about 115 px tall because the 44 px action cell wraps.
  - Fix: below 650 px render each invoice as a two-line row (number + customer; Still owed + status pill; View/PDF below) instead of a table, or hide Date/Due and make Number sticky; keep the table from 651 px up. Add a visible scroll cue if any table stays scrollable.
  - Evidence: `sales-iphone-390.png`, `sales-iphone-390-fold.png`; `sales.module.css:305-312` (nowrap headers and numeric cells, `.tableWrap overflow-x: auto`); measurement `sales/iphone-390`.
- D-sales-P1-2
  - Standard: touch targets >= 44 x 44 (rubric; WCAG 2.5.8 gives 24 px as AA minimum).
  - Gap: the row links are 44 high but only 29 px ("View") and 25 px ("PDF") wide, 14 px apart; "Sign out" is 67 x 35, English/Español 54 x 29, back link 21 px high.
  - Fix: `.linkText { min-width: 44px; justify-content: center }` and `.rowActions { gap: 8px }`; for shell controls see D-shell-P1-6.
  - Evidence: `smallTargetSamples` in `sales/iphone-390` (`a.sales_linkText` 29 x 44 and 25 x 44; `smallTouchTargets: 10` of 32 interactive).
- D-sales-P1-3
  - Standard: Back button and reload must keep the user's place (WCAG 3.2.x predictability; usability).
  - Gap: the active tab is `useState("invoices")` only. After Written off > Open > browser Back, the owner lands on the Invoices tab; a reload or a shared link also resets it. Android Back from Takings leaves Sales instead of returning to Invoices.
  - Fix: store the tab in the URL (`?tab=takings`, read with `useSearchParams`, `router.replace` on change); keep the existing keyboard behaviour (F5).
  - Evidence: `PAGE_SALES/page.tsx:24,76`; `WrittenOffSection.tsx:48` links away from the page.
- D-sales-P1-4
  - Standard: error states need a recovery action (WCAG 3.3.1/3.3.3 spirit; usability).
  - Gap: if the invoices request fails, the Invoices and Written off panels render nothing (`tab === "invoices" && loaded`), there is no "Try again" button, and the copy says "Refresh the page to try again". On Takings and Payouts a failed list load hides the whole record form (`!readOnly && loaded`), so the owner cannot record takings at all.
  - Fix: add a "Try again" button next to each load error calling the loader; render the record form even when the list failed.
  - Evidence: `page.tsx:62,86,89`; `TakingsSection.tsx:136,188`; `PayoutsSection.tsx:127,177`; `sales.json` `loadError`.
- D-sales-P1-5
  - Standard: do not let a person do work that will be refused (usability; error prevention).
  - Gap: view-only people see the full "New invoice", "Record takings" and "Record a payout" forms and discover they cannot save only when a POST returns 403; `readOnly` starts as false.
  - Fix: return the viewer's capability with the first GET (or a small `/capabilities` read) and set `readOnly` before rendering forms; keep the 403 handler as a safety net.
  - Evidence: `page.tsx:28,50`; `InvoicesSection.tsx:137`; `sales-api.ts:23-27`.
- D-sales-P1-6
  - Standard: no unintended 2-D scrolling (WCAG 1.4.10).
  - Gap: the populated Sales captures are 705 px wide on both phones while the empty ones are 390/412; the measurement says no page overflow. If the capture is right, the page pans sideways on a phone and the fixed bottom nav spans only the left 390 px. Confirmed by the corrected measurement (scrollWidth 705 against a 390 or 412 viewport); the table sits in an `overflow-x: auto` wrapper, so the wrapper is not containing it.
  - Fix: reproduce on a device; if confirmed, add `min-width: 0` on `.page-card` / `.panel` and `max-width: 100%` on `.tableWrap`, then re-measure `document.scrollingElement.scrollWidth`.
  - Evidence: `sales-iphone-390.png` and `sales-android-412.png` (705 x 2232) vs `sales-empty-iphone-390.png` (390 x 1832); measurement `overflow: false` but `overflowOffenders` listed.

**P2**

- D-sales-P2-1 Standard: show what needs chasing. Gap: status is only "Unpaid / Part paid / Paid"; an invoice past its due date looks the same as a new one, and the list has no sort, search or filter. Fix: add an "Overdue" pill tone (due date before today and outstanding > 0) and a filter "Still owed". Evidence: `invoice-status.ts:5-9`, `sales.json` `status`.
- D-sales-P2-2 Standard: one money basis per screen. Gap: invoice lines are "Amount before GST", takings are "Amount taken, GST included", credit notes are "GST included". An owner moving between tabs can enter the wrong basis. Fix: show the basis in the column header and the live total of each form ("GST in it" for takings as for the table). Evidence: `sales.json` `invoices.lineAmount`, `takings.amount`, `detail.credit.amount`.
- D-sales-P2-3 Standard: heading order (WCAG 1.3.1). Gap: "Line 1" is an `<h3>` at the same level as "New invoice" `<h3>`, and "Row n" in takings likewise. Fix: make line/row titles `<h4>` or plain `<strong>`. Evidence: `InvoicesSection.tsx:139,162`; `TakingsSection.tsx:190,201`.
- D-sales-P2-4 Standard: ARIA reference validity. Gap: every tab has `aria-controls="sales-panel-<key>"` but only the active panel exists in the DOM; the `tabpanel` has no `tabIndex=0`. Fix: render all four panels (hidden) or drop `aria-controls` on inactive tabs. Evidence: `page.tsx:74,85`.
- D-sales-P2-5 Standard: confirmation of result near the action. Gap: "Invoice INV-0004 created..." appears below the Create button, while the new row appears in the table above, off-screen on a phone. Fix: after success scroll the status into view / focus it and highlight the new row for a moment. Evidence: `InvoicesSection.tsx:194`.
- D-sales-P2-6 Standard: empty cells carry no meaning. Gap: Takings and Payouts "Status" column is blank for every normal row, and cancelled rows keep their amounts un-struck. Fix: show "Recorded" or hide the column unless a row is cancelled; strike-through amounts of cancelled rows. Evidence: `TakingsSection.tsx:169`, `PayoutsSection.tsx:157`.
- D-sales-P2-7 Standard: do not couple UI to server English. Gap: rejected-line reasons are translated only if the server string equals `"date or amount could not be read"` or `"amounts do not add up"`; anything else (and the Spanish UI) shows raw English. Fix: return reason codes. Evidence: `PayoutsSection.tsx:116`.
- D-sales-P2-8 Standard: avoid redundant eyebrow (anti-slop). Gap: eyebrow "SALES" above h1 "Sales" repeats the title. Fix: drop the eyebrow or use it for the business name. Evidence: `sales-desktop-1280.png`, `page.tsx:58-59`.
- D-sales-P2-9 Standard: creating an invoice consumes a sequential number. Gap: "Create invoice" issues immediately with no review step; the exact GST is shown only after creation (copy says so), so a typo costs a cancellation. Fix: show an estimated GST line when the business is GST-registered, or a one-line "Check before you create" summary. Evidence: `InvoicesSection.tsx:187-190`, `sales.json` `invoices.gstNote`.
- D-sales-P2-10 Standard: tabs wrapping. Gap: at 390 px the four tabs wrap to two rows with "Written off" alone on the second row (96 px of header). Fix: allow horizontal scroll with `scroll-snap` or shorten to "Lost". Evidence: `sales-iphone-390-fold.png`, `sales.module.css:300`.

### 5. Mobile-specific problems

iOS (Safari and Chrome on iOS; both are WebKit; source-inferred, not run)
- Native `window.confirm` for "Cancel takings/payout" is used; in a home-screen web app it works but cannot show the amount in bold; acceptable, but note it blocks the page. (`TakingsSection.tsx:114`)
- `type=date` and `type=month` inputs: Safari renders an empty date field with the placeholder-less chip; the field keeps `min-height: 44px`, so it stays tappable. Source-inferred.
- `inputMode="decimal"` shows a keypad without a minus sign; not an issue on Sales (all positive), but see D-gst-P0-1 and D-pay (hours).
- Fixed bottom nav (`position: fixed; bottom: 0`) with the keyboard open: on iOS the fixed bar stays at the layout-viewport bottom, so while typing the last field (amount of line 1, Create invoice) the 54 px bar can sit between keyboard and field; the `padding-bottom: calc(96px + env(safe-area-inset-bottom))` gives scroll room. Source-inferred. `env(safe-area-inset-bottom)` is 0 unless `viewport-fit=cover` is set; there is no viewport export in `src/app/layout.tsx` (D-shell-P2-1).
- `.app-shell { min-height: 100vh }` (`SHELL:107`) uses `vh`, not `dvh`; only min-height, so no clipped content.

Android (Chrome and Samsung Internet)
- Same table clipping at 412 px as at 390 (`overflowOffenders` right 769 on `sales/android-412`); invoice detail line table fits at 412 but not at 390 (see Invoice detail).
- Samsung Internet "dark mode for websites" or Chrome force-dark: the app declares `color-scheme: light` only (`SHELL:103`) and hard-codes white and teal backgrounds. Behaviour under forced darkening is unverified; teal buttons `#0b7772` with white text (5.4:1) could invert unpredictably.
- Text scaling (Android "Font size" 130 percent+): body text and `rem` sizes scale; the bottom nav labels are `.6rem` (9.6 px, `minTextPx: 9.6`) and already break inside words at 100 percent ("Document/s", "Movement/s" in every mobile shot). At 130 percent it gets worse because `overflow-wrap: anywhere`.
- Back button: leaves Sales when on Takings (D-sales-P1-3). The system back button after "PDF" (new tab) returns correctly.
- Keyboard covering fixed elements: Chrome Android resizes the visual viewport only, the fixed bar is hidden behind the keyboard rather than pushed up; source-inferred.
- 390 vs 412: identical heights (docHeight 2232 both), same offenders.

### 6. Empty and error states
- Populated vs empty: `sales-iphone-390.png` vs `sales-empty-iphone-390.png`. Empty shows "No invoices yet. Create the first one below." (good, with the form directly beneath) and drops the "Still owed" line. The empty copy is a muted paragraph with no icon or action button; the action is the form 400 px lower on mobile.
- Seen: empty list. Missing from screenshots: Takings/Payouts/Written off empty messages (exist in source, F10/F16/F21/F25), load-error alert (no retry, D-sales-P1-4), read-only notice (appears late, D-sales-P1-5), server validation errors (exist, `role=alert`).
- Missing: a loading placeholder for the table (only a text line in the header card, `page.tsx:63`), a "no results" state (there is no search), an offline message (`callApi` maps a network failure to the generic error text).

---

## Page 2: sales-invoice-detail (`/business/<id>/sales/invoices/<invoiceId>`)

### 1. Purpose for the owner
Look at one invoice or credit note (what was charged, what is still owed) and correct it: issue a credit note, cancel it, write it off, or accept GST relief on a written-off one.

### 2. Functions on the page (inventory)

Page (`.../invoices/[invoiceId]/page.tsx`)
- F1 Back link "LedgerHarbour / Sales" to `/sales`.
- F2 Load invoice `GET /sales/invoices/<id>`; for a credit note also load the original (`creditForId`). States: loading (`role=status`), not found (text), other errors (`role=alert`, mapped sentence).
- F3 Header: eyebrow, h1 "Invoice INV-0001" / "Credit note CN-0001", status pill, "Credit for INV-000n" with a link to the original.
- F4 Details list: Customer, Invoice date, Due (invoices only), Reference, Notes (when present).
- F5 "Open the PDF" button (new tab).
- F6 Lines table (Description, Before GST, GST, Total; credit notes shown negative; scroll region).
- F7 Totals list: Before GST, GST, Total; for issued invoices also Taken off by credit notes, Paid so far, Still owed.
- F8 Written-off note with date, net lost, GST waiting and relief date.
- F9 "What you can do" section (hidden when read-only), each card shown only when allowed (`InvoiceActions.tsx:27-30`):
  - F9a Issue a credit note: date (min = invoice date), amount incl. GST (optional, empty means everything left), reason (optional, max 1000); success sentence "Credit note CN-n issued".
  - F9b Cancel invoice: date; `window.confirm`; "only possible while nothing has been paid or taken off".
  - F9c Write off what is still owed: date (min = invoice date), button shows the amount; `window.confirm` with amount.
  - F9d Accept GST relief: date (min = written-off date); shown only when GST is waiting.
  - Each form: busy "Working...", all inputs disabled, error `role=alert` with id, polite status region for the result, page reloads data after success.
- F10 "There is nothing more to do with this document." when no action applies.
- F11 Read-only notice after a 403.

### 3. What works
- The numbers are laid out in the right order for a non-accountant: header, who/when, lines, totals ("Still owed" last and emphasised with a top rule), then actions (`sales-invoice-detail-iphone-390.png`).
- Each action carries a sentence that explains its consequence ("Cancelling reverses it as if it had never been sent. This is only possible while nothing has been paid or taken off"), and the two irreversible ones ask for a native confirmation that repeats the amount.
- Actions are filtered by state, so the page never offers an impossible action (`InvoiceActions.tsx:27-30`); button label for write-off carries the exact amount.
- Inputs are 44 px high, 16 px text (`inputsUnder16px: 0`), definition lists and headings are semantic; table has caption and scoped headers.
- No console errors or failed requests in any shot.

### 4. Problems

**P0**: none found.

**P1**
- D-inv-P1-1
  - Standard: reduce cognitive load; one clear next step (impeccable critique: hierarchy and choice overload).
  - Gap: on an unpaid invoice three full forms are stacked open (credit note, cancel, write off), about 1,100 px of 2,559 px on a phone. Nothing says which one the owner needs ("customer refunded", "I sent it by mistake", "they will never pay") and the primary teal button is "Issue credit note" while the two destructive actions use the quieter coral secondary style, so the visual weight points to the wrong choice.
  - Fix: show three short question rows ("The customer is owed a refund or discount", "I sent this by mistake", "The customer will not pay") as `<details>` or a tab strip, each expanding its form; keep the existing hints and confirms.
  - Evidence: `sales-invoice-detail-iphone-390.png` (actions block 1100 px to 2200 px), `InvoiceActions.tsx:77-128`.
- D-inv-P1-2
  - Standard: do not show controls that will be refused (same as D-sales-P1-5).
  - Gap: view-only people see all action cards until a 403.
  - Fix: pass capability from the loader.
  - Evidence: `page.tsx:24,125,128`.

**P2**
- D-inv-P2-1 Standard: no clipped data (1.4.10). Gap: the 4-column lines table is 394 px wide at 390 (`overflowOffenders: table right 394`), the "Total" column header shows as a lone "T" and per-line totals are cut. Fix: below 650 px stack each line (description, then Before GST / GST / Total as a small list). Evidence: `sales-invoice-detail-iphone-390.png`; measurement `sales-invoice-detail/iphone-390`. (At 412 the table fits: no offender on `android-412`.)
- D-inv-P2-2 Standard: the field with an error should be marked. Gap: date inputs have no `aria-invalid` when empty (`requireDate` sets an error but only the amount field and none of the other date fields get `aria-invalid`); the credit error is attached to the amount input although the date may be the cause. Fix: set `aria-invalid` and `aria-describedby` on the field that failed. Evidence: `InvoiceActions.tsx:41-45,85,89,108,122,136`.
- D-inv-P2-3 Standard: how does it become Paid? Gap: "Paid so far £0.00" has no hint that payments are matched on the bank page (the error copy does say it: "Undo the match on the bank page first"). An owner expecting a "Mark as paid" button finds none. Fix: one hint line under the totals with a link to the bank page. Evidence: `sales-invoice-detail-iphone-390.png`, `sales.json` `errors.INVOICE_HAS_RECEIPTS`.
- D-inv-P2-4 Standard: result visible after the action. Gap: after "Cancel it" the pill at the top changes and the forms vanish, but the confirmation line sits inside the now-empty actions card and the viewport stays where it was. Fix: focus the status message and scroll it into view. Evidence: `page.tsx:129`, `InvoiceActions.tsx:73`.
- D-inv-P2-5 Standard: error recovery. Gap: a failed load shows a red sentence only; "not found" has no link other than the top back link. Fix: add "Try again" and "Back to Sales" buttons inside the error card. Evidence: `page.tsx:54`.
- D-inv-P2-6 Standard: link naming. Gap: back link reads "LedgerHarbour / Sales" on both the list and the detail page, but on the list it goes to the dashboard and here to the list; "LedgerHarbour /" is not a breadcrumb that links home. Fix: "Back to Sales" on the detail page, "Back to dashboard" on the list. Evidence: `page.tsx:56` (list), `page.tsx:53` (detail).

### 5. Mobile-specific problems

iOS (source-inferred)
- Four date inputs in one page of stacked forms; each is 44 px high with 16 px text, so no zoom; Safari date wheel appears in a sheet that covers the fixed nav.
- `window.confirm` for cancel and write-off: works; the dialog title shows the page origin on iOS.
- PDF opens with `target="_blank"` and `rel="noopener"`; in iOS Safari it opens a new tab with the system viewer; Back returns. Fine.

Android
- 412 px: the lines table fits; at 390 it does not (see D-inv-P2-1), so the iPhone shot is the worse case.
- Same dark-mode, text-scaling and nav-label concerns as Sales (nav labels 9.6 px; `textUnder12px: 14`).
- Fixed nav with keyboard open while typing the credit-note reason: source-inferred, the field may sit behind the nav until the browser scrolls; bottom padding of 96 px helps.

### 6. Empty and error states
- Seen: populated only (the empty business has no invoice, so no empty shot exists for this route).
- Source: loading line, not-found sentence, mapped errors, "nothing more to do", read-only notice. Missing: retry button, a credit-note view of "original invoice not found" (the link silently disappears, `page.tsx:64`), an offline message.

---

## Page 3: gst (`/business/<id>/gst`)

### 1. Purpose for the owner
Tell a GST-registered owner what they owe or can reclaim for a period, whether the books are ready to file, and let them record corrections to earlier returns. The return is filed by the owner on the Revenue Jersey site; nothing is sent from here.

### 2. Functions on the page (inventory)
- F1 Back link "Back to invoices" to `/business/<id>/invoices` (the review screen, not Sales).
- F2 Header: eyebrow "GST", h1 "GST return", description; messages for forbidden (403), not found (404, text) and load error (`role=alert`).
- F3 Load: `GET /gst/returns` (with `?from&to` when navigating); `loading` state; "Updated at hh:mm" status (polite live region) and a "Refresh" button, both at the bottom of the page.
- F4 Period card: "Previous period" and "Next period" buttons (next disabled when the period ends today or later; both disabled while loading), the date range, "The return is due by <date>", "no due date" message, "This business is not registered for GST in this period" note, and the sentence "For this period you owe / you can get back / there is nothing to pay £x" with an "How was this worked out?" link.
- F5 The eight boxes table: Box number, What it holds, Amount, Entries (count of entries behind the box), box 8 emphasised, an Explain link per box (8 links `figureKey gst.box.n`).
- F6 "Can you go ahead?" card: verdict "Ready to review" / "Fix these first", hint sentence, blocker list (uncoded lines, bank not reconciled, tray not empty, not supported; detail text per blocker; link "Open the tray" to Movements > import for two of them), "Things to check" warnings (merged and de-duplicated).
- F7 "Compared with the previous period" table (8 rows, This period / Previous period / Change), hidden when there is no previous period.
- F8 Annual accounting card (annual return due date, interim payment due date) when the scheme is annual.
- F9 "Outside what the app can prepare" card with the reason and a line saying a handoff pack can be downloaded (text only, no link).
- F10 Corrections list: description, corrected period, "£x more/less GST than was filed", box, routing text (carried to this return / carried to return for ... / waiting for Revenue Jersey / reported on), and "Mark as reported" button (only for waiting items) = `PATCH /gst/corrections/<id>` with `reportedOn = today`; error alert; success notice.
- F11 Add a correction form: Period start, Period end (dates), What was wrong (max 500, hint), GST difference in pounds (signed, hint "-250.00"), Box that was wrong (select Box 6 / Box 7), submit "Add correction" = `POST /gst/corrections` with idempotency key, one generic validation message (`role=alert`), save error, success notice (carried vs waiting), form reset, reload.
- F12 `ExplainLink` components (links to `/business/<id>/explain/<key>`): settlement, boxes 1 to 8.

### 3. What works
- The answer to "what do I owe" is the first large text under the period (`gst-iphone-390-fold.png`: "For this period you owe £46.69 in GST." at 1.2 rem, 850 weight, `gst.css:8`), still above the bottom nav at 390 x 844.
- Honest framing: the description states the return is filed on the Revenue Jersey site and nothing is sent; the readiness card says what must be fixed before; corrections are routed with plain explanations.
- Tables are properly marked up (caption, `scope`), right-aligned tabular numerals (`gst.css:6`), and money uses `Intl.NumberFormat` GBP with grouping.
- Inputs are 44 px, 16 px text; `aria-describedby` ties hints to the description and amount inputs (`page.tsx:325,330`); the correction form has `aria-labelledby`.
- Idempotency key on the correction POST; sensible empty text "No corrections yet."
- No console errors or failed requests.

### 4. Problems

**P0**
- D-gst-P0-1
  - Standard: an input must allow the values the task needs (WCAG 3.3.2 spirit; task completion).
  - Gap: the correction amount must be negative when less GST was due than filed ("-250.00", hint in `amountHint`), but the field uses `inputMode="decimal"`. The iOS decimal keypad has no minus key and there is no way to switch to the full keyboard, so an iPhone owner cannot enter a negative correction (source-inferred, WebKit not run). Android keyboards usually offer "-" on the decimal pad, not verified.
  - Fix: replace the sign convention with a radio pair "GST was too high / too low" plus a positive amount, or use `inputMode="text"` with `pattern="-?[0-9]*\.?[0-9]*"`; keep the validation and the sign sent to the API unchanged.
  - Evidence: `PAGE_GST:330` (`inputMode="decimal"`), `en/gst.json` `corrections.form.amountHint`, `gst-iphone-390.png` form at the bottom.

**P1**
- D-gst-P1-1
  - Standard: deep links must land where they say (usability; WCAG 3.2.x consistency).
  - Gap: the inbox/calendar items link to `/gst?from=<date>&to=<date>` for a specific return (`src/modules/gst/registration.ts:40,62`), but the page calls `load()` with no period on mount and never reads the query string. The owner tapping "GST return for Jul 1 to Sep 30" lands on the default period.
  - Fix: read `from` and `to` with `useSearchParams` and pass them to the first `load(period)`; update the URL when the period buttons change.
  - Evidence: `PAGE_GST:59-77` (no `searchParams` use), `registration.ts:40`.
- D-gst-P1-2
  - Standard: instructions must be actionable.
  - Gap: for a business outside what the app can prepare the card says "You can download the handoff pack and pass it to your accountant", but the page has no link or button; the route exists (`src/app/api/businesses/[businessId]/filings/handoff/route.ts`, and the Filings page).
  - Fix: add a "Download handoff pack" link (`min-height: 44px`) next to the sentence, pointing to the filings handoff.
  - Evidence: `PAGE_GST:273`, `en/gst.json` `scheme.handoff`.
- D-gst-P1-3
  - Standard: clear status for the situation (hierarchy; do not invite filing when not registered).
  - Gap: for a business that is not registered the page still shows the full eight-box return, "Can you go ahead? Ready to review" and the correction form. The only signal is a muted sentence in the period card (`page-empty`, `#49636b`) followed by "For this period there is nothing to pay".
  - Fix: when `registered` is false show a single card ("Not registered for GST, nothing to file"), and collapse boxes, review and corrections behind "Show figures anyway".
  - Evidence: `gst-empty-iphone-390.png`, `PAGE_GST:151,362-370`.
- D-gst-P1-4
  - Standard: lists of tasks need an action per item; no duplicated text (impeccable: clarity).
  - Gap: in "Fix these first" each blocker repeats itself ("Some money in this period has no category yet. Open the tray Some money in this period has no category yet.", "... 6 statement lines are waiting for a code" is fine but the first repeats the label), and "A bank account is not matched to its statement..." has no link at all. Of 3 blockers in the shot only 2 can be acted on.
  - Fix: show `detail` only when it adds information (hide when equal to the label); add a link to the bank page for `bank_not_reconciled`; make the verdict card the first card after the owe sentence (see D-gst-P1-6).
  - Evidence: `gst-desktop-1280.png` ("Fix these first" list), `PAGE_GST:200-209`.
- D-gst-P1-5
  - Standard: link purpose (WCAG 2.4.4) and target size.
  - Gap: nine identical links "How was this worked out?" (8 boxes + settlement) with no hidden context; each is 146 x 16 px (measured), set at `.8rem` (12.8 px).
  - Fix: append `<span class="sr-only">: Box 6, GST on your sales</span>` inside the component and give the link `min-height: 44px; display: inline-flex; align-items: center`; on mobile move it under the label (already wraps) as a full-width row.
  - Evidence: `smallTargetSamples` `a.experience_explainLink` 146 x 16 in `gst/iphone-390`; `src/modules/experience/ui/ExplainLink.tsx:11-14`; `experience.module.css:45`.
- D-gst-P1-6
  - Standard: put the decision before the detail (D1).
  - Gap: "Can you go ahead?" comes after the eight-box table. On a phone the verdict and the blockers start at about y 1,700 of 3,792 (`gst-iphone-390.png`); an owner who reads "you owe £46.69" can believe the figure is final while three blockers exist below.
  - Fix: order: period card, verdict card, boxes, comparison, corrections; or show a one-line badge ("Not ready: 3 things to fix") inside the period card.
  - Evidence: `gst-iphone-390.png`, `PAGE_GST:364-369`.
- D-gst-P1-7
  - Standard: trustworthy numbers.
  - Gap: the Entries column shows "0 entries" for box 3 (£933.81) and box 8 (£46.69) because derived boxes have no `lines`; the owner reads "money with no entries behind it".
  - Fix: for derived boxes show "Worked out from boxes 1 and 2" / "Box 6 minus box 7" instead of a count.
  - Evidence: `gst-desktop-1280.png` rows 3 and 8, `PAGE_GST:176,182`.

**P2**
- D-gst-P2-1 Standard: no clipped data. Gap: at 390 the box table is 405 px wide (`gst/iphone-390 table.gst-table right 405`), the Entries column is cut ("4 e", "0 entri"); at 412 it fits (no offender). Fix: hide Entries below 450 px or move the count under the label. Evidence: `gst-iphone-390.png`, `gst-empty-iphone-390.png`.
- D-gst-P2-2 Standard: feedback near the control. Gap: tapping Previous/Next period changes the whole page but the only feedback ("Loading the return...") is in a live region at the bottom of the page; there is no `aria-busy` on the cards. Fix: put the status line inside the Period card under the buttons and set `aria-busy` on the content wrapper. Evidence: `PAGE_GST:147-149,375`.
- D-gst-P2-3 Standard: form errors per field. Gap: one message "Fill in the period, a short description and the amount." for four fields; no `aria-invalid`, no focus move; the real constraint "the period must already be over" appears only after a failed save. Fix: validate per field with `aria-invalid` + `aria-describedby`, state the period rule in the hint under the dates. Evidence: `PAGE_GST:87,312-340`, `gst.json` `saveError`.
- D-gst-P2-4 Standard: undoable or confirmed actions. Gap: "Mark as reported" saves today's date on one tap, no confirmation and no undo. Fix: confirm with the date shown or add "Undo" for 10 seconds. Evidence: `PAGE_GST:120-139,295`.
- D-gst-P2-5 Standard: Jersey local date. Gap: `today()` uses `toISOString()` (UTC); between 00:00 and 01:00 British Summer Time the "next period" lock, correction date and reported-on date are one day behind. Fix: use `en-CA` local date as `sales/money-format.ts:30` already does. Evidence: `PAGE_GST:21`.
- D-gst-P2-6 Standard: jargon. Gap: "tray" (never defined on this page), "small-error limit", "entity sales" in box 2, "Revenue Jersey" without link. Fix: define "tray" in the link text ("Open the Movements tray") and add one line for the small-error limit with the figure. Evidence: `gst.json` `review.fixTray`, `corrections.hint`, `boxes.labels.2`.
- D-gst-P2-7 Standard: orientation. Gap: back link goes to "Back to invoices" (the document review screen), while Sales and Payroll back links go to the dashboard; the comparison table lists only "1..8" without names. Fix: "Back to dashboard"; show short box names in the comparison. Evidence: `PAGE_GST:352`, `gst-desktop-1280.png`.
- D-gst-P2-8 Standard: disabled state clarity. Gap: "Next period" disabled is `opacity: .58` text `#315b60` (about 2.8:1) and gives no reason. Fix: keep disabled but add a `title`/visible "This period has not ended yet". Evidence: `SHELL:153`, `gst-iphone-390-fold.png`.

### 5. Mobile-specific problems

iOS (source-inferred)
- Negative amounts cannot be typed on the decimal pad (D-gst-P0-1).
- Two `type=date` fields with no value show `mm/dd/yyyy` placeholder in the capture; on a UK-region iPhone Safari shows the device format; there is no `max` attribute to stop future dates.
- `select` for box uses the native wheel; fine, 44 px.
- The "Refresh" button and the "Updated at" line are at the very bottom, behind the 96 px bottom padding; they are not covered (`hiddenBehindNav.contentOverlapPx: 0`).

Android
- At 412 the boxes table fits, at 390 it clips; Android sees the better layout.
- Explain links 16 px high are hard to hit with a thumb (measurement). Same text-scaling and dark-mode remarks as Sales.
- Back button: the period navigation does not push history, so Back leaves GST in one step (fine) but loses the period; with D-gst-P1-1 fixed, Back would walk periods, which is also acceptable.
- Fixed bottom nav hides Sales, GST and Payroll on phones (D-shell-P1-3), so the usual path to this page on Android is via Inbox/Calendar items, which then ignore the period (D-gst-P1-1).

### 6. Empty and error states
- Seen: empty business (not registered): `gst-empty-iphone-390.png` shows zero boxes, "Ready to review", "No corrections yet." with the not-registered note easy to miss (D-gst-P1-3).
- In source: forbidden, not found, load error (`role=alert`, retry available through the bottom Refresh button), correction errors (alert), mark-reported error (alert), "no due date" message.
- Missing: loading placeholder for the cards (first paint shows only the header card), a clear message when `data` is null after a failure (the bottom Refresh button is the only recovery and it is below an empty page), and any offline copy.

---

## Page 4: payroll (`/business/<id>/payroll`)

### 1. Purpose for the owner
Keep a list of employees, work out the monthly pay run (pay, income tax, social security), put it in the books, give employees payslips, and get the rows for the monthly employer return. The page never pays anyone.

### 2. Functions on the page (inventory)
- F1 Back link "LedgerHarbour / Staff pay" to the business dashboard.
- F2 Header: eyebrow, h1 "Staff pay", description; states: forbidden (text), load error (`role=alert`); a polite status line that carries every error and the import success message.
- F3 Load: `GET /payroll/employees` and `GET /payroll/runs` in parallel (runs reversed so newest first). While loading nothing is rendered below the header.
- F4 Employees list: name, pay basis and amount (`£2400.00`), "Numbers on file / Numbers missing", payment method, hint "No rate notice: the standard rate is used"; empty state "No employees yet."
- F5 Add an employee form (native `required` on name and amount, no `noValidate`): Full name, TIN, Social security number (both `autoComplete=off`, optional), Paid by (select salary/hourly), Monthly salary or Hourly rate, Income tax rate %, Rate notice date, Payment method (bank transfer, cash, cheque), Contract (full time, part time, zero hours), Owner-director checkbox, Shareholding % (only when director); POST `/payroll/employees` with idempotency key; on error one sentence in the status line (period locked, identifiers missing, or generic).
- F6 Pay runs list (newest first): period, source (Imported / Calculated), status (Not yet in your books / In your books / Cancelled), five figures each with an Explain link (Pay before deductions, Income tax, Your staff's social security, Your social security, Pay to staff), per-employee warnings (no rate notice, rate notice old, below minimum wage, below minimum earnings, director class 2).
- F7 Run actions: "Add to my books" (draft only) and "Cancel this run" (not void), both POST with no confirmation; payslip links per employee for calculated runs (`/payroll/runs/<id>/payslips/<employeeId>`, same tab).
- F8 Payments note ("Pay your staff and the two monthly payments from your own bank. This page never moves money.").
- F9 New pay run form: Month (`type=month`), Pay date, an "Include: <name>" checkbox per active employee, Hours for hourly employees; "Calculate" posts a draft with a run id (idempotent); does nothing when no employee is ticked.
- F10 Import a summary: textarea for the monthly CSV (columns employee, gross, itis, primary, secondary, net), "Add the summary"; success "The summary is in your books."
- F11 Monthly employer return: Month, "Show the rows" (`GET /payroll/employer-return?month=`), rows as definition lists, masked-numbers note, empty message.

### 3. What works
- Plain copy for the hard concepts at section level: "This page never pays anyone: you pay your staff and the authorities yourself", draft vs "In your books" statuses, "Pay to staff" for net pay (`payroll.json`).
- Idempotent employee and run creation (`employeeKey`, `runId`: `page.tsx:29,31,81,87`), which makes retries safe.
- Warnings are specific and per person (`copy.warnings`), shown beside the run, not hidden.
- Numbers never pass through floating point on the client (`formatPence`), and all inputs have visible labels, 44 px height and 16 px text (`inputsUnder16px: 0`).
- Sensitive TIN/SSN fields turn off autofill, and the return view masks numbers by role with an explanation.
- No console errors or failed requests.

### 4. Problems

**P0**
- D-pay-P0-1
  - Standard: a flow the page starts must be completable on the page.
  - Gap: TIN and SSN are optional when adding an employee; an employee saved without them shows "Numbers missing", and the employer return then fails for the whole month with "Some employees have no tax or social security number" (`IDENTIFIERS_MISSING`, `src/modules/payroll/employer-return.ts:56,74`). The page has no way to add the numbers, edit an employee or deactivate one: the API has `PATCH /payroll/employees/<id>` and `/identifiers`, but the page only POSTs new employees, and the copy `employees.keepStored` ("Leave empty to keep the number on file") is never used. The only way out is to add a duplicate employee.
  - Fix: add an "Edit" button per employee that opens the same form pre-filled (numbers masked, "Leave empty to keep the number on file"), saving with `PATCH`; make "Numbers missing" a link to that edit form; add "Stop paying this person" (`isActive=false`).
  - Evidence: `PAGE_PAY:121-134` (no edit control), `:56-62,99` (`fail` after `showReturn`), `src/app/api/businesses/[businessId]/payroll/employees/[employeeId]/route.ts` (PATCH exists), `en/payroll.json` `employees.keepStored`, `blockedError`.

**P1**
- D-pay-P1-1
  - Standard: the primary monthly task first (D1).
  - Gap: the page order is employees, a nine-field add-employee form, then pay runs; the monthly job "New pay run" is about 1,700 px down at 390 (payroll-iphone-390.png: the "Calculate" button is at about y 1,880 of 4,402). Most visits are "run this month".
  - Fix: order: current month pay run (create or latest draft with "Add to my books"), previous runs, employees (collapsed "Add an employee" disclosure), import, employer return; add a section index at the top on mobile.
  - Evidence: `payroll-iphone-390.png`, `PAGE_PAY:121-202`.
- D-pay-P1-2
  - Standard: errors must be noticeable, near the action and not styled as success (WCAG 3.3.1, 1.4.1).
  - Gap: every failure ("That could not be saved...", "That month is closed...", "Some employees have no tax or social security number") is written to one line in the header card at the top, styled `.page-feedback` (teal `#075b57`, the success colour) and announced as polite `role=status`. A phone user pressing "Save employee" at y ~900 or "Show the rows" at y ~3,900 sees nothing change.
  - Fix: render errors inside the section whose action failed, with `role="alert"` and `.page-error` (`#913f35`, 7.1:1 on white), plus an icon or the word "Error"; keep a success line for success.
  - Evidence: `PAGE_PAY:51-54,116`, `SHELL:154-155`.
- D-pay-P1-3
  - Standard: no silent no-ops.
  - Gap: "Calculate" with no employee ticked does nothing (`lines.length > 0 &&`) and shows no message. On the empty business the pay run form is shown with only "Month", "Pay date" and a "Calculate" button, with no explanation that employees must exist first.
  - Fix: disable "Calculate" with a hint "Tick at least one person" or show a validation message; when there are no employees replace the form with "Add an employee first" and a link to the form.
  - Evidence: `PAGE_PAY:87`, `payroll-empty-iphone-390.png`.
- D-pay-P1-4
  - Standard: confirm consequential actions consistently.
  - Gap: "Add to my books" (posts the run to the ledger) and "Cancel this run" (reverses it) fire immediately on tap, with no confirmation, no disabled state and no result message, whereas the Sales page confirms every cancel with `window.confirm`. The two buttons sit side by side at full width on mobile (primary teal and tertiary), 8 px apart.
  - Fix: add a confirm for both (state the month and the amount "Pay to staff £1,728.00"), disable while the request runs, show "In your books" confirmation in the card.
  - Evidence: `PAGE_PAY:182-183`, `SHELL:279` (`.page-actions button { flex: 1 1 100% }`), `payroll-iphone-390.png`.
- D-pay-P1-5
  - Standard: prevent double submission.
  - Gap: no submit in the page has a busy or disabled state (employee save, Calculate, post, void, import, return); the import and post/void calls have no idempotency key, so a double tap can import the summary twice.
  - Fix: add a `busy` state like Sales (`Working...`, disabled controls) and a key for `/imports`.
  - Evidence: `PAGE_PAY:56-62,64-101` (no `disabled`, no pending state).
- D-pay-P1-6
  - Standard: loading and error recovery.
  - Gap: until the data arrives the page shows only the header card (the `status` "loading" renders nothing); on a failed load there is a red sentence but no retry button.
  - Fix: "Loading staff pay..." line with `role=status`; "Try again" button on the error.
  - Evidence: `PAGE_PAY:24,114-115,119`.
- D-pay-P1-7
  - Standard: plain language for non-accountants.
  - Gap: the five run figures say "Your staff's social security" and "Your social security", which only differ by a possessive and sit next to each other; the import hint exposes raw column names "employee, gross, itis, primary, secondary and net". An owner cannot tell employee from employer contributions or what "itis" is.
  - Fix: "Social security taken from staff pay" and "Social security you pay as employer"; in the import hint name the columns in words ("income tax", "staff social security", "employer social security") and offer a downloadable template.
  - Evidence: `en/payroll.json` `runs.contributions`, `runs.employer`, `import.description`; `payroll-iphone-390.png`.
- D-pay-P1-8
  - Standard: target size; checkbox hit area.
  - Gap: the "Include: <employee>" and "Owner-director" checkboxes are 13 x 13 px (`smallTargetSamples`: `input` 13 x 13, twice on populated), with a label line about 22 px high; one per employee in a list.
  - Fix: use the `.money-kind label` pattern (`min-height: 44px; input 20px`, `SHELL:245-246`) for these labels.
  - Evidence: `smallTargetSamples` in `payroll/iphone-390` and `payroll-empty/iphone-390`; `PAGE_PAY:159,196`.

**P2**
- D-pay-P2-1 Standard: consistent number format. Gap: payroll prints `£2400.00` (no thousands separator, `pounds()` at `PAGE_PAY:15`; employee amounts are raw strings at `:128`) while Sales and GST print `£1,366.50`. Fix: reuse `poundsText` from `sales/money-format.ts`. Evidence: `payroll-iphone-390.png` ("£2400.00", "£1728.00").
- D-pay-P2-2 Standard: layout alignment. Gap: the employees and runs `<ul class="settings-items">` keep the browser's 40 px left padding (`.settings-items` has no `padding: 0`, `SHELL:215`), so the cards are indented and 40 px narrower than the form cards at 390; separators "·" start each stacked line. Fix: `padding: 0; list-style: none` and render the three facts as a `dl`/chips instead of "· text". Evidence: `payroll-iphone-390-fold.png`, `PAGE_PAY:124-133`.
- D-pay-P2-3 Standard: consistent label weight. Gap: payroll labels are the whole `.money-field` (`<label class="money-field">text<input/></label>`), so the `.money-field > label` bold rule (`SHELL:243`) never applies and labels render in normal weight, unlike Sales and GST. Fix: use `<label>` + `<input>` inside a `div.money-field`. Evidence: `payroll-iphone-390.png` vs `sales-iphone-390.png`, `PAGE_PAY:138-160`.
- D-pay-P2-4 Standard: cognitive load. Gap: every run is a ~330 px card with five numbers stacked one per line; with a year of runs the page grows indefinitely. Fix: show the latest run expanded, older ones as one-line rows (period, pay to staff, status) with "Details"; 2-column figure grid. Evidence: `payroll-iphone-390.png`, `PAGE_PAY:170-188`.
- D-pay-P2-5 Standard: raw data keys. Gap: the employer return prints server column names as `dt` text and keys each row by `row["Name"]` (two employees with the same name collide); no copy button even though the copy says "the details to type into the online return". Fix: friendly labels, a "Copy" button per field (44 px) and a per-row key by employee id. Evidence: `PAGE_PAY:223-226`, `payroll.json` `return.description`.
- D-pay-P2-6 Standard: link behaviour disclosed. Gap: payslip links open the PDF in the same tab, unlike Sales PDFs (`target=_blank` with "opens in a new tab"); the link text "Payslip (PDF): Alex Example" is per employee and per run, mixed with the two buttons in one flex row. Fix: separate "Payslips" group below the buttons and open in a new tab with the same announcement. Evidence: `PAGE_PAY:184`, `InvoicesSection.tsx:126`.
- D-pay-P2-7 Standard: Jersey local date. Gap: default month, pay date and return month use `new Date().toISOString()` (UTC); in the first hour of the 1st (BST) the default month is last month. Fix: local date as `sales/money-format.ts:30`. Evidence: `PAGE_PAY:27,33`.
- D-pay-P2-8 Standard: input help. Gap: TIN and SSN fields have no format hint or length limit; salary and hourly fields have no "£" hint; rate and shareholding are bare decimals. Fix: add hints and `maxLength`, `£` in labels like Sales ("(£)"). Evidence: `PAGE_PAY:139-147`.
- D-pay-P2-9 Standard: native form validation without messages. Gap: the forms are not `noValidate` but only name, amount, CSV and month have `required`; failures show the browser bubble (different in Safari and Chrome); no `aria-invalid` handling. Fix: use the Sales per-field validation pattern. Evidence: `PAGE_PAY:137-161`.
- D-pay-P2-10 Standard: `type=month` support. Gap: `<input type="month">` is a text box in desktop Safari and Firefox (source-inferred); the format is not hinted. Fix: add a hint "YYYY-MM" or use two selects. Evidence: `PAGE_PAY:192,217`.

### 5. Mobile-specific problems

iOS (source-inferred)
- `type=month` and `type=date` open the iOS wheel in a bottom sheet covering the fixed nav; selected value shown as "December 2026" (seen in shots), fine.
- `inputMode="decimal"` is used for salary, hourly rate, hours, rate %, shareholding. Positive values only, fine.
- A long form (11 inputs in the employee form) with the keyboard open: the fixed 54 px bottom nav sits behind or beside the keyboard; the bottom padding handles the last field. The page is 4,402 px long on a phone, with no section index.
- Payslip PDF replaces the page in the same tab; iOS Back returns but React state (typed run form) is lost.

Android
- Same payroll content at 412 (docHeight 4,199 vs 4,402 at 390): the layouts match; the checkbox targets are 13 px on both.
- Samsung Internet forced dark: the `textarea` and `select` use `font: inherit` with white backgrounds; unverified.
- Text scaling at 130 percent: five-figure run cards grow taller; "Include: <name>" labels wrap; nothing is clipped (`overflow-wrap` is set on `.settings-item`).
- Back button: same as other pages, leaves Staff pay in one step.

### 6. Empty and error states
- Seen: `payroll-empty-iphone-390.png`: "No employees yet." and "No pay runs yet." (muted lines), the add-employee form open, a "Calculate" button with no employees (D-pay-P1-3), and the import and return forms always visible.
- In source: forbidden (text, not an alert), load error (alert, no retry), save errors in the top status line (D-pay-P1-2), "No pay was posted for that month".
- Missing: a loading state, field-level errors, a real empty-state action ("Add your first employee" button that focuses the form), and a "not an employer" explanation: `payroll/registration.ts:204` hides the nav item when `profile.employer` is false, but the page itself is reachable and works.

---

## Cross-page observations from this group

These apply to all four pages (shell, tokens, forms). IDs are listed here because they are shared; counts are included in the totals.

- **D-shell-P1-1: `<html lang="es">` hard-coded while the UI renders in English.** Evidence: `src/app/layout.tsx:15` (`lang="es"`), `src/app/(app)/layout.tsx` sets `locale = "en"`. Screen readers read English text with Spanish pronunciation (WCAG 3.1.1). Pages: sales, sales-invoice-detail, gst, payroll. Fix: set `lang` from the active locale (`en`/`es`); `en-GB` for English.
- **D-shell-P1-2: same document title on every page.** `metadata.title` is the Spanish string "LedgerHarbour | Control financiero por negocio" (`layout.tsx:4-7`), and the four pages are client components with no title of their own (WCAG 2.4.2). Browser tabs, history entries and screen reader page announcements are identical. Fix: `generateMetadata` in a server layout per route or `document.title` set from the h1; also translate.
- **D-shell-P1-3: Sales, GST and Payroll are missing from the phone navigation.** Their registrations are `mobile: false` (`src/modules/sales/registration.ts:21`, `gst/registration.ts:79`, `payroll/registration.ts:205`), and `@media (max-width: 650px)` hides `.shell-nav-desktop-only` (`SHELL:279`). The bottom bar shows only Upload, Invoices / review, Documents, Movements, Year, Settings, Inbox, Calendar (`sales-iphone-390-fold.png`). No link from the dashboard to these three pages was found in `src`; they are reachable on a phone only through Inbox/Calendar items. `MAX_MOBILE_NAV_ITEMS = 5` (`src/modules/registry/index.ts:29`) caps registered items. Fix: add a "More" item to the bottom bar that opens a list of all registered pages, or a "Money" dashboard section with these links.
- **D-shell-P1-4: desktop sidebar nav is cut off at 1280 x 800.** `.shell-aside { position: sticky; max-height: calc(100vh - 36px); overflow-y: auto }` (`SHELL:119`) scrolls inside itself; the list ends at "Sales" in `gst-desktop-1280.png`, `sales-desktop-1280.png`, so GST and Staff pay (and Contacts, Ledger, Reports, Filings) are below an unmarked inner scroll. Fix: make the nav `overflow: visible` with the page scrolling, or add a fade/scroll cue and group less-used pages.
- **D-shell-P1-5: low-contrast control boundaries.** Input border `#9fbab1` on white is 2.07:1 (`SHELL:144`), tertiary button border `#8ba6a0` 2.61:1 (`:151`), secondary border `#c48670` on `#fff7f2` 2.84:1 (`:149`); WCAG 1.4.11 asks 3:1 for the boundary that identifies a field or button. Text contrast itself passes everywhere checked (5.4 to 8.7:1). Fix: input border `#6f8f87` (or darker; about 3.4:1 on white); tertiary border `#6f8f87`.
- **D-shell-P1-6: shell targets and tiny type.** English/Español 54 x 29 and 58 x 29, Sign out 67 x 35, page-back link 21 px high (measurements, all pages). Bottom-nav labels are `.6rem` = 9.6 px (`minTextPx 9.6`, `textUnder12px: 14` on every mobile shot) and break inside words ("Document/s", "Movement/s", `SHELL:279` `overflow-wrap: anywhere`). Fix: nav labels >= 11 px with shorter words ("Docs", "Moves" is worse; use icons plus labels at `.68rem`, 5 items plus "More"), min 44 px targets for language/sign out/back link.
- **D-shell-P2-1: safe areas.** The nav uses `env(safe-area-inset-bottom)` but `src/app/layout.tsx` exports no `viewport` with `viewportFit: "cover"`, so the inset stays 0 in iOS standalone/landscape (source-inferred).
- **D-shell-P2-2: forced dark mode.** Only `color-scheme: light` is declared (`SHELL:103`); Samsung Internet's dark option and Chrome force-dark are unverified here; consider `<meta name="color-scheme" content="light">` in the head plus a test on a Samsung device.
- **D-shell-P2-3: eyebrow over h1 repeats the title and card-in-card nesting.** `SALES / Sales`, `GST / GST return`, `STAFF PAY / Staff pay` (`page-eyebrow`, `SHELL:141`); `.lineBox` (Sales) and `.actionCard` (invoice detail) are bordered boxes inside a bordered, shadowed `.page-card`. Pages: sales, sales-invoice-detail, gst, payroll.
- **D-shell-P2-4: US date order for a Jersey audience.** `dateText()` and GST `date()` use `Intl.DateTimeFormat(locale)` with locale `en`, giving "Nov 28, 2026" (`sales-desktop-1280.png`); use `en-GB` ("28 Nov 2026"). Pages: sales, sales-invoice-detail, gst; payroll shows raw ISO and `type=month` text.
- **Forms and money (all four).** Sales has the strongest pattern (per-field `aria-invalid`, `role=alert`, idempotency keys, busy state); GST has one generic message and no field marks; Payroll has native `required` only and no busy state. Money formats differ: `£1,366.50` (Sales, GST) vs `£2400.00` (Payroll); amount basis differs (before GST / GST included). Mobile tables (invoices 769 px, invoice lines 394 px, GST boxes 405 px at 390) clip without a scroll cue on sales, sales-invoice-detail, gst.
- **Load errors with no retry and read-only discovered late** repeat on sales, sales-invoice-detail, payroll (and gst has Refresh only at the bottom).

## Counts

- P0: 2 (D-gst-P0-1, D-pay-P0-1)
- P1: 6 (sales) + 2 (invoice detail) + 7 (gst) + 8 (payroll) + 6 (shell) = 29
- P2: 10 (sales) + 6 (invoice detail) + 8 (gst) + 10 (payroll) + 4 (shell) = 38
- Total findings: 69 across 4 pages.
