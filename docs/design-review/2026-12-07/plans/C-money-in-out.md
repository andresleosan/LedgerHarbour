# Plan C: money in and out

LedgerHarbour UI redesign, 2026-12-07. Pages: movements, movements/import, bank, upload, documents, invoices, invoices/[invoiceId], contacts. Built after `00-shell-foundation.md` is merged, in parallel with groups A, B, D, E and F.

Everything here is a decision. Where this plan and the critique disagree, this plan wins and section 1 says why. Where this plan and plan 00 disagree, plan 00 wins: tell the foundation owner.

## 0. How to read this plan

- Paths are relative to the repository root. `P` means `src/app/(app)/business/[businessId]`.
- "Phone" is under 900 px (bottom bar). "Narrow" is under 640 px (tables become cards, action rows change). These are plan 00's two breakpoints; no other breakpoint is used.
- Mode: app UI (Operate). The incumbent look is kept; this plan changes structure, states, words and controls, using plan 00's tokens and primitives only.
- Every primitive named here (`PageHeader`, `Button`, `ButtonLink`, `Field`, `TextInput`, `Select`, `Textarea`, `AmountInput`, `Notice`, `useToast`, `useConfirm`, `ConfirmDialog`, `DataTable`, `EmptyState`, `LoadingState`, `ErrorState`, `Badge`, `Chips`, `lh-card`, `lh-inset`, `lh-disclosure`, `lh-actions`, `lh-row-actions`, `lh-choice`, `formatMoney`, `formatDate`, `formatDateTime`, `focusFirstInvalid`, `humanLabel`, `labelFrom`) is defined in plan 00 section 5. Import them from `@/ui/primitives`, `@/ui/format` and `@/ui/labels/human-label`.
- Skill notes: `impeccable` and `critica-de-diseno` were loaded. There is no `PRODUCT.md`, no `DESIGN.md` and no external visual reference, so, as in plan 00, the code is the design authority and the only rule taken from `critica-de-diseno` is that numbers come from code or measurements, never from a screenshot.

Baseline from `measurements.json` (targets under 44 px / elements checked, at 390; page height at 390 and 1280):

| Page | Small targets | Height 390 | Height 1280 |
|---|---|---|---|
| movements | 4 / 52 | 6516 | 3902 |
| movements/import | 5 / 36 | 2979 | 1914 |
| bank | 3 / 31 | 3633 | 2914 |
| upload | 4 / 18 | 994 | 974 |
| documents | 5 / 20 | 1130 | 974 |
| invoices | 13 / 26 | 1164 | 974 |
| invoices/[invoiceId] | 4 / 32 | 2024 | 1621 |
| contacts | 4 / 15 | 844 | 974 |

All eight: 0 inputs under 16 px, no sideways overflow, 13 or 14 text nodes under 12 px at 390 (all in the shell). Target after this plan: 0 small targets, 0 small text, on every page and state.

## 1. Critique claims checked against the code

### 1.1 Wrong, partly wrong or superseded

| Finding | Verdict | Evidence and what this plan does instead |
|---|---|---|
| C-bank-P0-1, the fix ("select of lines from `bank/periods` or movements") | Problem confirmed, **fix source wrong**. `GET bank/periods` returns `Reconciliation` (period, totals, difference; `statement-periods.ts:16-25`), no lines. `GET movements` needs a `yearId` and returns every movement. | A small new read route, section 4.3. |
| C-detail-P1-1, the fix (embed the PDF from `documentDownloadUrl`) | **Fix wrong as written.** The download route answers `Content-Disposition: attachment` (`api/documents/[documentId]/download/route.ts`), so an `iframe` or `object` starts a download and shows nothing. | The route gets an inline variant, section 8.4. |
| C-detail-P2-4 (the server must return the field names) | **Wrong.** The rule is fixed and can be applied in the page: `validForApproval` needs supplier, invoice number, invoice date, total and currency to be filled in, each with confidence 0.8 or more (`invoice-service.ts:372-377`), and a save sets the confidence of every sent field to 1 (`:605-606`). | The page marks the empty required fields itself. No API change. |
| C-movements-P1-3, part (b): reorder the groups and merge three under "Ask your accountant" | **Partly wrong.** The order is already income, cost of sales, expenses, then assets, liabilities, equity (`movements/page.tsx:20`). Merging three groups changes labels owned by group F (`workbookSettings.groups`) and what two specs assert. | Rename "Code" to "Category" everywhere in group C, add the hint; groups unchanged. |
| C-movements-P2-3 ("Open in import" on statement rows) | **Partly wrong.** The import page lists only lines with no category (`statement-import-service.ts:371`), so the link would be a dead end for a line that has one. | Link only on lines that are still waiting; invoice rows link to their invoice. |
| C-import-P2-2, the new help text ("left out of your year-end figures") | **Not supported by the code.** The current text says the workbook cannot be exported while a line has no code; nothing in group C's code says the line is left out of figures. | Keep the fact, in plain words (section 3.4). |
| C-contacts-P2-2, part (b): placeholder rows link to the supplier's latest invoice | **Not done.** It needs one request per supplier or a new service. Editing a supplier's GST number is a new function, outside a redesign. | The empty state gets its action; placeholders read "Not known yet". |
| C-shell-P1-7 (add a back link on bank; top-level pages link to "Home") | **Superseded by plan 00 section 5.12**: a top-level page has no back link. | Back link only on movements/import and invoices/[invoiceId]. |
| C-invoices-P1-3 (chips as links with `aria-current`) | **Superseded by plan 00 section 5.14**: `Chips`, `aria-pressed` buttons. | `Chips` in a client child; the URL still carries `?status=`. |
| C-contacts-P1-2 (use `window.confirm`) | **Superseded by plan 00 section 5.6.** Merge really cannot be undone: `mergeContacts` sets `mergedIntoId` and there is no reverse (`purchases/repository.ts:121-142`). | `useConfirm`, tone danger. |
| C-documents-P2-3 (`timeZone: "Europe/Jersey"`) | **Superseded**: `formatDateTime` (Europe/London, same clock). | |
| C-upload-P1-2 h1 "Add a paper"; C-contacts-P2-3 nav "Suppliers"; C-invoices-P2-3 nav "Invoices" | **Nav labels are frozen** (plan 00 section 2.2) and an `h1` shares its nav noun (3.2). | h1 "Upload a paper", "Supplier invoices", "Suppliers". One request to the foundation owner, section 10. |
| C-shell-P1-1, P1-2, P1-3 (shell part), P1-4, P1-5, P1-8, C-shell-P2-1, P2-2, P2-4, C-bank-P1-1, C-contacts-P1-1 (reachability) | **Done by the foundation** (tab bar, More sheet, sidebar, `lang`, borders, scroll padding). | Group C adds only the in-page links named in sections 3 to 9. |

### 1.2 Problems the critique missed (found in the code)

| New finding | Evidence | Fix |
|---|---|---|
| **C-bank-P1-5** Statement balances cannot be negative on an iPhone keypad, yet an overdrawn account needs it. | `bank/page.tsx:128,132` use `inputMode="decimal"`; the server accepts any integer (`statement-periods.ts:89`). Source-inferred for the keypad, as in plan 00. | `AmountInput signed`, section 4. |
| **C-list-P1-1** The supplier invoice list shows the internal id when an invoice has no supplier and no number. | `invoices/page.tsx:57`: `invoice.supplier ?? invoice.invoiceNumber ?? invoice.id`. | Words instead, section 7. |
| **C-detail-P1-8** Subtotal, tax and total are in the invoice's own currency, so a "£" prefix would be false there. | `values.currencyReference` is free; the payment step already explains foreign currency (`invoices.amountForeignHint`). | `TextInput inputMode="decimal"`, not `AmountInput`, for those three and for split amounts. |
| **C-upload-P1-3** An unknown error code is reported as "could not be stored". | `upload/page.tsx:41`: fallback key `storageError`. | New neutral text, section 5. |
| **C-tests-1** `tests/unit/app/identity-boundary-source.test.ts` reads the source of `P/invoices/page.tsx` and expects fixed strings. | The test file, lines 30-47. | The server page keeps its loading block character for character (section 7.2). |

Every other P0, P1 and P2 of the critique was checked against the code and is confirmed; each is listed with its fix in the page sections.

## 2. Rules for all eight pages

### 2.1 Page frame

- The page root is `<div class="c-page">` (never `<main>`), first child `PageHeader`. No eyebrow line (plan 00: `PageHeader` has none; the eyebrow texts are dropped on purpose, they only repeated the nav group or the title). No dark hero card: `invoice-hero`, `review-preview` and every other legacy class leave these pages.
- Sections are `<section class="lh-card" aria-labelledby="…">` with an `h2` (`--lh-text-xl`). Sub-headings are `h3` (`--lh-text-lg`). No `page-title` class on anything but nothing: it is not used at all.
- The two page-level `<style>` elements (documents, contacts) are deleted.
- Layout CSS lives in one CSS module, `P/_money/money.module.css`, tokens only, no colours or font sizes of its own beyond tokens. It contains only layout: `.page` (grid, gap `--lh-space-4`), `.narrow` (max-width 44rem, left aligned), `.rows`, `.row`, `.rowHead`, `.rowMeta`, `.amount`, `.grid2`, `.balances`, `.reviewGrid`, `.preview`, `.codingLine`.

### 2.2 The row pattern (movements, tray, preview lines, bank lists, upload queue)

Lists stay `<ul class={rows}>` of `<li class={row}>` (many specs select `getByRole("listitem")`). They are not `DataTable`s: every row has different actions or an inline form. `ul` has `padding: 0; list-style: none`.

One row, at every width:

```
[ title, weight 600, wraps anywhere ]                [ amount, tabular, nowrap ]
[ meta line, 14 px muted: date · account · category ]
[ Badge(s) ]
[ optional inline form or select ]
[ lh-row-actions: at most two buttons ]
```

- `.rowHead` is `display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: var(--lh-space-3)`: the amount is always on the title's line (fixes C-import-P2-1).
- `lh-row-actions`: two columns under 640 px (plan 00 5.14), right-aligned wrapping row at 640 and wider. This replaces the full-width stack that made the movements page 6516 px tall (C-movements-P2-1).
- A row is a flat `lh-inset`-free block separated by a 1 px `--lh-border` top line; rows are not cards inside the card (plan 00: no bordered card inside a bordered card).
- Row buttons: the affirmative one is `secondary`, the removing one is `quiet`; the confirm dialog carries the `danger` button. A list never shows a column of filled red or filled teal buttons.

### 2.3 Category select (one component, four uses)

New `P/_money/CategorySelect.tsx`:

