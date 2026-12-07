# Plan E: year and reports

LedgerHarbour UI redesign, 2026-12-07. Pages: `year`, `year-end`, `reports`, `filings`, `ledger`. Built after `00-shell-foundation.md` is merged, in parallel with groups A, B, C, D and F.

Everything here is a decision. Where the builder would otherwise have to choose, the choice is written down. If something is still open when building, stop and report it; do not improvise.

## 0. How to read this plan

- Paths are relative to the repository root. `B/` is short for `src/app/(app)/business/[businessId]/`.
- "Phone" is under 900 px, "narrow" is under 640 px (the two foundation breakpoints). The three test widths are 390, 412 and 1280. 390 and 412 are both narrow, so they share one layout; the only difference is the available width (358 px and 380 px inside the 16 px page padding).
- Section numbers of the foundation plan are written `F§5.8`. Finding ids of the critique are written as in `critique/E-year-reports.md`. Function ids (`F1`, `F2`…) are the critique's inventory numbers for each page, kept so the two documents line up.
- Mode: app UI (Operate). The incumbent look and the foundation tokens are kept. There is no external visual reference, so from `critica-de-diseno` only the rule "every number comes from the code or a measurement, never from a screenshot" applies. `impeccable` setup (`PRODUCT.md` interview) was not run: no user in this run.
- Nothing in this plan was executed. Every statement about behaviour comes from reading the source at commit `fbeb1ec`. Where a claim needs a run to be sure, it says "not run".

## 1. Critique claims checked against the code

| Claim | Result | Evidence |
|---|---|---|
| E-year-end-P0-1: year-end, reports, filings and ledger have no entry point on a phone | Confirmed. Fixed by the foundation (More sheet, F§3.1). This plan adds the in-page links only. | `registration.ts` of the four modules, `mobile: false` |
| E-year-end-P1-1: 3 of 13 check keys have names | Confirmed. `registry.closeChecks` has 13: ledger 2, purchases 1, bank 4, sales 1, GST 1, payroll 1, year end 3. | `yearend.json` `checks.names`; `year-end/page.tsx:103` |
| Same finding, the fix "keep the `?? key` fallback for dev" | **Wrong.** A key must never reach the screen (F§5.10). The fallback is `humanLabel("closeCheck", …)`. | |
| E-year-end-P1-2: every error is one line at the top; success is silent | Confirmed | `page.tsx:113` against `:288` |
| E-year-end-P1-5: inputs 14.4 px, buttons about 37 px, 13 px checkbox | Confirmed (`inputsUnder16px` 25, `smallTouchTargets` 17) | `year-end.module.css:6-7,16` |
| E-year-end-P1-6: changing the year replaces the whole page with a bare `<p>` | Confirmed | `page.tsx:98-101,116` |
| E-year-end-P1-7: buttons disabled with no reason when the amount does not parse | Confirmed | `page.tsx:163,184,196`; `money.ts:11` |
| E-year-end-P1-8, first half: the chosen Yes or No is not shown | Confirmed | `page.tsx:245-246` |
| E-year-end-P1-8, second half: "send the question key, two questions are indistinguishable" | **Wrong.** The server has one question key, `entertaining`, and one stored answer; `ENTERTAINING_ACCOUNTS` has one account, so there is at most one question. The route reads only `allowable`. Nothing to send. | `tax-bridge.ts:34,58-63`; `year-end/[yearId]/route.ts:66` |
| E-year-end-P2-4: "Approve is enabled with open checks, only a warning" | **Partly wrong.** The server refuses with `CHECKS_OPEN` (409) unless every open check has a note. The real gaps are: no confirmation, the refusal is shown 5,000 px away, and the hash is shown as status. | `close.ts:139-149` |
| E-year-end-P2-2: `-£0.00` | Confirmed, a literal `-` before the amount | `page.tsx:238-239` |
| E-year-P1-1: old figures stay while a new year loads | Confirmed | `year/page.tsx:60-97,258` |
| E-year-P1-2, the fix "use the words of the Movements page, 'category' or 'label'" | **Wrong premise.** Movements, the statement tray and invoice review all say "code" (`movements.code`, `statementImport.trayTitle` "Waiting for a code", `invoices.code`). "Category" is the word of the ledger, year-end and monthly-check pages. See 2.7. | `en.json` |
| E-year-P2-1: "Invoices not paid yet: 0" is a link | Confirmed. `year.spec.ts:99` and `year-chain.spec.ts:140` pin the link; they are updated (10.3). | `year/page.tsx:215` |
| E-reports-P1-1: "Loading…" for ever with no financial year, or when the years call fails | Confirmed | `reports/page.tsx:42,48,65,68` |
| E-reports-P1-3: row styles target `td`, the label is a `th` | Confirmed | `reports.module.css:10-12`; `page.tsx:157` |
| E-reports-P1-5, P1-6: drill panel off-screen; state not in the URL | Confirmed | `page.tsx:33-40,175-194` |
| E-filings-P1-1: pack panel below the table, no focus, `?pack=` read once | Confirmed | `filings/page.tsx:263,423-424` |
| E-filings-P1-4: "Download the archive" is an `<a>` with no `href` | Confirmed | `page.tsx:439` |
| E-filings-P1-5: saved inputs may not prefill and Save can overwrite them with a blank form | Confirmed by reading: the effect depends on `[formKey, form]` only. It bites when the years arrive after the rows, and always when the year is changed in the form. Not run. | `page.tsx:86-94` |
| E-filings-P2-6: table header at 12.8 px is too small | Not a defect under F§4.3 (floor 12 px). Moot: the table becomes `DataTable`. | |
| E-ledger-P1-1: `min-width: 30rem` hides the last columns | Confirmed (table right edge 517 px) | `ledger.module.css:35` |
| E-ledger-P1-2: `bank:<uuid>` as a category name | Confirmed. The suggested server-side fix is not used; F§5.10 resolves it in the client. | `trial-balance.ts:29` |
| E-ledger-P1-4: Close a period defaults to the whole year as "Month", with no confirmation | Confirmed. Reopen has `window.confirm`; closing has nothing. | `ledger/page.tsx:93,199-210` |
| Shell facts (double `<main>`, breadcrumb to `/invoices` on four pages) | Confirmed | `year:225-227`, `reports:110-112`, `filings:407-409`, `ledger:245-247` |

Found while checking, not in the critique (all from source, not run):

- **N1.** Year end loads the bank and cash accounts only for the first year in the list (`page.tsx:77`). After a year change the opening-position fields still show the first year's accounts.
- **N2.** "These lists are right" (`confirm_unpaid`) closes `unpaid_lists_confirmed` and `unpaid_suppliers_confirmed` (`service.ts:56-60`) but not `unpaid_customers_confirmed`. That check closes only through `POST /api/businesses/<id>/sales/unpaid-confirmation`, and no screen calls that route (`grep -rn "unpaid-confirmation" src` finds the route alone). An owner with unpaid customer invoices can only get past it with a note.
- **N3.** The opening position drops an unpaid supplier invoice without a word when one of its three fields is empty (`page.tsx:272`). Bank balances there can be negative (overdrawn) but the field has `inputMode="decimal"`.
- **N4.** Check details ("£6198.17 still has no category…"), tax-bridge labels and year-end error messages are English strings built on the server. A Spanish page shows them in English. Not fixed here (5.9).
- **N5.** Filings `open()` ignores a failed response: pressing Open can do nothing at all (`page.tsx:249-252`).

## 2. Decisions shared by the five pages

### 2.1 Page frame

Every page root is `<div className={styles.page}>` (no `<main>`), starting with `PageHeader`. No eyebrow, no card around the title, and **no back link**: these are top-level pages (F§5.12). The old breadcrumb to `/invoices` goes; Supplier invoices is reached from the nav.

`.page` in each page's CSS module: `display: grid; gap: var(--lh-space-6); max-width: 60rem; min-width: 0;`. Sections are `<section className="lh-card" aria-labelledby=…>` with an `<h2>` (22 px, `--lh-text-xl`). A box inside a card is `lh-inset`. No card inside a card.

### 2.2 Which primitive replaces what

| Today | After |
|---|---|
| `page-back`, `page-eyebrow`, `page-title`, `page-description` | `PageHeader` |
| `page-card`, `styles.section` | `lh-card` |
| `primary-button`, `tertiary-button`, `secondary-button`, `styles.button`, `styles.buttonQuiet` | `Button` |
| `a.primary-button`, `a.tertiary-button` (downloads) | `ButtonLink` (see 3, request R1) |
| `page-input`, `page-textarea`, `money-field`, `filings-field`, `styles.field` | `Field` with `TextInput`, `Select`, `Textarea` |
| every pounds text box | `AmountInput` |
| `money-kind` radios (ledger), report choice | `SegmentedChoice`, `Chips` |
| `page-error`, `styles.error`, `styles.warning`, `ledger .notice` | `Notice` |
| `page-feedback` success lines, `MessageLine` ok branch | toast (`useToast`) |
| `page-empty`, bare `<p>` states | `EmptyState`, `LoadingState`, `ErrorState` |
| `window.confirm`, one-tap approve, one-tap lock | `useConfirm`, `ConfirmDialog` |
| `filings-table`, `ledger .table`, `reports .table`, `year-end .table` | `DataTable` |
| `filings-badge`, `styles.badge` | `Badge` |
| local `pounds`, `date`, `day` helpers | `formatMoney`, `formatDate`, `formatDateRange`, `formatMonth` from `@/ui/format` |
| `checkName(key) ?? key`, `bank:<uuid>`, `kindLabel ?? kind`, `statusLabel ?? status` | `labelFrom` with `humanLabel` or an "unknown" text as fallback |
| hand-written `<details>` | `lh-disclosure` |

CSS modules keep **layout only** (grid, gap, max-width, the two-column field grid) and use tokens. No colour, border, radius, font size or control style is written in a group E file.

### 2.3 Feedback rule

- An error that belongs to an action is a `Notice tone="error"` in the same section, directly above the button that failed. A field's own problem is the `Field` error.
- Success is a toast. Two exceptions, because the message carries a result the owner needs to keep reading: "Saved. Your capital is £…" (year end, opening position) and the report "balance check" note stay inline.
- No button is disabled to mean "the form is incomplete". Buttons are disabled only while busy, and inside an approved year. A submit with a problem shows the field errors and calls `focusFirstInvalid`.
- Every submit handler starts with `if (busy) return;`. Fields are not disabled while a request runs (E-ledger-P2-3); the pressed `Button` gets `busy` and `busyLabel`.

