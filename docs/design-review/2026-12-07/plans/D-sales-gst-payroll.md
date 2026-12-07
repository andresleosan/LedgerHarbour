# Plan D: sales, GST and payroll

LedgerHarbour UI redesign, 2026-12-07. Pages: `sales`, `sales/invoices/[invoiceId]`, `gst`, `payroll`. Built on top of `00-shell-foundation.md` (called "the foundation" below), in parallel with groups A, B, C, E and F.

Everything here is a decision. Where the builder would otherwise have to choose, the choice is written down.

## 0. How to read this plan

- `P` stands for `src/app/(app)/business/[businessId]`. Other paths are relative to the repository root.
- "Phone" is under 900 px (bottom bar). "Narrow" is under 640 px (tables become cards). 390 and 412 are both narrow; they get the same layout and differ only in width.
- Function ids (F1, F2, ...) are the ones of the critique (`critique/D-sales-gst-payroll.md`), per page. Functions the critique missed are numbered F+1, F+2, ... per page.
- Mode: app UI. The look comes from the foundation tokens and primitives; this plan adds layout only.
- Skill notes. `impeccable` asked for a `PRODUCT.md` interview; there is no user in this run, so none was created and the existing code is the design authority. `critica-de-diseno` is for work against a visual reference; there is none, so only its rule "numbers come from code or measurements, never from a screenshot" was applied.
- Spanish register: `sales.json` and `gst.json` address the owner as "tú"; `payroll.json` uses "usted". New texts keep the register of their file.

## 1. Scope rules for the builder

1. **Do not edit** `src/modules/**` or `src/app/api/**`. No API, schema or stored value changes. Every request body listed in section 3 stays byte-compatible with today.
2. Do not edit any file of foundation section 2.1 (shell, `src/ui/**`, styles, primitives, `ui.json`, shared e2e helpers, configuration).
3. Do not edit `src/modules/experience/ui/ExplainLink.tsx` or `experience.module.css` (group B). See request R1.
4. Use the foundation primitives only. No `window.confirm`, no `<style>`, no hex colours, no new button, input, table, tab, badge, notice or dialog styles.
5. `nav.*` keys in the three message files are frozen. The three `h1` texts stay ("Sales", "GST return", "Staff pay" / "Ventas", "Declaración de GST", "Nóminas").
6. Words banned by `tests/unit/experience/owner-words.test.ts` (`debit`, `credit`, `journal`, `nominal`, any case, also inside longer words) must not appear in `gst.json`, `payroll.json` or in any sentence written in the `gst` and `payroll` folders. `gst-messages.test.ts` also bans `crédito`, `débito`, `asiento`, `diario` in Spanish. The `sales` folder and `sales.json` are excused for "credit note" only.

### 1.1 Files the builder may edit or create

Pages:
- `P/sales/page.tsx` (becomes a server wrapper), new `P/sales/SalesClient.tsx`
- `P/sales/InvoicesSection.tsx`, `TakingsSection.tsx`, `PayoutsSection.tsx`, `WrittenOffSection.tsx`
- `P/sales/sales-api.ts`, `money-format.ts`, `invoice-status.ts`, `sales.module.css`
- new `P/sales/viewer-access.ts` (server only) and new `P/sales/access-rules.ts` (pure), section 2.1
- `P/sales/invoices/[invoiceId]/page.tsx` (server wrapper), new `InvoiceDetailClient.tsx`, `InvoiceActions.tsx`
- `P/gst/page.tsx` (server wrapper), new `P/gst/GstClient.tsx`, new `P/gst/gst.module.css`; delete `P/gst/gst.css`
- `P/payroll/page.tsx` (server wrapper), new `P/payroll/PayrollClient.tsx`, `EmployeesSection.tsx`, `EmployeeForm.tsx`, `employee-form.ts` (pure helpers), `PayRunsSection.tsx`, `EmployerReturnSection.tsx`, `ImportSummarySection.tsx`, `payroll.module.css`

Messages (own sections only, both locales in the same commit, `nav` untouched):
- `src/i18n/messages/en/sales.json`, `es/sales.json`, `en/gst.json`, `es/gst.json`, `en/payroll.json`, `es/payroll.json`

Tests:
- `tests/e2e/sales/sales.spec.ts`, new `tests/e2e/sales/sales-ui.spec.ts`
- `tests/e2e/payroll/payroll.spec.ts`, new `tests/e2e/payroll/payroll-ui.spec.ts`
- new `tests/e2e/gst/gst-ui.spec.ts`
- `tests/unit/sales/sales-messages.test.ts`, `tests/unit/gst/gst-messages.test.ts`
- new `tests/unit/payroll/employee-form.test.ts`, new `tests/unit/payroll/payroll-messages.test.ts`, new `tests/unit/sales/viewer-access.test.ts`

Nothing else. In particular not `tests/unit/experience/owner-words.test.ts`, not `tests/e2e/helpers/*`.

### 1.2 Requests to other owners (none blocks the build)

- **R1, group B (owner of `ExplainLink`).** Add an optional `context?: string` prop rendered as `<span class="sr-only">: {context}</span>` inside the link, and give `.explainLink` `display: inline-flex; align-items: center; min-height: 44px`. Until then group D sizes the link from its own CSS (section 2.4) and passes no context. When R1 lands, D passes `context` (the box label, the figure label) and removes its sizing rule.
- **R2, foundation.** `ButtonLink` has no `target`, `rel` or `aria-label`. The two PDF links need `target="_blank" rel="noopener"`. Until `ButtonLink` passes them through, D renders `<a class="lh-button lh-button-secondary" target="_blank" rel="noopener">` (the documented class names, no new CSS).
- **R3, payroll module owner.** `EmployeeView` does not carry `registrationCard` and `housingStatus`, and `PATCH /payroll/employees/<id>` replaces the whole record, so any edit from the page sets both to null (section 6.4). Add both fields to `EmployeeView`; the page then sends them back unchanged.
- **R4, GST and sales module owners.** Blocker `detail`, GST `warnings`, `partialExemption.notSupportedReason` and payout import `reason` are English sentences made on the server; they show in English in the Spanish UI. Return codes instead.
- **R6, foundation.** Shell nav links should carry only `locale`, not the whole query, so page parameters (`tab`, `from`, `to`) do not leak into other pages.
- **R5, foundation or operator.** A device check on a real iPhone for the GST correction sign (foundation 11.4).

## 2. Shared decisions for the four pages

### 2.1 Knowing the viewer's role on load (fixes "read-only is discovered from a 403")

No client code can learn the viewer's role today, and no API returns it. The fix stays inside D's folders: each `page.tsx` becomes a **server component** that reads the role and passes it to a client component that holds everything the page does today.

Two files. `P/sales/access-rules.ts` holds the type, `NO_ACCESS` and the pure `accessForRole`, and imports only `can` from `src/modules/permissions/authorize` (so a unit test can import it without the session and persistence modules). `P/sales/viewer-access.ts` holds `viewerAccess` (no `"use client"`; imported only by the four `page.tsx` files):

```ts
export interface ViewerAccess { canEdit: boolean; canManagePayroll: boolean; canReadIdentifiers: boolean }
export const NO_ACCESS: ViewerAccess = { canEdit: false, canManagePayroll: false, canReadIdentifiers: false };
export function accessForRole(role: AuthorizationRole): ViewerAccess;   // pure: can(role, "edit_finance" | "manage_payroll" | "read_payroll_identifiers")
export async function viewerAccess(businessId: string): Promise<ViewerAccess>;
```

`viewerAccess` does exactly what `src/modules/permissions/read-only-guard.ts` does: `getCurrentIdentity()`, `getPersistenceContext().tenancyRepository`, `createTenantContext(tenancy).getMembership(await resolveOnboardingActor(tenancy, actor), businessId)`; no identity, no membership, `status !== "active"` or `!isActive` returns `NO_ACCESS`; otherwise `accessForRole(membership.role)`. Wrap the body in `try/catch` and return `NO_ACCESS` on any error.

Each wrapper is:

```tsx
export default async function Page({ params }: { params: Promise<{ businessId: string }> }) {
  const { businessId } = await params;
  return <SalesClient businessId={businessId} access={await viewerAccess(businessId)} />;
}
```

The client component starts with `"use client"` and receives `businessId` (and `invoiceId`) as props instead of `use(params)`.

Rules:
- `access` only decides what is **shown**. The server still authorises every request. The existing 403 handlers stay as a safety net (a role changed while the page is open).
- When `canEdit` is false the page shows `<Notice tone="info">` with the read-only text directly under the `PageHeader`, and renders no form and no row action that writes.
- This is the only server code D adds. It reads; it writes nothing.

### 2.2 Page frame

Every page root is a plain `<div>` (never `<main>`) that starts with `PageHeader`. No eyebrow. Sales, GST and Staff pay are top-level pages: **no back link** (the old back links F1 went to the dashboard, or for GST to the supplier invoices page; the dashboard is now the Home tab and the Home sidebar row, so nothing is lost). The invoice detail page is a child: `back={{ href: hrefFor("/business/<id>/sales"), label: "Sales" / "Ventas" }}`.

Sections are `<section class="lh-card" aria-labelledby=…>` with an `<h2>`. A box inside a card is `lh-inset`. No bordered box inside a bordered card. Heading order is `h1`, `h2`, `h3`; repeated row titles ("Line 1", "Row 2") are `<p>` with weight 700, not headings.

### 2.3 Formatting

- Money: `formatMoney(pence)` from `src/ui/format.ts` everywhere. `poundsText` in `money-format.ts` stays exported (a unit test uses it) and becomes `export const poundsText = formatMoney`. GST's `Intl.NumberFormat` and Payroll's `pounds()` are removed. Payroll employee amounts arrive as strings (`"2400.00"`): show `formatMoney(parsePounds(text))`.
- Dates: `formatDate(iso, locale)`; `dateText` in `money-format.ts` becomes a thin call to it. Months (`"2026-11"`): `formatMonth`. GST period ranges: `formatDateRange`. The "Updated at" line on GST shows the whole `formatDateTime` value (the foundation has no time-only formatter).
- Today: `todayIso()` from `money-format.ts` (local date, `en-CA`) replaces the three `new Date().toISOString()` uses in GST and Payroll (D-gst-P2-5, D-pay-P2-7). Default month is `todayIso().slice(0, 7)`.
- `fill()` from `money-format.ts` is the one placeholder helper; GST's private copy is removed.
- `AmountInput` shows a fixed "£" before the box, so the label of a field that uses it carries no "(£)". Drop "(£)" from `invoices.lineAmount`, `takings.amount`, `payouts.gross`, `payouts.fees`, `payouts.refunds` and `detail.credit.amount` (which becomes "Amount to take off, GST included (optional)") in both locales. Fields that are not amounts of money (rate, share, hours) stay `TextInput` with `inputMode="decimal"`.

### 2.4 Explain links

`ExplainLink` keeps its three props and its place: directly beside (in the same cell or `dd` as) the figure it explains. D wraps each one in `<span class={styles.explain}>`; each of the three CSS modules has:

```css
.explain a { display: inline-flex; align-items: center; min-height: var(--lh-target); min-width: var(--lh-target); margin-left: 0; }
```