```ts
interface CategorySelectProps {
  id: string; value: string; onChange(value: string): void;
  headings: AccountHeading[];            // already filtered by the caller ("offered")
  groupLabels: Record<HeadingGroup, string>;
  placeholder: string; disabled?: boolean;
  "aria-describedby"?: string; "aria-invalid"?: true;
}
```

It renders the `Select` primitive with the six `optgroup`s in today's order (income, cost_of_sales, expenses, assets, liabilities, equity), skipping empty groups. Used by movements (add and edit), the import tray, and the invoice review (single and split). It replaces four copies of the same JSX.

The label is "Category" / "Categoría" on every page of the group (C-movements-P1-3). Where the owner picks one for the first time (movements add form, invoice review, tray card help) the hint is "Not sure which one? Your accountant can tell you." / "¿No sabes cuál? Tu contable puede decírtelo."

### 2.4 Loading, error, empty, read-only

- Client pages (movements, import, bank, invoice review): `LoadingState` until the first load ends; `ErrorState` with a retry button that runs the page's load again; `EmptyState` only after a load without error (plan 00 "Loaded flag"). Fixes C-movements-P1-2, C-import-P1-2, C-detail-P1-2, C-bank-P2-2.
- Server pages (documents, invoices, contacts): on a load error, `Notice tone="error"` with a `ButtonLink` "Try again" / "Reintentar" to the same URL.
- Read-only members: the server has no "can I edit" read for a page, so the page still learns it from the first 403, as today. The message becomes `Notice tone="info"` at the top of the page and the write controls are hidden, as today. (A notice on load needs the member's role in the page; that is a foundation or layout change and is listed in section 10.)
- Success after an action is a toast (`useToast`), never an inline line. Exceptions that stay inline because the owner must read them, not just know it worked: the import result (section 3.4), the cash count result, the upload queue status, the "left to assign" hint and the list of what blocks approval.
- An action's error is a `Notice tone="error"` directly above the button that failed, inside the same form or row. A field's error is the `Field` error. Every submit that finds errors calls `focusFirstInvalid`.
- `window.confirm` (three call sites: `movements/page.tsx:199`, `movements/import/page.tsx:214`, `invoices/[invoiceId]/page.tsx:238`) becomes `useConfirm`.

### 2.5 Formatting

- Money in pounds: `formatMoney(pence)`. The four local `pounds` formatters and the three local `date` formatters are deleted. Signed list amounts keep their words: `movements.amountIn` "+{amount} in", `movements.amountOut` "-{amount} out", built from `formatMoney(Math.abs(pence))`.
- Dates: `formatDate(iso, locale)`; timestamps `formatDateTime`.
- No internal id and no raw enum is ever rendered.

### 2.6 Names other tests depend on

Specs outside group C drive these pages. **Frozen** means: the accessible name, role and (where given) the selector stay exactly as today, in both languages.

| Frozen | Used by |
|---|---|
| upload: `input[type="file"][multiple]`, `input[type="file"][capture="environment"]`, both `hidden`; buttons "Take photo", "Choose files"; list named "Selected documents"; each queued file is a `listitem` that holds exactly one `role="status"` while it is not failed, with the text "Ready for review" when read; link "Download {name}" | year-chain, critical-path, experience/capture, experience/confirm, documents specs |
| supplier invoices: link "Open review"; links "Categories", "Currencies", "Accounts template", "Money accounts and year"; `?status=needs_review`, `approved`, `unpaid`, `failed` and no `status` all still work as URLs | year-chain, year, settings/workbook, settings/accounts, filings |
| invoice review: heading "Extracted fields" / "Campos extraídos"; labels Supplier, Invoice number, Notes and their Spanish; text "Low confidence" / "Confianza baja"; buttons "Save correction", "Approve invoice", "Approve"; radios "Not paid yet", "From a business account" | year-chain, critical-path |
| import: `#statement-file`; regions "1. Account and file" and "2. Check what we understood"; inside region 1 exactly one `role="status"`, whose text after an import starts "{n} lines imported."; button "Import {n} lines"; tray rows are `listitem`s; row button name starts with "Save" | experience/answer, year-chain |
| movements: `h1` "Movements" / "Movimientos"; link "Import bank statement"; link "Money accounts and year"; balance cards keep `dl > div > dt + dd` | year, navigation, movements spec |

**Changed names** (the builder updates every spec line that uses them, see section 11.3):

| Old | New (en / es) |
|---|---|
| label "Code", "Code {n}" | "Category", "Category {n}" / "Categoría", "Categoría {n}" |
| "Choose a code", "Split between codes" | "Choose a category", "Split between categories" / "Elige una categoría", "Repartir entre categorías" |
| region "Waiting for a code" | "3. Give each line a category" / "3. Pon una categoría a cada línea" |
| "Every statement line has a code. Nothing is waiting." | "Every statement line has a category. Nothing is waiting." / "Todas las líneas del extracto tienen categoría. No queda nada pendiente." |
| label "Show" (movements filter) | "Show account" / "Mostrar cuenta" |
| upload `h1` "Upload an invoice document" / "Sube un documento de factura" | "Upload a paper" / "Cargar un documento" |
| link "Review invoices" when the invoice is known | "Review this invoice" / "Revisar esta factura" |
| `h1` "Invoices" / "Facturas" | "Supplier invoices" / "Facturas de proveedores" |
| inline `role="status"` success lines (Correction saved., Invoice approved., Payment saved., Invoice voided., Movement saved., Transfer saved., Changes saved., Movement deleted., Transfer deleted., Category saved., {n} categories saved., Statement line deleted., Suppliers merged., Balances saved., Marked as checked., Loan added., Repayment recorded., Rule switched on/off., Saved. Those dates are now covered.) | the same text in a toast; assert with `expectToast(page, text)` |
| `.invoice-row`, `.invoice-row .status-badge` | `[data-testid="invoice-row"]`, `[data-testid="invoice-payment"]` |
| `main.invoice-list-page`, `main .page-error`, `.page-error`, `.review-coding`, `#payment-title + p`, `locator("style")` | role or test-id selectors, section 11.3 |

### 2.7 Using the primitives within their props

Plan 00 fixes the props of the primitives; group C does not widen them.

- **One primary per card or form.** Plan 00's "one primary button per view" is read here as: among the buttons of one card (`lh-card`) or one form, at most one is `primary`, and a button that repeats per list row is never `primary`. So: movements has one (the add form's Save); the import page has one per step card ("Import {n} lines", "Save all suggested"); bank has none in its statement and gap rows and one in each form inside a disclosure; the invoice review has "Approve invoice", and inside the payment step, while it is open, "Approve" or "Save payment".
- **`ButtonLink` has no `aria-label`, `target` or `rel`.** A link that needs a fuller name gets it from an sr-only suffix inside its children: `Download<span className="sr-only"> {name}</span>` (accessible name "Download {name}", which is what the specs ask for). The one link that opens a new tab (8.3) is a plain `<a className="lh-button lh-button-secondary" target="_blank" rel="noopener">`: the classes are plan 00's, no new style.
- **`Badge` and other primitives take no `data-testid`.** A test id goes on a wrapper: `<span data-testid="invoice-payment"><Badge …/></span>`.
- **`DataTable` takes functions (`cell`, `rowKey`, `actions`), so it is rendered from a client component.** The two server pages that need a table pass plain data to a small client wrapper: `P/documents/OtherPapersTable.tsx` (props: `rows: Array<{ id; fileName; typeLabel; year; uploaded }>` already formatted on the server, and `copy`) and `P/contacts/SuppliersTable.tsx` (props: `rows: Array<{ id; name; gstNumber; treatment }>`, `copy`).
- **Spanish agreement.** "categoría" is feminine: "Elige una categoría", "Categoría guardada.", "{count} categorías guardadas.", "Esta categoría ya no está disponible.", "Cada categoría solo puede usarse una vez."

## 3. movements and movements/import

Files: `P/movements/page.tsx`, `P/movements/import/page.tsx`.

### 3.1 movements: functions

| # | Function today | After |
|---|---|---|
| F1 | Back link (to /invoices, wrong) | Removed as a link: top-level page, the nav shows where it is (plan 00 5.12). Nothing is lost: it pointed at another page already in the nav. |
| F2 | Eyebrow, h1, description | `PageHeader` title and description; eyebrow dropped (2.1). |
| F3 | Link "Import bank statement" | `PageHeader` actions, `ButtonLink variant="secondary"`, shown only when the page is ready. Next to it a new `ButtonLink variant="quiet"` "Check against the bank" / "Comprobar con el banco" to `/bank` (C-bank-P1-1). |
| F4 | Read-only notice on a 403 | `Notice tone="info"`, same text. |
| F5 | Load error text | `ErrorState` with retry (C-movements-P1-2). |
| F6 | Not-ready notice with link | `EmptyState`: title "Not ready yet" / "Aún no está listo", body = `movements.notReady`, action `ButtonLink` "Money accounts and year" (name frozen). |
| F7 | Balance cards per account | Section "Balances this year", second on the page, same data and same `dl` markup. |
| F8-F16 | Add movement form: kind radios, account or From and To, date, amount with hint, category, description, save, status, no-categories notice | Section "Add movement", **first** on the page (C-movements-P2-2). Controls as in 3.2. F15 status becomes a toast. F16 becomes `Notice tone="warning"` with the link "Accounts template" on its own line. |
| F17 | Account filter | `Select`, label "Show account". Still resets paging. |
| F18 | Hint about invoice and statement movements | Kept above the list, 14 px muted. |
| F19 | List newest first, origin pill, signed amount | Row pattern 2.2; origin as `Badge tone="neutral"`. |
| F20, F21 | Edit (manual rows) opens an inline form; Cancel | Same, inside the row; focus rules in 3.2. |
| F22 | Delete with confirm (transfer says both sides go) | `useConfirm`, tone danger. |
| F23 | Row error | `Notice tone="error"` in the row, above its actions. |
| F24 | Show more (+50), "Showing x of y" | `Button variant="secondary"` under the list, the count text beside it. |
| F25 | List status live region | Toast. |
| F26 | Empty list text | `EmptyState`: "No movements yet" / "Aún no hay movimientos", body "Add the first one above, or import a bank statement." / "Añade el primero arriba o importa un extracto bancario." With a filter that matches nothing: "Nothing in this account yet" / "Aún no hay nada en esta cuenta", action `Button` "Show all accounts" / "Ver todas las cuentas". |
| F27 | Calls: GET financial-years, money-accounts, headings, movements, transfers/suggestion; POST, PATCH, DELETE movements and transfers | Unchanged. |
| new | | Invoice rows get `ButtonLink variant="quiet"` "Open invoice" / "Abrir factura" to `/invoices/{sourceInvoiceId}` when `origin === "invoice"` and `sourceInvoiceId` is set. Statement rows with `headingId === null` and kind ordinary or absent get "Give it a category" / "Ponle una categoría" to `/movements/import`. Other statement rows get no action (see 1.1). |

