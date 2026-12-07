# Plan F: settings, members, join requests and projects

LedgerHarbour UI redesign, 2026-12-07. Nine pages: the seven settings sub-pages (members, accounts, workbook, categories, chart, currencies, danger zone), join requests (`/members`) and projects. Built after plan 00 (`00-shell-foundation.md`) is merged, in parallel with groups A to E.

Everything here is a decision. Where a builder would otherwise have to choose, the choice is written down. Open points that need the operator are in section 18 and do not block the build.

## 0. How to read this plan

- `B` means `src/app/(app)/business/[businessId]`. Line numbers are those of commit `fbeb1ec`; the foundation build moves some of them.
- Plan 00 is binding. This plan uses its primitives, tokens, settings sub-nav and file ownership and never edits a foundation file.
- Mode: app UI (Operate). The incumbent look is kept. No new colours, fonts or component styles.
- Skill notes. `impeccable`: `context.mjs` reported no `PRODUCT.md` and asked for an interview before shaping; there is no user in this run, so none was done, no `PRODUCT.md` was written, and the existing code plus plan 00 were used as the design authority. Its Operate rule "do not reach for a modal first" is why edits stay inline here (section 4.4). `critica-de-diseno`: there is no external visual reference, so only its rule "numbers come from code, not from screenshots" was applied; screenshots were used for structure only.
- Not run: no browser, no tests. Every statement about behaviour comes from reading the source.

## 1. The four decisions that shape the rest

1. **Danger zone: only a platform administrator may pause or reactivate a business. The owner page stops pretending otherwise.** The form and both buttons are removed and replaced by an explanation. No service change. Reasoning in section 2.
2. **People are shown by email, not by id.** The member list and the join-request list carry only user ids today, so two API routes gain one field each (section 14). Without it a "Remove access" confirmation could not say whose access.
3. **Each page learns the caller's role and the business name on the server**, through one small F-owned helper (section 4.1). That is what makes "read-only" visible on load and lets the ownership dialog show the name to type.
4. **F's new texts live in F-owned sections only.** The three pages that read group A's `onboarding` section today (settings members, join requests, danger zone) and the projects page (inline copy) move to `experience.json` → `members`. Details in section 4.7.

## 2. The danger-zone decision

**Reading chosen: platform administrators only.** Evidence, all from the code:

| For "platform administrators only" | Where |
|---|---|
| The service throws `PLATFORM_ADMIN_REQUIRED` for every caller, before it looks at anything | `src/modules/tenancy/business-lifecycle-service.ts:62-75` |
| A test named "blocks legacy lifecycle writes and preserves the active business" asserts that an owner with the right name is refused | `tests/integration/tenancy/lifecycle.test.ts:178-191` |
| The tenant-isolation test states the rule in words: "Only a platform administrator may deactivate or reactivate a business: every other caller, owners included, gets the same 403" | `tests/security/self-service-tenant-isolation.test.ts:207` |
| The security test expects `PLATFORM_ADMIN_REQUIRED` for managers and bookkeepers | `tests/security/permission-escalation.spec.ts:61-64` |
| The working path exists elsewhere: `suspendBusiness` and `reactivateBusiness` with a reason and an audit event, behind `/api/platform/businesses/<id>/suspend` and `/reactivate` | `src/modules/platform/platform-service.ts:468-485`; used by `tests/e2e/tenancy/membership-administration.spec.ts:240-269` |
| The commit that introduced the block is "feat: gate businesses behind platform approval" | `git log -- src/modules/tenancy/business-lifecycle-service.ts` |

| Against (leftovers, not edited by this plan) | Where |
|---|---|
| The capability matrix still gives `owner_admin` `deactivate_business` and `reactivate_business` | `src/modules/permissions/authorize.ts:37-52` |
| An unused message says "Only the Owner Admin can change business lifecycle." | `business-lifecycle-service.ts:25` |

Three test suites and a working platform path outweigh two unused leftovers. Making owners able to do it would mean deleting those tests and choosing how an owner-paused business differs from a platform-suspended one, which is a product change, not a redesign.

**What the page does instead** (section 9): says who can do it, shows whether the business is active or paused, and points to the two things an owner can do alone (remove people's access, download the records). There is no "request" button, because the repository has no channel from an owner to the platform team: no support address, no request endpoint (checked with `grep -rniE "support@|mailto:|contact us" src`, no result). The contact route is operator decision O1 (section 18), with the exact slot where it goes.

The lifecycle route, service and their tests stay exactly as they are; they are the security boundary.

## 3. Critique claims checked against the code

Only claims that are wrong, partly wrong or need a note are listed in full. Every other P0 and P1 of `critique/F-settings-members.md` was checked and is **confirmed**; each is named with its fix in the page sections.

| Claim | Result | Evidence |
|---|---|---|
| F-danger-P0-1: both buttons can never succeed | Confirmed | section 2 |
| F-members-P1-2: the role label "Administrator" is fixed and "may be wrong" | **Wrong.** A join request can only ask for that role. The missing identity is real. | `join-requests/route.ts:14` (`z.literal("administrator")`), `business-service.ts:143` |
| F-members-P1-3: Reject is "permanent for the requester" | **Wrong.** A rejected person can apply again. A confirmation is still added (section 12), with honest text. | `tests/e2e/tenancy/onboarding.spec.ts:130-134` ("Reapply for Administrator access") |
| F-smembers-P1-1 fix: "show display name and email" | **Partly wrong.** Neither is in the data the page gets: the list returns ids only, and the repository exposes only an email (`findUserById` returns `{ email }`). Needs the route change of section 14; names are not available. | `membership-service.ts:47,322`, `business-service.ts:320` |
| F-smembers-P1-2: "Remove General Admin" treated as a role change | **Incomplete.** It deletes the membership (the person loses all access); there is no demotion. The button label is misleading today. | `membership-service.ts:275` (`deleteMembership`) |
| F-smembers-P2-3: the archive is "only shown to people who can invite" (as a problem) | **Not a problem.** The archive download is owner-only on the server too. Only the nesting inside "Invite someone" is fixed. | `src/modules/experience/archive.ts:38` (`manage_general_admin`) |
| F-categories-P2-4: "there is no reactivate function in the source" | **Partly wrong.** The page has none, the API has: `PATCH` accepts `isActive: true`. Currencies really cannot be switched back on. | `categories/route.ts:13`, `category-service.ts:131`; `currencies/route.ts:13` (`z.literal(false)`) |
| F-currencies-P2-1: "hide Deactivate for the base currency if that rule exists server-side (unverified)" | **Verified: no such rule exists.** Nothing protects GBP. The confirmation names the currency; nothing is hidden. | `src/modules/accounting/currency-service.ts` |
| F-danger-P1-1: the error promises reauthentication | Confirmed, and wider: the lifecycle route never checks any reauthentication. Moot after section 2. | `lifecycle/route.ts:14-17` |
| F-smembers-P1-4: `reauthenticatedAt` is made in the browser | Confirmed. The server only checks that this client-supplied time is under five minutes old. Not fixed here (operator decision O2); the new copy no longer mentions reauthentication. | `settings/members/page.tsx:63`, `membership-service.ts:184-193` |
| F-accounts-P1-1: no minus key on the iOS decimal keypad | Source-inferred, as the critique says. Fixed regardless with `AmountInput signed`. | `settings/accounts/page.tsx:241` |
| F-workbook-P1-2: WebKit may ignore `click()` after `confirm()` | Source-inferred. Fixed by choosing the file first and confirming after (section 7). | `settings/workbook/page.tsx:95-98` |
| F-shell-P1-4: `MAX_MOBILE_NAV_ITEMS` "registry/index.ts:29" | Confirmed (plan 00 cites `shell-nav.ts`, where it is used). Foundation scope. | |
| All `F-shell-*` findings | Fixed by plan 00; not planned again here. | |
| README: "Destructive one-tap actions have no confirmation (remove member ...)" | Confirmed for this group: remove access (three variants), reject, and stopping an account or a workbook heading have none. | `settings/members/page.tsx:78-81`, `members/page.tsx:60`, `settings/accounts/page.tsx:253`, `settings/workbook/page.tsx:184` |

Found while checking, not in the critique:
- The settings-members page asks a bookkeeper's browser for the member list and shows a red error; the server refuses everyone but the owner and managers (`membership-service.ts:319`). Fixed with the role known on load.
- `B/upload/page.tsx:131` (not an F page) links its back link to `/members`. Reported to the owning group (section 17).

## 4. Shared building blocks of group F

### 4.1 Role and business name on load: `page-access.ts`

New file `B/settings/_lib/page-access.ts` (server only; the `_lib` folder is private to the router).

```ts
export interface PageAccess {
  businessName: string;
  businessOpen: boolean;   // business.status === "active" && business.isActive
  role: "owner_admin" | "general_admin" | "administrator" | "accountant" | "viewer";
  canEdit: boolean;        // can(role, "edit_finance")
  canManagePeople: boolean; // role is owner_admin or general_admin
  isOwner: boolean;
}
export async function loadPageAccess(businessId: string): Promise<PageAccess | null>;
```

- It uses what `src/modules/permissions/read-only-guard.ts` already uses: `getCurrentIdentity`, `getPersistenceContext().tenancyRepository`, `resolveOnboardingActor`, `createTenantContext(tenancy).getMembership`, `tenancy.findBusiness`, `can`.
- It returns `null` when there is no identity, no business, no membership, or the membership is not active, and on any thrown error. `null` means "unknown": the page then behaves as today (controls shown, the API decides).
- No new HTTP route, so the tenant-isolation route list is untouched.

### 4.2 Page file pattern

Each of the nine `page.tsx` files becomes a server component of this shape, and today's client code moves to a sibling `*View.tsx` with `"use client"`:

```tsx
export default async function Page({ params }: { params: Promise<{ businessId: string }> }) {
  const { businessId } = await params;
  return <AccountsView businessId={businessId} access={await loadPageAccess(businessId)} />;
}
```

View file names: `settings/accounts/AccountsView.tsx`, `settings/categories/CategoriesView.tsx`, `settings/chart/ChartView.tsx`, `settings/currencies/CurrenciesView.tsx`, `settings/danger-zone/DangerZoneView.tsx`, `settings/members/MembersView.tsx` (keeps `InvitationsSection.tsx` beside it), `settings/workbook/WorkbookView.tsx`, `members/JoinRequestsView.tsx`, `projects/ProjectsView.tsx`.

Every view: root `<div className={s.page}>` (not `<main>`), first child `PageHeader`, no eyebrow, **no back link** (all nine are reached from the nav or the settings tabs; plan 00 section 5.12), one `h1`, no `<style>` element, no hex colour, no legacy class (`page-*`, `settings-*`, `money-*`, `workbook-*`, `danger-*`, `primary-button`, `secondary-button`, `tertiary-button`, and `experience.module.css`).

Every in-app link in an F view (`Link`, `ButtonLink`, the Join requests row) builds its `href` with `hrefFor` from `useUrlLocale`, so `?locale=` is never dropped. The archive download is an API URL and is used as is.

### 4.3 Layout module and the row list

New file `B/settings/_lib/settings.module.css`. Layout only, tokens only:

- `.page`: `display: grid; gap: var(--lh-space-4); max-width: 48rem;` and `gap: var(--lh-space-6)` from 640 px. Left-aligned, so it lines up with the settings tabs.
- Sections are `<section className="lh-card" aria-labelledby=…>` with an `<h2>` (`--lh-text-xl`). A box inside a card is `lh-inset`. Never a card in a card.
- `.rows` (`<ul>`, no bullets, no padding) and `.row` (`<li>`): `padding-block: var(--lh-space-3)`, `border-top: 1px solid var(--lh-border)` except on the first. Inside: `.rowMain` (title `--lh-text-md` weight 600, `overflow-wrap: anywhere`; meta lines `--lh-text-sm` in `--lh-ink-muted`; an optional `Badge`) and `<div className="lh-row-actions">`.
  - From 640 px: `.row` is `display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: center; gap: var(--lh-space-4)`.
  - Under 640 px: one column, actions under the text (the two-column action grid comes from `lh-row-actions`).
- `.grid2`: one column under 640 px, `repeat(2, minmax(0, 1fr))` from 640 px, `gap: var(--lh-space-4)`. For form fields.
- `.linkBox`: `overflow-wrap: anywhere; font-size: var(--lh-text-sm); user-select: all;` for the invitation link inside an `lh-inset`.

The row list is used on all nine pages. `DataTable` is not used in this group: these are short settings lists with inline editing, not tabular data.

A row shows **at most two** actions (plan 00 section 5.14). A third goes behind `RowMore` (4.5). Action labels are short enough for a 159 px button at 390 px; the full meaning goes in `aria-label`, which always starts with the visible label and names the row ("Rename Barclays").

### 4.4 Inline editing: `InlineRename.tsx`

New file `B/settings/_lib/InlineRename.tsx`, used by accounts, categories, chart and workbook (four copies today, one of them a `window.prompt`).

```ts
interface InlineRenameProps {
  label: string;            // "New name for Barclays"
  initial: string;
  maxLength: number;        // 100
  busy: boolean;
  error: string | null;     // shown by Field under the input
  saveLabel: string; cancelLabel: string;
  triggerId: string;        // id of the button that opened it; focus returns there
  onSave(name: string): void;
  onCancel(): void;
}
```

- Renders a `<form noValidate>` with `Field` + `TextInput` (`autoFocus`, `autoComplete="off"`) and `lh-actions` with `Button variant="primary" type="submit"` and `Button` Cancel. Enter submits; Escape calls `onCancel`.
- When it unmounts after save or cancel, the caller's row actions are shown again; the component then focuses `document.getElementById(triggerId)` in a `requestAnimationFrame` (fixes F-accounts-P2-3).
- While a row is being edited its action buttons are not rendered (as today).

Plan 00 offers a `ConfirmDialog` with a field for the old `window.prompt`. This plan uses the inline form instead because three of the four pages already edit inline and it keeps the name in view; the rules of plan 00 section 10 are met either way (`Field`, no `window.prompt`). Dialogs are used here only to confirm.

### 4.5 A third row action: `RowMore.tsx`

New file `B/settings/_lib/RowMore.tsx`: `{ label: string; title: string; actions: Array<{ label: string; onSelect(): void }> }`. A `Button variant="quiet"` with the text "More" (`aria-label` = `label`, for example "More actions for Barclays") that opens a `Sheet` titled `title` with one full-width `Button` per action; choosing one closes the sheet and then calls `onSelect`. Used on accounts and settings members.

### 4.6 Feedback, loading and permission rules (all nine pages)

- **Success is a toast** (`useToast`). The inline `role="status"` paragraphs and their empty bands are removed (F-accounts-P1-2, P2-4, F-chart-P1-4, P2-4, F-categories-P2-1, F-currencies-P2-2, F-projects-P2-5).
- **Errors**: a field's own error through `Field`; a failed action as `Notice tone="error"` directly above the button that failed, inside the same row or form. Never a toast.
- **Loading**: `LoadingState` until the first load ends. **Load failure**: `ErrorState` with a retry button that calls the page's load function again, and nothing else below the header. **Empty**: `EmptyState` only when loaded without error (F-categories-P1-3, F-currencies-P1-2, F-members-P1-5, F-projects-P1-3).
- **Busy**: only the control being saved is disabled, with `Button busy` (F-chart-P2-1, F-members-P1-3).
- **Read-only**: when `access` is not null and `access.canEdit` is false, the page shows `Notice tone="info"` under the header and renders no create form, no edit, no stop/use, no upload control. Lists stay visible. Text key `readOnly` of the page's section, with `{role}` from `humanLabel("role", access.role, locale)`. A 403 on a save still sets the same state (kept from today) for the `access === null` case. No function is lost by hiding the controls: every write route these pages call (`money-accounts`, `financial-years`, `template`, `headings/<id>`, `categories`, `currencies`, `ledger/accounts`, `ledger/headings`, `projects`) starts with `refuseReadOnlyMember`, which refuses exactly the roles without `edit_finance` (checked route by route; the accountant's extra `raw_journal` capability only reads).
- **Confirmations**: `useConfirm` for every remove, reject, stop-using, close-year and replace; the controlled `ConfirmDialog` with `confirmPhrase` for the ownership transfer. `tone="danger"` only when the action cannot be undone from the app. No `window.confirm`, no `window.prompt`.
- **Dates and money**: `formatDate`, `formatDateRange` and `formatMoney` from `@/ui/format`. Local `Intl` formatters and `longDate` from `experience/ui/format` are dropped in F files.
- **Words for state**: "In use" / "Not in use" (`Badge tone="positive"` / `"neutral"`), with the actions "Stop using" / "Use again". This replaces Active, Inactive, Activate and Deactivate on accounts, categories, currencies and workbook headings. Spanish: "En uso" / "Sin uso", "Dejar de usar" / "Volver a usar".