The link text is 12.8 px (above the 12 px floor). Count that must still be on the page: GST 9 (settlement plus boxes 1 to 8), Payroll 5 per pay run. Sales has none today and gets none.

### 2.5 Feedback

- Success after an action: `useToast().show({ message })`. The inline `role="status"` success lines are removed. Exception: the payout report import result stays inline (it is a report with rejected lines, not a confirmation).
- An action's error: `<Notice tone="error">` inside the same form, directly above the button that failed. A field's error: the `Field` error. On a failed submit call `focusFirstInvalid(form)`.
- Loading: `LoadingState`. Load failure: `ErrorState` with `retry` calling the loader. Empty: `EmptyState`. Never two of them at once.
- Busy: every submit `Button` gets `busy` and `busyLabel` ("Working…" / "Trabajando…", already `common.working` in sales; added to gst and payroll), and the other controls of that form are disabled while it runs.
- Destructive or consequential actions go through `useConfirm()`.

## 3. Idempotency keys and request bodies (must not change)

| Action | Request | Key today | After |
|---|---|---|---|
| Create invoice | `POST /sales/invoices` `{ clientKey, customerName, issueDate, dueDate?, lines[{ description, netPence }] }` | `clientKey`, one per invoice, renewed after success | Same |
| Record takings | `POST /sales/takings` `{ clientKey, date, cashAccountId?, headingId?, rows[…] }` | `clientKey`, renewed after success | Same |
| Cancel takings | `POST /sales/takings/<id>/void` `{}` | none (server refuses a second cancel) | Same, plus `useConfirm` |
| Record payout | `POST /sales/settlements` `{ date, provider, reference?, grossPence, feesPence, refundsPence }` | **none**; the server has no key for payouts | Same. Do not add one (the body is validated). The busy state is the only guard |
| Import payout report | `POST /sales/settlements/import` `{ provider, csv }` | none | Same |
| Cancel payout | `POST /sales/settlements/<id>/void` `{}` | none | Same, plus `useConfirm` |
| Credit note, cancel, write off, relief | `POST /sales/invoices/<id>/credit-notes`, `/void`, `/write-off`, `/relief` | none | Same |
| Add GST correction | `POST /gst/corrections` `{ clientKey, originalFrom, originalTo, description, gstEffectPence, box, date }` | `clientKey`, renewed after success | Same; `gstEffectPence` is still signed |
| Mark correction reported | `PATCH /gst/corrections/<id>` `{ reportedOn }` | none | Same, plus `useConfirm` |
| Add employee | `POST /payroll/employees` `{ clientKey, … }` | `clientKey` (`employeeKey`), kept across a retry, renewed after a save | Same |
| Edit employee (new) | `PATCH /payroll/employees/<id>` | not needed: an update is idempotent, the server ignores `clientKey` on update | Send no `clientKey` |
| Calculate pay run | `POST /payroll/runs` `{ payRunId, period, runDate, lines }` | `payRunId` (`runId`), renewed after success | Same |
| Add to books, cancel run | `POST /payroll/runs/<id>/post`, `/void` `{}` | none; the server returns the run when it is already posted or void | Same, plus `useConfirm` and busy |
| Import summary | `POST /payroll/imports` `{ period, runDate, csv }` | none; the server finds the same file for the same month by checksum | Same. **Do not add `clientKey`: the body schema is strict and would answer 400** |
| Show identifiers (new on the page) | `POST /payroll/employees/<id>/identifiers` (no body) | none; every call is audited | Only on an explicit tap |

Each renewal stays where it is: `setClientKey(crypto.randomUUID())` only after a successful response, never on error.

## 4. Sales (`/business/<id>/sales`)

### 4.1 Critique claims checked

| Claim | Result |
|---|---|
| D-sales-P1-1 table 769 px wide | Confirmed (`measurements.json`: offender `table.sales_table`, right 769, at 390 and 412) |
| D-sales-P1-2 View 29 by 44, PDF 25 by 44 | Confirmed in the measurement samples |
| D-sales-P1-3 tab only in React state | Confirmed, `page.tsx:24` |
| D-sales-P1-4 no retry; failed list hides the form | Confirmed, `page.tsx:62,86,89`, `TakingsSection.tsx:137,188`, `PayoutsSection.tsx:128,177` |
| D-sales-P1-5 read-only found only after a 403 | Confirmed. **The proposed fix is wrong for this plan**: "return the capability with the first GET" changes the API. Done with a server page wrapper instead (2.1) |
| D-sales-P1-6 page pans to 705 px | Confirmed by the corrected measurement. The proposed fix (`min-width: 0`, `max-width: 100%`) is not needed: `DataTable` has no wide table under 640 px |
| D-sales-P2-7 reasons matched on English text | Confirmed, `PayoutsSection.tsx:116`. Cannot be fixed without the server (R4); the two known strings keep their translation |
| "What works": idempotency keys on create invoice and record takings | Confirmed. Not said by the critique: **record payout sends no key** and the server has none |

### 4.2 Functions and where each lives after

| F | Today | After |
|---|---|---|
| F1 | Back link "LedgerHarbour / Sales" to the dashboard | Removed as a link; the destination is the Home tab and sidebar row (2.2) |
| F2 | Eyebrow, h1, description | `PageHeader title description`; eyebrow dropped (D-sales-P2-8) |
| F3 | `GET /sales/invoices` on mount, on `businessId` change, after a create | Same loader in `SalesClient` |
| F4 | Loading, load error, read-only notice after a 403 | `LoadingState` / `ErrorState` with retry inside the Invoices and Written off panels; read-only `Notice tone="info"` under the header from `access.canEdit`, and still set by a 403 |
| F5 | Tablist of 4 with roving tabindex, arrows, Home, End | Foundation `Tabs` (`label` = "Sales sections"). The four tab names stay exact. The current tab is in the URL (4.4). The panel is `<div role="tabpanel" id="sales-panel" aria-labelledby={id of the current tab, as `Tabs` renders it} tabindex="0">`; drop `aria-controls` on tabs whose panel is not rendered (D-sales-P2-4) |
| F6 | "Still owed to you: £x" when there is an invoice | Same sentence, first line of the Invoices card, `--lh-text-lg` weight 700 |
| F7 | Invoices table, newest first, 8 columns, credit notes "CN-" with small label and negative total | `DataTable` (4.3). Same order, same eight facts |
| F8 | Status pill, six states | `Badge` (4.3), plus a seventh, "Overdue" |
| F9 | Row links View (with hidden number) and PDF (new tab, announced) | `actions`: `ButtonLink` "View" and the PDF anchor of R2; both keep their `sr-only` number and "opens in a new tab" text |
| F10 | Empty text | `EmptyState` with an action button that opens the New invoice form and focuses Customer name |
| F11 | New invoice form, hidden when read-only; the five validations; `noValidate` | Same fields and rules on `Field` + `TextInput`; inside a disclosure (4.3) |
| F12 | Line boxes, add line, remove line n | Same; each line is an `lh-inset`; amount is `AmountInput` (unsigned) and still parsed by `typedPence` |
| F13 | Live "Total before GST" and the GST note | Same, above the submit button |
| F14 | `POST` with `clientKey`, busy, mapped errors, success sentence, reset keeping the date, reload, 403 flips to read-only | Same. Success sentence becomes a toast with the same text |
| F15 | Takings: three loads in parallel, load error | Same; `ErrorState` with retry for the list |
| F16 | Takings table, 7 columns, service charge line, Cancelled pill, actions hidden when read-only | `DataTable`; Status shows `Badge neutral` "Recorded" or `Badge negative` "Cancelled" (D-sales-P2-6) |
| F17 | Cancel takings: `window.confirm`, void, message, all buttons disabled while busy | `useConfirm` (title names date and amount), same request; the button keeps its `sr-only` row text (`cancelFor`) in table and card mode; success toast; error `Notice` under the table |
| F18 | Record takings form with rows, tip hint, service charge radio and text | Same on primitives; the Yes/No radio is `SegmentedChoice` |
| F19 | Cash account and "File the cash under" selects, auto-select of a single option, links to settings | Same |
| F20 | Submit with `clientKey`, validation, "Takings recorded.", reload | Same; toast |
| F21 | Payouts list, 9 columns, empty, load error | `DataTable`; `ErrorState` with retry |
| F22 | Cancel payout with `window.confirm` | `useConfirm`, same request; the button keeps its `sr-only` `cancelFor` text |
| F23 | Record a payout form, live "You should receive", validations | Same on primitives |
| F24 | Import a payout report (provider, `.csv`, result count, rejected lines, file cleared) | Same; result stays inline as `Notice` (success, or warning when lines were rejected) |
| F25 | Written off table, 7 columns, Open link, intro, empty | `DataTable`; `ButtonLink` "Open" |

Nothing is removed.

### 4.3 Layout

**All widths.** `PageHeader`, read-only notice if any, `Tabs`, one panel.

**Invoices panel**, one `lh-card`: h2, intro, "Still owed to you" line, list, then `<details class="lh-disclosure" id="new-invoice">` with summary "New invoice". The disclosure is open when there are no invoices and closed otherwise. Rendered only when `canEdit`.

`DataTable` columns (caption `invoices.tableCaption`, hidden):

| key | header | cell | notes |
|---|---|---|---|
| number | Number | `INV-0003`; credit notes add the "Credit note" label on a second line (12 px) | `primary` |
| customer | Customer | name | |
| date | Date | `formatDate` | |
| due | Due | date or "None" | |
| total | Total | `formatMoney`, negative for credit notes | `align: "end"` |
| owed | Still owed | `formatMoney` | `align: "end"` |
| status | Status | `Badge` | |

Badge tones: Paid `positive`; Unpaid and Part paid `warning`; **Overdue** `negative` (new: `kind === "invoice"`, `status === "issued"`, not written off, `outstandingPence > 0`, `dueDate` set and before `todayIso()`; it replaces Unpaid or Part paid); Cancelled and Written off `neutral`; Issued (credit note) `neutral`. `statusOf` in `invoice-status.ts` returns `{ label, tone }` with the `Badge` tone; add a `today` parameter.

- **390 and 412.** Each invoice is a card: number as title, then six label and value rows, then View and PDF side by side (two-column `lh-row-actions`, each 44 px high and half the card wide). The form fields stack in one column; "Invoice date" and "Payment due by" stack; line boxes stack description over amount. Buttons full width, primary first.
- **1280.** A table with all seven columns and the actions column. The form: customer full width; the two dates side by side; each line is description (2fr) and amount (1fr).

**Takings panel.** Card: h2, intro, list (`DataTable`: date `primary`, paid by, type, amount, GST in it, status; action "Cancel" `Button variant="quiet"` only for rows not cancelled and only when `canEdit`), then the Record takings disclosure, **open by default**. Amount header becomes "Amount, GST included" (D-sales-P2-2).

**Payouts panel.** Card: h2, intro, list (`DataTable`: date `primary`, card provider, reference, card takings covered, fees, refunds, paid to you, status; action "Cancel"), then two disclosures: "Record a payout" (open) and "Import a payout report" (closed).

**Written off panel.** Card: h2, intro, `DataTable` (number `primary`, customer, written off on, lost before GST, GST waiting, GST relief; action "Open").