### 3.2 movements: layout and controls

Order of sections, all widths: header, (read-only notice), Add movement, Balances this year, Movements this year.

- **390 and 412**: one column, cards 16 px padding. Kind radios stacked, each `label.lh-choice` full width. Account, date, amount, category, description stacked. Balance cards one per row. List rows as 2.2 with Edit and Delete side by side.
- **1280**: content column as the shell gives it. Add form: `.narrow` (44rem); From and To on one line, date and amount on one line (`.grid2`: two equal columns from 640 px). Balances: `.balances { display: grid; grid-template-columns: repeat(auto-fill, minmax(16rem, 1fr)); gap: var(--lh-space-3) }`. List rows full width, actions right.

Controls:
- Kind: `<fieldset>` with `legend` "What happened?", four native radios in `lh-choice` labels (names frozen).
- The Save button is rendered only once a kind is chosen (C-movements-P2-5). `variant="primary"`, `busy` while saving. In edit mode: "Save changes" primary and "Cancel" secondary in `lh-actions`.
- Account, From, To, Category: `Field` + `Select` / `CategorySelect`. Date: `Field` + `TextInput type="date"` with `min` and `max` of the open year. Description: `Field` + `TextInput maxLength={200}`; for a transfer `optional`.
- Amount: `Field` (label "Amount (£)", name frozen, hint per kind as today) + `AmountInput` (not signed). `typedPence` stays the validator.
- Field errors: the existing `validate` and `FIELD_FOR` mapping stay; the texts go into each `Field`'s `error`. The catch-all `form` error is a `Notice tone="error"` above the Save button.
- Focus (C-movements-P1-1): `startEdit` focuses the first control of the edit form after render (the first kind radio, or the From select for a transfer). Cancel, and a successful save, return focus to that row's Edit button (find it by `data-edit-for={movement.id}`; after a transfer edit use the row that was edited). After a delete, focus goes to the list heading (`tabIndex={-1}`).
- Delete dialog: title "Delete this movement?" / "¿Eliminar este movimiento?"; body "{description}, {amount}. This cannot be undone." / "{description}, {amount}. No se puede deshacer."; for a transfer the title is "Delete this transfer?" / "¿Eliminar este traspaso?" and the body adds "Both sides are removed." / "Se eliminan los dos lados."; confirm "Delete" / "Eliminar"; cancel "Cancel" / "Cancelar".
- Links inside sentences (C-movements-P2-4): no `money-link`. A link is either a `ButtonLink` on its own line or a plain inline `<a>` with no min-height.

### 3.3 movements/import: functions