### 4.7 Where the texts live

| Page | Reads today | Reads after |
|---|---|---|
| settings accounts | `en.json` `moneySettings` | same section |
| settings categories | `en.json` `categories` | same section |
| settings currencies | `en.json` `currencies` | same section |
| settings workbook | `en.json` `workbookSettings` | same section |
| settings chart | `ledger.json` `chart` (plus `groups`, `errors`, `books.common.choose` of group E, read only) | same |
| settings members | `onboarding` (group A) + `experience.json` `members` + `archive` (group B, read only) | `members.people.*`, `members.transfer.*`, `members.guide.*`, existing `members.*`; `archive.*` read only |
| join requests | `onboarding` (group A) | `members.requests.*` |
| danger zone | `onboarding` (group A) | `members.danger.*` |
| projects | inline `copy` object | `members.projects.*` |

Rules for the builder:
- In F's sections, **never delete or rename an existing key**; change only the values listed in this plan and add the new keys. Other groups read some of them: `categories.eyebrow`, `categories.title`, `currencies.title`, `workbookSettings.title`, `moneySettings.title` (`B/invoices/page.tsx:54`, group C), `workbookSettings.groups` (three group C pages), `workbookSettings.adviceIntro` and `defects` (`B/year/page.tsx`, group E), `members.roles.*` (`src/modules/experience/activity.ts:74`), `members.accept.*` (the invitation page).
- New `members.*` keys are read with `t(locale, "members.…")` from `@/modules/experience/text`.
- Both locales in the same commit; `tests/unit/i18n/message-parity.test.ts` must pass.
- Role names always come from `humanLabel("role", …)`. `members.roles.*` keeps the same five words (section 5), so the two sources agree.
- The `onboarding.*` keys these pages stop reading are listed for group A in section 17. F does not touch that section.

## 5. Glossary

Roles (settled; these are the words already in `experience.json` `members.roles` and seeded into `ui.json` by plan 00):

| Stored role | English | Spanish | One line shown in the role guide (en) | How someone gets it |
|---|---|---|---|---|
| `owner_admin` | Owner | Propietario | Can do everything, including approving filings, reopening closed periods, inviting people and handing the business to someone else. | Created the business, or received it from the previous owner. |
| `general_admin` | Manager | Gestor | Can record and change everything in the books, run payroll, approve people who ask to join and remove bookkeepers. | The owner makes a bookkeeper a manager. |
| `administrator` | Bookkeeper | Administrativo | Can record and change everything in the books and run payroll. Cannot manage people. | Asks to join and is approved. |
| `accountant` | Accountant | Contable | Can read every report and the full list of entries. Cannot change anything and cannot see pay numbers. | The owner invites them by email. |
| `viewer` | Viewer | Solo lectura | Can look at the books. Cannot change anything. | The owner invites them by email. |

Each line was checked against `capabilityMatrix` (`authorize.ts:36-64`). The words "Owner Admin", "General Admin" and "Administrator" no longer appear on any F page.

Other words, used the same way on every F page:

| Concept | English | Spanish | Replaces |
|---|---|---|---|
| The accountant's Excel file | workbook ("your accountant's workbook") | libro ("el libro de tu contable") | "accounts template", "template" |
| A named line of the workbook that amounts are coded to | heading | partida | (kept; defined once on the workbook and chart pages) |
| A tab of the Excel file | sheet | hoja | "template sheet" |
| Free labels for supplier invoices | invoice categories | categorías de facturas | "Categories" |
| The groups the books add up into | book categories | categorías de los libros | "Your categories", "chart of accounts" |
| A heading joined to a book category | connected / not connected | conectada / sin conectar | "linked" |
| A business that LedgerHarbour has stopped | paused | en pausa | "deactivated", "inactive", "lifecycle" |
| The LedgerHarbour staff who approve businesses | the LedgerHarbour team | el equipo de LedgerHarbour | "platform administrator" |

`h1` texts, each sharing its noun with the tab or nav label of plan 00:

| Route | Tab / nav label | `h1` en | `h1` es | Key |
|---|---|---|---|---|
| `/settings/members` | Members | Members | Miembros | `members.people.title` |
| `/settings/accounts` | Accounts and year | Money accounts and year (unchanged) | Cuentas de dinero y ejercicio (unchanged) | `moneySettings.title` |
| `/settings/workbook` | Workbook | Your accountant's workbook | El libro de tu contable | `workbookSettings.title` (value changes) |
| `/settings/categories` | Invoice categories | Invoice categories | Categorías de facturas | `categories.title` (value changes) |
| `/settings/chart` | Book categories | Book categories | Categorías de los libros | `ledger.chart.title` (value changes) |
| `/settings/currencies` | Currencies | Currencies (unchanged) | Monedas (unchanged) | `currencies.title` |
| `/settings/danger-zone` | Danger zone | Danger zone | Zona de peligro | `members.danger.title` |
| `/members` | Join requests | Join requests | Solicitudes de acceso | `members.requests.title` |
| `/projects` | Projects | Projects | Proyectos | `members.projects.title` |

## 6. Settings: accounts and year (`B/settings/accounts`)

Purpose: set the financial year and the bank and cash accounts.

### 6.1 Functions

| # | Today | After |
|---|---|---|
| F1 | Back link to `/invoices` | Removed as a breadcrumb; `/invoices` is in the nav (Supplier invoices) |
| F2 | Load years, workbook, accounts; load error line | Same three requests; `LoadingState`, then `ErrorState` with retry |
| F3 | Read-only note after a 403 | Read-only notice on load from `access`, same 403 fallback |
| F4 | Current year row: date range, Open / Closed | Row in the "Financial year" card; range through `formatDateRange`; `Badge` Open (positive) / Closed (neutral) |
| F5 | Change dates: inline form, validation, Save / Cancel, Escape | Same inline form with two `Field` date inputs in `.grid2`; error under the end date |
| F6 | Close year (`window.confirm`), Reopen year | Close: `useConfirm`, `tone="default"`. Reopen: one tap, as today |
| F7 | Hint "only one year can be open" | Kept under the current year |
| F8 | Create year / Start next year form, prefilled | Kept, same prefill, primary button |
| F9 | Past years with the same actions | Inside `<details className="lh-disclosure">` "Past years (n)", same row and actions |
| F10 | Year status line | Toast |
| F11 | Account rows: name, kind, sheet, opening balance, state | Row: name; "Bank · sheet Current Account"; "Opening balance £1,250.50" (`formatMoney`); `Badge` In use / Not in use |
| F12 | Rename inline | `InlineRename` |
| F13 | Set opening balance (minus sign typed) | Inline form with `AmountInput signed`, sign options "In credit" / "Overdrawn" |
| F14 | Deactivate / Activate, no confirmation | In `RowMore`: "Stop using" (with `useConfirm`) / "Use again" (no confirmation) |
| F15 | Per-row error, `aria-invalid` | `Field` error, or `Notice tone="error"` in the row for a failed stop/use |
| F16 | Add account form: name, kind radios, sheet select, hint, "no free sheet" | Same fields with `Field`, `SegmentedChoice` for kind, `Select` for the sheet |
| F17 | No-workbook message with link; "no open year" hint; "no accounts" | `EmptyState` with `ButtonLink` to the workbook page; `Notice tone="info"`; `EmptyState` |
| F18 | Accounts status line | Toast |
| F19 | Busy disables the row or form | `Button busy` on the pressed button; the row's other buttons disabled |
| F20 | Settings tabs | Foundation `SettingsNav` |

### 6.2 Layout

Order at every width: `PageHeader` (title, description) → read-only notice if any → card "Financial year" → card "Bank and cash accounts".