On Takings and Payouts the record forms render whenever `canEdit`, **even if the list failed to load** (D-sales-P1-4).

### 4.4 Tab in the URL (D-sales-P1-3)

- The tab is `searchParams.get("tab")`; values `invoices` (default, parameter omitted), `takings`, `payouts`, `writtenOff`; anything else is `invoices`.
- Changing the tab runs exactly this (`searchParams` and `locale` from `useUrlLocale()`, `pathname` from `usePathname()`, `withLocale` from `@/i18n/locale`):

```ts
const params = new URLSearchParams(searchParams.toString());
if (next === "invoices") params.delete("tab"); else params.set("tab", next);
router.replace(withLocale(pathname, params, locale), { scroll: false });
```

- `hrefFor` copies the whole current query, so the "View" and "Open" links to an invoice carry `tab`, and the detail page's back link carries it back: Back to Sales returns to the tab the owner came from. This is intended; keep `hrefFor` for links between the two sales pages. The links from Sales to settings (cash account, workbook) and from the detail page to Bank are built with `withLocale(path, "", locale)` so `tab` does not travel to other groups' pages.
- Reload, a shared link and Back from an invoice opened from Written off all land on the same tab.

### 4.5 Primitives that replace what

`.tabs/.tab` → `Tabs`; `.tableWrap/.table` → `DataTable`; `.pill*` → `Badge`; `.rowActions/.linkText` → `lh-row-actions` + `ButtonLink`; `.lineBox/.actionCard` → `lh-inset`; `page-input` + label + `page-error` → `Field` + `TextInput`/`Select`; amount inputs → `AmountInput`; `.radioRow` → `SegmentedChoice`; `primary-button`, `secondary-button`, `tertiary-button` → `Button`; `page-feedback` → toast; `window.confirm` → `useConfirm`; `.divider` + `h3` → `lh-disclosure`. `sales.module.css` keeps only layout rules (`.lineGrid`, `.lineGridTakings`, `.detailGrid`, `.totals`, `.totalsStrong`, `.previewLine`), rewritten on tokens with no hex colour.

### 4.6 Copy (new or changed keys in `sales.json`)

| Key | en | es |
|---|---|---|
| `loadError` | We could not load your sales. | No pudimos cargar tus ventas. |
| `retry` | Try again | Intentar de nuevo |
| `loadErrorBody` | Nothing was lost. Check your connection and try again. | No se ha perdido nada. Revisa tu conexión e inténtalo de nuevo. |
| `status.overdue` | Overdue | Vencida |
| `invoices.emptyTitle` | No invoices yet | Todavía no hay facturas |
| `invoices.empty` | Create the first one and it will show here with what is still owed. | Crea la primera y aparecerá aquí con lo que queda por cobrar. |
| `invoices.emptyAction` | New invoice | Nueva factura |
| `takings.emptyTitle` / `payouts.emptyTitle` / `writtenOff.emptyTitle` | No takings yet / No payouts yet / Nothing written off | Todavía no hay cobros / Todavía no hay pagos de tarjeta / Nada dado de baja |
| `takings.columns.amount` | Amount, GST included | Importe, GST incluido |
| `takings.recorded` / `payouts.recorded` | Recorded | Registrado |
| `takings.confirmCancelTitle` | Cancel the takings of {date}, {amount}? | ¿Anular los cobros del {date}, {amount}? |
| `takings.confirmCancel` (body) | The app reverses them in your books. This cannot be undone. | La app los revierte en tus libros. No se puede deshacer. |
| `payouts.confirmCancelTitle` | Cancel the {provider} payout of {date}, {amount}? | ¿Anular el pago de {provider} del {date}, {amount}? |
| `payouts.confirmCancel` (body) | The app reverses it in your books. This cannot be undone. | La app lo revierte en tus libros. No se puede deshacer. |
| `common.keep` | Keep it | Conservar |
| `takings.cancel` / `payouts.cancel` (also the confirm label) | Cancel takings / Cancel payout | unchanged |

Existing keys that keep their text keep their key. Removed keys: `brand`, `eyebrow`.

### 4.7 P2 polish done here

P2-1 (Overdue badge; no sort, search or filter is added), P2-2 (basis in the takings header), P2-3 (row titles are not headings), P2-4, P2-6, P2-8. P2-5 is covered by the toast. P2-10 is the foundation `Tabs`. Not done: P2-7 (R4), P2-9 (a GST estimate would need the rate on the client).

## 5. Invoice detail (`/business/<id>/sales/invoices/<invoiceId>`)

### 5.1 Critique claims checked

| Claim | Result |
|---|---|
| D-inv-P1-1 three forms stacked open | Confirmed, `InvoiceActions.tsx:77-128` |
| D-inv-P1-2 actions shown until a 403 | Confirmed; fixed by 2.1, not by an API change |
| D-inv-P2-1 lines table 394 px at 390 | Confirmed in the measurement |
| D-inv-P2-2 dates have no `aria-invalid`; the error sits on the amount | Confirmed, `InvoiceActions.tsx:41-45,89` |
| D-inv-P2-6 the back link reads the same on list and detail | Confirmed |

### 5.2 Functions and where each lives after

| F | Today | After |
|---|---|---|
| F1 | Back link to `/sales` | `PageHeader back` "Sales" |
| F2 | Load invoice; for a credit note load the original; loading, not found, mapped error | Same. `LoadingState`; `ErrorState` with retry and, below it, a `ButtonLink` "Back to Sales" (D-inv-P2-5). Not found: `EmptyState` with the same `ButtonLink` and no retry |
| F3 | Eyebrow, h1 "Invoice INV-0001" / "Credit note CN-0001", pill, "issued against" line with link | `PageHeader title`; `Badge` (same `statusOf`, so Overdue shows here too); the credit-for sentence and its link unchanged |
| F4 | Details list (customer, date, due, reference, notes) | Same `dl` |
| F5 | "Open the PDF" (new tab, announced) | Anchor of R2 in `PageHeader actions` |
| F6 | Lines table, credit notes negative | `DataTable`: description `primary`, before GST, GST, total (`align: "end"`) |
| F7 | Totals list, with taken off, paid so far, still owed for issued invoices | Same `dl`; plus one hint line (5.5) |
| F8 | Written-off note | `Notice tone="warning"` with the same sentence |
| F9a to F9d | Credit note, cancel, write off, relief; each shown only when allowed; busy; error; reload after success | Same four forms and the same four conditions (`canCredit`, `canVoid`, `canWriteOff`, `canRelief`), each inside a disclosure (5.3). Cancel and write off go through `useConfirm`; success is a toast |
| F10 | "There is nothing more to do with this document." | Same text, plain paragraph |
| F11 | Read-only notice after a 403 | `Notice tone="info"` from `access.canEdit`; the 403 handler stays |

### 5.3 Layout

Order, all widths: header (title, badge, PDF), details card, "What was charged" card (lines, totals, hint, written-off notice), "What you can do" card.

"What you can do" is a list of native `<details class="lh-disclosure" name="invoice-action">` (the shared `name` makes them close each other), all closed on load. The summary is the owner's reason; the existing title becomes the form's submit label.

| Shown when | Summary en | Summary es | Submit |
|---|---|---|---|
| `canCredit` | The customer is owed a refund or a discount | Hay que devolver dinero o hacer un descuento al cliente | `Button variant="primary"` "Issue credit note" |
| `canVoid` | I sent this by mistake | La envié por error | `Button variant="danger"` "Cancel it", after `useConfirm` |
| `canWriteOff` | The customer will not pay | El cliente no va a pagar | `Button variant="danger"` "Write off {amount}", after `useConfirm` |
| `canRelief` | Claim back the GST on this written-off invoice | Recuperar el GST de esta factura dada de baja | `Button variant="primary"` "Accept GST relief" |

Each open disclosure shows the existing hint and fields. Every date is a `Field`; an empty date marks **that** date field (`aria-invalid`, `Field` error), the amount error marks the amount (D-inv-P2-2). Server errors: `Notice tone="error"` above the submit.

After success: toast with the existing sentence, data reloads, focus moves to the `h1` (give it `tabIndex={-1}`) so the new badge is in view (D-inv-P2-4).

- **390 and 412.** One column. Lines are cards (description, then three label and value rows). Totals `dl` is full width. In the credit form, date and amount stack.
- **1280.** Details `dl` in an auto-fit grid (as today); lines as a four-column table; totals right-aligned, max 26rem; credit form date and amount side by side.

### 5.4 Primitives that replace what

`page-back` + eyebrow + `page-title` → `PageHeader` with `back`; `.pill` → `Badge`; `.tableWrap/.table` → `DataTable`; `.note` → `Notice tone="warning"`; `.actionCard` → `lh-disclosure`; inputs → `Field` + `TextInput`, the credit amount → `AmountInput`; buttons → `Button` (`primary`, `danger`); `window.confirm` → `useConfirm`; `page-feedback` → toast; loading and error paragraphs → `LoadingState`, `ErrorState`, `EmptyState`; the PDF `tertiary-button` anchor → the R2 anchor.

### 5.5 Copy

| Key | en | es |
|---|---|---|
| `detail.howPaid` | An invoice becomes paid when you match the money to it on the Bank and cash page. | Una factura pasa a pagada cuando casas el cobro con ella en la página Banco y efectivo. |
| `detail.howPaidLink` | Open Bank and cash | Abrir Banco y efectivo |
| `detail.backToSales` | Back to Sales | Volver a Ventas |
| `detail.credit.question`, `void.question`, `writeOff.question`, `relief.question` | the four summaries above | the four summaries above |
| `detail.void.confirmTitle` | Cancel {number}? | ¿Anular {number}? |
| `detail.void.confirm` (body) | The app reverses it as if it had never been sent. This cannot be undone. | La app la revierte como si nunca se hubiera enviado. No se puede deshacer. |
| `detail.writeOff.confirmTitle` | Write off {amount} still owed on {number}? | ¿Dar de baja {amount} pendientes de {number}? |
| `detail.writeOff.confirm` (body) | The part before GST becomes a loss for the business. This cannot be undone. | La parte sin GST pasa a ser una pérdida del negocio. No se puede deshacer. |

`detail.howPaidLink` goes to `/business/<id>/bank` (the page names match `bank.nav.bank`). Removed: `detail.eyebrow`. `detail.back` stays "Sales" / "Ventas".

## 6. Payroll (`/business/<id>/payroll`)

### 6.1 Critique claims checked