### 2.4 Formatting

- Money: `formatMoney(pence)` on year, year-end, filings and ledger. **Reports keep `formatMoney` and `formatDate` of `src/modules/reports/view.ts`**, because the screen, the PDF and the CSV share that one view and `tests/unit/reports/export.test.ts` pins it. In English the two give the same text. In Spanish the report shows `6.198,17 £`: known difference, listed in 12.
- Dates: `formatDate` (`7 Dec 2026` / `7 dic 2026`) everywhere. This fixes E-reports-P2-2.
- A financial year in a select: `formatDateRange(start, end, locale)`; a closed year adds " (closed)" / " (cerrado)" (year page, existing `closedRange` key).

### 2.5 Year state

Each page that has a year select keeps the frame mounted while a year loads: the select stays, the content below gets `aria-busy="true"` and `opacity: .6`, and a `LoadingState` line sits directly under the select. Nothing is unmounted, scroll does not jump, focus stays on the select.

### 2.6 States

For every list: `LoadingState` until the first load ends, `ErrorState` with a retry button when it failed, `EmptyState` only after a successful load with no rows (F§5.14 "loaded flag"). A 403 is an `EmptyState` with the page's existing `forbidden` text and one action, `ButtonLink` to `/business/<id>` labelled "Back to home" / "Volver al inicio".

"No financial year yet" is the same block on year, year-end, reports, filings and ledger: title "There is no financial year yet" / "Todavía no hay ejercicio", body "Create the year and add your bank and cash accounts first." / "Crea el ejercicio y añade primero tus cuentas de banco y de caja.", action `ButtonLink variant="primary"` to `/settings/accounts` labelled **"Accounts and year" / "Cuentas y ejercicio"** (the settings tab name, F§3.5). Each namespace gets the three keys `noYearTitle`, `noYearBody`, `noYearLink` (the year page reuses `noYear` and `noYearLink`).

### 2.7 Words