- **390 and 412 px** (identical; one fluid column, card padding 16 px): year row text, then its two actions in a two-column grid. The dates form stacks start over end. Account row: text block, then "Rename" and "Opening balance" side by side, then "More" on its own line, left-aligned. The add-account form stacks; its button is full width.
- **1280 px**: column 48 rem wide. Rows are text left, actions right in one line (Rename, Opening balance, More). Date fields side by side. In the add form, name and sheet side by side, kind under them, button left-aligned.

### 6.3 Primitives

`PageHeader`; `Notice`; `LoadingState`, `ErrorState`, `EmptyState`; `Field` + `TextInput type="date"`; `Field` + `TextInput` (name); `SegmentedChoice` (kind: Bank, Cash; `name="account-new-kind"`); `Select` (sheet); `AmountInput signed`; `Button` (primary: Create year / Start next year, Add account, Save in an open inline form; secondary: the rest); `Badge`; `InlineRename`; `RowMore`; `useConfirm`; `useToast`; `lh-disclosure`.

### 6.4 Copy (`moneySettings`; only new or changed values)

| Key | English | Spanish |
|---|---|---|
| `description` | The dates your yearly accounts cover, and the bank and cash accounts your money moves through. | Las fechas que cubren tus cuentas anuales y las cuentas de banco y de efectivo por las que pasa tu dinero. |
| `readOnly` | You can look at these settings, but your role ({role}) cannot change them. | Puedes ver estos ajustes, pero tu rol ({role}) no puede cambiarlos. |
| `accountsTitle` | Bank and cash accounts | Cuentas de banco y efectivo |
| `noTemplate` | Add your accountant's workbook first. Each account fills one of its sheets. | Añade primero el libro de tu contable. Cada cuenta rellena una de sus hojas. |
| `templateLink` | Your accountant's workbook | El libro de tu contable |
| `accountLine` | {kind} · sheet {sheet} | {kind} · hoja {sheet} |
| `setOpening` | Opening balance | Saldo inicial |
| `setOpeningFor` (new) | Set opening balance for {name} | Indicar saldo inicial de {name} |
| `openingHint` | The balance on the first day of the year, in pounds. Choose Overdrawn if the account was below zero. | El saldo del primer día del ejercicio, en libras. Elige En descubierto si la cuenta estaba por debajo de cero. |
| `openingSign.positive` (new) | In credit | Con saldo |
| `openingSign.negative` (new) | Overdrawn | En descubierto |
| `openingSign.legend` (new) | The account was | La cuenta estaba |
| `active` / `inactive` | In use / Not in use | En uso / Sin uso |
| `activate` / `deactivate` | Use again / Stop using | Volver a usar / Dejar de usar |
| `renameFor` (new) | Rename {name} | Renombrar {name} |
| `moreFor` (new) | More actions for {name} | Más acciones para {name} |
| `sheetLabel` | Sheet in the workbook | Hoja del libro |
| `sheetHint` | Each account fills one sheet of your accountant's workbook. Pick the sheet your accountant uses for this bank account or for cash. | Cada cuenta rellena una hoja del libro de tu contable. Elige la hoja que tu contable usa para esta cuenta bancaria o para el efectivo. |
| `noFreeSheet` | Every sheet of the workbook already has an account. Stop using an account to free its sheet. | Todas las hojas del libro tienen ya una cuenta. Deja de usar una cuenta para liberar su hoja. |
| `pastYearsCount` (new) | Past years ({count}) | Ejercicios anteriores ({count}) |
| `confirmCloseTitle` (new) | Close this financial year? | ¿Cerrar este ejercicio? |
| `confirmClose` | Nothing can be added to it or changed in it until you reopen it. | No se podrá añadir ni cambiar nada en él hasta que lo reabras. |
| `confirmStopTitle` (new) | Stop using {name}? | ¿Dejar de usar {name}? |
| `confirmStopBody` (new) | Its sheet in the workbook becomes free for another account. You can use {name} again later if the sheet is still free. | Su hoja del libro queda libre para otra cuenta. Podrás volver a usar {name} más adelante si la hoja sigue libre. |
| `accountActivated` / `accountDeactivated` | {name} is in use again. / {name} is no longer in use. | {name} vuelve a estar en uso. / {name} ya no está en uso. |
| `errors.INVALID_AMOUNT` | Enter an amount in pounds with up to two decimals, for example 1250.00. | Introduce un importe en libras con dos decimales como máximo, por ejemplo 1250.00. |
| `retry` (new) | Try again | Reintentar |

`accountRenamed`, `accountAdded`, `openingSaved`, `yearCreated`, `datesSaved`, `yearClosed`, `yearReopened` keep their texts and become toasts. Confirm button labels reuse `closeYear` and `deactivate`; cancel reuses `cancel`.

### 6.5 Fixes

- **F-accounts-P1-1** (confirmed, source-inferred on iOS): `AmountInput signed` with `signLabels` from `openingSign`. The emitted value goes through the existing `parsePounds` and `formatPence`, unchanged. A typed or pasted `-80.25` still works (it selects Overdrawn).
- **F-accounts-P1-2** (confirmed): toasts (4.6).
- **F-accounts-P1-3** (confirmed; the sheet is freed, `page.tsx:194`): `useConfirm` before "Stop using", `tone="default"`.
- **F-accounts-P1-4** (confirmed): read-only notice on load (4.6).
- P2 worth doing: P2-1 (two actions plus More), P2-3 (focus returns, 4.4), P2-4 (no empty status paragraphs), the failed-load retry of critique section 6. P2-2: the tab stays "Accounts and year" and the `h1` stays "Money accounts and year"; they share the noun as plan 00 requires, and changing the title would change group C's link text and the two specs that click it.

## 7. Settings: workbook (`B/settings/workbook`)

Purpose: give LedgerHarbour the accountant's Excel file, see what it found, and name or switch its headings.

### 7.1 Functions

| # | Today | After |
|---|---|---|
| F1 | Back link to `/invoices` | Removed; nav |
| F2 | Load workbook and headings; error line | `LoadingState`, `ErrorState` with retry |
| F3 | Current file name and date, or the explanation | Card "The file": name and `formatDate`, or `EmptyState` |
| F4 | Upload / Replace (confirm, then file picker), hidden file input, uploading status, six mapped errors | Same input and request. **Order changes:** the button opens the file picker directly; when a file is chosen and a workbook already exists, `useConfirm` names the file; then the upload runs. `Button busy` with "Reading the workbook…"; errors as `Notice tone="error"` above the button |
| F5 | Import counts line | Kept as a plain line under the button until the next upload |
| F6 | Sheets read list | Kept, reworded |
| F7 | "What to tell your accountant" | Kept unchanged, own card |
| F8 | Headings in six `<details>` with counts, first two open | Six `lh-disclosure` groups with counts; the group with the most headings is open (first one on a tie) |
| F9 | Heading row: name, "In the template: …" with dot markers, state or blocked reason | Row: name; "In the workbook: …" with the visible words "(ends with a space)" instead of dots; `Badge` In use / Not in use, or `Badge tone="negative"` "Blocked" plus the reason line |
| F10 | Rename inline | `InlineRename` |
| F11 | Activate / Deactivate (not when blocked) | "Use again" (one tap) / "Stop using" (`useConfirm`, `tone="default"`) |
| F12 | Per-row error | `Field` error or row `Notice` |
| F13 | Controls vanish after a 403, no message | Read-only notice on load; same 403 fallback now also shows the notice |
| F14 | Empty text for headings | `EmptyState` |
| F15 | Settings tabs | Foundation |

### 7.2 Layout

Order: `PageHeader` → read-only notice → card "The file" → card "What to tell your accountant" (only with a workbook) → card "Headings".

- **390 and 412 px**: the upload button is full width with the size hint under it. Disclosure summaries are 44 px rows "Expenses (6)". Heading row: text, then "Rename" and "Stop using" in two columns.
- **1280 px**: 48 rem column; button left-aligned; rows text left, two actions right.

### 7.3 Primitives

`PageHeader`, `Notice`, states, `Button` (primary: Upload / Replace; secondary: row actions), `Badge`, `InlineRename`, `useConfirm`, `useToast`, `lh-disclosure`. The file input stays a hidden native `<input type="file">` with its `aria-label`.

### 7.4 Copy (`workbookSettings`; only new or changed values)

| Key | English | Spanish |
|---|---|---|
| `title` | Your accountant's workbook | El libro de tu contable |
| `description` | The Excel file your accountant uses for your yearly accounts. LedgerHarbour fills it in from your invoices and movements. | El archivo Excel que tu contable usa para tus cuentas anuales. LedgerHarbour lo rellena con tus facturas y movimientos. |
| `readOnly` (new) | You can look at the workbook settings, but your role ({role}) cannot change them. | Puedes ver los ajustes del libro, pero tu rol ({role}) no puede cambiarlos. |
| `templateTitle` | The file | El archivo |
| `templateEmptyTitle` (new) | No workbook yet | Aún no hay libro |
| `templateEmpty` | Ask your accountant for the Excel workbook they use for your yearly accounts, then upload it here. | Pide a tu contable el libro Excel que usa para tus cuentas anuales y súbelo aquí. |
| `upload` / `replace` | Upload workbook / Replace workbook | Subir libro / Reemplazar libro |
| `fileLabel` | Accountant's workbook (.xlsx) | Libro del contable (.xlsx) |
| `fileHint` (new) | An Excel file (.xlsx), up to 10 MB. | Un archivo Excel (.xlsx) de hasta 10 MB. |
| `uploading` | Reading the workbook… | Leyendo el libro… |
| `uploaded` | Workbook read. | Libro leído. |
| `confirmReplaceTitle` (new) | Replace the workbook with {file}? | ¿Reemplazar el libro por {file}? |
| `confirmReplace` | Codes you have already used are kept, and renamed headings keep their names. | Los códigos que ya has usado se conservan y las partidas renombradas mantienen su nombre. |
| `sheetRoom` | {name}: {rows} lines you can fill | {name}: {rows} líneas que puedes rellenar |
| `tooLargeError` | This file is too large. The workbook must be 10 MB or smaller. | Este archivo es demasiado grande. El libro debe ocupar 10 MB o menos. |
| `notTemplateError` | This does not look like your accountant's workbook. Check that you picked the right file. | No parece el libro de tu contable. Comprueba que has elegido el archivo correcto. |
| `accessError` | You do not have permission to change the workbook or its headings. | No tienes permiso para cambiar el libro ni sus partidas. |
| `uploadError` / `loadError` | We could not read the workbook. Please try again. / We could not load the workbook settings. | No pudimos leer el libro. Inténtalo de nuevo. / No pudimos cargar los ajustes del libro. |
| `chartTitle` | Headings | Partidas |
| `chartHint` | A heading is a named line in the workbook, such as Sales or Rent. Every amount you code goes to one heading. A line that shows only a number is spare: give it a name and use it. | Una partida es una línea con nombre del libro, como Ventas o Alquiler. Cada importe que codificas va a una partida. Una línea que solo muestra un número está libre: ponle nombre y úsala. |
| `chartEmptyTitle` (new) / `chartEmpty` | No headings yet / Upload the workbook to see its headings. | Aún no hay partidas / Sube el libro para ver sus partidas. |
| `templateLabel` | In the workbook: {value} | En el libro: {value} |
| `active` / `inactive` | In use / Not in use | En uso / Sin uso |
| `activate` / `deactivate` | Use again / Stop using | Volver a usar / Dejar de usar |
| `blockedBadge` (new) | Blocked | Bloqueada |
| `renameFor` (new) | Rename {name} | Renombrar {name} |
| `confirmStopTitle` (new) | Stop using {name}? | ¿Dejar de usar {name}? |
| `confirmStopBody` (new) | You can use it again at any time from this page. | Puedes volver a usarla cuando quieras desde esta página. |
| `renamed` (new) | Renamed to {name}. | Ahora se llama {name}. |
| `headingActivated` / `headingDeactivated` (new) | {name} is in use again. / {name} is no longer in use. | {name} vuelve a estar en uso. / {name} ya no está en uso. |
| `retry` (new) | Try again | Reintentar |