| Claim | Result |
|---|---|
| D-pay-P0-1 an employee can be saved with no TIN or social security number, the return then fails, no edit control | **Confirmed**: `page.tsx:70-71` send `undefined` for empty numbers, `employer-return.ts:73-74` throws `IDENTIFIERS_MISSING`, the page has only the `POST`. Two details are wrong: (a) "`/identifiers`" is not a way to add numbers: it is `POST`, read-only, owner-only (`read_payroll_identifiers`) and audited; numbers are written by the `PATCH` on the employee. (b) The `PATCH` is not a partial update: the schema is strict, `fullName` and `payBasis` are required and every omitted field falls back to its default, so the form must send the whole record back |
| D-pay-P1-2 errors in one line at the top, styled as success | Confirmed, `page.tsx:51-54,116` |
| D-pay-P1-3 Calculate with nobody ticked does nothing | Confirmed, `page.tsx:87` |
| D-pay-P1-4 post and cancel with no confirmation | Confirmed, `page.tsx:182-183` |
| D-pay-P1-5 "a double tap can import the summary twice" | **Wrong.** `importPayrollSummary` finds the same file for the same month by checksum and returns that run; posting twice leaves one entry; cancelling a cancelled run returns it. The missing busy state is real; the key is not needed and must not be added |
| D-pay-P1-8 checkboxes 13 by 13 | Confirmed in the measurement |
| D-pay-P2-5 the return prints "server column names" | **Partly wrong.** They are the field names of the online Combined Employer Return, in the form's order (`employer-return.ts:14-42`). They are what the owner must find on that form, so they stay verbatim in both languages. The row key collision on `Name` is real |
| "What works": the return masks numbers by role with an explanation | **Partly wrong.** The note "Numbers are hidden for your role" is shown to everyone, including the owner, who sees them in full (`page.tsx:222`) |
| Missed by the critique | Import a summary has no month or date of its own: it silently uses the Month and Pay date typed in the New pay run form (`page.tsx:92`) |
| Missed by the critique | The 409 body of `IDENTIFIERS_MISSING` carries `employeeIds`; the page drops it |

### 6.2 Functions and where each lives after