- "Code" stays on the year page wherever it names the thing the owner does in the statement tray or on a movement, because that is the word on the pages those links open (group C). If group C changes its word, group E changes the nine strings listed in 4.5 in the same merge; this is in the report to the coordinator.
- "Category" stays on year end and ledger (it is their word today, and the monthly check's).
- "Workbook" is always "your accountant's workbook"; "template" becomes "your accountant's workbook file" in owner-facing sentences; "heading" stays only inside the "Tell your accountant" card and the ledger notice, which talk about the file.
- Spanish: the year page says "ejercicio", year end says "año" ("Cierre del año" is a frozen nav label, F§2.2). Not unified here.

## 3. Requests to the foundation owner

None blocks the build. Each has a fallback the builder uses if the request is not met on the day.

| # | Request | Fallback, with no new CSS |
|---|---|---|
| R1 | `ButtonLink` forwards `download`, `target`, `rel` and renders a plain `<a>` (not `next/link`) for an `/api/…` or external `href`. Needed by 9 download links and 2 external links. | Render `<a className="lh-button lh-button-<variant>" href=… download>` directly. The two class names are public (F§5.1 acceptance). |
| R2 | `ui.json` `labels.closeCheck` uses the 13 texts of 5.5. | None needed: the page reads its own `checks.names` first (5.5). |
| R3 | `DataTable` gets a plain card look (no border, hairline between rows) for long label and value lists. | Use `DataTable` as it is. |
| R4 | `ExplainLink` (group B's file) takes an optional `label` for a unique accessible name. | Each link sits in the same list item, table row or paragraph as its figure, which satisfies WCAG 2.4.4 (link purpose in context). |
| R5 | `DataTable` passes a `rowProps` or `data-testid` per row. | Tests find a row by role and name (10.3). |

## 4. Page: year (`B/year/page.tsx`)

### 4.1 Functions today and where each lives after

| # | Function today | After |
|---|---|---|
| F1 | Breadcrumb "LedgerHarbour / Your year" to `/invoices` | Removed (2.1). `/invoices` is in the nav. |
| F2 | Eyebrow, h1, description | `PageHeader` (title, description) |
| F3 | Forbidden text; load error alert; no-year text with link to `/settings/accounts` | `EmptyState` (2.6); `ErrorState` with retry; the no-year block of 2.6 |
| F4 | Year select `#year-picker`, open year first, "(Closed)" suffix, reloads the data | Card "Financial year": `Field` + `Select`, same order and option text, same `id` |
| F5 | Blocked workbook: h3, hint, one sentence per blocker with a fix link (`/movements/import`, `/movements`, `/settings/accounts`, `/settings/workbook`), two blockers without a link, unknown fallback | Card "Your workbook": `Notice tone="warning"` with the same h3 as its first child, then the same list. Each `<li>` is the sentence and, on its own line, the fix as `ButtonLink variant="secondary"` (same four targets, same link names) |
| F6 | Ready workbook: sentence with row count, "Download workbook", "Download closing notes for your accountant", rows used per sheet | Same card: sentence; `lh-actions` with `ButtonLink variant="primary"` (workbook) and `variant="secondary"` (closing notes), same `href`s, `download`; the sheet list always visible, as today |
| F7 | "Tell your accountant" card with the template defect sentences, the transfer count and the opening-balance sentence | Same section and name, same sentences, moved to the end of the page (it is for the accountant, not the owner) |
| F8 | Accounts: one article per account with opening, in, out, closing | Unchanged structure (`article` > `h3` + `dl > div`), in a responsive grid |
| F9 | Totals by code: one article per group with rows and a subtotal; empty text | Unchanged structure; `EmptyState`-free plain line for the empty text, as today |
| F10 | Counts: uncoded (link when above 0), unpaid invoices (always a link), paid privately; hidden when the annex call fails | Same three lines; unpaid is a link only above 0; when the annex call fails a line says so (4.4) |
| F11 | "Figures loaded at HH:MM" live region and Refresh at the bottom | `PageHeader` `actions`: `Button variant="secondary"` "Refresh". The status line sits directly under the year select, `role="status"`. Both hidden when there is no year. |
| F12 | Data calls and the 403 and error handling | Unchanged calls. On any failure `data` is cleared, so stale cards never stand under an error. |
| new | (E-year-P1-3) | Card "Next steps": three `ButtonLink variant="secondary"` to `/year-end`, `/reports`, `/filings` |

### 4.2 Layout

Order at every width: `PageHeader` (Refresh in `actions`), Financial year, Your workbook, Next steps, Accounts, Totals by code (with the three counts), Tell your accountant.

- 390 and 412: one column. Refresh is full width under the description (`lh-actions` stacks). The year `Select` is full width. Account and group articles are one per row; each `dl` row is label left, amount right (`grid-template-columns: 1fr auto`), `tabular-nums`. Blocker fix buttons and the two downloads are full width, 44 px high. Next steps: three full-width buttons, stacked.
- 1280: content column 60 rem. `PageHeader` puts Refresh right of the title. The year `Select` is `max-width: 24rem`. Accounts and Totals are a grid `repeat(auto-fill, minmax(17rem, 1fr))` with `gap: var(--lh-space-4)`; each article is `lh-inset`. Downloads and Next steps are wrapping rows.

New file `B/year/year.module.css` holds `.page`, `.grid`, `.pairs` (the `dl` grid) and nothing else.

### 4.3 P0 and P1 fixes

- **E-year-P1-1.** While `load(chosen)` runs, `data` is kept, the content wrapper gets `aria-busy` and the dim (2.5), and the status line directly under the select reads "Loading the figures…". On error `data` becomes `null`, so the old year's cards never stand under the error.
- **E-year-P1-2.** Copy of 4.5. The premise about "category" is wrong (section 1); the words that are fixed are "template", "trial balance", and the link names that did not match their target.
- **E-year-P1-3.** The Next steps card.

### 4.4 P2 worth doing

- E-year-P2-1: `unpaid` is a `Link` only when the count is above 0.
- E-year-P2-2: no status line and no Refresh without a year; link renamed "Accounts and year".
- E-year-P2-4: when the annex call fails, one line replaces the two invoice lines: `countsUnavailable`.
- E-year-P2-3: answered by the new hierarchy (22 px h2, insets instead of cards in cards); the accountant card moves last instead of being collapsed, because `year.spec.ts` reads its text and an owner must be able to forward it in one look.
- Not done: E-year-P2-5 ("Profit so far"). This page adds up the workbook's codes; `/reports` and `/year-end` add up the ledger. Two profit figures from two sources on neighbouring pages is worse than a link. The Next steps card links to Reports.

### 4.5 Copy (`yearSummary` in `en.json` and `es.json`)

Unchanged keys are not listed. `brand` and `eyebrow` are no longer read; delete both keys in both files.

| Key | English | Spanish |
|---|---|---|
| `noYearLink` | Accounts and year | Cuentas y ejercicio |
| `fixLinks.accounts` | Accounts and year | Cuentas y ejercicio |
| `fixLinks.template` | Workbook settings | Ajustes del libro |
| `blockers.NO_TEMPLATE` | Your accountant's workbook file is not loaded yet. Upload it first. | Todavía no está cargado el libro de tu contable. Súbelo primero. |
| `blockers.TEMPLATE_UNREADABLE`, `TEMPLATE_NOT_WRITABLE` | Your accountant's workbook file cannot be filled in. Upload it again, or ask your accountant for a fresh copy. | El libro de tu contable no se puede rellenar. Súbelo de nuevo o pide a tu contable una copia nueva. |
| `blockers.ACCOUNT_SHEET_MISSING` | The account {account} writes to the sheet {sheet}, which is not in your accountant's workbook file. | La cuenta {account} escribe en la hoja {sheet}, que no está en el libro de tu contable. |
| `blockers.SHEET_CAPACITY_EXCEEDED` | The sheet {sheet} has room for {capacity} rows and this year has {rows}. Ask your accountant to add rows to the workbook file. | La hoja {sheet} tiene sitio para {capacity} filas y este ejercicio tiene {rows}. Pide a tu contable que añada filas al libro. |
| `blockers.UNUSABLE_HEADING.one` / `.other` | 1 movement uses a code that your accountant's workbook file no longer accepts. / {count} movements use a code that your accountant's workbook file no longer accepts. | 1 movimiento usa un código que el libro de tu contable ya no acepta. / {count} movimientos usan un código que el libro de tu contable ya no acepta. |
| `openingBalances` | The opening balances are shown on each account sheet only. Your accountant still has to enter them in the trial balance, their summary list of every account. | Los saldos iniciales solo aparecen en la hoja de cada cuenta. Tu contable todavía tiene que meterlos en el balance de comprobación, su lista resumen de todas las cuentas. |
| `totalsHint` (new, under the "Totals by code" h2) | A code is the line of your accountant's workbook that a movement belongs to. | Un código es la línea del libro de tu contable a la que pertenece un movimiento. |
| `countsUnavailable` (new) | The invoice counts are not available right now. Press Refresh to try again. | Los recuentos de facturas no están disponibles ahora. Pulsa Actualizar para intentarlo de nuevo. |
| `nextTitle` (new) | Next steps | Siguientes pasos |
| `nextYearEnd` (new) | Close this year | Cerrar este ejercicio |
| `nextReports` (new) | See the reports | Ver los informes |
| `nextFilings` (new) | Returns and payments | Declaraciones y pagos |
| `backHome` (new) | Back to home | Volver al inicio |
| `retry` (new) | Try again | Reintentar |
| `loadErrorTitle` (new) | This year could not be loaded | No se pudo cargar este ejercicio |

The nine strings that say "code" and follow group C's word (2.7): `blockers.UNCODED_MOVEMENTS.one/.other`, `blockers.UNUSABLE_HEADING.one/.other`, `fixLinks.tray`, `totalsTitle`, `totalsEmpty`, `uncoded.one/.other`. The defect sentences come from `workbookSettings` (group F) and are read, not edited.

## 5. Page: year end (`B/year-end/page.tsx`)

### 5.1 Functions today and where each lives after

| # | Function today | After |
|---|---|---|
| F1 | h1 and intro | `PageHeader` |
| F2 | Year select, newest first, reloads | Card "Financial year", `Field` + `Select`; frame stays mounted (2.5); accounts reload for the chosen year (N1); notes and typed values reset |
| F3 | Status line: approved with a 12-character hash; reopened; not approved | Same card: `Badge` + sentence. Approved: "Approved and locked on {date}." and an `lh-disclosure` "Approval fingerprint" that shows the same 12 characters. Reopened: `Notice tone="warning"` with the existing text. Not approved: the existing text "Not approved yet." |
| F4 | Checklist: name, badge, detail, a note per open check, notes sent with Approve | Card "Before you approve" (5.5). Same list, same notes, same payload. |
| F5 | Unpaid lists: two tables, "Nothing.", total with `ExplainLink`, mismatch warning, "These lists are right" | Card `id="unpaid"`: two `DataTable`s, totals with the same two `ExplainLink`s, `Notice tone="warning"` for the mismatch, the same button (also closes the customers check, N2) |
| F6 | Stock: four figures with two `ExplainLink`s, count input, "Save the count" | Card `id="stock"`: a list of the four figures with the same two links, `AmountInput`, same button |
| F7 | Assets: register table or text, `ExplainLink`, add form (6 fields), sale form (3 fields), "Work out depreciation", "Work out allowances", "I have reviewed the assets" | Card `id="assets"`: `DataTable`, the link, two `<form>`s with the same fields, the same three buttons in `lh-actions` |
| F8 | Prepayments: proposals with Confirm, suggestions with date, months and Save, "Nothing proposed." | Card `id="prepayments"`: same rows, `lh-row-actions` |
| F9 | Tax bridge table with guidance links and 5 `ExplainLink`s; Yes and No per question; "not answered" hint | Card `id="bridge"`: `DataTable` with the same rows and links; Yes and No as `aria-pressed` buttons (5.6) |
| F10 | Opening position: a balance per account, stock, one unpaid supplier invoice, Save, saved line with the capital | Card `id="opening"`, inside an `lh-disclosure` that is closed until the owner opens it. Same fields, same payload, same saved line (as `Notice tone="success"`). |
| F11 | Approve; warning when checks are open; Reopen with a required reason | Card `id="approve"`: `ConfirmDialog` before approving, `useConfirm` before reopening (5.7) |
| F12 | One error line at the top; bare `<p>` states; Reload button | Errors per section (2.3); `LoadingState`, `EmptyState`, `ErrorState` whose retry re-runs the loader (no `location.reload`); the no-year block of 2.6 |
| F13 | `ExplainLink` ×10 figure keys: `yearend.unpaid_owed`, `unpaid_owed_to_you`, `stock_closing`, `cost_of_goods_sold`, `asset_book_value`, `profit`, `add_back`, `allowances`, `losses`, `taxable` | All ten kept, each beside its figure. The component is not edited. |
| F14 | GET `financial-years`, `year-end/{id}`, `money-accounts`; POST `year-end/{id}` with 13 actions | Unchanged, plus POST `sales/unpaid-confirmation` after `confirm_unpaid` (N2) |

The 13 actions and their buttons, for the preservation test: `confirm_unpaid`, `stock`, `create_asset`, `dispose_asset`, `depreciation`, `allowances`, `confirm_assets`, `confirm_apportionment`, `coverage`, `entertaining` (two buttons), `opening_position`, `approve`, `reopen`.

### 5.2 Layout

Order: `PageHeader`; Financial year (select, status, progress, "On this page"); Before you approve; Unpaid on the last day; Stock; Things the business owns; Paid in advance; From your profit to your taxable profit; Opening position (closed); Approve the year.

- **Progress and jump links** (E-year-end-P1-4), in the Financial year card, under the status: one line "{open} of {total} checks still need you." (or "Every check is done." at 0), then `<nav aria-label="On this page">` with eight `ButtonLink variant="quiet"` to `#checks`, `#unpaid`, `#stock`, `#assets`, `#prepayments`, `#bridge`, `#opening`, `#approve`. Under 640 px it is a two-column grid (four rows of 44 px); from 640 px a wrapping row. Each target `<section>` has the `id` and `scroll-margin-top: var(--lh-space-4)`; following a link moves focus to the section's `<h2 tabIndex={-1}>`.
- **Approved year.** Every form sits in `<fieldset disabled={approved}>` (no border, no padding; class `.plainFieldset`), and one `Notice tone="info"` at the top of the Financial year card says the year is locked, with a `ButtonLink variant="quiet"` to `#approve`.
- 390 and 412: one column; every `Field` full width; buttons full width, stacked. Tables are `DataTable` cards.
- 1280: content column 60 rem. Field groups are `.fields { display: grid; grid-template-columns: repeat(auto-fit, minmax(11rem, 1fr)); gap: var(--lh-space-4); align-items: start; }` (fixes E-year-end-P2-5); the submit sits on its own row under the fields, left aligned. Tables are tables.

`year-end.module.css` is rewritten: `.page`, `.fields`, `.plainFieldset`, `.jump`, `.checks`, `.busy`. Every hex colour, font size, border and button rule in it today is deleted.

### 5.3 Amounts and other inputs

| Field | Control | Validation on submit |
|---|---|---|
| Stock count; asset cost; sold for; opening stock; opening supplier amount | `AmountInput` | required: "Enter an amount, for example 1250.50." (opening stock may be empty and means 0, as today) |
| Opening balance per account | `AmountInput signed`, `signLabels` "In credit" / "Overdrawn" (es "Con saldo" / "En descubierto") | empty means "leave this account out", as today |
| Depreciation %, private use % | `TextInput inputMode="decimal"`; a comma is read as a point | empty allowed, as today; otherwise a number from 0 to 100: "Enter a percentage from 0 to 100." |
| Months | `TextInput inputMode="numeric"` | whole number, 1 or more: "Enter a whole number of months." |
| Dates | `TextInput type="date"` | required where today's button required it: "Choose a date." |
| What it is; asset to sell; reference; reason | `TextInput`, `Select` | required where today's button required it: "Write what it is." / "Choose an asset." / "Write a short reason." |
| "A car" | native checkbox in `label.lh-choice` | |
| Check note | `Textarea rows={3}` | |

Opening supplier invoice (N3): if any of reference, date, amount is filled, all three are required; the empty ones get a field error. This replaces the silent drop.

`AmountInput` accepts `1,250`, `£500` and `45,50`, which removes the cause of E-year-end-P1-7; the buttons are no longer disabled on a parse failure.

### 5.4 Errors and success

`act` becomes `act(section, body, { success })`: it sets `busy` to the action name, clears that section's error, posts, and on failure stores `{ section, text }`. Each section renders `<Notice tone="error">` above its buttons when the stored section is its own, and the notice is scrolled into view (`scrollIntoView({ block: "nearest" })`). On success it reloads the year and shows the toast.

The error text comes from the code, so that Spanish is not English: `labelFrom(copy.errors, payload.error.code, copy.errors.default)`. `error.message` from the server is no longer printed.

Success toasts: one per action (keys `done.*` in 5.8). `depreciation` returns `{ totalPence }`; its toast names the amount.

### 5.5 The checklist (E-year-end-P1-1, P1-3)

Name of a check: `labelFrom(copy.checks.names, check.key, humanLabel("closeCheck", check.key, locale))`. The page's own 13 texts win; `humanLabel` covers a key added later, and never returns the key.

Each `<li id={"check-" + key}>`:
1. `<strong>` name and a `Badge`: open = `warning`, done = `positive`, not needed = `neutral`.
2. When open: the "what to do" line from `copy.checks.todo[key]` (localized, when the key is known).
3. The server's `detail` in `--lh-text-sm` muted; it carries the figures. With `locale === "es"` it gets `lang="en"` (N4).
4. When open and the year is not approved: the fix as `ButtonLink variant="secondary"` (table below), then `<details className="lh-disclosure">` with summary "Leave a note instead" holding the note `Textarea` (its label is the existing `checks.note` text). The details element is rendered `open` when that note already has text.

| Key | English name | Spanish name | Fix target | Fix label en / es |
|---|---|---|---|---|
| `suspense_nil` | Nothing parked as unknown | Nada aparcado como desconocido | `/movements/import` | Sort those payments / Clasificar esos pagos |
| `ledger_in_step` | Books match your bank and cash | Los libros cuadran con tu banco y tu caja | `/ledger` | Open your books / Abrir tus libros |
| `bank_covered` | Bank statements in for the whole year | Extractos del banco de todo el año | `/bank` | Go to Bank and cash / Ir a Banco y efectivo |
| `bank_reconciled` | Statements match your records | Los extractos cuadran con tus registros | `/bank` | Go to Bank and cash / Ir a Banco y efectivo |
| `tray_empty` | Nothing waiting for a code | Nada esperando código | `/movements/import` | Give them a code / Ponerles código |
| `loans_split` | Loan repayments split | Cuotas de préstamos separadas | `/bank` | Go to Bank and cash / Ir a Banco y efectivo |
| `unpaid_suppliers_confirmed` | Unpaid supplier bills confirmed | Facturas de proveedores pendientes confirmadas | `#unpaid` | Check the unpaid lists / Revisar las listas de pendientes |
| `unpaid_customers_confirmed` | Unpaid customer invoices confirmed | Facturas de clientes pendientes confirmadas | `#unpaid` | Check the unpaid lists / Revisar las listas de pendientes |
| `unpaid_lists_confirmed` | Unpaid lists confirmed | Listas de pendientes confirmadas | `#unpaid` | Check the unpaid lists / Revisar las listas de pendientes |
| `gst_periods_filed` | GST returns filed | Declaraciones de GST presentadas | `/gst` | Go to GST / Ir a GST |
| `payroll_tied` | Pay and payments match | Nóminas y pagos cuadran | `/payroll` | Go to Staff pay / Ir a Nóminas |
| `stock_entered` | Stock counted | Existencias contadas | `#stock` | Enter the stock count / Anotar el recuento |
| `assets_reviewed` | Assets reviewed | Activos revisados | `#assets` | Review the assets / Revisar los activos |

"What to do" lines (`checks.todo`), en / es:

- `suspense_nil`: Some money in your books has no category yet. Give each payment one. / Hay dinero en tus libros que todavía no tiene categoría. Pon una a cada pago.
- `ledger_in_step`: Your books and your bank and cash accounts do not agree. Open your books to see where. / Tus libros y tus cuentas de banco y caja no coinciden. Abre tus libros para ver dónde.
- `bank_covered`: A bank account has no statement for part of the year. Import it, or mark the account as not used. / A una cuenta de banco le falta el extracto de parte del año. Impórtalo o marca la cuenta como no usada.
- `bank_reconciled`: A statement does not match what is recorded. Check it in Bank and cash. / Un extracto no cuadra con lo registrado. Revísalo en Banco y efectivo.
- `tray_empty`: Some statement lines are still waiting for a code. / Algunas líneas del extracto siguen esperando código.
- `loans_split`: A loan repayment is not split into the part that repays the loan and the interest. / Una cuota de préstamo no está separada en devolución e intereses.
- `unpaid_suppliers_confirmed`, `unpaid_customers_confirmed`, `unpaid_lists_confirmed`: Look at the two unpaid lists below and confirm they are complete. / Mira las dos listas de pendientes de abajo y confirma que están completas.
- `gst_periods_filed`: A GST return for this year is not recorded as filed. / Una declaración de GST de este año no consta como presentada.
- `payroll_tied`: A pay run is not posted, or it does not match your books. / Una nómina no está contabilizada o no cuadra con tus libros.
- `stock_entered`: Count your stock at cost on the last day of the year, or enter 0 if you hold none. / Cuenta tus existencias a precio de coste el último día del año, o anota 0 si no tienes.
- `assets_reviewed`: Check the list of things the business owns and confirm it. / Revisa la lista de lo que tiene el negocio y confírmala.

The fix targets and the list of keys live in a new pure file `B/year-end/checks.ts`: `export const CHECK_FIX: Record<string, { href: string; anchor: boolean }>`. In-page targets use `href="#unpaid"`; the others go through `hrefFor`.

`unpaid_suppliers_confirmed` and `unpaid_customers_confirmed` (N2): after `confirm_unpaid` succeeds, the page also posts `{ from: data.year.startDate, to: data.year.endDate }` to `/api/businesses/<id>/sales/unpaid-confirmation`, then reloads. If that second call fails, the section shows `errors.customersNotConfirmed`.

### 5.6 Sections in detail

- **Unpaid.** Per side an `<h3>`, then `DataTable` (caption = the h3 text, `captionHidden`): columns Who (`primary`; "No name" / "Sin nombre" when empty), Reference, Date, Amount (`align: "end"`). `empty` is the existing "Nothing." line. Under it `<p>` "Total £…" with the `ExplainLink`. Mismatch: `Notice tone="warning"`. Button `variant="secondary"`.
- **Stock.** `<ul>` of four `<li>`: "Opening stock £…", "Bought £…", "Closing stock £… [ExplainLink stock_closing]", `<strong>` "Cost of goods sold £…" "[ExplainLink cost_of_goods_sold]". Then the `<form>`.
- **Assets.** `DataTable` columns What it is (`primary`), Bought on, Cost (`end`), Book value (`end`); `empty` = existing text. The three buttons are `variant="secondary"`.
- **Prepayments.** Each proposal: sentence, then `lh-row-actions` with the Confirm button. Each suggestion: sentence, `.fields` with date and months, Save.
- **Tax bridge.** `DataTable` (caption = the h2, `captionHidden`), columns: Line (`primary`), Amount (`end`), More (`hideLabelInCard`: the guidance link and the `ExplainLink`). Rows in today's order; the taxable-profit row's cells are wrapped in `<strong>`. Allowances and losses print `value === 0 ? formatMoney(0) : formatMoney(-value)` (fixes E-year-end-P2-2). The guidance link text is "Official guidance" plus sr-only "(opens in a new tab)".
- **Questions** (E-year-end-P1-8). The question text and amount, then two `Button`s "Yes" and "No" with `aria-pressed`. The page cannot read the stored answer (the API returns only `answered`), so: after a tap in this session the tapped button is pressed; after a reload neither is pressed and the line reads "Answered. Choose again to change it."; unanswered shows the existing hint. No request body change.
- **Opening position.** `<details className="lh-disclosure">`; the summary is the existing title. Inside: the `why` text, `.fields` with one signed `AmountInput` per account and the stock amount, `.fields` with the supplier reference, date and amount, the button, and the saved `Notice`.

### 5.7 Approve and reopen (E-year-end-P2-4)

- When checks are open and the year is not approved: `Notice tone="warning"` with the existing `approve.refused` text and the list of open checks, each an in-page link to `#check-<key>`.
- "Approve and lock the year" is the page's one `variant="primary"` button. It opens a controlled `ConfirmDialog` (`tone="default"`): title "Approve and lock {range}?", body "The figures you see are frozen and nothing can be added to this year. You can reopen it later, with a reason." plus, when checks are open, "{count} checks are still open and are approved with your notes.", confirm "Approve and lock", cancel "Not yet". While posting, `busy`. On refusal the dialog stays open with `error`; the same text is stored for the section, so it is still there after Cancel. For `CHECKS_OPEN` the text is `errors.CHECKS_OPEN` followed by the names of `error.open[].key` (through the same name function).
- Reopen: `Field` "Reason" (required), `Button variant="secondary"`. It asks `useConfirm` (`tone="danger"`): title "Reopen {range}?", body = the existing `approve.reopenWhy` consequence sentence, confirm "Reopen the year", cancel "Keep it locked".

### 5.8 Copy (`yearend.json`, en and es)

Changed and new keys. `nav.yearEnd` is frozen.

| Key | English | Spanish |
|---|---|---|
| `checks.open` | Needs you | Necesita tu atención |
| `checks.names.*`, `checks.todo.*`, `checks.fix.*` | the tables of 5.5 | the tables of 5.5 |
| `checks.noteToggle` | Leave a note instead | Dejar una nota en su lugar |
| `checks.progress` | {open} of {total} checks still need you. | {open} de {total} comprobaciones necesitan tu atención. |
| `checks.allDone` | Every check is done. | Todas las comprobaciones están hechas. |
| `status.approved` | Approved and locked on {date}. | Aprobado y bloqueado el {date}. |
| `status.fingerprint` | Approval fingerprint | Huella de la aprobación |
| `status.locked` | This year is approved and locked. Reopen it to change anything. | Este año está aprobado y bloqueado. Reábrelo para cambiar algo. |
| `jump.label` | On this page | En esta página |
| `jump.checks` … `jump.approve` | Checks; Unpaid lists; Stock; Assets; Paid in advance; Tax; Opening position; Approve | Comprobaciones; Pendientes; Existencias; Activos; Pagado por adelantado; Impuestos; Posición inicial; Aprobar |
| `unpaid.who`, `unpaid.reference`, `unpaid.date`, `unpaid.amount`, `unpaid.noName` | Who; Reference; Date; Amount; No name | Quién; Referencia; Fecha; Importe; Sin nombre |
| `bridge.line`, `bridge.amount`, `bridge.more` | Line; Amount; More | Línea; Importe; Más |
| `bridge.guidance` | Official guidance | Guía oficial |
| `bridge.newTab` | (opens in a new tab) | (se abre en una pestaña nueva) |
| `bridge.answered` | Answered. Choose again to change it. | Respondido. Elige otra vez para cambiarlo. |
| `opening.inCredit`, `opening.overdrawn` | In credit; Overdrawn | Con saldo; En descubierto |
| `approve.confirmTitle` | Approve and lock {range}? | ¿Aprobar y bloquear {range}? |
| `approve.confirmBody` | The figures you see are frozen and nothing can be added to this year. You can reopen it later, with a reason. | Las cifras que ves quedan congeladas y no se puede añadir nada a este año. Puedes reabrirlo después, con un motivo. |
| `approve.confirmOpen` | {count} checks are still open and are approved with your notes. | {count} comprobaciones siguen abiertas y se aprueban con tus notas. |
| `approve.confirm`, `approve.cancel` | Approve and lock; Not yet | Aprobar y bloquear; Todavía no |
| `approve.reopenConfirmTitle` | Reopen {range}? | ¿Reabrir {range}? |
| `approve.keepLocked` | Keep it locked | Dejarlo bloqueado |
| `fields.amountRequired` | Enter an amount, for example 1250.50. | Escribe un importe, por ejemplo 1250.50. |
| `fields.percent` | Enter a percentage from 0 to 100. | Escribe un porcentaje de 0 a 100. |
| `fields.months` | Enter a whole number of months. | Escribe un número entero de meses. |
| `fields.date` | Choose a date. | Elige una fecha. |
| `fields.description` | Write what it is. | Escribe qué es. |
| `fields.asset` | Choose an asset. | Elige un activo. |
| `fields.reason` | Write a short reason. | Escribe un motivo breve. |
| `fields.supplierAll` | Fill in the reference, the date and the amount, or leave all three empty. | Rellena la referencia, la fecha y el importe, o deja los tres vacíos. |
| `done.confirm_unpaid` | Unpaid lists confirmed. | Listas de pendientes confirmadas. |
| `done.stock` | Stock count saved. | Recuento de existencias guardado. |
| `done.create_asset` | Asset added. | Activo añadido. |
| `done.dispose_asset` | Sale recorded. | Venta registrada. |
| `done.depreciation` | Depreciation worked out: {amount}. | Amortización calculada: {amount}. |
| `done.allowances` | Allowances worked out. | Deducciones calculadas. |
| `done.confirm_assets` | Assets marked as reviewed. | Activos marcados como revisados. |
| `done.confirm_apportionment` | Added to this year. | Añadido a este año. |
| `done.coverage` | Dates saved. | Fechas guardadas. |
| `done.entertaining` | Answer saved. | Respuesta guardada. |
| `done.approve` | Year approved and locked. | Año aprobado y bloqueado. |
| `done.reopen` | Year reopened. | Año reabierto. |
| `errors.CHECKS_OPEN` | Some checks are still open. Close them, or leave a note on each: | Quedan comprobaciones abiertas. Ciérralas o deja una nota en cada una: |
| `errors.YEAR_LOCKED` | This year is locked. Reopen it first. | Este año está bloqueado. Reábrelo primero. |
| `errors.YEAR_NOT_APPROVED` | This year has not been approved. | Este año no se ha aprobado. |
| `errors.REASON_REQUIRED` | Say why you are reopening the year, in 500 characters or fewer. | Di por qué reabres el año, en 500 caracteres como máximo. |
| `errors.INVALID_INPUT`, `errors.INVALID_YEAR_END_REQUEST` | Check what you entered and try again. | Revisa lo que has escrito e inténtalo de nuevo. |
| `errors.NOT_FOUND`, `errors.YEAR_NOT_FOUND` | That is no longer there. Reload the page. | Eso ya no está. Recarga la página. |
| `errors.RULE_MISSING` | The official rates for that year are not in the app yet. | Los tipos oficiales de ese año todavía no están en la aplicación. |
| `errors.PERIOD_LOCKED`, `errors.UNBALANCED` | That period is locked, so the entry could not be made. | Ese periodo está bloqueado y no se pudo hacer el apunte. |
| `errors.INSUFFICIENT_CAPABILITY` | You do not have permission to do that. | No tienes permiso para hacer eso. |
| `errors.customersNotConfirmed` | The lists were confirmed, but the customer side could not be recorded. Press the button again. | Las listas se confirmaron, pero no se pudo registrar la parte de clientes. Pulsa el botón otra vez. |
| `errors.default` | That could not be done. Try again in a moment. | No se pudo hacer. Inténtalo de nuevo en un momento. |
| `noYearTitle`, `noYearBody`, `noYearLink`, `backHome`, `retry`, `loadErrorTitle` | as in 2.6 and 4.5 | as in 2.6 and 4.5 |

Deleted keys: `error` ("That did not work: {message}"), `reload`.

### 5.9 Not fixed here

N4: the English `detail`, add-back labels and question text come from `src/modules/**`; localizing them is a server change outside this redesign. The `todo` lines and the code-based errors remove the part an owner must act on. Exposing the stored Yes or No of the entertaining question needs one field on `BridgeQuestion`; also outside.

## 6. Page: reports (`B/reports/page.tsx`)

### 6.1 Functions today and where each lives after

| # | Function today | After |
|---|---|---|
| F1 | Breadcrumb to `/invoices` | Removed (2.1) |
| F2 | Eyebrow, h1, description | `PageHeader` |
| F3 | Six report buttons, `aria-pressed` | From 640 px: `Chips` (same six labels, still `aria-pressed` buttons). Under 640 px: one `Select` labelled "Report". Both are in the markup; CSS shows one. |
| F4 | Year select (P&L, GST, cash); From and To (P&L, GST); "At" (balance sheet, suppliers, customers); "Show last year alongside" (P&L, balance sheet); "Show each month" (P&L) | Same controls, same conditions. From and To move into an `lh-disclosure` "Choose other dates", open when the dates differ from the chosen year's. Checkboxes are `label.lh-choice`. |
| F5 | "Loading…" status, forbidden text, error alert | `LoadingState` on the first load, the dimmed last report on later loads (E-reports-P2-3), `EmptyState` (403), `ErrorState` with retry |
| F6 | Report title, subtitle, table by period, row kinds, every figure a button that opens the entries | Title and subtitle; one `DataTable` per section (6.3); every figure still a button |
| F7 | Notes under the table | Same; the "out by" note is a `Notice tone="warning"`, the others plain text |
| F8 | "Download PDF", "Download CSV" for the current query | `lh-actions` with two `ButtonLink variant="secondary"`, same `href`s, `download` |
| F9 | Drill-down: title, entries (what, date, amount, "Open document" link), total, Close; load error | `Sheet` titled "Entries: {row}" (6.4). Same content, same link, Close from the sheet. |
| F10 | Empty text | `EmptyState` |
| F11 | Calls: `financial-years`, `reports/{name}?query`, `reports/entries?drill=` | Unchanged |
| new | (E-reports-P1-6) | Report, year, dates and the two options are kept in the URL |

### 6.2 Layout

Order: `PageHeader`; card "Choose a report" (chooser, year, dates, options); card with the report (title, period, sections, notes, downloads).

- 390 and 412: `Select` "Report" (full width), year `Select`, the closed "Choose other dates" disclosure (or the "At" date), the checkboxes as 44 px rows. The report title is then about 330 px from the top of the content instead of about 940 px. Sections are `DataTable` cards: the row label is the card title; with one figure column that column has `hideLabelInCard`, so a card is the label and the amount; with several columns each amount has its column name. Downloads are two full-width buttons.
- 1280: `Chips` in one wrapping row; year and dates in `.fields` (`repeat(auto-fit, minmax(11rem, 1fr))`, max-width 40 rem); the report is tables, one per section, each inside the `DataTable` scroll box (a 13-column monthly P&L scrolls inside its box, never the page).

`reports.module.css` is rewritten to `.page`, `.fields`, `.narrowOnly`, `.wideOnly` (`display: none` on either side of 640 px), `.busy`, `.rowTotal` (`font-weight: 700`), `.rowAccount` (`padding-inline-start: var(--lh-space-4); color: var(--lh-ink-muted)`).

### 6.3 The report as sections

New pure file `B/reports/sections.ts`:

```ts
export interface ReportSection { title: string | null; rows: ViewRow[] }   // rows never include a "heading" row
export function splitSections(rows: ViewRow[]): ReportSection[];
```

A `heading` row starts a new section and becomes its `title`; rows before the first heading form one section with `title: null`. Each section is one `DataTable`: `caption` = the section title (or the report title with `captionHidden` when `null`); first column = row label (`primary`; `cell` wraps the label in `.rowTotal` or `.rowAccount` by `row.kind`); one column per `view.columns` entry, `align: "end"`. This fixes E-reports-P1-3: weight and indent are on the content, not on `td` selectors.

A figure cell is `<Button variant="quiet" aria-label=…>` with the amount as text; label "Show the entries for {row}: {amount}" with one column, "Show the entries for {row}, {column}: {amount}" with more. A total row's figure is bold. A cell without a figure is its text.

### 6.4 P1 fixes

- **E-reports-P1-1.** A new state `yearsState: "loading" | "ready" | "error"`. Years call failed: `ErrorState` with retry in the report card. Years loaded and empty, and the chosen report needs a year or a range: the no-year block of 2.6 in the report card. Reports that use "At" keep working. `state` no longer starts as a permanent "loading".
- **E-reports-P1-2.** `DataTable` (6.2, 6.3). No figure is clipped at 390.
- **E-reports-P1-4.** `Select` on narrow, `Chips` on wide (44 px); dates behind the disclosure; figures are 44 px buttons.
- **E-reports-P1-5.** `open(label, drill)` opens the `Sheet` at once with `LoadingState`, then the entries: `DataTable` with What it was (`primary`; the "Open document" link under the text), Date, Amount (`end`), and `footer` = "Total £…". A failure shows `Notice tone="error"` and a "Try again" button inside the sheet. Closing returns focus to the figure (native dialog).
- **E-reports-P1-6.** New pure file `B/reports/url-state.ts` with `readReportState(params: URLSearchParams)` and `writeReportState(state, current: URLSearchParams): string`. Parameters: `report`, `year`, `from`, `to`, `at`, `compare=1`, `monthly=1`; `locale` and anything else is kept. Unknown report names and malformed dates fall back to the defaults. The page reads once on mount and calls `window.history.replaceState(null, "", url)` on every change (Next 15 keeps `useSearchParams` in step).
- From after To: the To `Field` shows "The end date is before the start date." and no request is made.

### 6.5 P2 worth doing

E-reports-P2-1 (centred download labels: `ButtonLink`), P2-2 (one date format: 2.4), P2-3 (no flicker: keep the last view, `aria-busy`), P2-4 (figure `aria-label`), P2-5 (borders: tokens).

### 6.6 Copy (`reports.json`, en and es)

`nav` is frozen. `eyebrow` is deleted.

| Key | English | Spanish |
|---|---|---|
| `chooser.title` | Choose a report | Elige un informe |
| `chooser.label` | Report | Informe |
| `controls.otherDates` | Choose other dates | Elegir otras fechas |
| `controls.rangeInvalid` | The end date is before the start date. | La fecha final es anterior a la inicial. |
| `emptyTitle` | Nothing for these dates yet | Todavía no hay nada en estas fechas |
| `empty` | Figures appear here once movements, invoices or pay runs fall inside the dates. | Las cifras aparecen aquí cuando haya movimientos, facturas o nóminas dentro de las fechas. |
| `figure.one` | Show the entries for {row}: {amount} | Ver los apuntes de {row}: {amount} |
| `figure.many` | Show the entries for {row}, {column}: {amount} | Ver los apuntes de {row}, {column}: {amount} |
| `drill.title` | Entries: {row} | Apuntes: {row} |
| `drill.loading` | Loading the entries… | Cargando los apuntes… |
| `drill.retry` | Try again | Reintentar |
| `loading` | Loading the report… | Cargando el informe… |
| `loadErrorTitle` | The report could not be loaded | No se pudo cargar el informe |
| `yearsError` | Your financial years could not be loaded. | No se pudieron cargar tus ejercicios. |
| `noYearTitle`, `noYearBody`, `noYearLink`, `backHome`, `retry` | as in 2.6 and 4.5 | as in 2.6 and 4.5 |

`drill.title` changes from a prefix to a pattern; the page uses `fill`.

## 7. Page: filings (`B/filings/page.tsx`)

### 7.1 Functions today and where each lives after

| # | Function today | After |
|---|---|---|
| F1 | "Back to invoices" | Removed (2.1). Key `back` deleted. |
| F2 | Eyebrow, h1, description | `PageHeader`; `actions`: Refresh |
| F3 | Forbidden, not found, load error, loading; action error and "Saved." in the top card | `EmptyState` ×2, `ErrorState` with retry, `LoadingState`; action errors next to their button, success as toasts (7.4) |
| F4 | "What is due": Return, Period, Due, Status (pack badge or "Not prepared yet", plus obligation status), Open, Prepare, busy text | Card `id="due"`: five groups of `DataTable` (7.3). Every row keeps Open (when a pack exists) and Prepare (no pack or out of date). |
| F5 | Pack panel after Open, Prepare or `?pack=`: title, badge, version, out-of-date note, identifier notes, blockers, warnings, what to pay, figures, what changed, versions, Approve (draft), Prepare again (not approved), PDF, CSV, official page, and after approval "Record what you did" with the Filed and Paid forms | Card `id="pack"`, rendered **above** "What is due" (7.5). Every element kept. Approve asks first. |
| F6 | Distributions: voucher notice, table with total or empty text, form | Card `id="distributions"`: same notice (`data-testid="voucher-notice"` kept), `DataTable` with `footer` total, form with `Field`s |
| F7 | "What the sheets ask you for": year, form (9), hint, simple fields, row editors with add and remove, Save, saved status | Card `id="inputs"`: same, with the load fixed (7.4) |
| F8 | Accountant archive: year select, "Download the archive" | Card `id="handoff"`: same; without a year, the no-year block instead of a dead link |
| F9 | Refresh at the end | `PageHeader` `actions`, `Button variant="secondary"` |
| F10 | GET filings, financial-years, packs/{id}; POST packs, approve, filed, paid; GET and PUT inputs; GET and POST distributions; downloads | Unchanged |

Pack approve, filed and paid, for the preservation test: `POST /packs/{id}/approve` behind "Approve and freeze this version"; `POST /packs/{id}/filed` behind "Record that I filed it"; `POST /packs/{id}/paid` behind "Record that I paid". The three downloads: `/packs/{id}/download?format=pdf`, `…format=csv`, `/handoff?yearId=`.

### 7.2 Layout

Order: `PageHeader` (Refresh); `<nav aria-label="On this page">` with four `ButtonLink variant="quiet"` (What is due, Distributions, What the sheets ask you for, Everything for your accountant; two-column grid under 640 px, a row above), which answers E-filings-P2-5 without reordering; the open pack (only when one is open); What is due; Distributions; What the sheets ask you for; Everything for your accountant.

- 390 and 412: each due row is a card: title = return name, then the period line; Due and Status as label and value; the actions in `lh-row-actions` (two columns when both Open and Prepare show, one when a single action). Nothing is clipped; the action is always visible. Forms are one column, full-width fields and buttons.
- 1280: tables with columns Return, Period, Due, Status and the actions. Forms have `max-width: 40rem`; row editors use `.fields`.

`B/filings/filings.css` is deleted; new `B/filings/filings.module.css` holds `.page`, `.fields`, `.jump`, `.subrow` (`display: grid; gap: var(--lh-space-3); padding-block: var(--lh-space-3); border-bottom: 1px solid var(--lh-border)`).

### 7.3 "What is due" (E-filings-P1-2, P1-3)

New pure file `B/filings/rows.ts`:

```ts
export type Bucket = "inProgress" | "overdue" | "soon" | "later" | "done";
export function bucketOf(row: FilingRow, today: string): Bucket;            // today is YYYY-MM-DD
export function sortRows(rows: FilingRow[]): FilingRow[];
export function statusOf(row: FilingRow): { key: string; tone: "positive" | "negative" | "warning" | "neutral" };
export function periodParts(row: Pick<FilingRow, "periodKey" | "periodStart" | "periodEnd">):
  | { kind: "range"; from: string; to: string } | { kind: "month"; month: string } | { kind: "quarter"; year: string; quarter: string } | { kind: "plain"; text: string };
```

`bucketOf`, first match wins:
1. `done`: `filedOn` or `paidOn` is set, or `obligationStatus` is `filed` or `paid`.
2. `inProgress`: the row has a pack (any status).
3. `overdue`: `dueDate < today`.
4. `soon`: `dueDate` is at most 60 days after `today`.
5. `later`: the rest.

`sortRows`: by `dueDate` ascending, then `kind`, then `periodKey`.

`statusOf`, first match wins: done → `obligation.<status>` (`filed` when only `filedOn` is set), positive; pack `invalid` → `status.invalid`, negative; pack `approved` → `status.approved`, positive; pack `draft` → `status.draft`, warning; `books_incomplete` → warning; `ready_to_review` → neutral; otherwise `rows.notPrepared`, neutral. One `Badge` per row. A row in `overdue` gets a second `Badge tone="negative"` "Overdue". The duplicate "Not prepared yet / Not started" pair goes.

`periodParts`: `periodStart` and `periodEnd` both set and in the same month → `month`; both set otherwise → `range`; else by key: `YYYY-MM` → `month`, `YYYY-Qn` → `quarter`, anything else → `plain` (a bare year stays "2026"). The page renders `formatMonth`, `formatDateRange`, "Quarter {n} of {year}" or the text (E-filings-P2-2). The pack title uses the same label, taken from the matching row, or from the key when the row is not in the list.

Groups, in this order, each a `DataTable` whose visible `caption` is the group title with its count: In progress; Overdue; Due in the next 60 days; Later; Done. Later and Done are each inside an `lh-disclosure` closed by default. A group with no rows is not rendered. When Overdue and Due soon are both empty, one line says "Nothing is due in the next 60 days." `today` is `new Date().toISOString().slice(0, 10)`, read once per render.

Columns: Return (`primary`), Period, Due (`formatDate`), Status. `actions`: Open (`Button variant="secondary"`) when a pack exists; Prepare (`variant="secondary"`, `busy` with "Preparing…") when there is no pack or the pack is out of date. A row error (prepare or open failed, N5) is a `Notice tone="error"` inside the actions cell, above the buttons.

### 7.4 P1 fixes

- **E-filings-P1-1.** 7.5.
- **E-filings-P1-2, P1-3.** 7.3.
- **E-filings-P1-4.** Without a year: the inputs card and the archive card each show the no-year block of 2.6 and no form. With a year the archive is `ButtonLink variant="secondary"` with a real `href`.
- **E-filings-P1-5.** `InputsEditor` effect dependencies become `[api, yearId, formKey, form]`. A `loaded` flag starts false on every change; until it is true the fields are replaced by `LoadingState` and Save does nothing. If the GET fails: `Notice tone="error"` with a retry button, and no form (so a blank form can never be saved over stored values).
- **E-filings-P1-6.** `post` no longer writes to a page-level error. It returns `{ ok: true, json } | { ok: false, text }`, where `text` is `labelFrom(copy.errors, code, copy.errors.default)`. `Ctx` loses `setError`, `setNotice` and `failure` and gains `errorText(body)`. Each caller keeps its own error state and renders the `Notice` above its own submit: each due row, the pack actions, each `RecordForm`, `Distributions`, `InputsEditor`. Success: toast (`record.saved`, `inputs.saved`, new `distributions.saved`, new `pack.prepared`, new `pack.approved`).

Field details: every `pounds` field is `AmountInput`; `balancePence` (assessment balance, which can be a refund) is `signed` with "You owe" / "You are owed"; `percent` is `TextInput inputMode="decimal"` reading a comma as a point; `boolean` is `label.lh-choice`; "Remove" is `Button variant="quiet"`, "Add a line" `variant="secondary"`. Amount parse failures become a `Field` error on that amount (`errors.amount`), not a page error.

### 7.5 The open pack (E-filings-P1-1, P2-3, P2-4)

- Rendered above "What is due". After a successful Open or Prepare: the URL gets `?pack=<id>` (`history.replaceState`, other parameters kept), the card is scrolled to the top (`scrollIntoView({ block: "start" })`) and focus moves to its `<h2 tabIndex={-1}>`.
- A "Close this sheet" `Button variant="quiet"` at the top right of the card removes the card and the parameter and returns focus to "What is due" (`<h2 id="filings-rows-title" tabIndex={-1}>`).
- Content order: h2 title; `Badge` and version; out of date → `Notice tone="warning"` with the existing text; the identifier notes as plain muted text; blockers → `Notice tone="error"` titled with the existing heading; warnings → `Notice tone="warning"`; what to pay → `lh-inset`; figures → `DataTable` (caption = existing text, columns Figure (`primary`) and Value (`end`, `hideLabelInCard`)); what changed; versions; then the actions.
- Actions, in `lh-actions`: "Approve and freeze this version" (`variant="primary"`, draft only) opens a controlled `ConfirmDialog` (`tone="default"`): title "Approve version {version} of {title}?", body "The files are frozen as they are now. To change a figure later you prepare a new version.", confirm "Approve and freeze", cancel "Not yet"; a refusal (`NOT_READY`…) shows in the dialog's `error` and stays above the button after Cancel. "Prepare again from the books" (`variant="secondary"`, not approved). The approved note as text.
- Downloads, in a second `lh-actions`: PDF and CSV as `ButtonLink variant="secondary"`; "Open the official page" as `variant="quiet"` with `target="_blank" rel="noreferrer"` and sr-only "(opens in a new tab)".
- "Record what you did" (approved packs): the filed and paid lines, then the two `RecordForm`s that are still due, each a `<form aria-label=…>` with `Field`s (date required, reference, and for paid the `AmountInput`), its own error `Notice` and its own submit (`variant="secondary"`).

### 7.6 Copy (`filings.json`, en and es)

`nav.filings` is frozen. Deleted: `eyebrow`, `back`.

| Key | English | Spanish |
|---|---|---|
| `jump.label` | On this page | En esta página |
| `rows.groups.inProgress` | In progress ({count}) | En curso ({count}) |
| `rows.groups.overdue` | Overdue ({count}) | Fuera de plazo ({count}) |
| `rows.groups.soon` | Due in the next 60 days ({count}) | Vencen en los próximos 60 días ({count}) |
| `rows.groups.later` | Later ({count}) | Más adelante ({count}) |
| `rows.groups.done` | Done ({count}) | Hechas ({count}) |
| `rows.nothingSoon` | Nothing is due in the next 60 days. | No vence nada en los próximos 60 días. |
| `rows.overdue` | Overdue | Fuera de plazo |
| `rows.quarter` | Quarter {n} of {year} | Trimestre {n} de {year} |
| `rows.openError` | The sheet could not be opened. Try again. | No se pudo abrir la hoja. Inténtalo de nuevo. |
| `rows.unknownKind` | Another return | Otra declaración |
| `rows.unknownStatus` | Status not known | Estado desconocido |
| `pack.close` | Close this sheet | Cerrar esta hoja |
| `pack.figure`, `pack.value` | Figure; Value | Cifra; Valor |
| `pack.newTab` | (opens in a new tab) | (se abre en una pestaña nueva) |
| `pack.prepared` | Sheet prepared. | Hoja preparada. |
| `pack.approved` | Version approved and frozen. | Versión aprobada y congelada. |
| `pack.confirmTitle` | Approve version {version} of {title}? | ¿Aprobar la versión {version} de {title}? |
| `pack.confirmBody` | The files are frozen as they are now. To change a figure later you prepare a new version. | Los archivos quedan congelados tal como están. Para cambiar una cifra después preparas una versión nueva. |
| `pack.confirm`, `pack.cancel` | Approve and freeze; Not yet | Aprobar y congelar; Todavía no |
| `distributions.saved` | Distribution recorded. | Distribución registrada. |
| `inputs.loading` | Loading what you entered… | Cargando lo que anotaste… |
| `inputs.loadError` | What you entered before could not be loaded, so the form is not shown. | No se pudo cargar lo que anotaste antes, así que el formulario no se muestra. |
| `inputs.youOwe`, `inputs.youAreOwed` | You owe; You are owed | Debes; Te deben |
| `errors.amount` | Enter an amount, for example 1250.50. | Escribe un importe, por ejemplo 1250.50. |
| `loadingRows` | Loading your returns… | Cargando tus declaraciones… |
| `loadErrorTitle` | The returns could not be loaded | No se pudieron cargar las declaraciones |
| `noYearTitle`, `noYearBody`, `noYearLink`, `backHome`, `retry` | as in 2.6 and 4.5 | as in 2.6 and 4.5 |

`kindLabel` and `statusLabel` become `labelFrom(copy.kinds, kind, copy.rows.unknownKind)` and `labelFrom(copy.status, status, copy.rows.unknownStatus)`.

## 8. Page: ledger (`B/ledger/page.tsx`)

### 8.1 Functions today and where each lives after

| # | Function today | After |
|---|---|---|
| F1 | Breadcrumb to `/invoices` | Removed (2.1). `books.brand`, `books.eyebrow` deleted. |
| F2 | Eyebrow, h1, description | `PageHeader` |
| F3 | Notice: template headings not linked, hint, link to `/settings/chart` | `Notice tone="warning"`: title with the count, the hint, `action` = `ButtonLink variant="secondary"` to `/settings/chart` (same link text); the list inside an `lh-disclosure` "Show the {count} headings" |
| F4 | Balances: From, To, "Show balances", status, error, empty text; a table per type; signs flipped for income, liability, equity | Card `id="balances"`: a year `Select` (new), From and To, the button; the range once in words; one `DataTable` per type (8.3); `LoadingState`, `ErrorState` with retry, `EmptyState` |
| F5 | Move an amount: from, to (optgroups), amount with hint, date, explanation with hint, submit, validation, success, balances reload | `lh-disclosure` "Move an amount from one category to another" inside the card "Fix the books by hand". Same fields, checks, payload and reload. |
| F6 | Record something not in the bank: category, cost or income, amount, date, explanation, submit | Second `lh-disclosure` in the same card. The radios become `SegmentedChoice`. |
| F7 | Close a period: From, To, kind, reason, submit | `lh-disclosure` in the card "Close and reopen periods". Asks first (8.4). |
| F8 | Reopen a closed period: From, To, reason, submit, `window.confirm`, owner-only message on 403 | Second `lh-disclosure` in that card. `useConfirm`. Same owner-only message. |
| F9 | Category load error; a status line per form; every control disabled while any POST runs | `Notice tone="error"` with a retry button at the top of "Fix the books by hand"; field errors and a `Notice` above each submit; success toast; only the pressed button is busy |
| F10 | GET trial-balance, accounts; POST adjustments (move, off_bank), locks, locks/unlock | Unchanged, plus GET `financial-years` and GET `money-accounts` (for the default dates and the account names) |

### 8.2 Layout

Order: `PageHeader`; the unlinked-headings `Notice` (when any); Balances by category; Fix the books by hand (two disclosures, both closed); Close and reopen periods (two disclosures, both closed).

With the four forms closed the page is the notice and the balances: about 1,300 px at 390 for the seeded business instead of 5,371 px (estimate from the row counts, not measured).

- 390 and 412: year `Select`, From and To stacked, button full width. Each type is a group of cards: title = category name; "At the start", "Money moved", "At the end" as label and value, the last one bold. All three figures are on screen. Forms inside the disclosures: one column.
- 1280: year, From, To and the button in one `.fields` row; tables with four columns; forms `max-width: 34rem`, amount and date side by side.

`ledger.module.css` is rewritten to `.page`, `.fields`, `.form`, `.end` (`font-weight: 700`).

A disclosure opens itself when its form holds an error or a typed value, so a message is never hidden. Each `Button variant="primary"` belongs to one form inside one disclosure; this is the reading of "one primary per view" for this page. "Show balances" is `variant="secondary"`.

### 8.3 Balances (E-ledger-P1-1, P1-2, P2-1, P2-2)

- Default dates: the open financial year's start and end (the first year after the sort used on the reports page); the calendar year when there is no year or the call fails. The year `Select` sets both dates; editing a date by hand leaves the select on a "Other dates" / "Otras fechas" option.
- The range is written once above the tables: "From {from} to {to}". Each `DataTable` `caption` is the type name only.
- Columns: Category (`primary`), At the start (`end`), Money moved (`end`), At the end (`end`, wrapped in `.end`).
- Category name: when `row.account.key` starts with `bank:` or `row.account.name === row.account.key`, show `humanLabel("accountKey", row.account.key, locale, { accounts })`, where `accounts` is the result of `GET /api/businesses/<id>/money-accounts`; otherwise `row.account.name`. If the accounts call fails, `humanLabel` gives "A bank or cash account"; no id is shown.
- The row with key `suspense` ("Not yet sorted") and a non-zero end balance gets `actions`: `ButtonLink variant="quiet"` "Sort these" to `/movements/import`.
- The green "Balances updated." line goes. After a successful load a sr-only `role="status"` says "Balances updated."; a toast would fire on every page open.

### 8.4 Closing and reopening (E-ledger-P1-4, P2-4)

New pure file `B/ledger/periods.ts`:

```ts
export function lastFullMonth(today: string): { from: string; to: string };
export function daysBetween(from: string, to: string): number;               // inclusive
export function kindProblem(kind: "month" | "gst_period" | "year", from: string, to: string): "tooLongForMonth" | "tooLongForYear" | null;
```

- Defaults: kind "Month", dates = the last full calendar month. Choosing "Year" sets the dates to the financial year shown in the balances card; choosing "Month" sets them back to the last full month; "GST period" leaves them.
- `kindProblem`: `month` with more than 31 days → `tooLongForMonth`; `year` with more than 366 days → `tooLongForYear`. It is shown as the `Field` error of "What kind of period?" and stops the submit.
- **Confirmation before closing** (the missing one): after the checks pass, `useConfirm` with `tone="default"`: title "Close {from} to {to}?", body "Nothing can be added or changed between these dates once the period is closed. Only the owner of the business can reopen it.", confirm "Close period", cancel "Cancel". Only a `true` result posts.
- Reopen: `useConfirm` with `tone="default"`: title "Reopen {from} to {to}?", body = the existing `unlock.confirm` sentence, confirm "Reopen period", cancel "Cancel". The button is `variant="secondary"`. The unlock dates default to the last full month too.

### 8.5 Forms

- Category selects: `Field` + `Select` with the same `optgroup`s.
- Amount: `AmountInput` (unsigned). The local `toPence` keeps only the "above zero and a safe integer" check on `parsePounds(value)`; the comma handling moves to the primitive. The hint text stays.
- Validation messages become field errors on the field they name: choose a category (each select), two different categories (the "Move to" select), amount, date, explanation, dates range (the To field), reason. `focusFirstInvalid` after each failed check.
- Server errors: `Notice tone="error"` above the submit, text from the existing `errorText`.
- Success: toast with the existing success texts; the amount and explanation clear as today; balances reload.

### 8.6 Copy (`ledger.json`, sections other than `chart`; en and es)

`nav.ledger` is frozen.

| Key | English | Spanish |
|---|---|---|
| `books.unmapped.title` | {count} headings from your accountant's workbook are not linked to a category yet | {count} encabezados del libro de tu contable todavía no están enlazados a una categoría |
| `books.unmapped.show` | Show the {count} headings | Ver los {count} encabezados |
| `books.dates.year` | Financial year | Ejercicio |
| `books.dates.other` | Other dates | Otras fechas |
| `books.balances.range` | From {from} to {to} | Del {from} al {to} |
| `books.balances.emptyTitle` | Nothing recorded for these dates | No hay nada registrado en estas fechas |
| `books.balances.empty` | Choose other dates, or add movements first. | Elige otras fechas o añade antes movimientos. |
| `books.balances.loadErrorTitle` | The balances could not be loaded | No se pudieron cargar los saldos |
| `books.balances.sort` | Sort these | Clasificarlos |
| `books.fix.title` | Fix the books by hand | Corregir los libros a mano |
| `books.fix.retry` | Try again | Reintentar |
| `books.periods.title` | Close and reopen periods | Cerrar y reabrir periodos |
| `books.lock.tooLongForMonth` | These dates cover more than a month. Shorten them, or choose another kind of period. | Estas fechas abarcan más de un mes. Acórtalas o elige otro tipo de periodo. |
| `books.lock.tooLongForYear` | These dates cover more than a year. Shorten them. | Estas fechas abarcan más de un año. Acórtalas. |
| `books.lock.confirmTitle` | Close {from} to {to}? | ¿Cerrar del {from} al {to}? |
| `books.lock.confirmBody` | Nothing can be added or changed between these dates once the period is closed. Only the owner of the business can reopen it. | Una vez cerrado el periodo no se puede añadir ni cambiar nada entre estas fechas. Solo el propietario del negocio puede reabrirlo. |
| `books.lock.cancel` | Cancel | Cancelar |
| `books.unlock.confirmTitle` | Reopen {from} to {to}? | ¿Reabrir del {from} al {to}? |

`books.balances.caption` is deleted (the caption is the type name). Spanish keeps "encabezados", the word `ledger.json` `chart` uses.

## 9. Files the builder may edit

Pages and their styles:
- `B/year/page.tsx`, new `B/year/year.module.css`
- `B/year-end/page.tsx`, `B/year-end/year-end.module.css`, new `B/year-end/checks.ts`
- `B/reports/page.tsx`, `B/reports/reports.module.css`, new `B/reports/sections.ts`, new `B/reports/url-state.ts`
- `B/filings/page.tsx`, delete `B/filings/filings.css`, new `B/filings/filings.module.css`, new `B/filings/rows.ts`
- `B/ledger/page.tsx`, `B/ledger/ledger.module.css`, new `B/ledger/periods.ts`

Messages, in both locales in the same commit, without reordering or reformatting the rest of the file:
- `src/i18n/messages/en.json`, `es.json`: the `yearSummary` section only
- `src/i18n/messages/{en,es}/yearend.json`, `reports.json`, `filings.json`
- `src/i18n/messages/{en,es}/ledger.json`: every section except `chart`

Tests:
- `tests/e2e/year/*`, `tests/e2e/yearend/*`, `tests/e2e/reports/*`, `tests/e2e/filings/*` (assertions only; `signIn` comes from the foundation helper)
- new `tests/e2e/ledger/ledger.spec.ts`
- new `tests/e2e/year-reports/gates-390.spec.ts`, `gates-1280.spec.ts`, and their shared `gates-body.ts`
- new `tests/unit/year-reports/*.test.ts`

Not edited by group E: everything in F§2.1; `src/modules/**` (including `reports/view.ts`, `experience/ui/ExplainLink.tsx`, every `registration.ts`); `workbookSettings` and every other section of the base message files; `ledger.json` `chart`; every `nav` label; `legacy.css`.

## 10. Acceptance

### 10.1 Unit (`tests/unit/year-reports/`)

- `check-labels.test.ts`: for each of the 13 keys of `registry.closeChecks`, in `en` and `es`, the page's name function returns a text that is not the key, has no `_`, and is not the `_unknown` text; `checks.names`, `checks.todo` and `CHECK_FIX` each have exactly those 13 keys; an invented key returns the `humanLabel` unknown text.
- `filing-rows.test.ts`: `bucketOf` for each of the five buckets, including a filed row that is past due (done, not overdue) and a row with a pack that is past due (in progress); `statusOf` precedence; `periodParts` for `2026-01`, `2026-Q1`, `2026`, and a row with dates.
- `report-sections.test.ts`: a P&L view splits into three sections with the headings as titles and no heading row left; a view with no heading gives one section with `title: null`; the count of figure cells before and after is equal.
- `report-url-state.test.ts`: round trip of every field; an unknown report and a malformed date fall back; `locale` survives.
- `ledger-periods.test.ts`: `lastFullMonth("2026-12-07")` is 1 to 30 November 2026; January gives December of the year before; `kindProblem("month", "2026-01-01", "2026-12-31")` is `tooLongForMonth`; a 31-day month passes.
- `tests/unit/i18n/message-parity.test.ts` passes unchanged.

### 10.2 Browser gates at 390 and 1280 (`tests/e2e/year-reports/`)

One file per width, one shared body, seeded with the foundation's `design-seed.ts` (populated business and the second business with no setup). For each of `/year`, `/year-end`, `/reports`, `/filings`, `/ledger`, on both businesses, in English, plus the populated business once with `?locale=es`:

- `runUiGates(page, width)` passes: `scrollWidth` at most the width; no console error, page error or failed request; every visible control at least 44 by 44 px at 390; every input, select and textarea at least 16 px; no text under 12 px; one `main`, one `h1`; `html lang` matches; the title is not the default; no raw-text match.
- The page-specific raw-text check: no visible text matches `/\b[a-z]+(_[a-z]+)+\b/` in the year-end checklist; no `bank:` anywhere on `/ledger`; no `\d{4}-(Q\d|\d{2})\b` in the filings Period cells.
- At 390 on `/filings` the first row's action button is fully inside the viewport (`boundingBox().x + width <= 390`). At 390 on `/ledger` the first "At the end" value is inside the viewport. At 390 on `/reports` the first figure button is inside the viewport.
- 412 is covered by the foundation's final gate (F§11.2); the layout is the same as 390.

### 10.3 Function-preservation assertions

Existing specs keep their flows. The assertions that change are listed; every other line must pass as it is.

`tests/e2e/year/year.spec.ts` and `year-chain.spec.ts` (all other lines unchanged, including the two downloads, the regions "Your workbook", "Accounts", "Totals by code", "Tell your accountant", and the `dl > div` rows):
- link "Money accounts and year" → "Accounts and year";
- "1 movement uses a code the template no longer accepts." → the new sentence; "…so your accountant must extend the template." → the new sentence;
- `getByRole("link", { name: "Invoices not paid yet: 0" })` → the text is present and is not a link; the count 1 case stays a link with the same `href`;
- `page.getByRole("status")` for "Figures loaded" → scoped to the Financial year card;
- add: the three Next steps links have the `href`s `/year-end`, `/reports`, `/filings` with the locale.

`tests/e2e/yearend/year-end.spec.ts`:
- "Stock counted" row: "Open" → "Needs you"; "Done" unchanged;
- Approve: click the button, then "Approve and lock" in the dialog; expect an alert containing "Some checks are still open" and naming at least one check by its human name; "Not approved yet." still visible;
- add: every one of the 13 action buttons of 5.1 is present by its accessible name (the reopen button only after an approval made through the API with notes); the ten `ExplainLink`s: `page.locator('a[href*="/explain/yearend."]')` has at least 8 in the seeded business (asset and add-back links appear only with data) and each of `profit`, `allowances`, `losses`, `taxable`, `unpaid_owed`, `unpaid_owed_to_you`, `stock_closing`, `cost_of_goods_sold` is present;
- add: after "These lists are right" in a business with one unpaid customer invoice, the three unpaid checks read "Done" (N2);
- add: changing the year keeps the `h1` and the select in the page while loading.

`tests/e2e/reports/reports.spec.ts`:
- the two `getByRole("button", { name: … })` report clicks stay (the spec runs at desktop width, where `Chips` show);
- add: at 390, `getByLabel("Report").selectOption(…)` switches the report;
- add: a figure button opens a dialog titled "Entries: …" with a total row, Escape closes it and focus is back on the figure;
- add: after choosing the balance sheet the URL has `report=balance-sheet`, and a reload shows the balance sheet;
- add: in the business with no financial year the page shows "There is no financial year yet" and no loading text after 2 seconds;
- "Download CSV" and "Download PDF" links keep `href` matching `format=csv` and `format=pdf`.

`tests/e2e/filings/filings.spec.ts`:
- the row: `getByTestId("filing-row-self_employment-<year>")` → open the "Later" group if the row is not visible, then `getByRole("row", { name: /Self-employment section/ })`;
- Approve: confirm in the dialog; `.page-error[role=alert]` → `getByRole("alert")` containing "Some things must be put right first.";
- unchanged: `getByTestId("filing-pack")`, the pack title, the PDF and official-page links, `voucher-notice`, the distribution cell and amount, the archive link `href`;
- add: after Prepare the URL has `pack=`, the pack heading is in the viewport, and it has focus;
- add: with an approved pack, the buttons "Record that I filed it" and "Record that I paid" are present, and filing it sends `POST …/packs/<id>/filed`. If the seeded sheet cannot be approved (it has blockers), the test serves the approved state with `page.route` on `GET …/packs/<id>` and asserts the two buttons and the request;
- add: "Download the figures (CSV)" has `href` matching `format=csv`.

New `tests/e2e/ledger/ledger.spec.ts`:
- balances show for the default dates, and no cell contains `bank:`;
- the four forms are reachable: each disclosure opens and its submit button is present ("Move amount", "Record it", "Close period", "Reopen period");
- Close period: fill a reason, press the button, a dialog opens naming the dates; Cancel sends no `POST …/ledger/locks` (asserted with a request listener); pressing again and confirming sends one and shows the success toast;
- choosing "Month" with a full-year range shows the "more than a month" error and no dialog;
- Reopen opens a dialog; confirming sends `POST …/locks/unlock`;
- the "Link headings to categories" link has `href` `/settings/chart` with the locale.

### 10.4 Static checks

- `grep -rn "window.confirm\|<main\|<style\|#[0-9a-fA-F]\{3,6\}\b" "src/app/(app)/business/[businessId]/"{year,year-end,reports,filings,ledger}` finds nothing.
- `grep -rn "page-\|primary-button\|tertiary-button\|secondary-button\|money-\|movement-\|workbook-list\|filings-" ` over the same five folders finds nothing (no legacy class left).
- `corepack pnpm lint` and the full unit run pass.

## 11. Build order and commands

1. Copy the two untracked Playwright files (F§9 step 0). Read `src/ui/primitives/index.ts` as merged; where a prop differs from this plan, the merged primitive wins and the difference goes in the report.
2. Messages for all five pages, both locales; run the parity test.
3. Pure files and their unit tests (`checks.ts`, `rows.ts`, `sections.ts`, `url-state.ts`, `periods.ts`).
4. Pages in this order: ledger, filings, reports, year, year end (smallest risk first; year end is the largest).
5. Update the four spec folders, add the ledger spec and the gates.
6. `node /root/.claude/skills/impeccable/scripts/detect.mjs --json` over the five page folders; fix what it reports in group E files.

Commands are those of F§11.3. Run the e2e folders one at a time: `tests/e2e/year`, `yearend`, `reports`, `filings`, `ledger`, `year-reports`.

The builder's report lists: every place the merged primitives differed from this plan; whether R1 to R5 were met or the fallback was used; whether group C kept the word "code" (2.7).

## 12. Known limits

- Not run on a real iPhone or Android phone (F§11.4): the decimal keypad with the sign choice on the opening balances, the date pickers, the sheet over the keyboard.
- Spanish reports print money as `6.198,17 £` (2.4), unlike the other four pages.
- Server texts in English on a Spanish page (N4); the stored answer of the entertaining question is not shown after a reload (5.6).
- N2 was read from the source, not reproduced. If the customers check turns out to close some other way, the extra call is harmless (it records the same confirmation) and its test is dropped.
- No list of closed periods exists on the ledger page today and none is added.
- Read-only roles still learn it from a 403 on these pages: no page receives the member's role, and adding that is a shell change.