The `blocked.*` reason texts keep their meaning but lose the "Blocked: " prefix (the badge says it), and say "workbook" for "template": "The workbook gives it no name.", "The workbook marks it as not to be used.", "Its total is not added into the accounts.", "Its total is added into the accounts twice.", "Its column does not calculate on every row.", "It is no longer in the current workbook." Spanish: "El libro no le da nombre.", "El libro indica que no se use.", "Su total no se suma en las cuentas.", "Su total se suma dos veces en las cuentas.", "Su columna no calcula en todas las filas.", "Ya no está en el libro actual." `blockedError` and the `defects.*` and advice texts replace "template" by "workbook" ("plantilla" by "libro") and are otherwise unchanged.

### 7.5 Fixes

- **F-workbook-P1-1** (confirmed): the copy above; the word "template" is gone from the page; "heading" is defined in `chartHint`.
- **F-workbook-P1-2** (source-inferred): the picker opens straight from the button press (a user gesture); the confirmation comes after the file is chosen and names it. Cancelling discards the chosen file and resets the input.
- **F-workbook-P1-3** (confirmed): read-only notice on load.
- P2 worth doing: P2-1 (open the largest group; two-column actions), P2-2 (visible "(ends with a space)", key `trailingSpace` already exists), P2-3 (`fileHint`; the limit is `TEMPLATE_MAX_BYTES`, 10 MB, `template-profile.ts:74`). No upload progress bar: the request is one `fetch`.

## 8. Settings: invoice categories and currencies

### 8.1 Invoice categories (`B/settings/categories`)

Purpose: the short list of labels the owner picks from when coding a supplier invoice.

| # | Today | After |
|---|---|---|
| F1 | Back link to `/invoices` | Removed; nav |
| F2 | Load; error line | `LoadingState`, `ErrorState` with retry |
| F3 | Create form, hidden label, placeholder | Card "Add a category": `Field` with visible label and hint, primary button. Field error for a name problem |
| F4 | Rows: name, "Inactive" | Row list: name, `Badge` In use / Not in use |
| F5 | Rename through `window.prompt` | `InlineRename` |
| F6 | Deactivate through `window.confirm` | "Stop using" with `useConfirm`, `tone="default"` |
| new | (no way back for a stopped category) | "Use again" on a stopped row: the same `PATCH` with `isActive: true`. The API already accepts it. This makes the confirmation's "you can use it again" true. Operator note O5 |
| F7 | Empty text | `EmptyState` |
| F8 | Busy locks everything; five mapped errors | Per-control busy; the five mappings kept |
| F9 | Settings tabs | Foundation |

Layout at 390 and 412 px: header, card "Add a category" (field, full-width button), card "Your categories" (rows: name and badge, then "Rename" and "Stop using" in two columns). At 1280 px: field and button on one line (`grid-template-columns: minmax(0, 1fr) auto; align-items: end`), rows text left and actions right.

Copy (`categories`):

| Key | English | Spanish |
|---|---|---|
| `title` | Invoice categories | Categorías de facturas |
| `description` | Short labels you pick from when you code a supplier invoice, such as Software or Travel. | Etiquetas cortas entre las que eliges al codificar una factura de proveedor, como Software o Viajes. |
| `readOnly` (new) | You can look at the categories, but your role ({role}) cannot change them. | Puedes ver las categorías, pero tu rol ({role}) no puede cambiarlas. |
| `addTitle` (new) | Add a category | Añadir una categoría |
| `nameHint` (new) | For example, Software. | Por ejemplo, Software. |
| `create` / `creating` | Add category / Adding… | Añadir categoría / Añadiendo… |
| `listTitle` (new) | Your categories | Tus categorías |
| `renameFor` / `newName` (new) | Rename {name} / New name for {name} | Renombrar {name} / Nuevo nombre para {name} |
| `save` / `cancel` (new) | Save / Cancel | Guardar / Cancelar |
| `active` (new) / `inactive` | In use / Not in use | En uso / Sin uso |
| `activate` (new) / `deactivate` | Use again / Stop using | Volver a usar / Dejar de usar |
| `emptyTitle` (new) / `empty` | No categories yet / Add the first one above. | Aún no hay categorías / Añade la primera arriba. |
| `confirmStopTitle` (new) | Stop using {name}? | ¿Dejar de usar {name}? |
| `confirmDeactivate` | Invoices that already have this category keep it. You can use it again at any time. | Las facturas que ya tienen esta categoría la conservan. Puedes volver a usarla cuando quieras. |
| `added` / `renamed` / `stopped` / `resumed` (new) | Added {name}. / Renamed to {name}. / {name} is no longer in use. / {name} is in use again. | Añadida {name}. / Ahora se llama {name}. / {name} ya no está en uso. / {name} vuelve a estar en uso. |
| `invalidError` | Enter a name for the category. | Escribe un nombre para la categoría. |
| `conflictError` | A category with that name already exists. | Ya existe una categoría con ese nombre. |
| `loadError` (new) / `retry` (new) | We could not load the categories. / Try again | No pudimos cargar las categorías. / Reintentar |

Fixes: **P1-1** `InlineRename`; **P1-2** rename and stop are both neutral `Button`s, the danger look is gone (plan 00 retired the peach button); **P1-3** loaded flag and retry. P2 worth doing: P2-1 toasts, P2-2 (`Field` wires the error to the input; `INVALID_CATEGORY` and the two conflict codes are field errors, the rest a `Notice` above the button), P2-3 (a real `<ul>` with `aria-labelledby` the card heading), P2-4 (badge, plus "Use again"), P2-5 (title).

### 8.2 Currencies (`B/settings/currencies`)

Purpose: the currencies a supplier invoice can be in. Nothing is converted.

| # | Today | After |
|---|---|---|
| F1 | Back link to `/invoices` | Removed; nav |
| F2 | Load; error line | `LoadingState`, `ErrorState` with retry |
| F3 | Create form: name, symbol, decimals (number input), ISO code; hidden labels | Card "Add a currency": four `Field`s with visible labels and hints; decimals is a `Select` with the options 0 to 6, default 2 |
| F4 | Rows: "Name (symbol)", "ISO · Standard/Custom · Inactive" | Row: "British Pound (£)"; "GBP · Standard · 2 decimal places"; `Badge` In use / Not in use |
| F5 | Deactivate through `window.confirm`, also on the standard rows | "Stop using" with `useConfirm`, `tone="danger"` (cannot be undone from the app), naming the currency. Still offered on standard rows: no server rule protects any currency |
| F6 | Empty text, busy, six mapped errors | `EmptyState`, per-control busy, same six mappings |
| F7 | Settings tabs | Foundation |

Layout at 390 and 412 px: the four fields stacked, full-width button; rows with the single "Stop using" action full width under the text. At 1280 px: `.grid2` (name and symbol; decimals and ISO code), button left-aligned under them; rows text left, action right.

Copy (`currencies`):

| Key | English | Spanish |
|---|---|---|
| `description` | The currencies your supplier invoices can be in. LedgerHarbour keeps each invoice in its own currency and never converts it. | Las monedas en las que pueden estar tus facturas de proveedor. LedgerHarbour conserva cada factura en su moneda y nunca la convierte. |
| `readOnly` (new) | You can look at the currencies, but your role ({role}) cannot change them. | Puedes ver las monedas, pero tu rol ({role}) no puede cambiarlas. |
| `addTitle` (new) | Add a currency | Añadir una moneda |
| `nameHint` (new) | For example, Swiss franc. | Por ejemplo, Franco suizo. |
| `symbolHint` (new) | What is written next to an amount, for example Fr. | Lo que se escribe junto al importe, por ejemplo Fr. |
| `decimalHint` (new) | 2 for pounds and pence. 0 for a currency with no smaller unit, such as yen. | 2 para libras y peniques. 0 para una moneda sin unidad menor, como el yen. |
| `isoLabel` | ISO code | Código ISO |
| `isoHint` (new) | Three letters, for example CHF. | Tres letras, por ejemplo CHF. |
| `create` | Add currency | Añadir moneda |
| `listTitle` (new) | Your currencies | Tus monedas |
| `decimals` (new) | {count} decimal places | {count} decimales |
| `noIso` (new) | No ISO code | Sin código ISO |
| `active` (new) / `inactive` | In use / Not in use | En uso / Sin uso |
| `deactivate` | Stop using | Dejar de usar |
| `stopFor` (new) | Stop using {name} | Dejar de usar {name} |
| `confirmStopTitle` (new) | Stop using {name}? | ¿Dejar de usar {name}? |
| `confirmDeactivate` | Amounts on existing invoices do not change. A currency cannot be switched back on from the app. | Los importes de las facturas existentes no cambian. Una moneda no se puede volver a activar desde la aplicación. |
| `added` / `stopped` (new) | Added {name}. / {name} is no longer in use. | Añadida {name}. / {name} ya no está en uso. |
| `emptyTitle` (new) / `empty` | No currencies yet / Add the first one above. | Aún no hay monedas / Añade la primera arriba. |
| `loadError` (new) / `retry` (new) | We could not load the currencies. / Try again | No pudimos cargar las monedas. / Reintentar |

The ISO field uses `Field optional`, which adds "(optional)". The `-` shown for a missing ISO code becomes `noIso`.

Fixes: **P1-1** visible labels and hints, two columns on desktop so nothing is clipped; **P1-2** loaded flag and retry. P2 worth doing: P2-1 (name in the confirmation), P2-2 toast, P2-3 (`INVALID_CURRENCY` and the conflict codes become a `Notice` above the Add button, since the API does not say which field), P2-4 (`Select` for 0 to 6).

## 9. Settings: danger zone (`B/settings/danger-zone`)

Purpose after the redesign: tell the owner the truth about pausing or closing the business, and show the things they can do alone.

### 9.1 Functions

| # | Today | After |
|---|---|---|
| F1 | Back link to `/settings/members` | Removed; the Members tab is beside it |
| F2 | Description and warning | Rewritten explanation, no side stripe |
| F3 | Business name confirmation input | **Removed.** It only fed a request that always failed |
| F4 | Deactivate business button (always 403) | **Never worked. Replaced** by the explanation "Only the LedgerHarbour team can pause or reactivate a business." Not silently dropped: section 2 |
| F5 | Reactivate business button (always 403; shown only in the same session) | **Never worked. Replaced** by the same explanation and by the real status |
| F6 | Three error texts, one status text | Not needed; the page makes no request |
| new | (the page never showed whether the business is active) | Status line from `access.businessOpen` |
| F8 | Settings tabs | Foundation |

`DangerZoneView.tsx` must not call `fetch`. It contains no form, no input and no button other than the two links below.

### 9.2 Layout and content

Same at every width, one `lh-card` after the header; at 390 and 412 px the two links stack full width, at 1280 px they sit in one row.

1. `PageHeader`: title, description.
2. Card:
   - Status: `Badge tone="positive"` "Active" with the sentence `statusOpen`, or `Badge tone="warning"` "Paused" with `statusPaused`. When `access` is null, the status block is not rendered.
   - `Notice tone="info"` with title `whoTitle` and body `whoBody`.
   - `<h2>` `aloneTitle`, then a two-item list, each a sentence followed by a `ButtonLink variant="secondary"`: "Members" → `/settings/members`; "Download the archive" → the same `href` as on the members page, `/api/businesses/<id>/archive`, rendered only when `access?.isOwner`.

### 9.3 Copy (`members.danger`)

| Key | English | Spanish |
|---|---|---|
| `title` | Danger zone | Zona de peligro |
| `description` | Pausing or closing {business}. | Pausar o cerrar {business}. |
| `descriptionNoName` | Pausing or closing this business. | Pausar o cerrar este negocio. |
| `badgeOpen` / `badgePaused` | Active / Paused | Activo / En pausa |
| `statusOpen` | This business is active. Everyone with access can work as usual. | Este negocio está activo. Todas las personas con acceso pueden trabajar con normalidad. |
| `statusPaused` | This business is paused. Nothing can be added or changed until the LedgerHarbour team reactivates it. Your records are kept. | Este negocio está en pausa. No se puede añadir ni cambiar nada hasta que el equipo de LedgerHarbour lo reactive. Tus registros se conservan. |
| `whoTitle` | Only the LedgerHarbour team can pause or reactivate a business | Solo el equipo de LedgerHarbour puede pausar o reactivar un negocio |
| `whoBody` | You cannot do it from here, and neither can anyone else in the business. Pausing stops new work; it does not delete anything. To ask for it, contact LedgerHarbour. | No puedes hacerlo desde aquí, ni tampoco nadie más del negocio. Pausar detiene el trabajo nuevo; no borra nada. Para pedirlo, ponte en contacto con LedgerHarbour. |
| `aloneTitle` | What you can do yourself | Lo que puedes hacer por tu cuenta |
| `alonePeople` | Take away someone's access. | Quitar el acceso a alguien. |
| `alonePeopleLink` | Members | Miembros |
| `aloneArchive` | Keep a copy of every document and entry. | Guardar una copia de todos los documentos y asientos. |