| F | Today | After |
|---|---|---|
| F1 | Back link to the dashboard | Removed as a link (2.2) |
| F2 | Eyebrow, h1, description; forbidden text; load error; one status line for every error and the import success | `PageHeader`; forbidden is `Notice tone="info"`; load error is `ErrorState` with retry; the single status line is removed and replaced per section (6.6) |
| F3 | `GET /payroll/employees` and `/payroll/runs` in parallel, runs newest first; nothing while loading | Same loader; `LoadingState label="Loading staff pay…"` |
| F4 | Employees list: name, basis and amount, numbers on file or missing, method, no-rate-notice hint, empty text | `EmployeesSection` (6.4); every fact kept, plus Edit |
| F5 | Add an employee form, `clientKey`, 11 fields | `EmployeeForm` in add mode, inside a disclosure; same body, same key handling |
| F6 | Pay runs list: period, source, status, five figures each with `ExplainLink`, per-employee warnings | `PayRunsSection` (6.5); the five figures, the five links and the warnings kept |
| F7 | "Add to my books" (draft), "Cancel this run" (not void), payslip links per employee for calculated runs | Same conditions and requests, with `useConfirm` and busy; payslips in their own group, opened in a new tab |
| F8 | Payments note | First line of the Pay runs card, as `Notice tone="info"` |
| F9 | New pay run form: Month, Pay date, Include per active employee, Hours for hourly; `payRunId` | First block of the Pay runs card; same body and id handling |
| F10 | Import a summary (textarea, uses the pay run form's month and date) | `ImportSummarySection`, a closed disclosure with **its own** Month and Pay date fields (same defaults) |
| F11 | Monthly employer return: Month, "Show the rows", rows, masked note, empty text | `EmployerReturnSection` (6.7) |
| F+1 | (new) Edit an employee | 6.4 |
| F+2 | (new) Add or replace the tax and social security numbers | 6.4 |
| F+3 | (new) Show the full numbers, owner only | 6.4 |
| F+4 | (new) Warning before the return when numbers are missing | 6.7 |

### 6.3 Layout

Order, all widths (D-pay-P1-1: the monthly job first):

1. `PageHeader` ("Staff pay", description).
2. **Pay runs** card: payments notice; "New pay run" form (always visible); list of runs.
3. **Employees** card: list; "Add an employee" disclosure (open when there are no employees, closed otherwise).
4. **Monthly employer return** card.
5. **Already run payroll somewhere else?** disclosure card, closed.

Under 900 px, directly under the header, a row of three in-page links styled as `ButtonLink variant="quiet"`: "Pay runs", "Employees", "Monthly return" (`#runs-title`, `#employees-title`, `#return-title`). Hidden at 900 px and wider.

- **390 and 412.** One column. Run figures are a two-column grid of five tiles (label 14 px muted, amount 16 px weight 700 tabular, explain link under it); the fifth tile, "Pay to staff", spans both columns. Buttons full width, primary first. Employee rows stack: name and badges, then facts, then actions.
- **1280.** Run figures are five tiles in one row. Employee rows are one line: name and badges left, facts in the middle, "Edit" right. The employee form is a two-column grid (name full width; TIN and social security number side by side; paid by and amount; rate and notice date; method and contract; the checkboxes full width).

### 6.4 Employees: list, add, edit, numbers (the P0)

**Row.** `<li>` in a plain list (no bullets, no indent), each row an `lh-inset`:
- name (weight 700); `Badge warning` "Numbers missing" or `Badge positive` "Numbers on file"; `Badge neutral` "No longer paid" when `!isActive`;
- facts as text separated by line breaks under 640 px and by ` · ` inside one `<p>` above: "Salary £2,400.00 a month" or "Hourly £14.50 an hour", payment method, contract, and the no-rate-notice hint when `itisRatePercent === null`;
- `lh-row-actions`: `Button variant="secondary"` "Edit" (with `sr-only` name); when numbers are missing also `Button variant="primary"` "Add the numbers" (with `sr-only` name). Both open the edit form; "Add the numbers" focuses the first empty number field (TIN if `employee.tin === null`, otherwise social security number), "Edit" focuses Full name.

**Edit form.** Opens **in place**, replacing the row's facts and actions inside the same `lh-inset` (no dialog: eleven fields in a modal are worse on a phone). One row is open at a time; opening another closes the first without saving. The row is scrolled into view. "Cancel" closes it and returns focus to the "Edit" button of that row.

`EmployeeForm` props: `{ mode: "add" | "edit"; employee?: EmployeeView; canReadIdentifiers: boolean; focus?: "name" | "tin" | "ssn"; busy; error; onSubmit(body); onCancel?() }`. One component for both modes. `noValidate`, fields on `Field`.

Fields, in order:

| Field | Add | Edit |
|---|---|---|
| Full name | required, max 200 | prefilled |
| Tax identification number (TIN) | optional; hint H1 | empty; hint H2 when a number is on file, H1 when not; above the input, when on file, the masked value as text: "On file: {masked}" |
| Social security number | as TIN | as TIN |
| Paid by | Salary / Hourly | prefilled |
| Monthly salary or Hourly rate | required, `AmountInput` | prefilled from `monthlySalary` / `hourlyRate` |
| Income tax rate (%) on the rate notice | optional, `inputMode="decimal"` | prefilled from `itisRatePercent` or empty |
| Rate notice date | optional date | prefilled or empty |
| Payment method | select | prefilled |
| Contract | select | prefilled |
| Owner-director | `lh-choice` checkbox | prefilled |
| Shareholding (%) | only when Owner-director | prefilled |
| Still paid by this business | not shown | `lh-choice` checkbox bound to `isActive`; hint H3 |

TIN and social security inputs: `autoComplete="off"`, `autoCapitalize="characters"`, `spellCheck={false}`, `maxLength={40}`.

Client validation (each as a `Field` error, then `focusFirstInvalid`):
- name empty → "Enter the person's full name.";
- amount not matching `^\d{1,9}(\.\d{1,2})?$` after `cleanMagnitude` → "Enter the amount in pounds, for example 2400 or 14.50.";
- rate and notice date: both or neither (the server answers 400 otherwise) → on the empty one: "Enter the rate and the date of the rate notice together, or leave both empty.";
- rate not matching `^\d{1,3}(\.\d{1,2})?$` or above 100 → "Enter a rate from 0 to 100, for example 22.";
- shareholding above 100 or not a number → "Enter a share from 0 to 100.".

**The request body** is built by a pure function in `employee-form.ts`, so it can be unit tested:

```ts
export function employeeBody(form: EmployeeFormState, existing: EmployeeView | null, clientKey: string | null): Record<string, unknown>;
```

Rules:
- `fullName`, `payBasis`, `paymentMethod`, `contractType`, `isDirector`, `shareholdingPercent` (default `"0"`), `itisRatePercent` and `itisNoticeDate` (`null` when empty) from the form.
- `monthlySalary` when `payBasis === "salary"`, else `hourlyRate`; the other key is omitted (as today).
- `tin` and `socialSecurityNumber`: the trimmed text when the person typed something; **the key is omitted when the field is empty**. Never `""`, never `null`. On the server an omitted key keeps the stored number, so an edit that leaves the field empty changes nothing. The page offers no way to clear a number (it has none today).
- Add mode: `clientKey` is included. Nothing else is sent, exactly as today.
- Edit mode: no `clientKey`. Because the `PATCH` replaces the record, the body also carries, unchanged from `existing`: `employmentType`, `weeklyHours`, `usesLicensedPermission`, `startDate`, `endDate`; and `isActive` from the checkbox. `exemptIdNumber` is omitted (kept by the server).
- **Known loss, accepted until R3:** `registrationCard` and `housingStatus` are not in `EmployeeView`, so an edit from the page sets them to null. No screen sets them today; only a direct API call can. The builder does not try to work around it.

Edit submits `PATCH ${api}/employees/${encodeURIComponent(id)}`. On success: reload, close the form, toast. On error: `Notice tone="error"` above the Save button, with the mapped sentence (6.6).

**Show the full numbers (F+3).** Rendered only in edit mode, only when `access.canReadIdentifiers`, and only when at least one number is on file: `Button variant="quiet"` "Show the full numbers", under the two number fields, with hint H4. On tap: `POST ${api}/employees/<id>/identifiers` with no body. The two values replace the masked text ("On file: JY123456C") until the form closes; they are held in component state of the open form only, never written to the inputs, never logged, and dropped on close. A 403 shows `Notice tone="info"` "Only the owner can see the full numbers." in the same place; any other failure shows the generic error there. The request is **never** sent when the form opens: every call is written to the audit trail.

**Save without numbers (inline warning at the source).** Hint H1 under both fields says what the number is for. When a save succeeds and the saved employee has `identifiersComplete === false`, the toast is `tone: "info"` with T2 instead of T1, and the row shows the `warning` badge and the "Add the numbers" button.

Copy (payroll.json, "usted" in Spanish):

| Key | en | es |
|---|---|---|
| `employees.edit` | Edit | Editar |
| `employees.addNumbers` | Add the numbers | Añadir los números |
| `employees.cancel` | Cancel | Cancelar |
| `employees.saveChanges` | Save changes | Guardar cambios |
| `employees.numbersHint` (H1) | Needed for the monthly employer return. You can save without it and add it later. | Hace falta para la declaración mensual del empleador. Puede guardar sin él y añadirlo después. |
| `employees.keepStored` (H2, existing key) | Leave empty to keep the number on file | Déjelo vacío para conservar el número guardado |
| `employees.onFile` | On file: {value} | Guardado: {value} |
| `employees.stillPaid` | Still paid by this business | Sigue cobrando de este negocio |
| `employees.stillPaidHint` (H3) | Untick when the person has left. They stay in past pay runs and are no longer offered for new ones. | Desmárquelo cuando la persona se haya ido. Sigue en las nóminas pasadas y deja de ofrecerse en las nuevas. |
| `employees.inactive` | No longer paid | Ya no cobra |
| `employees.reveal` | Show the full numbers | Mostrar los números completos |
| `employees.revealHint` (H4) | Each time you show them, it is written in the activity list. | Cada vez que los muestre, queda anotado en la lista de actividad. |
| `employees.revealForbidden` | Only the owner can see the full numbers. | Solo el propietario puede ver los números completos. |
| `employees.saved` (T1) | {name} saved. | {name}: guardado. |
| `employees.savedNoNumbers` (T2) | {name} saved. The tax and social security numbers are still missing. | {name}: guardado. Todavía faltan el número fiscal y el de seguridad social. |
| `employees.salaryLine` / `hourlyLine` | Salary {amount} a month / Hourly {amount} an hour | Sueldo de {amount} al mes / {amount} por hora |
| `employees.emptyTitle` | No employees yet | Todavía no hay empleados |
| `employees.empty` | Add each person you pay. You need at least one to work out a pay run. | Añada a cada persona a la que paga. Necesita al menos una para calcular una nómina. |
| `employees.validation.name` / `amount` / `ratePair` / `rate` / `share` | the five sentences above | Escriba el nombre completo de la persona. / Escriba el importe en libras, por ejemplo 2400 o 14.50. / Escriba juntos el tipo y la fecha de la notificación, o deje los dos vacíos. / Escriba un tipo de 0 a 100, por ejemplo 22. / Escriba una participación de 0 a 100. |

The labels "Full name", "Tax identification number (TIN)", "Social security number", "Monthly salary", "Hourly rate", "Income tax rate (%) on the rate notice", "Rate notice date" and the button "Save employee" keep their exact text (an e2e spec finds them by name).

### 6.5 Pay runs

**New pay run form** (top of the card):
- Month (`type="month"`, required) and Pay date (`type="date"`, required). Month is also validated against `^\d{4}-(0[1-9]|1[0-2])$` with the error "Type the month as year and month, for example 2026-12." (a browser without a month picker shows a text box, D-pay-P2-10).
- A `<fieldset>` "Who is paid this month" with one `lh-choice` checkbox per active employee, labelled exactly "Include: {name}" (44 px high label, 20 px box). For an hourly employee, an Hours field (`inputMode="decimal"`) appears under the checkbox when it is ticked.
- Under the checkbox of an employee with numbers missing: 14 px warning text W1 with the "Add the numbers" button of 6.4 (it scrolls to that employee's edit form). The person can still be included: the pay run does not need the numbers, the return does.
- Submit "Calculate". With nobody ticked: fieldset error "Tick at least one person." and no request (D-pay-P1-3). A ticked hourly employee with empty or malformed hours (`^\d{1,4}(\.\d{1,2})?$`): `Field` error "Enter the hours worked, for example 160 or 37.5.".
- No active employees: the form is replaced by `EmptyState` "Add an employee first" with a button that opens the Add an employee disclosure and focuses Full name.

**Run list.** Newest first. The newest run is shown in full; each older run is a `<details class="lh-disclosure">` whose summary is one line: month (`formatMonth`), "Pay to staff {amount}", status `Badge` (D-pay-P2-4). Status tones: "Not yet in your books" `warning`, "In your books" `positive`, "Cancelled" `neutral`. Source ("Calculated" / "Imported") is text beside the badge.

A run in full:
- five figure tiles, each: label, `formatMoney`, `ExplainLink` in `.explain` (figure keys unchanged: `payroll.gross`, `payroll.tax`, `payroll.contributions`, `payroll.employer`, `payroll.net`);
- warnings list, same texts, each "{name}: {warning}" in a `Notice tone="warning"` (one notice, a list inside), only when there are any;
- `lh-actions`: "Add to my books" `Button variant="primary"` (draft only); "Cancel this run" `Button variant="danger"` (not void). Both through `useConfirm`, both `busy` while their request runs, all run buttons disabled meanwhile;
- "Payslips" group (calculated runs only, as today): one anchor per line, text exactly "Payslip (PDF): {name}", rendered as the R2 anchor with `target="_blank" rel="noopener"` and the `sr-only` text "opens in a new tab" (D-pay-P2-6);
- errors of post and cancel: `Notice tone="error"` directly above that run's buttons.

Confirm dialogs:

| Action | tone | Title | Body | Confirm / Cancel |
|---|---|---|---|---|
| Add to my books | `default` | Add the {month} pay run to your books? | Pay to staff: {amount}. The app records the pay, the tax and the social security. It does not pay anyone. | Add to my books / Not yet |
| Cancel this run (draft) | `danger` | Cancel the {month} pay run? | It was never in your books. It stays in the list as cancelled. | Cancel this run / Keep it |
| Cancel this run (posted) | `danger` | Cancel the {month} pay run? | The app reverses it in your books. If you already paid your staff, the payments stay in your bank records. | Cancel this run / Keep it |

Success toasts: "The {month} pay run was added to your books." / "The {month} pay run is cancelled." / after Calculate: "Pay run worked out. Check it, then add it to your books.".

Copy (payroll.json):

| Key | en | es |
|---|---|---|
| `runs.contributions` | Social security taken from staff pay | Seguridad social descontada al personal |
| `runs.employer` | Social security you pay as employer | Seguridad social que paga usted como empleador |
| `import.done` (now a toast) | The summary was added to your books. | El resumen se añadió a sus libros. |
| `runs.who` | Who is paid this month | A quién se paga este mes |
| `runs.numbersWarning` (W1) | Numbers missing. You can pay this person, but the monthly return for this month will be blocked until you add them. | Faltan números. Puede pagar a esta persona, pero la declaración mensual de este mes quedará bloqueada hasta que los añada. |
| `runs.validation.none` / `hours` / `month` | the three sentences above | Marque al menos a una persona. / Escriba las horas trabajadas, por ejemplo 160 o 37.5. / Escriba el mes como año y mes, por ejemplo 2026-12. |
| `runs.noEmployeesTitle` / `noEmployees` / `noEmployeesAction` | Add an employee first / A pay run needs at least one person. / Add an employee | Añada primero un empleado / Una nómina necesita al menos una persona. / Añadir un empleado |
| `runs.payslips` | Payslips | Recibos de sueldo |
| `runs.payToStaffLine` | Pay to staff {amount} | Pago al personal: {amount} |
| `runs.confirm.*`, `runs.done.*` | the table and toasts above | ¿Añadir la nómina de {month} a sus libros? / Pago al personal: {amount}. La app anota el pago, el impuesto y la seguridad social. No paga a nadie. / Añadir a mis libros / Todavía no / ¿Cancelar la nómina de {month}? / Nunca estuvo en sus libros. Se queda en la lista como cancelada. / La app la revierte en sus libros. Si ya pagó a su personal, los pagos siguen en sus registros del banco. / Cancelar esta nómina / Conservarla / La nómina de {month} se añadió a sus libros. / La nómina de {month} está cancelada. / Nómina calculada. Revísela y después añádala a sus libros. |
| `common.working` | Working… | Trabajando… |
| `common.opensNewTab` | opens in a new tab | se abre en una pestaña nueva |

"Calculate", "Add to my books", "Cancel this run", "Not yet in your books", "In your books", "Pay to staff", "Pay before deductions", "Income tax" keep their text.

### 6.6 Errors on Payroll (D-pay-P1-2)

`fail()` is replaced by a pure `payrollErrorText(code, detail, copy)` in `employee-form.ts`, and each caller renders the result in its own section:

| Code | en | es |
|---|---|---|
| `PERIOD_LOCKED` | existing `lockedError` | existing |
| `IDENTIFIERS_MISSING` | handled by 6.7, not as a sentence | |
| `IMPORT_INVALID` with `row` | Line {row} of the summary could not be read, or its employee does not match exactly one of your employees. | La línea {row} del resumen no se pudo leer, o su empleado no coincide exactamente con uno de sus empleados. |
| `IMPORT_INVALID` without `row` | The summary could not be read. Check the columns and that each employee appears once. | No se pudo leer el resumen. Revise las columnas y que cada empleado aparezca una sola vez. |
| `RULE_MISSING` | The rates for that date are not in the app yet. Choose another pay date. | Los tipos de esa fecha todavía no están en la app. Elija otra fecha de pago. |
| network failure (fetch throws) | We could not reach the server. Check your connection and try again. | No pudimos conectar con el servidor. Revise su conexión e inténtelo de nuevo. |
| anything else | existing `saveError` | existing |

All `fetch` calls in the page are wrapped so a thrown network error becomes the network sentence (today it is an unhandled rejection).

### 6.7 Monthly employer return and the warning before it (the P0, second half)

Card content: h2, description, Month field, the warning, "Show the rows" button, result.

**Warning, computed in the page with no new request.** For the chosen month: `blocked = employees.filter((e) => !e.identifiersComplete && runs.some((r) => r.status === "posted" && r.period === returnMonth && r.lines.some((l) => l.employeeId === e.id)))`. This is the same rule the server applies.

- `blocked.length > 0`: `Notice tone="warning"`, title N1, a list with one row per person: name, which number is missing (N2, N3 or N4, from `employee.tin === null` and `employee.socialSecurityNumber === null`), and the "Add the numbers" button of 6.4. "Show the rows" is `disabled` and has `aria-describedby` pointing at the notice.
- When the last missing number is saved the list reloads, the notice goes and the button is enabled, without leaving the page.
- Safety net: if the server still answers `IDENTIFIERS_MISSING`, read `error.employeeIds` from the body and show the same notice for those ids (name from `employees`, or N5 when an id is not in the list).

**Result.** Each row is an `lh-inset` with a `<dl>`; `<dt>` is the server field name verbatim, `<dd>` the value; empty values are still skipped. Rows are keyed by their index, not by `Name`. Above the rows, one line R1; in Spanish also R2. The masked-numbers note is shown **only when `!access.canReadIdentifiers`**.

A month with no posted run: `EmptyState` with the existing text.

Copy:

| Key | en | es |
|---|---|---|
| `return.blockedTitle` (N1) | Add these numbers before you prepare the {month} return | Añada estos números antes de preparar la declaración de {month} |
| `return.missingBoth` (N2) | {name}: tax identification number and social security number missing | {name}: faltan el número fiscal y el de seguridad social |
| `return.missingTin` (N3) | {name}: tax identification number missing | {name}: falta el número de identificación fiscal |
| `return.missingSsn` (N4) | {name}: social security number missing | {name}: falta el número de seguridad social |
| `return.unknownEmployee` (N5) | An employee who is no longer in your list | Un empleado que ya no está en su lista |
| `return.fieldNames` (R1) | The names on the left are the ones the online return uses, in the same order. | Los nombres de la izquierda son los que usa la declaración en línea, en el mismo orden. |
| `return.fieldNamesEs` (R2; empty string in en) | | La declaración en línea está en inglés, por eso los nombres se muestran en inglés. |
| `import.description` | Paste the monthly summary from your other payroll, one line per employee, in pounds. The first line must name the columns exactly: employee, gross, itis, primary, secondary, net. That is: the employee's name, pay before deductions, income tax, social security taken from staff pay, social security you pay as employer, and pay to staff. The app adds it to your books as it is and works nothing out. | Pegue el resumen mensual de su otra nómina, una línea por empleado, en libras. La primera línea debe nombrar las columnas exactamente: employee, gross, itis, primary, secondary, net. Es decir: nombre del empleado, pago antes de descuentos, impuesto sobre la renta, seguridad social descontada al personal, seguridad social que paga usted como empleador y pago al personal. La app lo añade a sus libros tal cual y no calcula nada. |
| `import.month` / `import.payDate` | Month / Pay date | Mes / Fecha de pago |
| `forbidden` | You do not have access to staff pay. Ask the business owner. | No tiene acceso a las nóminas. Pídalo al propietario del negocio. |
| `loading` | Loading staff pay… | Cargando las nóminas… |
| `retry` | Try again | Intentar de nuevo |
| `sections.runs` / `employees` / `return` | Pay runs / Employees / Monthly return | Nóminas del mes / Empleados / Declaración mensual |

Removed keys: `brand`, `eyebrow`, `blockedError` (replaced by N1 to N5).

Payroll has no read-only mode to design: both `GET /payroll/employees` and every write need `manage_payroll`, so a viewer or accountant gets the forbidden notice, as today. `access.canManagePayroll === false` shows that notice at once, without waiting for the 403.

### 6.8 Primitives that replace what

`page-back` + eyebrow + `page-title` → `PageHeader`; `page-feedback` status line → per-section `Notice tone="error"` and toasts; `settings-items/settings-item` → plain list of `lh-inset` rows; `<label class="money-field">` wrappers → `Field` + `TextInput`/`Select`/`Textarea`; salary and hourly rate → `AmountInput`; bare checkboxes → `lh-choice`; status text → `Badge`; `primary-button`, `secondary-button`, `tertiary-button` → `Button`; `money-link` payslip anchors → the R2 anchor; `h3` + always-open forms → `lh-disclosure` (add employee, import); one-tap post and cancel → `useConfirm`; empty paragraphs → `EmptyState`; nothing while loading → `LoadingState`; error paragraph → `ErrorState`.

### 6.9 P2 polish done here

P2-1 (one money format), P2-2 (list reset), P2-3 (labels through `Field`), P2-4, P2-5 (row key; names kept on purpose), P2-6, P2-7, P2-8 (the "£" prefix of `AmountInput`, `maxLength`, the hints of 6.4), P2-9 (`noValidate` plus field errors), P2-10 (month pattern). Not done: copy buttons on the return rows (22 fields per person would mean 22 buttons), a downloadable CSV template.

## 7. GST (`/business/<id>/gst`)

### 7.1 Critique claims checked

| Claim | Result |
|---|---|
| D-gst-P0-1 `inputMode="decimal"` on a field that needs a minus | Confirmed in code, `page.tsx:330`, hint `gst.json` `amountHint`. That the iOS keypad has no minus key is source-inferred (R5) |
| D-gst-P1-1 `?from&to` ignored | Confirmed: `registration.ts:40` builds the link, `page.tsx:77` loads with no period |
| D-gst-P1-2 "add a Download handoff pack link" | **Partly wrong.** The handoff route needs `?yearId=`, which this page does not have (`filings/page.tsx:439`). The fix is a link to the Filings page, not a download |
| D-gst-P1-3 not registered still shows everything | Confirmed, `page.tsx:151,362-370` |
| D-gst-P1-4 blocker text repeated; no link for the bank blocker | Confirmed for `uncoded_lines` (`checks.ts:51` sends the same English sentence as the label). **The proposed fix is wrong**: "hide the detail when it equals the label" fails in Spanish, where the label is translated and the detail is not. The rule must be by key |
| D-gst-P1-5 nine identical links, 146 by 16 px | Confirmed. WCAG 2.4.4 is met through the table row; the size is the real defect |
| D-gst-P1-7 boxes 3 and 8 show "0 entries" | Confirmed: `return.ts:222-223` derives them, they never get lines |
| D-gst-P2-1 box table 405 px at 390 | Confirmed in the measurement |
| Missed by the critique | A 403 on **saving** a correction or marking one reported sets `forbidden`, which hides the whole page from a person who may read it (`page.tsx:103,130`) |

### 7.2 Functions and where each lives after

| F | Today | After |
|---|---|---|
| F1 | Back link "Back to invoices" to the supplier invoices page | Removed (2.2); it pointed at an unrelated page (D-gst-P2-7) |
| F2 | Eyebrow, h1, description; forbidden, not found, load error | `PageHeader`; forbidden and not found as `Notice tone="info"`; load error as `ErrorState` with retry |
| F3 | `GET /gst/returns` (with `from` and `to` when moving); loading; "Updated at" and Refresh at the bottom | Same request. `LoadingState` on first load. "Updated at" and Refresh move into the Period card (D-gst-P2-2); the content wrapper gets `aria-busy` while loading |
| F4 | Period card: Previous, range, Next (disabled when the period has not ended, both disabled while loading), due date, no-due-date text, not-registered text, the owe sentence with `ExplainLink` | Same, 7.3. Disabled Next gets the visible reason (D-gst-P2-8) |
| F5 | Eight boxes: number, what it holds, amount, entries, box 8 emphasised, one `ExplainLink` per box | `DataTable`, 7.3 |
| F6 | "Can you go ahead?": verdict, hint, blockers with detail and tray link, warnings merged and de-duplicated | Same content, moved up to second place, 7.4 |
| F7 | Compared with the previous period (hidden when there is none) | `DataTable` with box names |
| F8 | Annual accounting card with the two dates | Same |
| F9 | "Outside what the app can prepare" card with reason and the handoff sentence | Same, plus a `ButtonLink` to Filings |
| F10 | Corrections list with routing text and "Mark as reported" (`PATCH`, today's date) | Same; the button goes through `useConfirm` |
| F11 | Add a correction form, `clientKey`, one generic message, success notice, reset, reload | Same body and key; signed amount through `AmountInput signed`; per-field errors; toast |
| F12 | Nine `ExplainLink`s | Nine, same keys (`gst.settlement`, `gst.box.1` to `gst.box.8`) |
| F+1 | (implicit) Correction form and Mark as reported shown to everyone | Shown only when `access.canEdit`; a 403 on a write shows a `Notice` in that section and sets a local read-only flag, it no longer hides the page |

### 7.3 Layout

Order, all widths (D-gst-P1-6: the decision before the detail):

1. `PageHeader`.
2. **Period** card.
3. **Can you go ahead?** card.
4. **The eight boxes** card.
5. **Compared with the previous period** card (when there is one).
6. **Annual accounting** and **Outside what the app can prepare** cards (when they apply).
7. **Corrections to earlier returns** card.

**Period card.**
- Row 1: "Previous period" `Button`, the range (`formatDateRange`, weight 700), "Next period" `Button`. Under 640 px the range is on its own line above the two buttons, which share one row (two equal columns).
- When Next is disabled because the period has not ended: 14 px muted text under the buttons, "The next period has not ended yet." (not when it is disabled only by loading).
- Due date line (or the no-due-date line).
- The owe sentence, `--lh-text-xl` weight 700, with its `ExplainLink` on the next line.
- One line of readiness under it, linking to `#gst-review-title`: `Badge warning` "Not ready: {count} to fix" or `Badge positive` "Ready to review", followed by the quiet link "See why" / "See the checks".
- Last line: "Updated {time}." and a `Button variant="quiet"` "Refresh" (busy while loading).

**Not registered in this period** (`!data.registered`, D-gst-P1-3). The Period card shows `Notice tone="info"` with title "Not registered for GST in this period" and body "There is nothing to file for it." in place of the due date, the owe sentence and the readiness line. Cards 3 to 5, with the owe sentence and its explain link at the top, move inside one `<details class="lh-disclosure">` "Show what the books hold for this period" (closed). The Corrections card stays outside and visible: a correction is about an earlier, filed period.

**Eight boxes** `DataTable` (caption `boxes.caption`, hidden):

| key | header | cell | notes |
|---|---|---|---|
| box | Box | 1 to 8 | |
| what | What it holds | the box label | `primary` |
| amount | Amount | `formatMoney`, and under it the `ExplainLink` for `gst.box.<n>` in `.explain` | `align: "end"` |
| entries | Behind it | boxes 1, 2, 4, 5, 6, 7: "{count} entries"; box 3: "Box 1 less box 2"; box 8: "Box 6 less box 7" | (D-gst-P1-7) |

At 640 px and wider the columns are in that order; `primary` only decides the card title. The table has no `actions` column: each explain link is in the Amount cell, with its figure (2.4). Box 8 is emphasised inside its cell renderers (`<strong>` around the label and the amount); `DataTable` has no row class. Under 640 px each box is a card: the label as title, then Box, Amount (with its link under the figure) and Behind it. No cell is clipped (D-gst-P2-1).

**Comparison** `DataTable`: `what` (`primary`, "{n}. {short name}"), This period, Previous period, Change, all `align: "end"`. Short names are new keys (7.6). Change shows a leading "+" for an increase.

- **390 and 412.** One column, cards for both tables, form fields stacked.
- **1280.** Tables; in the correction form Period start and Period end side by side, the rest full width, max width 40rem.

### 7.4 "Can you go ahead?"

Verdict (h3-sized text) and hint as today. Blockers, by key (D-gst-P1-4):

| Key | Shown | Link |
|---|---|---|
| `uncoded_lines` | the translated label only; `detail` is never shown | `ButtonLink` "Open the import tray" → `/movements/import` |
| `tray_not_empty` | label, then `detail` on a new line (14 px muted) | same link |
| `bank_not_reconciled` | label, then `detail` | `ButtonLink` "Open Bank and cash" → `/bank` |
| `not_supported` | label, then `detail` | none (the Filings link is in card 6) |

Each blocker is a row: text left, link right; under 640 px the link is below, full width. Warnings list as today. `detail` and warnings are server English in both locales (R4).

### 7.5 Deep link and period in the URL (D-gst-P1-1)

- On load read `from` and `to` from `searchParams`. When both match `^\d{4}-\d{2}-\d{2}$`, the first request is `load({ from, to })`; otherwise `load()` (the current period), as today.
- Previous and Next run `const params = new URLSearchParams(searchParams.toString()); params.set("from", next.from); params.set("to", next.to); router.replace(withLocale(pathname, params, locale), { scroll: false });`, and the load runs from an effect keyed on `businessId`, `from`, `to`. A reload and a shared link keep the period. Back leaves the page in one step.
- Refresh, and the reloads after a save, use the period on screen (`data.period`), as today.
- Every link from this page to another page (import tray, Bank and cash, Filings) is built with `withLocale(path, "", locale)`, so `from` and `to` do not travel. The explain links already carry only the locale. The shell's own nav links copy the whole query (foundation section 8, row 12), so `from`, `to` and `tab` can still follow the owner through the nav; other pages may read parameters with the same names. That is request R6.

### 7.6 The correction form (D-gst-P0-1, D-gst-P2-3)

Fields, in order, on `Field`:

1. Period start, Period end (dates, `max={todayIso()}`), with one hint under the pair: "The period of the return that was wrong. It must already be over.".
2. What was wrong (max 500, existing hint).
3. Box that was wrong (select, Box 6 / Box 7). Moved above the amount so the question reads in order.
4. GST difference: `<AmountInput signed value={amount} onValueChange={setAmount} signLabels={{ positive: S1, negative: S2 }} />` inside a `Field` labelled "GST difference", hint "Type the difference without a sign, for example 250.00.". The segmented choice has the legend "Compared with what you filed"; no option is preselected in words, the positive option is the default.

`amount` state is still the text `parsePounds` accepts; the submit code path (`parsePounds(amount.trim())`, zero refused, `gstEffectPence` sent signed) does not change. The meaning of the sign is the server's: above zero means more GST was due than was filed, for either box.

Validation, per field (each a `Field` error; then `focusFirstInvalid`): start missing; end missing; end before start ("The end cannot be before the start."); end not before today ("That period is not over yet."); description empty; amount empty, not a number, or zero. The generic `missing` message is removed. A server refusal shows the existing `saveError` in a `Notice tone="error"` above the button.

Success: toast with the existing `savedCarried` or `savedWaiting` sentence; key renewed; form reset; reload.

"Mark as reported": `useConfirm({ tone: "default" })`, title "Record this correction as reported to Revenue Jersey today, {date}?", body "Do this after you have told Revenue Jersey. It cannot be undone here.", confirm "Mark as reported", cancel "Not yet". Error: `Notice tone="error"` inside that correction's row.

Copy (gst.json, "tú" in Spanish):

| Key | en | es |
|---|---|---|
| `corrections.form.signLegend` | Compared with what you filed | Comparado con lo que declaraste |
| `corrections.form.signMore` (S1) | I owed more GST | Debía más GST |
| `corrections.form.signLess` (S2) | I owed less GST | Debía menos GST |
| `corrections.form.amount` | GST difference | Diferencia de GST |
| `corrections.form.amountHint` | Type the difference without a sign, for example 250.00. | Escribe la diferencia sin signo, por ejemplo 250.00. |
| `corrections.form.invalidAmount` | Type the amount in pounds with at most two decimals, like 12.50. It cannot be zero. | Escribe el importe en libras con dos decimales como máximo, como 12.50. No puede ser cero. |
| `corrections.form.periodHint` | The period of the return that was wrong. It must already be over. | El periodo de la declaración que estaba mal. Tiene que haber terminado ya. |
| `corrections.form.validation.from` / `to` / `order` / `notOver` / `description` | Choose the start of the period. / Choose the end of the period. / The end cannot be before the start. / That period is not over yet. / Say in a few words what was wrong. | Elige el inicio del periodo. / Elige el fin del periodo. / El fin no puede ser anterior al inicio. / Ese periodo todavía no ha terminado. / Di en pocas palabras qué estaba mal. |
| `corrections.confirmReportedTitle` / `confirmReported` / `notYet` | the dialog texts above | ¿Registrar esta corrección como comunicada a Revenue Jersey hoy, {date}? / Hazlo después de haber avisado a Revenue Jersey. Aquí no se puede deshacer. / Todavía no |
| `corrections.hint` | A small correction goes into your current return. A bigger one is not added to any return: you report it to Revenue Jersey yourself, then mark it here. The app decides which, using Revenue Jersey's limit for small errors. | Una corrección pequeña entra en tu declaración actual. Una mayor no se añade a ninguna declaración: la comunicas tú a Revenue Jersey y después la marcas aquí. La app decide cuál es, con el límite de Revenue Jersey para errores pequeños. |
| `notRegisteredTitle` / `notRegisteredBody` / `showFigures` | Not registered for GST in this period / There is nothing to file for it. / Show what the books hold for this period | No registrado en el GST en este periodo / No hay nada que presentar. / Ver lo que recogen los libros en este periodo |
| `period.nextNotEnded` | The next period has not ended yet. | El periodo siguiente todavía no ha terminado. |
| `period.notReady.one` / `.other` | Not ready: {count} thing to fix / Not ready: {count} things to fix | No está lista: {count} cosa por arreglar / No está lista: {count} cosas por arreglar |
| `period.seeWhy` / `period.seeChecks` | See why / See the checks | Ver por qué / Ver las comprobaciones |
| `review.fixTray` | Open the import tray | Abrir la bandeja de importación |
| `review.fixBank` | Open Bank and cash | Abrir Banco y efectivo |
| `review.blockers.tray_not_empty` | Bank statement lines are waiting in the import tray and have not been sorted. | Hay líneas del extracto esperando en la bandeja de importación sin clasificar. |
| `boxes.columns.entries` | Behind it | Qué hay detrás |
| `boxes.derived3` / `derived8` | Box 1 less box 2 / Box 6 less box 7 | Casilla 1 menos casilla 2 / Casilla 6 menos casilla 7 |
| `boxes.intro` | The figures from your books for each box of the Revenue Jersey form, in pounds. | Las cifras de tus libros para cada casilla del formulario de Revenue Jersey, en libras. |
| `boxes.short.1` to `.8` | Sales / Zero-rated sales / Taxable sales / Jersey purchases / Imports / GST on sales / GST to reclaim / GST to pay or get back | Ventas / Ventas a tipo cero / Ventas gravadas / Compras en Jersey / Importaciones / GST de ventas / GST a recuperar / GST a pagar o recuperar |
| `scheme.handoff` | Your accountant needs the handoff pack, which holds the figures of your books. You download it on the Filings page. | Tu contable necesita el paquete de traspaso, que recoge las cifras de tus libros. Se descarga en la página de Declaraciones. |
| `scheme.handoffLink` | Go to Filings | Ir a Declaraciones |
| `readOnly` | You can look at the GST figures, but you cannot add corrections. Ask the business owner for edit access. | Puedes ver las cifras de GST, pero no añadir correcciones. Pide al propietario del negocio permiso para editar. |
| `retry`, `common.working` | Try again / Working… | Intentar de nuevo / Trabajando… |

The page names in the link texts match `filings.nav.filings` and `bank.nav.bank`. Removed keys: `eyebrow`, `back`, `corrections.form.missing`. `boxes.entries.one/other`, the eight labels, the four blocker keys and the three settlement keys stay (a unit test requires them).

### 7.7 Primitives that replace what

`page-back` + eyebrow + `page-title` → `PageHeader`; `.gst-table` (twice) → `DataTable`; `tertiary-button` period and refresh buttons → `Button`; `.gst-status` verdict → text plus `Badge` in the Period card; `money-link` → `ButtonLink`; the signed text input → `AmountInput signed` (with its `SegmentedChoice`); other inputs → `Field` + `TextInput`/`Select`; `page-error` and `page-feedback` → `Notice` and toast; "Mark as reported" one tap → `useConfirm`; not-registered paragraph → `Notice tone="info"` + `lh-disclosure`; `gst.css` → `gst.module.css` with only `.explain` and layout rules on tokens.

### 7.8 P2 polish done here

P2-1, P2-2, P2-3, P2-4, P2-5, P2-6 (tray named, the limit explained in words; the figure of the limit is not on the client and is not invented), P2-7, P2-8.

## 8. Step list for the builder

Run the unit tests of a page after each step; commands as in foundation 11.3.

0. Branch from the merged foundation. Copy `.playwright-alt.config.ts` and `.playwright-alt-server.ts` as foundation step 0 says. Read `src/ui/primitives/index.ts`, `tests/e2e/helpers/ui-gates.ts`, `design-seed.ts` and `session.ts` for the real export names.
1. `viewer-access.ts` and its unit test (`accessForRole` for the five business roles).
2. Sales: wrapper and `SalesClient`, then the four sections, then `sales.json`. Check: `tests/unit/sales/sales-messages.test.ts`.
3. Invoice detail.
4. GST: wrapper, `GstClient`, `gst.module.css`, `gst.json`; update `gst-messages.test.ts` (9.1).
5. Payroll: `employee-form.ts` and its test first, then `EmployeeForm`, `EmployeesSection`, `PayRunsSection`, `EmployerReturnSection`, `ImportSummarySection`, `PayrollClient`, `payroll.json`.
6. e2e specs (9.2 to 9.5), one folder at a time.
7. `grep` gates of 9.6, then `node /root/.claude/skills/impeccable/scripts/detect.mjs --json` on the four page folders once, and fix what it reports in D's files.

## 9. Acceptance

### 9.1 Unit

- `tests/unit/sales/viewer-access.test.ts` (imports `access-rules.ts` only): `accessForRole("owner_admin")` is all true; `general_admin` and `administrator`: `canEdit` and `canManagePayroll` true, `canReadIdentifiers` false; `accountant` and `viewer`: all false.
- `tests/unit/payroll/employee-form.test.ts`:
  - add, numbers typed: body has `clientKey`, `tin`, `socialSecurityNumber`, and exactly one of `monthlySalary` / `hourlyRate`;
  - add, numbers empty: `"tin" in body` and `"socialSecurityNumber" in body` are both false;
  - edit, numbers empty: both keys absent, no `clientKey`, and `employmentType`, `weeklyHours`, `usesLicensedPermission`, `startDate`, `endDate` equal the existing view's values;
  - edit, only the social security number typed: that key present, `tin` absent;
  - no body ever has `tin: ""`, `tin: null`, `registrationCard` or `housingStatus`;
  - every body built from a valid form passes `employeeInputSchema.safeParse` (import it from `src/modules/payroll/service`);
  - the rate and notice pair rule, and the five validation messages;
  - `payrollErrorText` for each row of 6.6.
- `tests/unit/payroll/payroll-messages.test.ts`: same keys and same placeholders in en and es; no banned word (rule 6 of section 1); `nav.payroll` is "Staff pay" / "Nóminas".
- `tests/unit/gst/gst-messages.test.ts`: change `page` to the concatenated source of every `.tsx` file in `P/gst`; the "more than 40 `copy.` uses" and "every key the page reads" checks stay. Keep the name `copy` for the message object in `GstClient.tsx` so the regular expression still finds the keys.
- `tests/unit/sales/sales-messages.test.ts`: unchanged assertions pass (`poundsText(-100000000)` is `"-£1,000,000.00"`).
- `tests/unit/experience/owner-words.test.ts` passes unchanged.
- `tests/unit/i18n/message-parity.test.ts` passes.

### 9.2 Browser gates, every page, at 390 by 844 and 1280 by 800 (and 412 by 915 for overflow)

In `sales-ui.spec.ts`, `gst-ui.spec.ts`, `payroll-ui.spec.ts`, seeded with `design-seed.ts` (the "Harbour Bakes" business: GST registered, employer, three sales invoices with one overdue, takings, one employee, a posted and a draft pay run). For each of `/sales`, `/sales?tab=takings`, `/sales?tab=payouts`, `/sales?tab=writtenOff`, `/sales/invoices/<id>`, `/gst`, `/payroll`, and for the second (empty) business `/sales`, `/gst`, `/payroll`, call `runUiGates(page, width)`:

- `document.documentElement.scrollWidth <= width` (the configured width);
- every visible interactive element at least 44 by 44 px at 390 and 412 (foundation exemptions);
- every text input, select and textarea at least 16 px; no text under 12 px;
- one `main`, one `h1`; `document.title` starts with the page's `h1`;
- no console errors, page errors or failed requests (`browserWithDiagnostics`);
- no visible text matching the raw-text pattern of foundation 11.2, and on Payroll no `/\d{4}-\d{2}(?!-)/` month string in the run list.

Also with each disclosure opened once (New invoice; the four invoice actions; Add an employee; an employee in edit mode; Import a summary), repeat the overflow, target and input checks.

Spanish: `/sales?locale=es`, `/gst?locale=es`, `/payroll?locale=es` at 390: no overflow, `html lang="es"`, `h1` is "Ventas", "Declaración de GST", "Nóminas".

### 9.3 Function preservation: Sales and invoice detail

Tests that provoke a failed response on purpose (a routed 500 or 409, a 403) take the `diagnostics` fixture of `tests/e2e/fixtures.ts` and call `diagnostics.allowConsoleError(/Failed to load resource/, n)` first, with `n` the number of failing responses the test causes; the fixture otherwise fails the test on any console error. The gate runs of 9.2 allow none.


- The four tabs exist by role and name; ArrowRight from Invoices selects Takings; `?tab=payouts` opens Payouts selected; choosing Written off puts `tab=writtenOff` in the URL and keeps `locale`; after opening an invoice from Written off, `page.goBack()` shows Written off selected.
- At 390 the seeded invoice INV-0003 shows number, customer, date, due, total, still owed and a status, all inside the viewport, with "View" and "PDF" links; the PDF link has `target="_blank"` and its `href` ends in `/pdf`. One seeded invoice shows "Overdue".
- The "Still owed to you" line shows the sum of `outstandingPence` of the seeded invoices, formatted with `formatMoney` (the capture showed £1,366.50; compute it from the API response in the test).
- Create invoice: the request body has a `clientKey` matching the client key pattern, `customerName`, `issueDate`, `lines[0].netPence`; a second invoice created afterwards sends a **different** key; a request that fails and is retried sends the **same** key (route the first `POST` to a 500 with `page.route`, then let the retry through). The toast names the new number; the row appears.
- Record takings: body has `clientKey` and `rows`; key renewed after success. Cancel takings: a dialog opens, Escape sends nothing, confirming sends `POST …/void`.
- Record a payout: body has exactly the keys `date`, `provider`, `grossPence`, `feesPence`, `refundsPence` (and `reference` when typed); "You should receive" updates live.
- Import a payout report with a two-line CSV shows "Payouts recorded: 1." inline.
- With the invoices `GET` routed to a 500: an alert with "Try again" is shown; the Takings tab still shows the Record takings form; clicking "Try again" after removing the route shows the list.
- A viewer member (if the seed has none, invite one the way `tests/e2e/experience/members.spec.ts` does) sees the read-only notice on first paint and no "Create invoice" button, and no request other than `GET` leaves the page.
- Invoice detail, unpaid invoice: three disclosures, all closed; opening "The customer will not pay" closes the others; "Write off £…" opens a dialog whose title has the amount and the number; cancel sends nothing. Issue a credit note with an empty amount sends `{ date }` only; the toast names `CN-0001`; the totals then show "Taken off by credit notes".
- The existing `tests/e2e/sales/sales.spec.ts` passes with only `signIn` imported from the shared helper.

### 9.4 Function preservation: GST

- Nine explain links: `page.locator('a[href*="/explain/gst."]')` has count 9, with hrefs for `gst.settlement` and `gst.box.1` to `gst.box.8`; each is at least 44 px high at 390.
- "Can you go ahead?" comes before "The eight boxes" in document order; the Period card shows "Not ready: {n} things to fix" where n is the number of blockers in the API response (3 in the capture).
- Box 3 shows "Box 1 less box 2" and box 8 "Box 6 less box 7"; no cell shows "0 entries" for them.
- The text "Some money in this period has no category yet." appears exactly once.
- Deep link: `/gst?from=<previous quarter start>&to=<previous quarter end>` shows that range on first paint and the request URL carries the same `from` and `to`. "Previous period" changes the URL's `from` and `to`; a reload keeps the period.
- Correction, less GST: fill the dates of a past quarter and a description, type `250` in the amount, choose "I owed less GST", submit. The request body has `gstEffectPence === -25000`, `box === 6`, a `clientKey`, `date` equal to today's local date. A second correction sends a different `clientKey`. With "I owed more GST" and `12.50` the body has `1250`.
- The amount input has `inputmode="decimal"`, a computed font size of 16 px, and never contains a minus after pasting `-12.50` (the negative option becomes selected).
- A correction with an end date of today shows "That period is not over yet." on the end field and sends nothing.
- A waiting correction: "Mark as reported" opens a dialog; confirming sends `PATCH` with `reportedOn` equal to today.
- The empty business (not registered): the notice "Not registered for GST in this period" is visible, the eight boxes are not visible until "Show what the books hold for this period" is opened, the corrections card is visible.
- A viewer sees the figures and no "Add correction" button.

### 9.5 Function preservation: Payroll (includes the P0)

- **P0 path, one test, at 390 and at 1280.** Add "Sam Sample" with name and salary only; the request body has a `clientKey` and no `tin` key. The row shows "Numbers missing". Tick "Include: Sam Sample", Calculate, Add to my books (confirm). In the Monthly employer return card, for that month, the warning names Sam Sample and "Show the rows" is disabled. Tap "Add the numbers": the edit form opens with focus in the TIN field. Type both numbers, Save changes. The request is `PATCH …/payroll/employees/<id>`; its body has `fullName`, `payBasis`, `monthlySalary`, `tin`, `socialSecurityNumber`, `isActive: true` and no `clientKey`. The row shows "Numbers on file", the warning is gone, "Show the rows" is enabled and shows a row with "Name" and "Sam Sample". The two numbers typed are not in the page text outside the return rows.
- Edit that changes only the name: the body has no `tin` and no `socialSecurityNumber` key, and afterwards the row still shows "Numbers on file".
- Owner: in the edit form "Show the full numbers" sends exactly one `POST …/identifiers` and shows the number; opening the form alone sends none (assert on the request log). An administrator member does not see the button.
- Server safety net: with the page's `employees` response patched to say `identifiersComplete: true` (`page.route`), "Show the rows" is enabled, the server answers 409, and the warning then names the employee from `employeeIds`.
- Pay runs: each run shows five figures and `a[href*="/explain/payroll."]` has count 5 per expanded run (`gross`, `tax`, `contributions`, `employer`, `net`). "Add to my books" opens a dialog naming the month and "Pay to staff"; Escape sends nothing. The Calculate request has `payRunId`; a second calculation sends a different one.
- Calculate with nobody ticked shows "Tick at least one person." and sends nothing. The empty business shows "Add an employee first" in place of the form.
- A failing save (route the `POST` to a 409 `PERIOD_LOCKED`) shows an element with `role="alert"` inside the Add an employee form, containing the locked sentence; nothing with that text is in the page header.
- Import: the form has its own Month and Pay date; the request body has exactly `period`, `runDate`, `csv`.
- Payslip link: name "Payslip (PDF): Alex Example", `target="_blank"`.
- The masked-numbers note is not shown to the owner.
- No button whose name starts with "Pay" or "Pagar" (existing assertion; the in-page section links are links, and no new button label may start with either word).
- No success toast may contain the words "In your books" or "Not yet in your books" in any letter case: the spec finds the status badge with `getByText`, which would then match two elements.
- Changes to the existing `tests/e2e/payroll/payroll.spec.ts`, and only these: `signIn` from the shared helper; `getByText("No employees yet.")` → `getByText("No employees yet")`; "£3000.00" → "£3,000.00"; "£2160.00" → "£2,160.00"; after clicking "Add to my books", confirm the dialog (`getByRole("dialog").getByRole("button", { name: "Add to my books" })`).

### 9.6 Static gates (run from the repository root)

```
grep -rn "window.confirm\|<style\|<main\|page-eyebrow\|toISOString" "src/app/(app)/business/[businessId]/sales" "src/app/(app)/business/[businessId]/gst" "src/app/(app)/business/[businessId]/payroll"     # no output
grep -rnE --include="*.css" "#[0-9a-fA-F]{3,6}\b" "src/app/(app)/business/[businessId]/sales" "src/app/(app)/business/[businessId]/gst" "src/app/(app)/business/[businessId]/payroll"                                  # no output
grep -rn "clientKey" "src/app/(app)/business/[businessId]/sales/InvoicesSection.tsx" "src/app/(app)/business/[businessId]/sales/TakingsSection.tsx" "src/app/(app)/business/[businessId]/gst" "src/app/(app)/business/[businessId]/payroll"   # each still sends one
grep -rc "ExplainLink" "src/app/(app)/business/[businessId]/gst/GstClient.tsx"    # the import plus two uses (settlement, boxes)
git diff --stat <foundation>..HEAD -- src/modules src/app/api src/ui            # empty
```

### 9.7 Not testable on this machine

WebKit does not launch here. For the operator, on a real iPhone and a real Android phone: the GST correction can be entered as "less GST" with only the keypad and the two options; no zoom on focus in the employee form; the month and date pickers on the pay run form; the in-place edit form scrolling into view above the bottom bar with the keyboard open.

## 10. P0 and P1 at a glance

| Finding | Verdict | Where fixed |
|---|---|---|
| D-gst-P0-1 | confirmed (device part source-inferred) | 7.6 |
| D-pay-P0-1 | confirmed; two details corrected | 6.4, 6.5, 6.7 |
| D-sales-P1-1, P1-6 | confirmed | 4.3 (`DataTable`) |
| D-sales-P1-2 | confirmed | 4.3 (`lh-row-actions`); shell targets are the foundation's |
| D-sales-P1-3 | confirmed | 4.4 |
| D-sales-P1-4 | confirmed | 4.2 F4, 4.3 |
| D-sales-P1-5, D-inv-P1-2 | confirmed; proposed fix replaced | 2.1 |
| D-inv-P1-1 | confirmed | 5.3 |
| D-gst-P1-1 | confirmed | 7.5 |
| D-gst-P1-2 | partly wrong (no direct download possible) | 7.2 F9, 7.6 copy |
| D-gst-P1-3 | confirmed | 7.3 |
| D-gst-P1-4 | confirmed; proposed fix replaced by a rule per key | 7.4 |
| D-gst-P1-5 | confirmed | 2.4; context text is R1 |
| D-gst-P1-6 | confirmed | 7.3 |
| D-gst-P1-7 | confirmed | 7.3 |
| D-pay-P1-1 | confirmed | 6.3 |
| D-pay-P1-2 | confirmed | 6.6 |
| D-pay-P1-3 | confirmed | 6.5 |
| D-pay-P1-4 | confirmed | 6.5 |
| D-pay-P1-5 | busy state confirmed; "imports twice" wrong | 2.5, section 3 |
| D-pay-P1-6 | confirmed | 6.2 F2, F3 |
| D-pay-P1-7 | confirmed | 6.5, 6.7 copy |
| D-pay-P1-8 | confirmed | `lh-choice` in 6.4, 6.5 |
| D-shell-P1-1 to P1-6 | foundation | not in this plan |