| # | Function today | After |
|---|---|---|
| F1 | Back link | `PageHeader back={{ href: /movements, label: "Movements" }}`. |
| F2 | Eyebrow, h1, description | `PageHeader`; eyebrow dropped. |
| F3 | Read-only notice | `Notice tone="info"`. |
| F4 | Load error | `ErrorState` with retry (C-import-P1-2). |
| F5 | Not-ready notice with link | `EmptyState` as on movements, body `statementImport.notReady`. |
| F6-F10 | Step 1 card: account select, "Choose CSV file" button and hidden input, 1 MB check, help, "File: {name}" | Same card and region name. The input keeps `id="statement-file"` and becomes `hidden` instead of `sr-only` (it was counted as a 1 by 1 px target); the `Button variant="secondary"` clicks it. |
| F11 | File error | `Notice tone="error"` under the file button. |
| F12, F13 | Status line; rejected lines and "already imported" note | One element in region 1 (2.6): while reading, `Notice tone="info"` "Reading the statement…"; after a preview, `Notice tone="info"` "Ready. Check the columns below." / "Listo. Revisa las columnas de abajo."; after an import, `Notice tone="success"` with "{n} lines imported. Give each one a category below." / "{n} líneas importadas. Ponles una categoría abajo.", then the rejected and already-imported sentences as further paragraphs inside the same notice, then `ButtonLink variant="quiet"` "Check against the bank" to `/bank`. Never two of them at once. |
| F14-F19 | Step 2 card: column help, date, description, amount kind, amount or in and out columns, date format with hint | Same; `Field` + `Select`; `.grid2` from 640 px. |
| F20 | First lines with outcome pills and signed amounts | Row pattern; `Badge` positive for New, neutral for the other two. |
| F21 | Summary list | Kept, `ul` with normal bullets inside an `lh-inset`. |
| F22 | Lines we could not use | `Notice tone="error"` with the title and the list. |
| F23 | Import button with blocked reason | `Button variant="primary"`, disabled with the reason below it, tied by `aria-describedby` as today. |
| F24 | Tray heading and help | Region "3. Give each line a category" (C-import-P2-2). |
| F25 | "Save all suggested" | `Button variant="primary"` at the top of the tray (the tray card's one primary, 2.7). |
| F26, F27 | Per line: description, date, amount, category select with "Suggested" | Row pattern: amount on the title line; `Field` label "Category" + `CategorySelect`; `Badge tone="neutral"` with the suggested text when the choice is the suggestion. |
| F28, F29 | Per line Save and Delete (confirm) | `lh-row-actions`: "Save" secondary, "Delete" quiet; delete through `useConfirm`. Both keep their sr-only row context. |
| F30 | Per line error | `Field` error on the select when no category is chosen; otherwise `Notice tone="error"` in the row. |
| F31 | Show more | As on movements. |
| F32 | Tray status and tray-empty text | Toasts; tray empty is `EmptyState` with the text of 2.6. |
| calls | GET financial-years, money-accounts, headings, tray; POST preview, statement-imports; PATCH, DELETE tray/{id} | Unchanged. |

### 3.4 movements/import: layout, focus, copy

- **390 and 412**: one column; step cards stacked; tray rows: title + amount, date, category select full width, Save and Delete side by side.
- **1280**: steps 1 and 2 `.narrow`; tray full width with the select 20rem wide and the two buttons to its right on the same line (`.row` inner grid `minmax(0, 1fr) auto` from 640 px).
- After a successful preview (C-import-P1-1): focus `#statement-preview-title` (`tabIndex={-1}`) and `scrollIntoView({ block: "start" })`. Only on the preview that follows choosing a file, not on the re-previews caused by changing a column.
- After an import: focus the tray heading. After saving one line: focus the category select of the row now at the same index, or the tray heading when the tray is empty. This replaces the proposed fade: the list never jumps away from the keyboard or the thumb without focus following.
- Tray help: "Your yearly workbook cannot be downloaded while a line has no category." / "El libro del año no se puede descargar mientras una línea no tenga categoría." Followed by the hint of 2.3.
- Delete dialog: title "Delete this statement line?" / "¿Eliminar esta línea del extracto?"; body "{description}, {amount}. Do this only for a line imported by mistake." / "{description}, {amount}. Hazlo solo si la línea se importó por error."; confirm "Delete".
- `statementImport.readOnly`: "You can see the lines that need a category, but you do not have permission to import or change them." / "Puedes ver las líneas que necesitan categoría, pero no tienes permiso para importarlas ni cambiarlas."

## 4. bank

File: `P/bank/page.tsx`, split into `P/bank/` components (4.4). New route in 4.3.

### 4.1 Functions

| # | Function today | After |
|---|---|---|
| F1 | Eyebrow, h1, description | `PageHeader` title "Bank and cash", description; no back link. |
| F2 | Accounts load notice with retry | `LoadingState` / `ErrorState` for the whole page: nothing below the header renders until the accounts arrive (C-bank-P2-2). |
| F3-F8, F10 | Bank statements: help, import link, per account the periods with balances, difference in words, Checked pill, balances form, Save balances, Mark as checked with reason | Section 1, open. Import link is `ButtonLink variant="secondary"`. Period row as 4.2. Checked is `Badge tone="positive"`. |
| F9 | No bank account notice with link | `EmptyState` inside section 1: "No bank account yet" / "Aún no hay cuenta de banco", body `bank.page.noBankAccounts`, action `ButtonLink` "Go to your accounts". |
| F11-F13 | Dates with no statement: per account coverage, "This account was not used then" | Section 2, open, shown only with a bank account. Button `secondary`. |
| F14-F21 | Cash count: account, date, counted, compare, result, error, no-cash text | Disclosure 3. Result stays inline: `Notice tone="success"` when it matches, `tone="warning"` when over or under, holding the three sentences. |
| F22, F23, F26 | Loans: help, list, status | Disclosure 4. List as rows; "Still owed {amount}" in the amount place; "Paid off" as `Badge tone="positive"`. |
| F24 | Add a loan: lender, amount, date, Add loan | Inside disclosure 4, in its own nested `lh-disclosure` "Add a loan", closed unless there are no loans. |
| F25 | Record a loan repayment: **statement line ID**, loan, capital, interest | Inside disclosure 4, nested `lh-disclosure` "Record a loan repayment", shown only when at least one loan is still owed; otherwise the line "Add a loan first. Then you can record its repayments here." / "Primero añade un préstamo. Después podrás registrar aquí sus pagos." The id field is replaced by a picker, 4.3. |
| F27-F31 | Rules: help, list, on/off switch, past effects after switching off, per rule status and error | Disclosure 5. Switch as 4.2. |
| F32-F37 | Money you put in or took out: from, to, live reload, invalid range, list | Disclosure 6. A `Button variant="secondary"` "Show" / "Ver" applies the range (C-bank-P2-1); the first load uses the default range as today. |
| F38-F44 | Calls, live regions, sr-only context, per-section loading, default dates | Unchanged calls plus the one new GET. Per-section `LoadingState` / `ErrorState`. |

Nothing is removed. Four sections start closed; each is one tap away and says what is inside before it is opened.

### 4.2 Layout and controls

Page order: header; section "Bank statements"; section "Dates with no statement"; then four cards, each `<section class="lh-card" aria-labelledby>` holding one `<details class="lh-disclosure" id="cash|loans|rules|owner">` whose `<summary>` contains the `h2` and a 14 px muted count:

| Disclosure | Summary count (en / es) |
|---|---|
| Cash count | none |
| Loans | "{n} still owed" / "{n} pendientes"; "none yet" / "ninguno aún" |
| Rules for bank lines | "{on} on, {off} off" / "{on} activas, {off} apagadas"; "none yet" / "ninguna aún" |
| Money you put in or took out | none |

A disclosure opens itself on load when `location.hash` is its id, and when one of its forms holds an error. This is C-bank-P1-2 without hiding the two things the owner comes for (statements and gaps).

- **390 and 412**: one column. Period row: range as title, file and balances as meta lines, difference sentence, then the balances form or the "Mark as checked" button full width with its reason under it.
- **1280**: statements and gaps full width; forms inside disclosures `.narrow`; `.grid2` for date + amount pairs.

Controls:
- Balances form (C-bank-P1-5): two `Field` + `AmountInput signed signLabels={{ positive: "In credit", negative: "Overdrawn" }}` (es "Con saldo a favor", "En descubierto"). Labels stay "Balance at the start of the statement (£)" and "Balance at the end of the statement (£)". "Save balances" is `secondary` (it repeats per row, 2.7). An amount that does not parse sets that field's error, `bank.statements.balanceInvalid`.
- "Mark as checked": `secondary`, disabled with the reason text tied by `aria-describedby`, as today.
- Rule switch (C-bank-P1-3): `<label class="lh-choice">` containing the native `<input type="checkbox" role="switch">` (20 px, brand accent, from `base.css`) and the word On or Off plus the sr-only rule text. The label is the 44 px target.
- Field errors (C-bank-P1-4): each form validates per field and sets `Field` errors, then `focusFirstInvalid`:
  - cash: counted not an amount or negative → "Type the cash you counted in pounds, like 85.50." / "Escribe el efectivo contado en libras, por ejemplo 85.50."; no date → "Pick the date of the count." / "Elige la fecha del recuento."
  - add loan: lender empty → "Say who lent the money." / "Indica quién prestó el dinero."; amount → "Type the amount in pounds, above zero." / "Escribe el importe en libras, mayor que cero."; date → "Pick the date you received it." / "Elige la fecha en que lo recibiste."
  - owner range: the error goes on the To field.
  - a server code is mapped to its field where one exists (`INVALID_COUNT` → counted; `INVALID_LOAN` → lender; `ACCOUNT_NOT_CASH`, `ACCOUNT_NOT_FOUND` → account), otherwise a `Notice tone="error"` above the button.
- All money inputs: `AmountInput`; `typedPounds` stays as the parser of what it emits.

### 4.3 The repayment picker (C-bank-P0-1)

**New read route** `src/app/api/businesses/[businessId]/bank/loans/repayment-lines/route.ts` (GET only) with its logic in a sibling file `repayment-lines.ts` in the same folder. No existing module file is edited; everything it needs is exported today (`authorizeBank`, `guarded`, `penceOf` from `modules/bank/context.ts`; `LOAN_SOURCE`, `loanSplitOf` from `modules/bank/loans.ts`).

```ts
export interface RepaymentLine {
  movementId: string;
  date: string;            // ISO calendar date
  description: string;     // the movement's narrative
  amountPence: number;     // positive: how much left the account
  accountName: string;     // the money account's name, "" if not found
  state: "waiting" | "repayment" | "coded";
  current: { loanId: string; capitalPence: number; interestPence: number } | null; // set when state is "repayment" and a split is stored
}
export async function listRepaymentLines(businessId: BusinessId, actor: OnboardingActor, dependencies?: BankDependencies): Promise<RepaymentLine[]>;
```

Rules, derived from what `recordLoanRepayment` accepts (`loans.ts:101-131`):
1. `authorizeBank(businessId, actor, dependencies, "read_finance")`, body inside `guarded`.
2. For every financial year with `status === "open"`: `context.money.listMovements(businessId, year.id)` (live movements only).
3. Keep a movement when `origin === "statement"`, `penceOf(movement) < 0`, and `kind` is absent, `"ordinary"` or `"loan_repayment"`.
4. Drop a movement that has any allocation whose `source !== LOAN_SOURCE` (read `context.bank.listAllocations(businessId)` once and index by `movementId`). Reason: recording a repayment deletes every allocation of the line first (`loans.ts:118`), so a line that settles an invoice must not be offered.
5. `state`: `"repayment"` when `kind === "loan_repayment"`; else `"coded"` when `headingId !== null`; else `"waiting"`. `current = await loanSplitOf(context, businessId, movement.id)` for repayment lines.
6. Sort by date descending, then id. No paging (an open year's outflow statement lines).
7. The route file is a copy of `bank/owner-money/route.ts` without the query: `getCurrentIdentity`, `identityRequired()`, `bankDependencies()`, `bankErrorResponse`. No write, so no `refuseReadOnlyMember`.

A period that is locked or a date outside an open year is still refused by the POST, with texts that already exist (`bank.errors.PERIOD_LOCKED`, `FINANCIAL_YEAR_CLOSED`).

**The form**, in this order:

1. `Field` "Loan" + `Select` of the loans still owed ("Choose a loan"), option text "{lender}, still owed {amount}".
2. `Field` "Payment on your bank statement" / "Pago en tu extracto bancario", hint "Pick the payment that went to the lender." / "Elige el pago que fue al prestamista." + `Select`, placeholder "Choose a payment" / "Elige un pago". Options from the new route, option text "{date} · {description} · {amount}" (`formatDate`, `formatMoney`), with the account name appended after " · " when the business has more than one bank account. Three `optgroup`s, each only when it has lines:
   - "From your statements" / "De tus extractos" (`waiting`)
   - "Already recorded as a repayment" / "Ya registrados como pago de préstamo" (`repayment`)
   - "Already has a category" / "Ya tienen categoría" (`coded`)
3. When a payment is chosen: a 14 px line "This payment was {amount}. The two parts must add up to it." / "Este pago fue de {amount}. Las dos partes deben sumar ese importe." If it is a `repayment` line with `current`, the loan and both parts are filled from it. Otherwise, if both parts are empty, the capital part is filled with `min(amount, still owed of the chosen loan)` and the interest part with the rest.
4. `Field` "Part that pays back the loan (£)" + `AmountInput`; `Field` "Part that is interest (£)" + `AmountInput`.
5. A live hint (`aria-live="polite"`): "Left to split: {amount}" / "Falta por repartir: {amount}".
6. `Button variant="primary"` "Record repayment".

Empty picker: instead of the select, `Notice tone="info"`: "No payments going out were found in your imported statements. Import the statement that shows the repayment first." / "No hay pagos salientes en los extractos importados. Importa primero el extracto donde aparece el pago." with `ButtonLink variant="secondary"` "Import a bank statement".

Validation before sending, each on its field: no loan → "Choose the loan." / "Elige el préstamo."; no payment → "Choose the payment." / "Elige el pago."; a part that is not an amount or is negative → "Type the amount in pounds. Use 0 if there is no interest." / "Escribe el importe en libras. Pon 0 si no hay intereses."; parts do not add up → on the interest field "The two parts must add up to {amount}." / "Las dos partes deben sumar {amount}."; capital more than still owed → on the capital field "This loan only has {amount} left to pay back." / "A este préstamo solo le quedan {amount} por devolver."

Choosing a `coded` line: before the POST, `useConfirm` with `tone: "default"`: title "Record this payment as a loan repayment?" / "¿Registrar este pago como pago de préstamo?", body "It has a category now. The category is removed and the payment counts as a repayment of {lender}." / "Ahora tiene una categoría. Se quitará y el pago contará como devolución a {lender}.", confirm "Record repayment" / "Registrar pago".

The POST is unchanged: `{ movementId, loanId, capitalPence, interestPence }` to `bank/loans/repayments`. Server codes: `MOVEMENT_NOT_FOUND`, `MOVEMENT_NOT_STATEMENT`, `INVALID_KIND` → payment field; `LOAN_NOT_FOUND` → loan field; `SPLIT_MISMATCH` and the rest → `Notice` above the button. On success: toast, reload loans and repayment lines, clear the form.

Removed message keys: `bank.loans.line`, `bank.loans.lineHelp`. `bank.loans.repayInvalid` is replaced by the field texts. `bank.loans.repayHelp` becomes "Split a payment to the lender into the part that pays back the loan and the part that is interest." / "Divide un pago al prestamista entre la parte que devuelve el préstamo y la parte que son intereses."

### 4.4 Component split

`bank/page.tsx` is 580 lines and gains the picker; split it, same folder, no behaviour change beyond this plan: `page.tsx` (shell of the page and accounts load), `bank-shared.ts` (`useLoad`, `send`, `typedPounds`, `fill`, `errorText`, `Ctx`), `StatementsSection.tsx` (with `PeriodRow`), `GapsSection.tsx`, `CashSection.tsx`, `LoansSection.tsx` (list, add form, `RepaymentForm`), `RulesSection.tsx`, `OwnerSection.tsx`.

## 5. upload

File: `P/upload/page.tsx`.

### 5.1 Functions

| # | Function today | After |
|---|---|---|
| F1 | Back link (to /members, wrong) | Removed: top-level page. |
| F2 | Eyebrow, h1, description | `PageHeader`: "Upload a paper"; description below. |
| F3-F5 | Type select, hint, year input | `Field` + `Select`; hint as the field's hint; `Field` + `TextInput inputMode="numeric" maxLength={4}`. |
| F6, F7 | Take photo and Choose files with hidden inputs; limit text | Same inputs (frozen), inside an `lh-inset`; buttons as 5.2; limit text 14 px muted. |
| F8 | Queue: thumbnail or extension, name, progress, status | Same list and name. Status `<p role="status" aria-live="polite">` for every state but failed. |
| F9 | Links: Download {name}; Review invoices | `ButtonLink variant="quiet"` each. "Review this invoice" when the invoice id is known, "Review invoices" when it is not (C-upload-P2-3). For other papers a new link "See your documents" / "Ver tus documentos" to `/documents#other-papers`. |
| F10 | Error text per file (19 codes) | `Notice tone="error"` in the item, with the two new buttons below. |
| F11-F14 | Pre-hydration pick recovery; calls; client checks; preview URLs revoked | Unchanged. |
| new | | Failed items: `Button variant="secondary"` "Try again" / "Reintentar" (sets the item back to queued and chains `run(item)` on `queueRef`) and `Button variant="quiet"` "Remove" / "Quitar" (drops the item, revokes its preview URL). Both carry sr-only " {file name}". For `RATE_LIMITED`, "Try again" is disabled for 60 seconds and reads "Try again in {s} s" / "Reintentar en {s} s" (C-upload-P1-1). Not offered for `DOCUMENT_DUPLICATE_CHECKSUM` (a retry cannot succeed): only Remove. |
| new | | While any item is queued, uploading or reading, a `beforeunload` handler asks the browser to confirm leaving. |

### 5.2 Layout and copy

- **390 and 412**: one column. Type select; (year); the inset with "Take photo" `primary` full width, "Choose files" `secondary` full width, limit text; queue items: 56 px thumb left, body right; links and buttons wrap in `lh-row-actions`.
- **1280**: `.narrow`, left aligned with every other page (C-upload-P2-2). The two buttons side by side, and "Choose files" is the `primary` one, "Take photo" `secondary` (C-upload-P2-1: on a desktop the camera input only opens a picker limited to images). Both stay at every width.
- Which one is primary comes from `useIsWide()` (new, `P/_money/useIsWide.ts`): `useSyncExternalStore` over `matchMedia("(min-width: 900px)")`, server snapshot `false`. DOM order never changes.

Copy:

| Key (`documents.*`) | en | es |
|---|---|---|
| `title` | Upload a paper | Cargar un documento |
| `description` | Take a photo or choose a file. We read invoices and receipts for you. Other papers are kept safe with your records. | Haz una foto o elige un archivo. Leemos por ti las facturas y los recibos. Los demás documentos se guardan con tus registros. |
| `reviewOne` (new) | Review this invoice | Revisar esta factura |
| `processingError` | We could not read this file. Try again, or open Documents and fill it in by hand. | No pudimos leer este archivo. Inténtalo de nuevo o abre Documentos y rellénalo a mano. |
| `unknownError` (new; used for a code that is not in the map) | Something went wrong with this file. Try again. | Algo falló con este archivo. Inténtalo de nuevo. |
| `invalidUploadError`, `metadataError` | This file could not be sent. Check the year has four digits and try again. | No se pudo enviar este archivo. Revisa que el año tenga cuatro cifras e inténtalo de nuevo. |
| `metadataMismatchError`, `corruptError`, `formatError` | This file is damaged or is not a PDF, JPG, PNG, HEIC or TIFF. Choose another file. | El archivo está dañado o no es PDF, JPG, PNG, HEIC ni TIFF. Elige otro. |
| `limit` | PDF, JPG, PNG, HEIC or TIFF, up to 10 MB each. | PDF, JPG, PNG, HEIC o TIFF, hasta 10 MB cada uno. |
| `sizeError` | Each file must be 10 MB or smaller. | Cada archivo debe ocupar 10 MB como máximo. |

`eyebrow`, `back` and `brand` are deleted from `documents`. Fixes C-upload-P1-2 ("OCR", "private document storage", the title that contradicted the options).

## 6. documents

Files: `P/documents/page.tsx` (server), `P/documents/DocumentActions.tsx` (client).

### 6.1 Functions

| # | Function today | After |
|---|---|---|
| F1 | Back link to the dashboard | Removed: top-level page (Home is a tab). |
| F2 | Hero: eyebrow, h1, description, link "Upload an invoice" | `PageHeader`: "Documents"; description "Every file you uploaded and where it stands." / "Todos los archivos que subiste y en qué punto están."; action `ButtonLink variant="primary"` "Upload an invoice", **not rendered when the page is empty** (C-documents-P2-2). |
| F3 | Load error | `Notice tone="error"` + "Try again" link. |
| F4 | Empty state with button | `EmptyState`: "No documents yet." (text frozen), body "Upload an invoice or a receipt and it will appear here." / "Sube una factura o un recibo y aparecerá aquí.", action `ButtonLink variant="primary"` "Upload an invoice". Shown only when both lists are empty. |
| F5 | Rows: file name, upload time (UTC), status in the date line | `<article>` rows (kept: specs select `article`): file name; `Badge` with the status on its own line (needs review: warning; approved: positive; could not be read: negative; waiting, reading: neutral) (C-documents-P2-1); "Uploaded {date}" with `formatDateTime` (C-documents-P2-3). |
| F6 | "No reading attempts left. Fill it in by hand." | Kept under the badge. |
| F7-F9 | Read again; Fill in by hand; Open review | `lh-row-actions`, at most two at once: "Read again" when it failed and can be retried; "Fill in by hand" when it failed and has no invoice; `ButtonLink` "Open review" when it has an invoice. Conditions exactly as today (at most two show at once). |
| F10 | Download with file name in its accessible name | `ButtonLink variant="quiet"` "Download" with the sr-only file name (2.7), in the row's information column, outside `lh-row-actions` (so the row never shows three buttons in the action grid). |
| F11 | Row action error (`role="status"`) | `Notice tone="error"` (`role="alert"`) under the actions (C-documents-P2-4). |
| F12 | Action group with label | Kept on the `lh-row-actions` element (`role="group"`, `aria-label`). |
| new | | Section "Other papers" (C-documents-P1-1), 6.2. |

Note on variants inside a row (rule 2.2): "Read again" and "Fill in by hand" are both `secondary`; "Open review" is `secondary`. The page's only primary is the header's upload link.

### 6.2 Other papers

The server page also calls `listOtherDocuments(businessId as BusinessId, identity, {}, { tenancyRepository: persistence.tenancyRepository, documentRepository: persistence.documentRepository })` from `@/modules/purchases/purchases-service`, inside the same `try`; a `PurchasesError` or `AuthorizationError` counts as the load error.

`<section class="lh-card" id="other-papers" aria-labelledby>` with `h2` "Other papers" / "Otros documentos" and one sentence "Loan agreements, licences and other papers you filed. They are kept, not read." / "Contratos de préstamo, licencias y otros documentos que archivaste. Se guardan, no se leen." Rendered only when there is at least one. A `DataTable`, through `OtherPapersTable` (2.7):

| Column | Cell |
|---|---|
| File (primary) | `originalFileName` |
| What it is | `labelFrom(purchases.upload.types, document.documentType, purchases.upload.types.other)` |
| Year | `documentYear` |
| Uploaded | `formatDateTime(createdAt)` |
| actions | `ButtonLink variant="quiet"` "Download" with the sr-only file name (2.7), to `/api/documents/{id}/download` |

Caption "Other papers", hidden (the `h2` is visible). Column headers en / es: File / Archivo, What it is / Qué es, Year / Año, Uploaded / Subido.

### 6.3 Layout

- **390 and 412**: header; invoice file rows one per card line (name, badge, date, Download, then the action grid); other papers as `DataTable` cards.
- **1280**: rows with the information left and actions right on one line; other papers as a table.

## 7. invoices (supplier invoice list)

Files: `P/invoices/page.tsx` (server), new `P/invoices/InvoiceFilters.tsx` (client).

### 7.1 Functions

| # | Function today | After |
|---|---|---|
| F1 | Back link (to /members, wrong) | Removed: top-level page. |
| F2 | Hero: eyebrow, h1, description | `PageHeader`: "Supplier invoices"; description "Invoices and receipts from your suppliers. Check each one, then approve it." / "Facturas y recibos de tus proveedores. Revisa cada uno y apruébalo." |
| F3 | Four settings links in the hero | A last card "Set-up" / "Configuración inicial" with one sentence "Things you set once." / "Cosas que se configuran una vez." and the four links as `ButtonLink variant="quiet"`, same names, same targets (C-invoices-P1-4). They leave the first screen and stay on the page. |
| F4, F5 | Five filter chips as GET forms; filter logic | `InvoiceFilters`: `Chips` with label "Show" / "Mostrar"; options carry counts: "All ({n})", "Needs review ({n})", "Approved ({n})", "Not paid ({n})", "Failed ({n})" (es "Todas", "Necesitan revisión", "Aprobadas", "Sin pagar", "Fallidas"). `onChange` calls `router.replace(href)` where `href` keeps the query and sets `status` (so Back leaves the page instead of stepping through filters, C-invoices-P1-3). Filter logic unchanged, computed on the server. |
| F6 | Rows: supplier or number or **id**; status; payment badge | 7.3. |
| F7 | "Open review" per row | `ButtonLink variant="secondary"`, name frozen, plus sr-only " {supplier}". |
| F8 | Empty state (glued text) | 7.3 (C-invoices-P1-2). |
| F9 | Load error | `Notice tone="error"` + "Try again". |
| F10 | Locale and status kept in links | Unchanged (`preservedQuery`). |
| F11 | Group labelled "Invoices" | The list is `<section aria-label="Supplier invoices">`. |

### 7.2 Constraints

- `page.tsx` stays a server component and keeps, unchanged, the block from `const identity = await getCurrentIdentity();` to the end of the `catch`, including `const persistence = getPersistenceContext()`, `invoices = await listInvoices(businessId as BusinessId, identity, {` with its three dependency lines, both `instanceof` checks, `listError` and `copy.loadError` (C-tests-1).
- Default filter: when the URL has no `status`, the filter is `needs_review` if at least one invoice needs review, otherwise `all`. `status=all` means all (it already does: any unknown value falls back to all). The "All" chip sets `status=all`. Deep links with a status are unaffected.

### 7.3 Rows, empty states, layout

Row (`<article data-testid="invoice-row">`):
- Title: `invoice.supplier`, else "Invoice {number}" / "Factura {number}" when there is a number, else "Supplier not read yet" / "Proveedor aún sin leer". Never the id (C-list-P1-1).
- Second line (C-invoices-P1-1), parts joined by " · ", each omitted when missing: the total (`formatMoney` when the currency is GBP or empty and the total parses; otherwise "{total} {currency}"), `formatDate(invoiceDate)`, the invoice number (when it is not already the title).
- Badges: status (`Needs review` warning, `Approved` positive, `Failed` negative; any other value through `humanLabel("invoiceStatus", …)`), then for approved invoices the payment badge inside a `data-testid="invoice-payment"` wrapper (2.7): Not paid warning, Paid positive, Paid privately neutral, Voided neutral (C-invoices-P2-2).

Empty states: filter all and no invoices → `EmptyState` "No invoices yet" / "Aún no hay facturas", body "Take a photo of an invoice or a receipt to get started." / "Haz una foto de una factura o un recibo para empezar.", action `ButtonLink variant="primary"` "Upload an invoice" / "Subir una factura". Any other filter with no rows → "Nothing here" / "Aquí no hay nada", body "No invoice is under “{filter}” right now." / "Ahora mismo no hay facturas en «{filter}».", action `ButtonLink` "Show all invoices" / "Ver todas las facturas" (`status=all`).

- **390 and 412**: header (title and two lines of description), chips wrapping (44 px each), rows: title, second line, badges, "Open review" full width. The first row is inside the first screen: the hero and its four links are gone.
- **1280**: rows with text left and the button right.

## 8. invoices/[invoiceId] (invoice review)

File: `P/invoices/[invoiceId]/page.tsx`, split as in 8.5. Route change in 8.4.

### 8.1 Functions

| # | Function today | After |
|---|---|---|
| F1 | Back link | `PageHeader back={{ href: /invoices, label: "Supplier invoices" }}`. |
| F2 | Error banner at the top | `Notice tone="error"` directly above the action buttons, scrolled into view (C-detail-P1-4). Load failure: `ErrorState` with retry. |
| F3 | Success status at the top | Toast. |
| F4, F5 | "Original document" card with file name; download link | 8.3. The link keeps its name "Download original document". |
| F6 | "Extracted fields" heading | `h2`, name frozen. The page's `h1` is new (8.2). |
| F7 | Voided banner | `Notice tone="warning"`, same text. |
| F8 | Document type radios with help | `fieldset`, `lh-choice` radios. |
| F9-F17 | Nine fields | `Field` each: supplier, invoice number `TextInput`; invoice date, due date `TextInput type="date"` (stored dates are ISO or empty: a save parses them with `isoDate`, `invoice-parser.ts:71-76,150`; if a loaded value is not empty and not ISO, render that field as a text input with the hint "Write the date as year-month-day, like 2026-08-01." / "Escribe la fecha como año-mes-día, por ejemplo 2026-08-01."); subtotal, tax amount, total `TextInput inputMode="decimal"` (C-detail-P1-7, C-detail-P1-8); currency `TextInput`; notes `Textarea`. Under the supplier field a quiet inline link "See your suppliers" / "Ver tus proveedores" to `/contacts`. |
| F18 | Low-confidence tag with percentage | `Field` hint "Low confidence ({n}%). Please check it." / "Confianza baja ({n}%). Revísalo." plus a `Badge tone="warning"` "Check" / "Revisar" beside the label. Not `aria-invalid`. |
| F19-F26 | Category select with suggestion hint, GST treatment, split lines (up to 20) with category, treatment, amount, remove, add, left to assign, no-categories notice | Same. `CategorySelect`. Split line grid 8.3. "Remove" is `Button variant="quiet"` with its `aria-label`; "Add line" and "Split between categories" `secondary`. |
| F27 | Save correction | `Button variant="secondary"`, name frozen, `busy`. |
| F28 | Approve invoice (opens the payment step) | `Button variant="primary"`, name frozen (C-shell-P1-6, C-detail-P2-1). Saves unsaved changes first, 8.2. |
| F29-F31 | Payment fieldset, its buttons, no-account hint with link | Same content. Amount: `AmountInput` (pounds). "Approve" / "Save payment" `primary`, "Cancel" `secondary`. Focus rules 8.2. |
| F32 | Blocking reasons list | `Notice tone="warning"` (`role="status"`) above the actions. |
| F33, F34 | After approval: payment summary; Mark as paid or Change payment | Summary with `formatDate` and `formatMoney`: "Paid from {account} on {date}: {amount}". Button `secondary`. |
| F35 | Void invoice (confirm) | `Button variant="danger"`, on its own line under a 1 px divider, with `useConfirm` (C-detail-P2-1). |
| F36 | Error mapping to coding, payment, GST or generic | Unchanged mapping; coding and GST errors under the category field(s) as `Notice tone="error"` inside the coding block (`data-testid="coding-error"`), payment errors inside the payment fieldset (`id="payment-error"` kept). |
| F37 | Approved and voided states disable controls | Unchanged, plus `Notice tone="info"` "This invoice is approved. Its details cannot be changed; you can still change how it was paid." / "Esta factura está aprobada. Sus datos no se pueden cambiar; aún puedes cambiar cómo se pagó." |
| F38-F41 | Calls, superseded-load guard, deactivated category stays visible, live left-to-assign | Unchanged. The four GETs gain a `reloadKey` state in the effect's dependencies for the retry button. |

### 8.2 Behaviour

- **Title (C-detail-P1-6).** `PageHeader title`: "Invoice from {supplier}" / "Factura de {supplier}" when the supplier is known, else "Invoice to check" / "Factura por revisar". `description`: total and date joined by " · " (same rules as 7.3). Under the header one `Badge`: Needs review (warning), Approved (positive), Voided (neutral).
- **Loading (C-detail-P1-2).** While `payload === null && loadErrorCode === null`: `LoadingState label="Loading this invoice…"` / "Cargando esta factura…". The file-name line no longer falls back to the error text.
- **Unsaved changes (C-detail-P1-3).** Confirmed in the code: the approve request sends only `{ action: "approve", payment }` and `approveInvoice` works on the stored invoice. Keep a snapshot (`JSON.stringify({ values, kind, lines, split })`) taken after the load and after every successful save; `dirty` is "current differs from the snapshot". Pressing "Approve invoice" while dirty runs `save()` first; if it fails the error shows and the payment step does not open; if it succeeds the payment step opens. While dirty, a 14 px line under the buttons reads "Your changes are saved first when you approve." / "Al aprobar, primero se guardan tus cambios." While dirty a `beforeunload` handler is registered.
- **Approval refused for missing or unchecked details (C-detail-P2-4).** The server refuses approval when one of supplier, invoice number, invoice date, total, currency is empty **or** still has a confidence under 0.8; a save raises the confidence of every field it sends to 1. Two cases, both handled in the page on `INVOICE_INVALID_FOR_APPROVAL`: each of the five that is empty gets the `Field` error "Fill this in before approving." / "Rellena esto antes de aprobar."; each that is filled but still marked low confidence gets "Check this value, then press Save correction." / "Revisa este valor y pulsa Guardar corrección." Then `focusFirstInvalid`. The notice above the buttons (`invoices.approvalRequired`) reads "Some details are missing or not checked yet. They are marked above." / "Faltan datos o hay datos sin revisar. Están marcados arriba." To make the second case rare, "Approve invoice" also runs `save()` first when any of the five required fields is marked low confidence, even if nothing was typed (the owner pressing Approve is the check).
- **Payment step focus (C-detail-P1-5).** The step renders directly above the action row. `openPayment` then focuses the fieldset's `legend` (`tabIndex={-1}`) and calls `scrollIntoView({ block: "nearest" })`. Cancel and a successful submit return focus to the button that opened it ("Approve invoice" or "Change payment" / "Mark as paid"); after approval, when that button no longer exists, focus goes to the payment section heading.
- **Void dialog.** Title "Void this invoice?" / "¿Anular esta factura?"; body "It stays in the list as voided and its payment is removed from your movements. This cannot be undone." / "Seguirá en la lista como anulada y su pago se quita de tus movimientos. No se puede deshacer."; confirm "Void invoice" / "Anular factura".
- Radios take the brand accent from `base.css` (C-detail-P2-2).

### 8.3 Layout

- **1280**: `.reviewGrid { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 28rem); gap: var(--lh-space-6); align-items: start }` from 900 px. Left: the document card, `position: sticky; top: var(--lh-space-4)`. Right: the "Extracted fields" card. The navy slab is gone.
- **390 and 412**: one column: header, badge, the document card, the fields card. In the fields card the order is: notices (voided, approved), document type, the nine fields, category block, payment section or step, blocking reasons, error notice, `lh-actions` (Approve invoice first, Save correction second, stacked full width).
- Document card (`h2` "Original document"), file name, then by type of `document.originalMimeType`:
  - `image/jpeg`, `image/png`: `<img src="{documentDownloadUrl}?inline=1" alt="Original document: {file name}">`, `max-width: 100%`, `max-height: 70dvh`, `object-fit: contain`. Under 900 px it sits in a `details.lh-disclosure` "See the original document" / "Ver el documento original", open by default.
  - `application/pdf`, 900 px and wider (`useIsWide`): `<object data="{url}?inline=1" type="application/pdf" aria-label="Original document: {file name}">`, `width: 100%; height: min(80dvh, 56rem)`, with the two links below as its fallback content.
  - `application/pdf` under 900 px: no embed (phone browsers do not show a PDF inside a page reliably; source-inferred). a new-tab link "Open the original document" / "Abrir el documento original" to `{url}?inline=1`, built as 2.7 says.
  - anything else (HEIC, TIFF): the sentence "This kind of file cannot be shown here." / "Este tipo de archivo no se puede mostrar aquí."
  - always: `ButtonLink variant="quiet"` "Download original document".
- Split line (C-detail-P2-3): `.codingLine { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr) minmax(0, 8rem) auto; align-items: end }` from 640 px; one column below, Remove right-aligned.

### 8.4 Download route: inline variant

`src/app/api/documents/[documentId]/download/route.ts`, the only change: read `new URL(request.url).searchParams.get("inline")`. When it is `"1"` **and** `document.originalMimeType` is one of `application/pdf`, `image/jpeg`, `image/png`, answer `Content-Disposition: inline; filename="…"`; in every other case `attachment`, as today. Everything else (identity, access check, `nosniff`, `no-store`) is unchanged. Upload validation already limits files to PDF, JPEG, PNG, HEIC and TIFF by signature, so no HTML or SVG can be served inline. The `GET` handler's first parameter is renamed from `_request` to `request`. The choice is a pure function `dispositionFor(mimeType: string, inline: string | null): "inline" | "attachment"` in a new sibling file `disposition.ts`, so it can be unit tested.

### 8.5 Component split

Same folder: `page.tsx` (state, loads, save, approve, void), `review-shared.ts` (types, `fill`, `penceOf`, the four `…MessageFor` functions, `gstExtras`), `DocumentPreview.tsx`, `ReviewFields.tsx` (type radios and the nine fields), `CodingBlock.tsx`, `PaymentStep.tsx`. No behaviour moves between them beyond this plan.

## 9. contacts (suppliers)

Files: `P/contacts/page.tsx` (server), `P/contacts/ContactMerge.tsx` (client).

| # | Function today | After |
|---|---|---|
| F1 | Back link to the dashboard | Removed: top-level page. |
| F2 | Hero: eyebrow, h1, description | `PageHeader`: "Suppliers", description unchanged. |
| F3 | Load error | `Notice tone="error"` + "Try again". |
| F4 | Empty state, text only | `EmptyState`: "No suppliers yet" / "Aún no hay proveedores", body "They appear here once you approve an invoice." / "Aparecen aquí cuando apruebas una factura.", action `ButtonLink variant="primary"` "Upload an invoice" (C-contacts-P2-2 a). |
| F5 | Supplier rows: name, GST number, usual GST treatment (customers filtered out) | `DataTable` through `SuppliersTable` (2.7), caption "Suppliers" hidden: Name (primary); GST number (the number or "Not known yet" / "Aún no se conoce"); Usual GST treatment (the label or "Not known yet"). Headers es: Nombre, Número de GST, Tratamiento de GST habitual. |
| F6 | Merge card (2 or more suppliers): two selects, Merge suppliers | `lh-card`, `h2` in `--lh-text-xl` (C-contacts-P2-1), `Field` + `Select` twice, `Button variant="primary"` "Merge suppliers", `busy`. Help text: "Pick the duplicate and the supplier to keep. Invoices move to the one you keep. This cannot be undone." / "Elige el duplicado y el proveedor que quieres conservar. Las facturas pasan al que conservas. No se puede deshacer." |
| F7 | Validation: two different suppliers | `Field` error on the second select, same text. |
| F8 | Error mapping | `Notice tone="error"` above the button. |
| new | | Confirmation (C-contacts-P1-2): `useConfirm`, tone danger. Title "Merge {from} into {into}?" / "¿Fusionar {from} con {into}?"; body "Invoices from {from} move to {into}, and {from} leaves this list. This cannot be undone." / "Las facturas de {from} pasan a {into} y {from} desaparece de esta lista. No se puede deshacer."; confirm "Merge" / "Fusionar". Success toast "{from} was merged into {into}." / "{from} se fusionó con {into}." |

Layout: **390 and 412** `DataTable` cards (name as the card title, two labelled values), then the merge card with stacked selects and a full-width button. **1280** a three-column table; merge card `.narrow`, the two selects on one line (`.grid2`).

## 10. Requests to the foundation owner (not builder work)

1. `purchases.contacts.nav`: "Contacts" → "Suppliers" / "Contactos" → "Proveedores", so the nav noun matches the `h1` (plan 00 3.2; C-contacts-P2-3). Until then the page works; only the words differ.
2. The read-only notice on load (2.4) needs the member's role or a "can edit" flag in the client page. If the shell exposes one (for example a context from `(app)/layout.tsx`), group C's four client pages read it in place of the 403 flag.
3. `ui-gates.ts` must not count `input[hidden]` as a target (group C has three hidden file inputs).

Notes for other groups, no action in group C: the Year page (group E) says "Waiting for a code" and "Give them a code" for what group C now calls a category; the Inbox (group B) already says "category".

## 11. Files, tests, acceptance

### 11.1 Files the builder may edit or create

Pages and components:
- `P/movements/page.tsx`, `P/movements/import/page.tsx`
- `P/bank/page.tsx` and new `P/bank/bank-shared.ts`, `StatementsSection.tsx`, `GapsSection.tsx`, `CashSection.tsx`, `LoansSection.tsx`, `RulesSection.tsx`, `OwnerSection.tsx`
- `P/upload/page.tsx`
- `P/documents/page.tsx`, `P/documents/DocumentActions.tsx`, new `P/documents/OtherPapersTable.tsx`
- `P/invoices/page.tsx`, new `P/invoices/InvoiceFilters.tsx`
- `P/invoices/[invoiceId]/page.tsx` and new `review-shared.ts`, `DocumentPreview.tsx`, `ReviewFields.tsx`, `CodingBlock.tsx`, `PaymentStep.tsx` in that folder
- `P/contacts/page.tsx`, `P/contacts/ContactMerge.tsx`, new `P/contacts/SuppliersTable.tsx`
- new `P/_money/CategorySelect.tsx`, `P/_money/useIsWide.ts`, `P/_money/money.module.css`

API routes:
- new `src/app/api/businesses/[businessId]/bank/loans/repayment-lines/route.ts` and `repayment-lines.ts`
- `src/app/api/documents/[documentId]/download/route.ts` (8.4 only) and new `disposition.ts` beside it

Messages, both locales in the same commit:
- `src/i18n/messages/en.json` and `es.json`: only the sections `documents`, `documentList`, `invoices`, `movements`, `statementImport`; no reordering, no reformatting of the file
- `src/i18n/messages/en/bank.json`, `es/bank.json`: all but `nav`
- `src/i18n/messages/en/purchases.json`, `es/purchases.json`: all but `contacts.nav`

Tests:
- `tests/e2e/documents/*`, `tests/e2e/movements/*`, and in `tests/e2e/invoices/*` only the lines that drive supplier invoice pages (`review.spec.ts` also covers group F's categories and currencies: leave those lines alone)
- new `tests/e2e/money-in-out/*`
- new `tests/unit/bank/repayment-lines.test.ts`, `tests/unit/documents/download-inline.test.ts`
- the handoff lines of 11.3 in other groups' specs, and nothing else in those files

Not to be touched: every file of plan 00 section 2.1, `legacy.css`, any `registration.ts`, any file under `src/modules/` (group C adds no module code), `package.json`.

### 11.2 Message keys

New and changed texts are given in sections 2 to 9. Rules: every key exists in both locales; keys whose text is no longer rendered are deleted in both (`documents.eyebrow`, `documents.back`, `documents.brand`, `documentList.eyebrow`, `movements.brand`, `movements.eyebrow`, `movements.confirmDelete`, `movements.confirmDeleteTransfer`, `statementImport.eyebrow`, `statementImport.confirmDelete`, `invoices.title`, `invoices.voidConfirm`, `invoices.listDescription` is rewritten, `bank.page.eyebrow`, `bank.loans.line`, `bank.loans.lineHelp`, `bank.loans.repayInvalid`, `purchases.contacts.eyebrow`, `purchases.contacts.back`); in every remaining group C text the word "code" / "código" meaning a category becomes "category" / "categoría" (`movements.code`, `chooseCode`, `transferCodeHint`, `noCodes`, `errors.chooseCode`, `errors.HEADING_*`; `statementImport.code`, `chooseCode`, `codeSaved`, `allSaved`, `trayErrors.*`, `readOnly`, `imported`; `invoices.code`, `codeLine`, `chooseCode`, `splitCoding`, `codingNoHeadings`, `codingRequired`, `codingHeadingError`, `codingDuplicate`, `codingInvalid`). Key names stay; only values change. `invoices.codingNoHeadings`: "There are no categories to choose from yet. Upload your accountant's template first." / "Aún no hay categorías para elegir. Sube primero la plantilla de tu contable."

### 11.3 Existing specs to update

Run after the build: `grep -rnE '"Code"|Code [0-9]|a code|Waiting for a code|"Show"|Review invoices|Sube un documento|Upload an invoice document|invoice-row|status-badge|invoice-list-page|page-error|review-coding|payment-title \+|locator\("style"\)' tests/e2e` and fix every hit that drives a group C page, using the table of 2.6. Then replace every `getByRole("status")` assertion on a text listed in 2.6 as a toast by `expectToast(page, text)`.

Known hits outside group C's folders at the time of writing (line numbers may move after the foundation's sign-in refactor). These are the handoff: group C's builder edits exactly these lines and lists them in the build report.

| File:line | Change |
|---|---|
| `tests/e2e/critical-path.spec.ts:48` | link name "Review this invoice" |
| `tests/e2e/critical-path.spec.ts:117` | heading "Cargar un documento" |
| `tests/e2e/year/year-chain.spec.ts:48`, `:103` | label "Category" |
| `tests/e2e/year/year-chain.spec.ts:50`, `:54` | `expectToast(page, "Correction saved.")`, `expectToast(page, "Invoice approved.")` |
| `tests/e2e/year/year-chain.spec.ts:98` | region "3. Give each line a category" |
| `tests/e2e/year/year-chain.spec.ts:106` | "Every statement line has a category." |
| `tests/e2e/year/year-chain.spec.ts:131`, `:132` | `getByTestId("invoice-row")`, `getByTestId("invoice-payment")` |

In group C's own specs, by design: `upload.spec.ts:228` reads `<style>` text (assert the computed style of the element instead); `review.spec.ts:43` selects `main.invoice-list-page` (use the `h1`); `payment.spec.ts:134` `#payment-title + p` (give the summary `data-testid="payment-summary"`) and its text becomes "Paid from Main bank on 1 Aug 2026: £120.00"; `coding.spec.ts:97` `.review-coding` (use `getByTestId("coding-error")`); `.page-error` count checks become `getByRole("alert")` count checks; `payment.spec.ts` "Not paid" chip is now "Not paid ({n})" (match with `/^Not paid/`); the default filter of 7.2 applies where a spec opens `/invoices` without a status and expects approved rows (add `status=all`).

### 11.4 New unit tests

`tests/unit/bank/repayment-lines.test.ts` (with `createBankWorld` and `importLine` from `tests/helpers/bank/world`, memory and postgres as `bank-features.test.ts` does):
- returns a statement outflow as `waiting` with a positive `amountPence`, the date and the description; no money-in line; no manual movement;
- after `recordLoanRepayment` the line is `repayment` with `current` equal to the stored split;
- a line with a category is `coded`;
- a line marked `owner_out` is absent; a line allocated to a non-loan item (use `fakeSource` and the allocation writer) is absent;
- a line in a closed year is absent;
- newest first;
- an actor without access is refused.

`tests/unit/documents/download-inline.test.ts`: the pure helper that picks the disposition (`dispositionFor(mimeType, inline): "inline" | "attachment"`, exported from the route's folder in a sibling file `disposition.ts` so it can be imported): inline only for the three types with `inline === "1"`; attachment for HEIC, TIFF and for any type without the flag.

Existing unit tests that must stay green unchanged: `tests/unit/app/identity-boundary-source.test.ts`, `tests/unit/i18n/message-parity.test.ts`, `tests/unit/bank/*`.

### 11.5 New e2e, `tests/e2e/money-in-out/`

Seed with `tests/e2e/helpers/design-seed.ts` (the populated business and the business with no set-up). One file per viewport so a crash costs one viewport: `gates-390.spec.ts`, `gates-1280.spec.ts`, sharing `gates-body.ts`; a third, `gates-412.spec.ts`, runs the same body (412 by 915).

**Gates**, for each of the eight pages, populated and empty, in English, plus the eight populated pages with `?locale=es` at 390: `runUiGates(page, width)`, that is:
- `document.documentElement.scrollWidth <= width`;
- at 390 and 412 every visible interactive element is at least 44 by 44 px (plan 00's exemptions);
- every input, select and textarea has a computed font size of at least 16 px; no visible text under 12 px;
- exactly one `main`, exactly one `h1`; `document.title` starts with the page's `h1` text;
- no console error, page error or failed request (`browserWithDiagnostics`);
- no visible text matching plan 00's raw-text pattern.

The gates also run on these states, at 390 and 1280: movements with the add form open on "I moved money between my accounts" and with one row in edit mode; import after a file is previewed; bank with all four disclosures open and the repayment form showing; upload with one finished and one failed item (a 0-byte file); invoice review with the payment step open and with split categories (two lines); contacts with two suppliers (merge card visible).

**Function preservation** (`functions.spec.ts`, at 390 and at 1280; each bullet is an assertion that the function still works, not only that a control exists):

movements
- add "Money came in": the toast "Movement saved." shows, the row is first in the list, "Money in" of that account grows by the amount;
- add a transfer: two rows, toast "Transfer saved.";
- Edit a manual row: focus is inside the edit form; change the amount; Save changes; toast; the row shows the new amount; focus is on that row's Edit button;
- Delete: a dialog opens with the description; Cancel keeps the row; Delete removes it and shows the toast;
- "Show account" filters the list; "Show more" appears with more than 50 rows (seed 51 through the API) and adds rows;
- the invoice row's "Open invoice" goes to that invoice; a waiting statement row's "Give it a category" goes to the import page;
- the business with no set-up shows the not-ready state with the link "Money accounts and year" and no "Import bank statement" link;
- with a failing `financial-years` request (route interception, 500) the error state shows and "Try again" loads the page.

movements/import
- choose a CSV: focus is on the step 2 heading; the region 1 status reads "Ready. Check the columns below."; changing the date column re-previews;
- "Import {n} lines": region 1 status starts "{n} lines imported."; the tray has n more rows;
- a tray row: choosing a category and Save removes the row, shows the toast, and focus is on a category select or the tray heading; "Save all suggested" saves the suggested ones;
- Delete on a tray row asks first; a file over 1 MB and a malformed file show their error under the file button; the Import button is disabled with its reason when nothing is new.

bank
- **the P0**: add a loan through the form; open "Record a loan repayment"; the page has no text field labelled "Statement line ID" and `getByLabel("Payment on your bank statement")` is a `select` whose options include the seeded outflow lines by description and amount and no internal id (no option text matches a UUID pattern); choose one; the two parts are prefilled and add up; change them so they do not add up: the error is on the interest field and nothing is sent; set them right; "Record repayment": toast "Repayment recorded.", the loan's "Still owed" falls by the capital part, and the line is now under "Already recorded as a repayment";
- `GET /api/businesses/{id}/bank/loans/repayment-lines` answers 200 with an array for the owner and 401 without a session;
- a period without balances (the test imports its own CSV for a new date range, because the seeded period already has balances): choose "Overdrawn" for the end balance, type 250, Save balances: the row shows that balance as -£250.00;
- "Mark as checked" is disabled with its reason while the statement does not match;
- "This account was not used then" on a gap covers it;
- cash count: an empty amount puts the error on the amount field and focus on it; a valid count shows the three result sentences;
- a rule's switch (seed one rule through the API) turns off and lists the lines it filled in; the switch's target is at least 44 px high;
- owner money: changing a date does not reload; "Show" does;
- `/bank#loans` opens with the Loans disclosure open.

upload
- choosing a PDF: the item reaches "Ready for review", "Download {name}" and "Review this invoice" are links, the second opens that invoice;
- choosing an "other" paper with a year: "Filed…" text and a link "See your documents";
- a failed item shows its reason, "Try again" and "Remove"; Remove takes it off the list; Try again on a file that then succeeds (intercept the first POST with 500) ends "Ready for review";
- at 1280 "Choose files" has the primary class and "Take photo" is still present; at 390 the reverse.

documents
- a read invoice file shows the badge "Needs review", "Open review" and "Download"; a failed one (existing fake in `failed-reading.spec.ts`) shows "Read again" and "Fill in by hand", and both still work;
- an "other" paper uploaded in the test appears under "Other papers" with its type in words, its year and a Download link whose response is 200;
- the empty business shows one "Upload an invoice" link, not two.

invoices
- no `status` in the URL with invoices to review: the "Needs review" chip is pressed; pressing "All" sets `status=all` and one browser Back leaves the page;
- each chip shows a count equal to the number of rows it lists; `?status=unpaid` still filters;
- a row shows total, date and number and never text that matches a UUID pattern unless the invoice number itself is one;
- the four set-up links are on the page and go to their settings pages;
- the empty business shows "No invoices yet" with the upload link.

invoice review
- the `h1` is "Invoice from {supplier}"; the badge says "Needs review";
- at 1280 a PDF has an `object[type="application/pdf"]` whose `data` ends `?inline=1` (headless Chromium has no PDF viewer, so the test checks the attribute and the response header, not the rendering) and a JPEG upload shows an `img` whose natural width is above 0; at 390 the PDF shows "Open the original document"; `GET …/download?inline=1` answers `content-disposition` starting `inline` for a PDF and `…/download` answers `attachment`;
- **unsaved changes**: change the supplier, do not press Save, press "Approve invoice", choose "Not paid yet", "Approve": the toast "Invoice approved." shows and `GET /api/invoices/{id}/review` returns the new supplier;
- approving with an empty invoice number: the field shows "Fill this in before approving." and has focus;
- an invoice whose category was stored through the API and whose supplier is still low confidence: "Approve invoice" with no edit, "Not paid yet", "Approve" ends in the toast "Invoice approved." (the page saved first);
- Save correction with a category: toast "Correction saved."; split between two categories with amounts that add up saves; amounts that do not add up show the error in the coding block;
- opening the payment step moves focus to its legend; Cancel returns focus to "Approve invoice";
- after approval: the summary shows the formatted date and amount; "Change payment" saves; "Void invoice" asks first, and after confirming the voided notice shows and every control is disabled;
- the total field has `inputmode="decimal"` and the invoice date field has `type="date"`.

contacts
- the supplier table lists the seeded supplier with its GST values or "Not known yet";
- with two suppliers: choosing the same one twice shows the field error; choosing two and "Merge suppliers" opens a dialog naming both; Cancel changes nothing; "Merge" removes the duplicate from the table and shows the toast naming both;
- the empty business shows "No suppliers yet" with the upload link.

### 11.6 Done means

1. `corepack pnpm exec vitest run --no-file-parallelism` passes, including the two new unit files and the parity test.
2. `corepack pnpm lint` passes.
3. These e2e folders pass, run one at a time with the command of plan 00 section 11.3: `tests/e2e/money-in-out`, `tests/e2e/documents`, `tests/e2e/movements`, `tests/e2e/invoices`, then `tests/e2e/year`, `tests/e2e/experience`, `tests/e2e/critical-path.spec.ts`, `tests/e2e/settings` (they drive group C's pages).
4. `grep -rnE "window\.confirm|<main|<style|className=\"(page-|primary-button|secondary-button|tertiary-button|money-|movement-|review-|invoice-|upload-|settings-item|coding-|filter-button|status-badge)" "src/app/(app)/business/[businessId]/"{movements,bank,upload,documents,invoices,contacts,_money}` prints nothing.
5. `grep -rnE "#[0-9a-fA-F]{3,6}\b" "src/app/(app)/business/[businessId]/_money"` prints nothing (tokens only).
6. `node /root/.claude/skills/impeccable/scripts/detect.mjs --json` on the group's page folders reports nothing new.
7. The build report lists: the handoff lines edited in other groups' specs (11.3), anything in section 10 that is still open, and the three device checks that cannot run here (the sign options of the balances fields on an iPhone keypad, the camera button on a real phone, a PDF opened from the review on iOS and Android).

## 12. Where every finding of the critique is handled

| Finding | Where |
|---|---|
| C-bank-P0-1 | 4.3 |
| C-shell-P1-1, C-shell-P1-2, C-shell-P1-4, C-shell-P1-5, C-shell-P1-8, C-shell-P2-1, C-shell-P2-2, C-shell-P2-4 | plan 00 (1.1) |
| C-shell-P1-3 | 2.1: six page roots change from `main` to `div` |
| C-shell-P1-6 | 2.2, 2.7: no peach button; variants say what a button does |
| C-shell-P1-7 | 1.1; `PageHeader` back only on the two child pages (3.3, 8.1) |
| C-shell-P2-3 | 2.1: `h2` 22 px, `h3` 18 px from plan 00's tokens |
| C-movements-P1-1 | 3.2 focus |
| C-movements-P1-2 | 2.4, 3.1 F5 |
| C-movements-P1-3 | 2.3, 1.1 |
| C-movements-P2-1 | 2.2 |
| C-movements-P2-2 | 3.1, 3.2: the add form is the first section |
| C-movements-P2-3 | 3.1 "new", 1.1 |
| C-movements-P2-4 | 3.2 last bullet |
| C-movements-P2-5 | 3.2, 3.1 F17 |
| C-import-P1-1 | 3.4 |
| C-import-P1-2 | 2.4, 3.3 F4 |
| C-import-P2-1 | 2.2, 3.4 |
| C-import-P2-2 | 3.3 F24, 3.4, 1.1 |
| C-bank-P1-1 | plan 00, plus the links in 3.1 F3 and 3.3 F12 |
| C-bank-P1-2 | 4.2 |
| C-bank-P1-3 | 4.2 rule switch |
| C-bank-P1-4 | 4.2 field errors, 4.3 validation |
| C-bank-P1-5 (new) | 4.2 balances form |
| C-bank-P2-1 | 4.1 F32-F37 |
| C-bank-P2-2 | 4.1 F2 |
| C-upload-P1-1 | 5.1 "new" |
| C-upload-P1-2 | 5.2 copy, 1.1 |
| C-upload-P1-3 (new) | 5.2 `unknownError` |
| C-upload-P2-1, C-upload-P2-2 | 5.2 |
| C-upload-P2-3 | 5.1 F9 |
| C-documents-P1-1 | 6.2 |
| C-documents-P2-1, C-documents-P2-3 | 6.1 F5 |
| C-documents-P2-2 | 6.1 F2 |
| C-documents-P2-4 | 6.1 F11; the 43 px link is a 44 px `ButtonLink` |
| C-invoices-P1-1, C-invoices-P1-2, C-list-P1-1 (new) | 7.3 |
| C-invoices-P1-3 | 7.1 F4, 7.2 |
| C-invoices-P1-4 | 7.1 F3 |
| C-invoices-P2-1 | 7.1: `Chips` and `ButtonLink` are 44 px |
| C-invoices-P2-2 | 7.3 |
| C-invoices-P2-3 | 7.1 F2, 1.1 |
| C-detail-P1-1 | 8.3, 8.4 |
| C-detail-P1-2, C-detail-P1-3, C-detail-P1-5, C-detail-P1-6 | 8.2 |
| C-detail-P1-4 | 8.1 F2, F3 |
| C-detail-P1-7, C-detail-P1-8 (new) | 8.1 F9-F17 |
| C-detail-P2-1 | 8.1 F28, F35 |
| C-detail-P2-2 | 8.2 last bullet |
| C-detail-P2-3 | 8.3 |
| C-detail-P2-4 | 8.2, 1.1 |
| C-contacts-P1-1 | plan 00, plus the link in 8.1 F9-F17 |
| C-contacts-P1-2 | 9 "new" |
| C-contacts-P2-1 | 9 F6 |
| C-contacts-P2-2 | 9 F4; part (b) not done, 1.1 |
| C-contacts-P2-3 | 10, request 1 |