The archive link text reuses `archive.download` (group B's key, read only).

### 9.4 Fixes

- **F-danger-P0-1** (confirmed): section 2. The page no longer offers an action that cannot succeed and no longer shows "Please try again."
- **F-danger-P1-1** (confirmed; moot): the confirmation field is gone.
- **F-danger-P1-2** (confirmed): the status is read on the server on every load.
- P2: P2-1 (the contradictory eyebrow is gone with all eyebrows), P2-3 (no side stripe; `Notice`). P2-2 and P2-4 no longer apply.

## 10. Settings: members (`B/settings/members`)

Purpose: who can open the business, what each person can do, and the controls to change it.

### 10.1 Functions

| # | Today | After |
|---|---|---|
| F1 | Back link to `/members` (the only way to the join requests) | Replaced by a "Join requests" row with the waiting count at the top of the people card, and by the nav row of plan 00 |
| F2 | Load members; error and status lines | `LoadingState`, `ErrorState` with retry; toasts. Not requested at all when `access` says the caller is not owner or manager |
| F3 | Row: raw `userId` and a role in three vocabularies | Row: email (or the role word when the server withholds it), "You" marker, role through `humanLabel` |
| F4 | Make General Admin | "Make manager" (`useConfirm`, `tone="default"`) |
| F5 | Remove General Admin (deletes the membership) | "Remove access" (`useConfirm`, `tone="danger"`) |
| F6 | Transfer ownership: panel under the list, typed business name, Confirm, Cancel | "Transfer ownership" (in `RowMore` on a bookkeeper row, second button on a manager row) opens a `ConfirmDialog` with `confirmPhrase={access.businessName}`; same `POST` and body |
| F7 | Remove access for an accountant or viewer, no confirmation | "Remove access" (`useConfirm`, `tone="danger"`); same `DELETE` |
| F8 | Remove Administrator, no confirmation | "Remove access" (`useConfirm`, `tone="danger"`); same `PATCH` |
| F9 | Invitations: email, role select, role help, send | Card "Invite someone": same fields with `Field`, `TextInput type="email"`, `Select`; same labels and button text |
| F10 | Created-invitation notice with the link, "shown once" | `Notice tone="success"` with the link in an `lh-inset`, plus **Copy link** and, where the browser has it, **Share** |
| F11 | Pending invitations with status, Withdraw | Row list; Withdraw with `useConfirm`, `tone="danger"` |
| F12 | Message line; "No invitations yet." | Toast for success; `Notice tone="error"` above the Send button; empty text kept as a plain line |
| F13 | Archive download inside the invite card | Its own card "Your archive", same link, same visibility (owner only, as the server enforces) |
| F14 | Busy disables buttons | `Button busy` on the pressed one; the row's others disabled |
| new | (roles were never explained outside the invite form) | `lh-disclosure` "What each role can do" with the five lines of section 5 |
| F15 | Settings tabs | Foundation |

### 10.2 Row rules

For each member row, with `caps = member.capabilities`:

| Row is | Visible actions | Behind More |
|---|---|---|
| yourself | none; a `Badge tone="neutral"` "You" | |
| a bookkeeper, caller is owner (`set_general_admin`, `remove_administrator`, `transfer_ownership`) | Make manager, Remove access | Transfer ownership |
| a bookkeeper, caller is manager (`remove_administrator`) | Remove access | |
| a manager, caller is owner (`remove_general_admin`, `transfer_ownership`) | Remove access, Transfer ownership | |
| an accountant or viewer, caller is owner | Remove access (the invited-member `DELETE`) | |
| anything else | none | |

The actions block is not rendered when it would be empty (F-smembers-P2-4). Row title: `member.email` when present; otherwise the role word alone as title and no meta line. Meta line: the role word. Every action's `aria-label` ends with the person: "Remove access for ana@example.com", or "… for this Bookkeeper" when there is no email.

Which request "Remove access" sends is decided as today: accountant or viewer → `DELETE invited-members/<membershipId>`; `remove_general_admin` in caps → `PATCH` with that action; `remove_administrator` in caps → `PATCH` with that action.

Mutation routes keep using `member.membershipId`, never `userId` (pinned by `tests/unit/tenancy/membership-settings-page.test.ts`, updated in section 15).

### 10.3 The ownership dialog

Controlled `ConfirmDialog`: `tone="danger"`, `title` `transfer.title` with the person, `body` `transfer.body`, `confirmPhrase={access.businessName}`, `confirmLabel` `transfer.confirm`, `error` from the request. The `body` is two paragraphs: `transfer.body`, then `transfer.typeName` followed by the business name in `<strong>` (plan 00 does not say where `children` sit relative to the phrase field, so nothing is passed as `children`). On confirm it sends exactly today's body: `{ targetMembershipId, confirmationName: access.businessName, reauthenticatedAt: new Date().toISOString() }`. When `access` is null the Transfer action is not rendered (only an owner has it, and an owner always has `access`).

On success: close the dialog, show the toast, then call `router.refresh()` (`useRouter` from `next/navigation`) and do **not** reload the list in the browser. The caller has just become a bookkeeper, `access` is a server snapshot, and the list request would now answer 403. After the refresh the page renders with the new role and shows the `people.notAllowed` notice. The spec finds the phrase field with `getByRole("dialog").getByRole("textbox")`.

### 10.4 Layout

Order: `PageHeader` → (non-manager notice, then nothing else) → card "People with access" (Join requests row, people rows, role guide) → card "Invite someone" (form, link notice, "Waiting for an answer" list) → card "Your archive".

- **390 and 412 px**: people rows stack text over a two-column action grid; "More" on its own line. The invite form stacks; Send is full width. The link box wraps (`overflow-wrap: anywhere`); Copy link and Share are two columns under it.
- **1280 px**: rows text left, actions right. Invite form: email and role in `.grid2`, role help under them, Send left-aligned. Cards are separated by the page gap (fixes the two touching cards of F-smembers-P2-1).

The Join requests row is `<a>` styled as a row: "Join requests" and, when the count is above zero, `Badge tone="warning"` with `people.requestsWaiting`. The count comes from `GET join-requests` (the page already may call it as owner or manager); if that request fails, the row shows no badge.

### 10.5 Primitives

`PageHeader`, `Notice`, states, `Button`, `ButtonLink` (archive), `Badge`, `RowMore`, `useConfirm`, `ConfirmDialog`, `useToast`, `Field`, `TextInput`, `Select`, `lh-disclosure`, `humanLabel("role")`, `formatDate`.

`InvitationsSection.tsx` stops importing `experience.module.css` (group B's file, not edited) and uses the primitives and `settings.module.css`. The form gets `noValidate`; the email input gets `autoCapitalize="none"`, `autoCorrect="off"`, `spellCheck={false}`. An empty or malformed address (client check: contains one `@` with text on both sides) and the server's `INVALID_REQUEST` show the field error `people.emailInvalid`.

Copy link: `navigator.clipboard.writeText(link)`, then toast `people.linkCopied`; if it throws, select the link text and show `Notice tone="info"` `people.copyManually`. Share: rendered only when `typeof navigator.share === "function"`; calls `navigator.share({ url: link })` and ignores a rejected promise. The element with `data-testid="invitation-link"` stays an element whose text content is the link.

### 10.6 Copy

Existing `members.*` keys keep their texts unless listed. New keys:

| Key | English | Spanish |
|---|---|---|
| `members.people.title` | Members | Miembros |
| `members.people.description` | Everyone who can open {business}, and what each of them can do. | Todas las personas que pueden abrir {business} y lo que puede hacer cada una. |
| `members.people.descriptionNoName` | Everyone who can open this business, and what each of them can do. | Todas las personas que pueden abrir este negocio y lo que puede hacer cada una. |
| `members.people.listTitle` | People with access | Personas con acceso |
| `members.people.notAllowed` | Only the owner and managers can see who has access. Your role is {role}. | Solo el propietario y los gestores pueden ver quién tiene acceso. Tu rol es {role}. |
| `members.people.you` | You | Tú |
| `members.people.requests` | Join requests | Solicitudes de acceso |
| `members.people.requestsWaiting` | {count} waiting | {count} en espera |
| `members.people.makeManager` | Make manager | Hacer gestor |
| `members.people.removeAccess` | Remove access | Quitar acceso |
| `members.people.transfer` | Transfer ownership | Transferir propiedad |
| `members.people.more` | More | Más |
| `members.people.actionFor` | {action} for {person} | {action}: {person} |
| `members.people.thisRole` | this {role} | {role} sin correo visible |
| `members.people.makeManagerTitle` | Make {person} a manager? | ¿Hacer gestor a {person}? |
| `members.people.makeManagerBody` | A manager can approve people who ask to join and remove bookkeepers. To undo it you have to remove their access; they can then ask to join again. | Un gestor puede aprobar a quienes piden acceso y quitar administrativos. Para deshacerlo tendrás que quitarle el acceso; después podrá volver a pedirlo. |
| `members.people.removeTitle` | Remove access for {person}? | ¿Quitar el acceso a {person}? |
| `members.people.removeBody` | They will no longer be able to open {business}. Nothing they recorded is deleted. To come back they need a new approval or a new invitation. | Ya no podrá abrir {business}. No se borra nada de lo que registró. Para volver necesitará una nueva aprobación o una nueva invitación. |
| `members.people.cancel` | Cancel | Cancelar |
| `members.people.madeManager` | {person} is now a manager. | {person} ya es gestor. |
| `members.people.removed` | Access removed for {person}. | Acceso quitado a {person}. |
| `members.people.loadError` | We could not load the people with access. | No pudimos cargar las personas con acceso. |
| `members.people.actionError` | That did not work. Reload the page and try again. | No ha funcionado. Recarga la página e inténtalo de nuevo. |
| `members.people.noPermission` | Your role cannot do this. | Tu rol no puede hacer esto. |
| `members.people.retry` | Try again | Reintentar |
| `members.people.emailInvalid` | Enter a full email address, such as name@example.com. | Escribe una dirección de correo completa, como nombre@ejemplo.com. |
| `members.people.copyLink` | Copy link | Copiar enlace |
| `members.people.shareLink` | Share | Compartir |
| `members.people.linkCopied` | Link copied. | Enlace copiado. |
| `members.people.copyManually` | Copying is blocked in this browser. Press and hold the link to copy it. | Este navegador no permite copiar. Mantén pulsado el enlace para copiarlo. |
| `members.people.withdrawTitle` | Withdraw the invitation for {email}? | ¿Retirar la invitación de {email}? |
| `members.people.withdrawBody` | The link you sent stops working. You can invite them again. | El enlace que enviaste dejará de funcionar. Puedes volver a invitarle. |
| `members.people.inviteError` | The invitation could not be created. Please try again. | No se pudo crear la invitación. Inténtalo de nuevo. |
| `members.guide.title` | What each role can do | Qué puede hacer cada rol |
| `members.guide.<role>` (five keys) | the "One line" column of section 5 | see below |
| `members.guide.how.<role>` (five keys) | the "How someone gets it" column of section 5 | see below |
| `members.transfer.title` | Hand {business} over to {person}? | ¿Entregar {business} a {person}? |
| `members.transfer.body` | {person} becomes the owner and you become a bookkeeper. You cannot take it back yourself. The change is recorded in the activity log. | {person} pasa a ser propietario y tú pasas a ser administrativo. No podrás deshacerlo por tu cuenta. El cambio queda en el registro de actividad. |
| `members.transfer.typeName` | To confirm, type the business name: | Para confirmar, escribe el nombre del negocio: |
| `members.transfer.confirm` | Transfer ownership | Transferir propiedad |
| `members.transfer.failed` | The transfer did not go through. Reload the page and try again. | La transferencia no se completó. Recarga la página e inténtalo de nuevo. |
| `members.transfer.done` | {person} is now the owner. | {person} es ahora propietario. |

Spanish role guide lines: Propietario: "Puede hacerlo todo: aprobar declaraciones, reabrir periodos cerrados, invitar a personas y entregar el negocio a otra persona." / "Creó el negocio o lo recibió del propietario anterior." Gestor: "Puede registrar y cambiar todo en los libros, hacer las nóminas, aprobar a quienes piden acceso y quitar administrativos." / "El propietario convierte a un administrativo en gestor." Administrativo: "Puede registrar y cambiar todo en los libros y hacer las nóminas. No puede gestionar personas." / "Pide acceso y se le aprueba." Contable: "Puede leer todos los informes y la lista completa de asientos. No puede cambiar nada ni ver los números de las nóminas." / "El propietario le invita por correo." Solo lectura: "Puede mirar los libros. No puede cambiar nada." / "El propietario le invita por correo."

One existing value changes: `members.error` becomes "That could not be done. Please try again." / "No se pudo hacer. Inténtalo de nuevo." (it is shown for withdraw and remove too, where "check the address" made no sense).

The transfer body's "you become a bookkeeper" is what the service does (`permission-escalation.spec.ts:68`: the old owner becomes `administrator`).

### 10.7 Fixes

- **F-smembers-P1-1** (confirmed; the proposed fix needed data that did not exist): email from the route change of section 14; role word as the fallback; the person named in every button and dialog.
- **F-smembers-P1-2** (confirmed, and the remove-manager button really removes all access): `useConfirm` on all three remove variants, on Make manager and on Withdraw. **This is the "remove member and remove administrator have no confirmation" item of the brief.**
- **F-smembers-P1-3** (confirmed): one glossary (section 5).
- **F-smembers-P1-4** (confirmed): a modal dialog opened from the row, focus inside it, the business name shown, no mention of reauthentication.
- **F-smembers-P1-5** (confirmed): Copy link and Share.
- **F-smembers-P1-6** (confirmed): the Join requests row with its count; the nav row of plan 00.
- P2 worth doing: P2-1 and P2-2 (primitives replace both card dialects and the grey select), P2-3 (own card), P2-4, P2-5 (`noValidate` and a field error).

## 11. Settings: book categories (`B/settings/chart`)

Purpose: connect each heading of the workbook to a category of the books, rename categories, add own ones.

### 11.1 Functions

| # | Today | After |
|---|---|---|
| F1 | Back link to `/ledger` | Removed; the page now has its own tab, and Books is in the nav. The link from the ledger page stays (group E's page) |
| F2 | Loading text; load error | `LoadingState`, `ErrorState` with retry |
| F3 | Headings: name, "Linked / Not linked yet", a select that saves at once | Card "Connect your workbook headings": one `Field` per heading whose **label is the heading name** and whose control is the same `Select` (None plus groups by type, no `bank:` keys), saving at once. `Badge tone="warning"` "Not connected" on unconnected rows only |
| F4 | Heading status and error line above the list | Toast naming the heading and the category; a failed save is the `Field` error of that row, and the select returns to its previous value |
| F5 | Headings empty text | `EmptyState` with a link to the workbook page |
| F6 | Category list in six groups with `h3` | Card "Categories": six `lh-disclosure` groups with counts, all closed |
| F7 | Rename inline, active rows only | `InlineRename`, active rows only |
| F8 | List status and error line | Toast; `Field` error in the row |
| F9 | Add your own category: name, "Goes under", validation | Same form inside `<details className="lh-disclosure">` "Add your own category", placed **directly under the header**, closed by default |
| F10 | One save disables every control on the page | Only the control being saved is disabled |
| F11 | No tab highlighted | Foundation adds the "Book categories" tab |

### 11.2 Layout

Order: `PageHeader` → read-only notice → disclosure "Add your own category" → card "Connect your workbook headings" → card "Categories".

- Headings card: a summary line first (`headings.summary` or `headings.allConnected`). Rows are ordered once, when the data loads: unconnected first, then connected, each in the server's order. The order does not change while the page is open, so a row never jumps after a save.
- **390 and 412 px**: each heading is label, badge, full-width select. Category groups are 44 px summary rows; inside, rows of name, "Standard" or "Your own", and one "Rename" action full width.
- **1280 px**: a heading row is a grid, label and badge left, select right at `20rem`. Category rows: text left, Rename right. The add form uses `.grid2` for its two fields.

With all groups closed the page is short at every width (today: 9586 px at 390 px, 6182 px at 1280 px).

### 11.3 Primitives

`PageHeader`, `Notice`, states, `Field`, `Select`, `TextInput`, `Button`, `Badge`, `InlineRename`, `useToast`, `lh-disclosure`.

### 11.4 Copy (`ledger.json` `chart`; only new or changed values)

| Key | English | Spanish |
|---|---|---|
| `title` | Book categories | Categorías de los libros |
| `description` | Your books add everything up into categories such as Sales or Motor costs. Connect each heading of your accountant's workbook to one, rename them, or add your own. | Tus libros lo suman todo en categorías como Ventas o Gastos de vehículo. Conecta cada partida del libro de tu contable con una, cámbiales el nombre o añade las tuyas. |
| `readOnly` (new) | You can look at the categories, but your role ({role}) cannot change them. | Puedes ver las categorías, pero tu rol ({role}) no puede cambiarlas. |
| `loading` | Loading your categories… | Cargando tus categorías… |
| `retry` (new) | Try again | Reintentar |
| `headings.title` | Connect your workbook headings | Conecta las partidas de tu libro |
| `headings.description` | Choose the category each heading adds up into. Your choice is saved as soon as you make it. | Elige la categoría en la que suma cada partida. Tu elección se guarda en cuanto la haces. |
| `headings.summary` (new) | {count} of {total} headings are not connected yet. | {count} de {total} partidas están sin conectar. |
| `headings.allConnected` (new) | Every heading is connected. | Todas las partidas están conectadas. |
| `headings.emptyTitle` (new) | No headings to connect yet | Aún no hay partidas que conectar |
| `headings.empty` | They appear here once your accountant's workbook is uploaded. | Aparecen aquí cuando se sube el libro de tu contable. |
| `headings.emptyLink` (new) | Your accountant's workbook | El libro de tu contable |
| `headings.notLinked` | Not connected | Sin conectar |
| `headings.none` | Not connected | Sin conectar |
| `headings.saved` | {heading} now adds up into {category}. | {heading} suma ahora en {category}. |
| `headings.cleared` | {heading} is no longer connected. | {heading} ya no está conectada. |
| `list.groupCount` (new) | {group} ({count}) | {group} ({count}) |
| `list.renameFor` (new) | Rename {name} | Renombrar {name} |
| `list.renamed` | Renamed to {name}. | Ahora se llama {name}. |
| `add.description` | It goes under an existing category and is added up with it in your accounts. | Va dentro de una categoría existente y se suma con ella en tus cuentas. |
| `add.parentRequired` (new) | Choose the category it goes under. | Elige la categoría dentro de la que va. |

`headings.label` and `headings.linked` stay in the file and are no longer rendered. `add.parentRequired` replaces the borrowed `books.common.choose` as the error text (that key stays the select's first option).

### 11.5 Fixes

- **F-chart-P1-1** (confirmed): the tab comes from plan 00; the `h1` matches it.
- **F-chart-P1-2** (confirmed): "Book categories" against "Invoice categories".
- **F-chart-P1-3** (confirmed): closed groups with counts; the add form at the top.
- **F-chart-P1-4** (confirmed): the toast is always in view; the warning badge disappears from the row.
- P2 worth doing: P2-1 (per-control busy), P2-2 (read-only notice), P2-3 (one state marker), P2-4 (no empty paragraph), and the workbook link in the empty state.

## 12. Join requests (`B/members`)

Purpose: approve or reject people who asked to join as a bookkeeper.

### 12.1 Functions

| # | Today | After |
|---|---|---|
| F1 | Back link "Set up your business" to the dashboard | Removed; the page has its own nav row "Join requests" (plan 00) |
| F2 | Load requests; five mapped error texts | `LoadingState`; `ErrorState` with retry using the same five mappings. Not requested when `access` says the caller is not owner or manager; then `Notice tone="info"` |
| F3 | Row: "Request from {id}", fixed role "Administrator" | Row: the email as title; meta "Wants to join as a Bookkeeper" (the only role a request can ask for) |
| F4 | Approve, Reject (no busy state, no confirmation); row removed | "Approve" (`Button variant="primary"`, `busy`) and "Reject" (`useConfirm`, `tone="default"`). Both disabled while either is in flight. Row removed on success |
| F5 | Status line | Toast naming the person |
| F6 | Empty text | `EmptyState` with a link to Members |

Accessible names: the visible labels are "Approve" and "Reject"; `aria-label` is "Approve request from {person}" and "Reject request from {person}". They start with "Approve request" and "Reject request", so the existing specs that look for those names by substring keep working.

After a row is removed, focus moves to the card heading (`tabIndex={-1}`, `ref.focus()`).

### 12.2 Layout

`PageHeader` → card "Waiting for your answer" with the row list, or the `EmptyState`.

- **390 and 412 px**: row text, then Approve and Reject in two columns.
- **1280 px**: text left, Approve and Reject right.

One `Button variant="primary"` per row is allowed here: each row is its own decision and the page has no other primary action.

### 12.3 Copy (`members.requests`)

| Key | English | Spanish |
|---|---|---|
| `title` | Join requests | Solicitudes de acceso |
| `description` | People who asked to join {business}. If you approve someone they become a bookkeeper: they can record and change everything in the books. | Personas que han pedido acceso a {business}. Si apruebas a alguien, pasa a ser administrativo: puede registrar y cambiar todo en los libros. |
| `descriptionNoName` | People who asked to join this business. If you approve someone they become a bookkeeper: they can record and change everything in the books. | Personas que han pedido acceso a este negocio. Si apruebas a alguien, pasa a ser administrativo: puede registrar y cambiar todo en los libros. |
| `listTitle` | Waiting for your answer | Esperan tu respuesta |
| `wants` | Wants to join as a {role} | Quiere entrar como {role} |
| `unknownPerson` | Someone with no email on file | Alguien sin correo registrado |
| `approve` / `reject` | Approve / Reject | Aprobar / Rechazar |
| `approveFor` / `rejectFor` | Approve request from {person} / Reject request from {person} | Aprobar solicitud de {person} / Rechazar solicitud de {person} |
| `rejectTitle` | Reject the request from {person}? | ¿Rechazar la solicitud de {person}? |
| `rejectBody` | They will not get access. They can ask again later. | No tendrá acceso. Podrá volver a pedirlo más adelante. |
| `cancel` | Cancel | Cancelar |
| `approved` | {person} can now open the business as a bookkeeper. | {person} ya puede abrir el negocio como administrativo. |
| `rejected` | Request from {person} rejected. | Solicitud de {person} rechazada. |
| `emptyTitle` | No one is waiting | Nadie está esperando |
| `empty` | When someone asks to join, they appear here. To add your accountant, invite them from Members. | Cuando alguien pida acceso, aparecerá aquí. Para añadir a tu contable, invítale desde Miembros. |
| `emptyLink` | Members | Miembros |
| `notAllowed` | You do not have permission to review join requests. Only the owner and managers can. | No tienes permiso para revisar solicitudes de acceso. Solo el propietario y los gestores pueden. |
| `errors.network` | We could not reach LedgerHarbour. Check your connection and try again. | No pudimos conectar con LedgerHarbour. Revisa tu conexión e inténtalo de nuevo. |
| `errors.access` | You do not have permission to review these requests. | No tienes permiso para revisar estas solicitudes. |
| `errors.conflict` | This request changed elsewhere. Reload and try again. | Esta solicitud cambió en otro lugar. Recarga e inténtalo de nuevo. |
| `errors.invalidTransition` | This request can no longer be changed. | Esta solicitud ya no se puede cambiar. |
| `errors.hidden` | This request is no longer available. | Esta solicitud ya no está disponible. |
| `errors.generic` | We could not complete that. Please try again. | No pudimos completarlo. Inténtalo de nuevo. |
| `retry` | Try again | Reintentar |

The role word in `wants` and the others comes from `humanLabel("role", "administrator", locale)`.

### 12.4 Fixes

- **F-members-P1-1** (confirmed): `PageHeader`, no eyebrow, no misleading back link.
- **F-members-P1-2**: identity fixed with the email of section 14. The "role may be wrong" half is **wrong** (section 3); the role is now said in the owner's word.
- **F-members-P1-3** (confirmed, except "permanent"): names in the accessible names, busy state against double taps, a confirmation on Reject whose text says they can ask again, focus after removal.
- **F-members-P1-4** (confirmed): fixed by plan 00 (own nav row, highlighted) and by the row on the Members page.
- **F-members-P1-5** (confirmed): loaded flag, retry.
- P2-1: `EmptyState` with the next step.

## 13. Projects (`B/projects`)

Purpose: ask for a project and see what happened to each request.

### 13.1 Functions

| # | Today | After |
|---|---|---|
| F1 | Back link to the dashboard | Removed; own nav row "Projects" (plan 00) |
| F2 | Load projects (`cache: "no-store"`); error line | `LoadingState`, `ErrorState` with retry |
| F3 | Request form: name, Submit request, client check, `noValidate` | Card "Ask for a project": `Field` "Project name" with a hint, `Button variant="primary"` "Submit request"; the empty-name message is the field error and the input gets focus (`focusFirstInvalid`) |
| F4 | List: name, reason **or** raw ISO timestamp, status pill | Row: name in an `<h2>`; "Asked on 7 Dec 2026" (`formatDate`); the reason on its own line when there is one; `Badge` with the status |
| F5 | Empty text | `EmptyState` |
| F6 | Inline `copy` object and `<style>` | Texts in `members.projects`; no `<style>` |

Status badges: `pending` → warning "Pending approval"; `active` → positive "Active"; `rejected` → negative "Not approved"; `suspended` → neutral "Paused". Mapped with `labelFrom(map, status, unknown)` from the texts below, so an unknown status never prints raw.

Hooks kept so that `tests/e2e/platform/project-approval.spec.ts` (group A's folder) stays green without an edit: each row is `<li className={`${s.row} project-row`}>`, the name is an `<h2>`, and the badge sits in `<span className="project-status">`. The label "Project name", the button "Submit request" and the text "Pending approval" are unchanged. The two class names carry no CSS.

A read-only caller sees the notice and the list, not the form (the `POST` refuses them first, `projects/route.ts:45`).

### 13.2 Layout

`PageHeader` → read-only notice → card "Ask for a project" → card "Your projects".

- **390 and 412 px**: field, then a full-width button. Rows: name, lines, badge under them.
- **1280 px**: field and button on one line (`minmax(0, 1fr) auto`, aligned to the field's bottom edge). Rows: text left, badge right.

### 13.3 Copy (`members.projects`)

| Key | English | Spanish |
|---|---|---|
| `title` | Projects | Proyectos |
| `description` | Ask for a project here. Each one waits until the LedgerHarbour team approves it. | Pide aquí un proyecto. Cada uno espera hasta que el equipo de LedgerHarbour lo apruebe. |
| `readOnly` | You can see the projects, but your role ({role}) cannot ask for a new one. | Puedes ver los proyectos, pero tu rol ({role}) no puede pedir uno nuevo. |
| `addTitle` | Ask for a project | Pedir un proyecto |
| `label` | Project name | Nombre del proyecto |
| `hint` | For example, North region. | Por ejemplo, Región norte. |
| `submit` / `submitting` | Submit request / Sending… | Enviar solicitud / Enviando… |
| `listTitle` | Your projects | Tus proyectos |
| `askedOn` | Asked on {date} | Pedido el {date} |
| `status.pending` | Pending approval | Pendiente de aprobación |
| `status.active` | Active | Activo |
| `status.rejected` | Not approved | No aprobado |
| `status.suspended` | Paused | En pausa |
| `status.unknown` | Unknown status | Estado desconocido |
| `emptyTitle` / `empty` | No projects yet / Ask for the first one above. | Aún no hay proyectos / Pide el primero arriba. |
| `invalid` | Enter a project name. | Escribe un nombre de proyecto. |
| `submitError` | The request could not be sent. Please try again. | No se pudo enviar la solicitud. Inténtalo de nuevo. |
| `loadError` | We could not load your projects. | No pudimos cargar tus proyectos. |
| `sent` | Request sent for {name}. It shows as Pending approval until it is reviewed. | Solicitud enviada para {name}. Aparece como Pendiente de aprobación hasta que se revise. |
| `retry` | Try again | Reintentar |

The page does not say what a project is for, because the code does not say (operator decision O3).

### 13.4 Fixes

- **F-projects-P1-1** (confirmed): fixed by plan 00 (nav row).
- **F-projects-P1-2** (confirmed): the date is formatted; the reason has its own line.
- **F-projects-P1-3** (confirmed): loaded flag, retry; load and submit errors are now two texts in two places.
- **F-projects-P1-4** (confirmed): `TextInput` with the control border token.
- P2 worth doing: all five (primitives replace the inline CSS; `Badge` is 12 px; the field error is wired; the `h1` is "Projects"; a toast after submit).

## 14. The two route changes that give people an email

Both are additive: one new field on a list response, no change to who may call.

### 14.1 Member list

File `src/app/api/businesses/[businessId]/members/[membershipId]/route.ts`, `GET` only. After `listMemberships` returns, map each entry to add:

- `isSelf: boolean`: `member.userId` equals the caller's id (`resolveOnboardingActor(persistence.tenancyRepository, actor)`).
- `email: string | null`: looked up with `persistence.tenancyRepository.findUserById?.(member.userId)`, **only** when `member.capabilities.length > 0` or `isSelf`; otherwise `null`.

Effect of that rule, with today's capability logic (`membership-service.ts:204-213,323`): the owner gets every email (every row carries `invite_members` for an owner); a manager gets their own and those of the bookkeepers they can remove, and `null` for the owner, other managers, accountants and viewers. This follows the existing precedent that only some roles see addresses (`src/modules/experience/activity.ts:66`) and adds the least needed for a manager to know whom they are removing. Operator note O6.

`membership-service.ts` is not edited.

### 14.2 Join requests

File `src/app/api/businesses/[businessId]/join-requests/route.ts`, `GET`, the branch without `?mine=true`. Map each request to add `requesterEmail: string | null` from `findUserById?.(request.requesterId)`. The service already refuses callers without `approve_administrator` before this code runs. The `mine` branch is untouched.

### 14.3 Tests for them (new files)

`tests/integration/tenancy/member-list-people.test.ts`, modelled on the route calls in `tests/integration/tenancy/lifecycle.test.ts`:
- as owner: every entry has a non-null `email` equal to the address that identity signed in with; exactly one entry has `isSelf: true`;
- as manager: own entry `isSelf: true` with an email; a bookkeeper's entry has an email; the owner's entry has `email: null`;
- as bookkeeper: still 403 `INSUFFICIENT_CAPABILITY`;
- no entry has a key other than the `Membership` fields, `capabilities`, `email` and `isSelf`.

`tests/integration/tenancy/join-request-people.test.ts`:
- as owner, a pending request carries `requesterEmail` equal to the requester's address;
- with `?mine=true` the response has no `requesterEmail` key;
- as bookkeeper: still 403.

## 15. Files the builder may edit

Pages and their parts (all under `B`):
- `settings/accounts/page.tsx`, new `settings/accounts/AccountsView.tsx`
- `settings/categories/page.tsx`, new `settings/categories/CategoriesView.tsx`
- `settings/chart/page.tsx`, new `settings/chart/ChartView.tsx`
- `settings/currencies/page.tsx`, new `settings/currencies/CurrenciesView.tsx`
- `settings/danger-zone/page.tsx`, new `settings/danger-zone/DangerZoneView.tsx`
- `settings/members/page.tsx`, `settings/members/InvitationsSection.tsx`, new `settings/members/MembersView.tsx`
- `settings/workbook/page.tsx`, new `settings/workbook/WorkbookView.tsx`
- `members/page.tsx`, new `members/JoinRequestsView.tsx`
- `projects/page.tsx`, new `projects/ProjectsView.tsx`
- new `settings/_lib/page-access.ts`, `settings/_lib/settings.module.css`, `settings/_lib/InlineRename.tsx`, `settings/_lib/RowMore.tsx`

Texts:
- `src/i18n/messages/en.json` and `es.json`: only the sections `categories`, `currencies`, `workbookSettings`, `moneySettings`; no reordering, no reformatting
- `src/i18n/messages/en/experience.json` and `es/experience.json`: only the `members` section
- `src/i18n/messages/en/ledger.json` and `es/ledger.json`: only the `chart` section

Routes (section 14 only):
- `src/app/api/businesses/[businessId]/members/[membershipId]/route.ts` (the `GET` handler)
- `src/app/api/businesses/[businessId]/join-requests/route.ts` (the `GET` handler)

Tests owned by F (free to rewrite):
- `tests/e2e/settings/accounts.spec.ts`, `tests/e2e/settings/workbook.spec.ts`
- `tests/unit/tenancy/membership-settings-page.test.ts`
- new `tests/e2e/group-f/*`, new `tests/unit/group-f/*`, the two new integration files of 14.3

Shared specs: F edits **only the listed lines**, which are the lines that drive an F page; other groups leave those lines alone, so merges stay line-disjoint.
- `tests/e2e/tenancy/membership-administration.spec.ts`: lines 89-103, 137-140, 158-159 and 164-195 (the settings-members page: heading, row lookup by id text, old button names, old role words, the wrong-name step, the Spanish heading). Lines 82-87 and 228-229 (`/members`, "Approve request") need no change.
- `tests/e2e/tenancy/onboarding.spec.ts`: lines 125-128, 137-139 and 225-232 (`/members`: "Request from user-", the status texts that become toasts, the Spanish heading and button). Line 147 (`/permission to review/i`) stays green.
- `tests/e2e/invoices/review.spec.ts`: lines 94-125 (invoice categories and currencies: native dialogs, `article` rows, `#categories-error`, button names).

Must stay green **without any edit** (the plan keeps the names they use):
- `tests/e2e/experience/members.spec.ts`: heading "Invite someone", labels "Their email address" and "They are", button "Send the invitation", `data-testid="invitation-link"` with the link as text.
- `tests/e2e/platform/project-approval.spec.ts`: section 13.1.
- `tests/e2e/movements/movements.spec.ts:82` and `tests/e2e/year/year.spec.ts:61`: they use their own pages' link text.
- `tests/integration/tenancy/lifecycle.test.ts`, `tests/security/permission-escalation.spec.ts`, `tests/security/self-service-tenant-isolation.test.ts`: the lifecycle rule is untouched.

Not editable by F: every file of plan 00 section 2.1; `src/modules/**` (including `experience.module.css`, `membership-service.ts`, `business-lifecycle-service.ts`, `authorize.ts`); the `onboarding`, `archive` and every other section of the message files; any page outside the nine.

## 16. Acceptance checks

Commands as in plan 00 section 11.3 (copy the two untracked Playwright helper files first; run one folder at a time).

### 16.1 Unit (`tests/unit/group-f/`, `renderToStaticMarkup`, `next/navigation` mocked as in `tests/unit/ui/route-states.test.ts`)

- `danger-zone-view.test.tsx`: with `businessOpen: true` the markup contains the `whoTitle` text and "Active"; it contains no `<input`, no `<form` and no `<button`; with `businessOpen: false` it contains "Paused"; the source file `DangerZoneView.tsx` does not contain the strings `fetch(` or `lifecycle`. The archive link is present for `isOwner: true` and absent otherwise. Same in Spanish.
- `members-view-rows.test.ts`: a pure function `rowActions(member)` exported from `MembersView.tsx` returns exactly the table of section 10.2 for the six cases.
- `inline-rename.test.tsx`: markup has a `<form`, a `<label for>` equal to the input's `id`, both buttons, and `aria-invalid` plus the error text when `error` is set.
- `tests/unit/tenancy/membership-settings-page.test.ts`: points at `MembersView.tsx`; asserts it contains `membershipId: string`, `encodeURIComponent(member.membershipId)` and `targetMembershipId: transferTarget.membershipId`, and does not contain `encodeURIComponent(member.userId)`.
- `copy-rules.test.ts`: for both locales, no value in `members.people`, `members.guide`, `members.transfer`, `members.requests`, `members.danger` or `members.projects` contains "Owner Admin", "General Admin", "Administrator", "platform administrator", "lifecycle", "Administrador general" or "Administrador propietario"; `members.roles` equals the five words of section 5.
- `tests/unit/i18n/message-parity.test.ts` passes.
- A source check in the same folder: none of the F view files, `InvitationsSection.tsx` or the `_lib` files contains `window.confirm`, `window.prompt`, `<style`, `<main`, `experience.module.css`, `page-card`, `secondary-button`, or a `#` hex colour.

### 16.2 Integration

The two files of section 14.3, and the untouched `tests/integration/tenancy/lifecycle.test.ts` still green.

### 16.3 Browser gates (`tests/e2e/group-f/`)

`seed.ts` (F's own; it calls the foundation's `design-seed.ts` and helpers and does not edit them) builds on the design seed and adds, through the API as the existing specs do: a second person who asked to join and was approved (a bookkeeper), a third person promoted to manager, one **pending** join request, a second invitation that was accepted (an accountant), and one stopped invoice category. The design seed already has the workbook, an open year, two accounts, two project requests and one pending invitation.

`gates-390.spec.ts`, `gates-412.spec.ts` and `gates-1280.spec.ts` share `gates-body.ts` (one file per viewport, as plan 00 does; 390 by 844, 412 by 915, 1280 by 800; phone runs with `isMobile`, `hasTouch` and the user agents of `capture.pw.ts`). For each of the nine routes, as the owner, in English, and at 390 also with `?locale=es`:

- `runUiGates(page, width)` passes: no horizontal overflow (`scrollWidth <= width`), no console error, page error or failed request, every interactive element at least 44 by 44 px at 390 and 412, every input, select and textarea at least 16 px, no text under 12 px, exactly one `main`, exactly one `h1`, `html lang` equal to the locale, a `document.title` that starts with the page's `h1`, no raw id or ISO timestamp in visible text.
- The same gates again in these opened states: accounts with the opening-balance form open and with the More sheet open; a confirmation dialog open (categories "Stop using"); members with the ownership dialog open and after an invitation was created (the link block); chart with one group open; workbook with the largest group open.
- As the accountant: `/settings/accounts`, `/settings/workbook`, `/settings/categories`, `/settings/currencies`, `/settings/chart` and `/projects` show the read-only notice and no button named Rename, Stop using, Use again, Add account, Add category, Add currency, Upload workbook, Replace workbook or Submit request; `/settings/members` and `/members` show their "only the owner and managers" notice and make no request to `/members/list` or `/join-requests`.
- At 390: the two visible actions of an account row are on one line (same `top`), each at least 44 px high.

### 16.4 Function-preservation assertions

Each row is one assertion; "existing" means the named spec already covers it and is updated to the new names.

| Function | Asserted in | How |
|---|---|---|
| Create, change dates, close, reopen a year; start next year prefill | `settings/accounts.spec.ts` (existing) | `expectToast` for "Year created.", "Dates saved.", "Year closed.", "Year reopened."; Close year passes through the dialog |
| Add account, kind, sheet options shrink and grow | same | unchanged steps, new row lookup (`getByRole("listitem")`) |
| Rename account with Enter, cancel with Escape, focus back on Rename | same | plus `toBeFocused()` on the Rename button |
| Opening balance: invalid text error; `1250.5`; typed `-80.25`; choosing Overdrawn then `80.25` | same | the last case is new; both negative ways show "-£80.25" |
| Stop using an account behind More and a dialog; Use again | same | dialog Cancel leaves the row "In use" |
| Read-only on load | `group-f/gates-body.ts` | 16.3 |
| Upload workbook; Replace with the confirmation after choosing; six upload errors (one sampled: wrong file type) | `settings/workbook.spec.ts` (existing) | the native `dialog` handler is replaced by the app dialog; its title contains the file name |
| Import counts, sheets list, six advice sentences | same | unchanged counts |
| Rename heading, Escape, Use again on a spare line, blocked heading has no Use again, groups open and close | same | new names; "Motor - do not use" row contains "Blocked" |
| Invite, link shown once, accept, activity entries | `experience/members.spec.ts` (existing, unedited) | must pass as is |
| Copy link | `group-f/people.spec.ts` (new) | grant clipboard permission; after the click the clipboard text equals the `invitation-link` text and the toast shows |
| Withdraw invitation with confirmation | same | Cancel keeps it; Confirm shows "Withdrawn" |
| Archive download link | same | owner: link with `href` ending `/archive` on Members and on Danger zone; manager: neither |
| Make manager; remove access for a manager, a bookkeeper and an accountant, **each with a confirmation** | `tenancy/membership-administration.spec.ts` (existing lines) and `people.spec.ts` | for each: click, dialog names the email, Cancel changes nothing and sends no request (`page.on("request")` sees no `PATCH` or `DELETE`), then Confirm removes the row |
| Manager sees only "Remove access" on bookkeepers | existing lines 137-140 | new names |
| Ownership transfer | existing lines 169-182 | the dialog shows the business name; Confirm is disabled until it is typed exactly; then the toast "is now the owner", and the page then shows the "only the owner and managers" notice with no request to `/members/list`; the Spanish heading check that follows becomes "Miembros"; the stale-timestamp API check (lines 119-128) is unchanged |
| Join requests: approve, reject with confirmation, no double submit, empty state, no-permission notice | `tenancy/onboarding.spec.ts` (listed lines) and `people.spec.ts` | rows show the requester's email; a double click on Approve sends one `PATCH`; Reject → dialog → toast |
| Join requests row with a count on Members | `people.spec.ts` | "1 waiting", link goes to `/members` |
| Invoice categories: add, duplicate error, rename inline, stop with confirmation, use again | `invoices/review.spec.ts` (listed lines) | the duplicate message is in the field's error |
| Currencies: add with four labelled fields, stop with a confirmation that names it | same | |
| Book categories: connect a heading (toast, badge gone), disconnect, rename, add own, per-control busy | `group-f/chart.spec.ts` (new) | while one select saves (route delayed 500 ms) another select is enabled |
| Projects: request, list with formatted date, empty-name error | `platform/project-approval.spec.ts` (unedited) and `group-f/projects.spec.ts` (new) | no text matching `/\d{4}-\d{2}-\d{2}T/` |
| **Danger zone makes no lifecycle request** | `group-f/danger-zone.spec.ts` (new) | load the page at 390 and 1280 as owner; `page.on("request")` records no URL containing `/lifecycle`; no `textbox`, no button named Deactivate or Reactivate; the text "Only the LedgerHarbour team" is visible; after a platform admin suspends the business through `/api/platform/businesses/<id>/suspend`, a reload shows "Paused" (from the code the page stays reachable: there is no layout redirect for a paused business and the suspension changes only the business record, `platform-service.ts:468-475`; if the run shows otherwise, report it and drop this last step rather than change a module) |

### 16.5 Device checks the operator still has to do (not automatable here)

On a real iPhone and a real Android phone: the opening-balance keypad and the Overdrawn option; the file picker opening for "Replace workbook" and the confirmation after it; Copy link and Share; the ownership dialog with the keyboard open (the Confirm button reachable); date inputs at 44 px.

## 17. Notes for the other groups and the foundation owner

- **Foundation owner**: `ui.json` `labels.role` must hold exactly the five words of section 5 in both languages. After F merges, these legacy classes have no F user left: `settings-*`, `money-*`, `workbook-*`, `danger-*`, `member-*`, `request-*`, `transfer-panel`, `currency-create`. Nothing else is asked of the foundation.
- **Group A**: (1) these `onboarding` keys are no longer read by any F page and can be removed once nothing else uses them: `membersTitle`, `membersDescription`, `noPending`, `pendingFrom`, `approveButton`, `rejectButton`, `requestApproved`, `requestRejected`, `invalidTransition`, `hiddenRequest`, `administratorAccess`, `settingsEyebrow`, `settingsMembersTitle`, `settingsMembersDescription`, `settingsAccessError`, `settingsGenericError`, `generalAdminAssigned`, `memberRemoved`, `makeGeneralAdmin`, `removeGeneralAdmin`, `transferOwnership`, `removeAdministrator`, `transferTitle`, `transferDescription`, `businessNameConfirmation`, `confirmTransfer`, `ownershipTransferred`, `confirmationError`, and every `danger*`, `deactivateBusiness`, `reactivateBusiness`, `businessDeactivated`, `businessReactivated`, `lifecycleError`. (2) The join-business page still says "Administrator access"; the owner-side word is now "Bookkeeper". (3) Pausing and reactivating a business happens only in the admin panel; the owner page now says so.
- **Group B**: `archive.*` is read, not changed. `src/modules/experience/activity.ts` keeps reading `members.roles.*`, unchanged.
- **Group C**: the links on the supplier-invoices page read F's titles, so two of them change text: "Invoice categories" and "Your accountant's workbook". `categories.eyebrow` is kept for that nav's `aria-label`. Other texts in C's pages that say "accounts template" should say "workbook". The back link of `B/upload/page.tsx:131` points at `/members`.
- **Group E**: the ledger page's link to `/settings/chart` should name the page "Book categories". `B/year/page.tsx` keeps reading `workbookSettings.adviceIntro`, which now says "workbook".

## 18. Decisions left for the operator

None blocks the build.

- **O1. How an owner asks for a pause.** The repository has no support address and no request channel. When there is one, it goes in `members.danger.whoBody` (replace "contact LedgerHarbour" with the address) and, if it is an email, as one more `ButtonLink` under that notice. A real "request a pause" button would need a new endpoint and a queue in the admin panel; that is a feature, not part of this redesign.
- **O2. The ownership transfer's "reauthentication" is a timestamp the browser makes up.** The server only checks that it is recent (`membership-service.ts:184-193`). The new dialog asks for the business name and no longer claims a re-login. A real re-login is a security change outside this plan.
- **O3. What a project is.** The page explains the approval step but not what a project is for, because the code does not say. One sentence from the operator goes in `members.projects.description`.
- **O4. Leftovers that contradict the lifecycle rule**: `deactivate_business` and `reactivate_business` in the owner's capability list (`authorize.ts`), and the unused "Only the Owner Admin can change business lifecycle." message. Harmless today; worth removing by whoever owns those modules.
- **O5. "Use again" for a stopped invoice category** is the one control this plan adds. The API already supported it. Say so if it should not be offered.
- **O6. Who sees email addresses on the Members page.** The owner sees all; a manager sees their own and those of the bookkeepers they can remove. Say so if managers should see every address, or none.

## 19. Build steps

Each step ends with its check.

1. Copy the two untracked Playwright helper files (plan 00 section 11.3). Read plan 00 sections 5 and 10 and open `/ui-kit` once.
2. `_lib/page-access.ts`, `_lib/settings.module.css`, `_lib/InlineRename.tsx`, `_lib/RowMore.tsx`. Check: `inline-rename.test.tsx`.
3. The two route changes and their integration tests (section 14). Check: both new files and `lifecycle.test.ts` pass.
4. All message keys of sections 6 to 13, both locales. Check: the parity test and `copy-rules.test.ts`.
5. Danger zone (section 9). Check: `danger-zone-view.test.tsx`, then `group-f/danger-zone.spec.ts`.
6. Members and join requests (sections 10 and 12). Check: `members-view-rows.test.ts`, the updated page-source test, `experience/members.spec.ts` unedited, then the listed lines of the two tenancy specs and `group-f/people.spec.ts`.
7. Accounts (section 6) with its spec; workbook (section 7) with its spec.
8. Invoice categories and currencies (section 8) with the listed lines of `invoices/review.spec.ts`.
9. Book categories (section 11) with `group-f/chart.spec.ts`; projects (section 13) with `group-f/projects.spec.ts` and the unedited `platform/project-approval.spec.ts`.
10. The three gate specs (16.3), one viewport per run.
11. `node /root/.claude/skills/impeccable/scripts/detect.mjs --json` over the F files, once; fix what it reports in F files.
12. `corepack pnpm lint`, the full unit run with `--no-file-parallelism`, and the e2e folders `group-f`, `settings`, `tenancy`, `experience`, `invoices`, `platform`, one at a time.

The report at the end lists: every spec line edited outside F's own files, the answers needed for O1 to O6, and anything a foundation file would have had to change.
