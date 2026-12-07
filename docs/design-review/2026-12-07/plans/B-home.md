# Plan B: home (dashboard, inbox, monthly check, activity, explain, calendar, business profile)

LedgerHarbour UI redesign, 2026-12-07. Built after plan 00 (shell and foundation) is merged, in parallel with groups A, C, D, E and F. Everything here is a decision: where the builder would otherwise have to choose, the choice is written down.

Reader: the builder of group B. You need plan 00 open beside this one; section numbers such as "00 §5.8" point into it.

## 0. Ground rules for this group

- **UI only.** You edit pages, the files under `src/modules/experience/ui/`, message files and tests (full list in section 10). You do not edit any API route, any other file under `src/modules/**`, any `registration.ts`, or any foundation file (00 §2.1). One named exception: `src/modules/experience/sentence.ts`, one line (section 3.4).
- **No function is removed.** Sections 2 to 8 each start with the inventory of what the page does today and where each function lives afterwards.
- **Primitives only** (00 §5 and §10): `PageHeader`, `Button`, `ButtonLink`, `Field`, `TextInput`, `Select`, `AmountInput`, `Notice`, `useToast`, `useConfirm`, `DataTable`, `EmptyState`, `LoadingState`, `ErrorState`, `Badge`, `Chips`, `lh-card`, `lh-inset`, `lh-disclosure`, `lh-actions`, `lh-row-actions`, `lh-choice`. No hex colours, no `<style>` element, no inline `style` attribute, no new control styles.
- **Layout CSS** goes in one new file, `src/modules/experience/ui/home.module.css`. It holds grids, gaps and widths only, written with the tokens of 00 §4. `calendar.module.css` and `profile.module.css` are deleted. `experience.module.css` is **not edited and not deleted**: group F (`settings/members/InvitationsSection.tsx`) and `invitations/accept/page.tsx` still import it. After this plan no group B file imports it.
- **Raw keys never reach the screen.** Every key, enum, code and ISO string goes through `humanLabel`, `labelFrom`, `formatMoney`, `formatDate`, `formatDateTime`, `formatMonth` (00 §5.10, §5.11) or one of the pure helpers of section 1.2.
- **Words the unit tests forbid.** `tests/unit/experience/owner-words.test.ts` fails on "debit", "credit", "journal" or "nominal" in the `experience` and `profile` namespaces and in page files. The copy below avoids them; keep it that way if you adjust a sentence.
- **Mode:** app UI (Operate). The incumbent look is kept. Skill notes: `impeccable` and `critica-de-diseno` were loaded; as in plan 00 there is no `PRODUCT.md` and no external reference, so the code and plan 00 are the design authority, and every number below comes from code, from `measurements.json` or from plan 00, never from a screenshot.

## 1. Shared work for the seven pages

### 1.1 Critique claims checked against the code

"Confirmed" means the cited lines were read. Findings B-shell-* are fixed by plan 00 and need no work here.

| Finding | Result | Evidence and consequence for this plan |
|---|---|---|
| B-shell-P1-1 to P1-8, P2-1, P2-3 | Confirmed, fixed by 00 | Five-tab bar, More sheet, sidebar, `lang`, safe areas, header targets. |
| B-shell-P1-2 fix (11 px labels) | **Wrong size** | 00 sets the floor at 12 px. |
| B-shell-P1-4 fix (business name above each `h1`) | **Superseded** | The phone header and the sidebar show the open business on every page (00 §3.5, §3.6). No per-page line is added. |
| B-shell-P2-2 dates in US order and UTC | Confirmed | `experience/ui/format.ts:7-13`; `calendar/page.tsx:43`. Fixed in 1.2. |
| B-shell-P2-4 border 2.14:1 | Confirmed | `experience.module.css:39`. Gone once `Field` is used. |
| B-dashboard-P1-1 pending business | Outcome confirmed, **mechanism wrong** | The critique says `getBusinessDashboard` throws a lifecycle error. A pending business is refused earlier: `tenant-context.ts:148` turns status `pending` into `AuthorizationError` `BUSINESS_ACCESS_DENIED` with `reason` `business_pending`, **before** membership is checked. So the reason alone does not prove the user belongs to the business. Fix in 2.4 checks membership first. |
| B-dashboard-P1-2 | Confirmed | `experience.module.css:46-48`. |
| B-dashboard-P1-3 `£-552.19` | Confirmed | `format.ts:5`, `accounting/money.ts:22-25`. Fix uses `formatMoney`, not a new `Intl` formatter as the critique suggests. |
| B-dashboard-P1-4 | Confirmed | `page.tsx:58`. |
| B-dashboard-P1-5 | Confirmed | `DashboardSections.tsx:29`. |
| B-dashboard-P1-6 false "Nothing needs you" | Confirmed, **and wider** | `DashboardSections.tsx:27` never reads `unavailableSources`. The Inbox has the same fault, which the critique missed: `inbox/page.tsx:57` and `:64` can show the warning and "Nothing needs you right now." together. Both fixed (2.4, 3.4). |
| B-dashboard-P1-7, P2-1, P2-2, P2-3, P2-5 | Confirmed | `page.tsx:53`, `experience.module.css:1,23,29`. |
| B-dashboard-P2-4 explain links on set-aside | Confirmed, **not buildable here** | Needs new keys in `src/modules/experience/explain.ts` (server). Follow-up, section 12. |
| B-inbox-P1-1 to P1-4, P2-1 to P2-5 | Confirmed | `inbox/page.tsx:52-65`, `InboxItemCard.tsx:21`, `QuestionCard.tsx:25`. The "Undo" of P1-4 is not built: no reversal call was found for a confirmed suggestion and none may be added here. |
| B-inbox-P2-2 ISO dates in titles | Confirmed, **cause not stated** | Titles, "why" and "if skipped" are English literals built in other modules (`profile/registration.ts:43`, `gst/registration.ts:47-68`, `filings`, `payroll`); `InboxSource.list` takes no locale. Dates are reformatted on the client (1.2); translating the sentences is a server follow-up. |
| B-monthly-P1-1, P1-2, P2-1 to P2-5 | Confirmed | `monthly/page.tsx:19-47`. |
| B-monthly-P1-3 English details in Spanish | Confirmed, **proposed fix wrong** | "Pass `locale`" does nothing: the details are English literals in `bank/checks.ts`, `gst/registration.ts`, `payroll/registration.ts`, `ledger/close-checks.ts` and `monthly.ts:60`, behind `CloseCheck.run`, which has no locale. Server follow-up. |
| B-activity-P0-1 | Confirmed, fixed by 00 | Activity is in the More sheet and the sidebar. This plan adds the dashboard link. |
| B-activity-P1-1 | Confirmed, **floor rejected** | "Show the raw event name" breaks the no-raw-key rule. The real fix is in this group's files: 42 audited types have no sentence (4.5). |
| B-activity-P1-2, P1-3, P2-2 to P2-4 | Confirmed | `format.ts:11-13`, `activity.ts:54,92`, `activity/page.tsx:22,44`. "Show older" needs a server cursor: follow-up. The count line is built. |
| B-activity-P2-1 (`<select>` on phones) | **Rejected** | `tests/e2e/experience/members.spec.ts:48` (group F) clicks a button named "Downloads" at phone width, and `Chips` is the foundation pattern. |
| B-explain-P1-1 | Confirmed, **fix incomplete** | `explain.ts:71,83`. `ratePhrase` only handles ratios. The nine rules also hold pounds (`6062.00`), days (`15`) and date codes (`11-30 in the year; 05-31 after; balance 11-30 after`), see `rules-seed.ts:40-93`. Fix in 5.4. |
| B-explain-P1-2, P2-1 to P2-3 | Confirmed | `explain/page.tsx:30-56`. The `?from=` idea is not used: the back link is derived from the figure's area. |
| B-calendar-P1-1 | Confirmed | `measurements.json`: 40 of 52 at 390 and 412, 70 of 95 at 1280. The fix "reuse `.tertiary-button` and `.page-input`" is superseded by the primitives. |
| B-calendar-P1-2 to P1-5, P2-1 to P2-4 | Confirmed | `calendar/page.tsx:52-79,97,125-135`. |
| B-calendar-P1-3 wording "first half 2027" | **Unverified wording** | Manpower keys are an index into a rule list (`obligations.ts:128`), not halves. The label is "first return of 2027" (1.2). |
| B-calendar-P1-6 | Confirmed, **only partly buildable** | `WatchWarning` (`watch.ts:9-19`) carries no URL, so the guidance action cannot become a link. See 7.4. |
| B-profile-P1-1, P1-2, P1-4, P1-5, P2-1 to P2-6 | Confirmed | `profile/page.tsx:71-153`; `measurements.json`: 43 of 61 at 390, 45 of 61 at 412. |
| B-profile-P1-3 "Saved." when nothing can be cleared | Confirmed, **and wider** | Three more cases the critique missed: (a) "Saved." is shown when nothing was sent at all; (b) unticking every takings method sends nothing; (c) the response is computed at today (`service.ts:117,138`), so an answer dated in the future, or before a later answer, snaps back on screen under "Saved.". The proposed fix "send an explicit clear" is not buildable: `invalidAnswer` (`answers.ts:74-94`) rejects an empty value for every key. Fix in 8.4. |

### 1.2 Pure helpers (new, in `src/modules/experience/ui/`)

There is no jsdom, so everything that can be tested without a browser is a pure function with a unit test.

**`format.ts` (existing file, kept).** `invitations/accept/page.tsx` and `settings/members/InvitationsSection.tsx` import `longDate` and `localeHref` from it. Keep the four exports and their signatures; change the bodies:
- `pounds(pence)` returns `formatMoney(pence)`.
- `longDate(isoDate, locale)` returns `formatDate(isoDate.slice(0, 10), locale)`.
- `dateTime(iso, locale)` returns `formatDateTime(iso, locale)`.
- `localeHref` is unchanged.

**`server-text.ts`**
```ts
/** Replaces every YYYY-MM-DD inside a sentence built on the server with formatDate(). Nothing else is changed. */
export function humanizeServerText(text: string, locale: SupportedLocale): string;
```
Regex: `/\b\d{4}-\d{2}-\d{2}\b/g`. A match that is not a real date is left as it is. Used for inbox `title`, `why`, `ifSkipped`, dashboard attention titles and monthly `detail`.

**`period-label.ts`**
```ts
/** The period of an obligation in words, or "" when there is nothing to add. Never returns the key. */
export function periodLabel(kind: string, periodKey: string, locale: SupportedLocale): string;
/** "Class 2 contribution, December 2026": the kind name from profile.kinds, a comma, then periodLabel (omitted when ""). */
export function obligationTitle(kind: string, periodKey: string, locale: SupportedLocale): string;
```
Rules, decided by `kind` first, then the key:

| kind | key shape | en | es |
|---|---|---|---|
| `personal_tax_payment` | `2026-first`, `-second`, `-balance` | `2026, first payment` (word from `profile.periodWords`) | `2026, primer pago` |
| `manpower_return` | `2027-1`, `2027-2`, … | `first return of 2027`, `second return of 2027`; from the third on `return 3 of 2027` | `primera declaración de 2027`, `segunda declaración de 2027`, `declaración 3 de 2027` |
| `business_name_renewal`, `business_licence_renewal` | a full date | `""` | `""` |
| any other | `2026` | `2026` | `2026` |
| any other | `2026-12` | `formatMonth`: `December 2026` | `diciembre de 2026` |
| any other | `2026-Q4` | `Oct to Dec 2026` (short month names from `Intl.DateTimeFormat("en-GB", { month: "short", timeZone: "UTC" })`) | `oct a dic de 2026` (`es-ES`) |
| any other | anything else | `""` | `""` |

An unknown `kind` uses `labelFrom(profile.kinds, kind, "A deadline" / "Una fecha límite")`.

**`rule-display.ts`**
```ts
export function ruleTitle(ruleKey: string, locale: SupportedLocale): string;   // labelFrom(experience.explain.ruleNames, key with "." replaced by "_", fallback)
export function ruleValue(value: string, locale: SupportedLocale): string;
```
`ruleValue`, first match wins: `^(\d+)/(\d+)$` gives a percentage with at most one decimal (`5/100` is `5%`, `65/1000` is `6.5%`); `^\d+\.\d{2}$` gives `formatMoney` of the pence (`6062.00` is `£6,062.00`); `^\d+$` gives `15 days` / `15 días` (`1 day` / `1 día`); otherwise every `MM-DD` token (`/\b(\d{2})-(\d{2})\b/g`) becomes day and short month (`11-30` is `30 Nov` / `30 nov`) and the rest of the text is left as it is. The fallback of `ruleTitle` is "A rule from the official tables" / "Una regla de las tablas oficiales".

**`calendar-groups.ts`**
```ts
export type CalendarGroupId = "overdue" | "soon" | "later" | "done";
export function groupPeriods<P extends { status: string; dueDate: string }>(periods: readonly P[], today: string): Record<CalendarGroupId, P[]>;
```
`done`: status `filed` or `paid`. `overdue`: not done and `dueDate < today`. `soon`: not done and `dueDate` from today to today plus 30 days inclusive. `later`: the rest. Order inside each group is the server's order.

**`profile-save.ts`**
```ts
export interface ProfileSavePlan {
  body: { answers: Array<{ key: string; value: string; effectiveFrom: string }>; yearEnd?: { month: number; day: number }; identifiers: Record<string, string | null> };
  /** How many things the request changes: answers + (year end ? 1 : 0) + identifiers. */
  sent: number;
  /** Keys with a stored answer that the form now holds empty. These cannot be saved. */
  blocked: string[];
  /** Identifier kinds that will be deleted. */
  removed: string[];
}
export function planProfileSave(input: { stored: Answers; values: Answers; storedYearEnd: { month: number; day: number }; yearEnd: { month: string; day: string }; identifiers: Partial<Record<IdentifierKind, string>>; effectiveFrom: string }): ProfileSavePlan;
export function daysInMonth(month: number): number; // 29 for February: a year end has no year
export function normalizeLeadDays(text: string): string; // removes spaces: "30, 7" -> "30,7"
```
The body is built exactly as `profile/page.tsx:71-74` builds it today, with two changes: `reminder_lead_days` goes through `normalizeLeadDays`, and `retail_turnover_pence` is already pence (8.3 converts it). A key is `blocked` when `stored[key]` is a non-empty string and `values[key]` is `""` or missing.

**`ExternalLink.tsx`** (`ButtonLink` has no `target` prop):
```tsx
export function ExternalLink({ href, children, button }: { href: string; children: ReactNode; button?: boolean });
```
Renders `<a href target="_blank" rel="noopener noreferrer">` with the children, a 16 px "opens in a new tab" arrow icon (`aria-hidden`) and `<span class="sr-only"> ({common.newTab})</span>`. With `button` it carries `class="lh-button lh-button-secondary"`; without, `class="lh-button lh-button-quiet"`. Plan 00 defines no link class, so a link that stands on its own is always `ButtonLink variant="quiet"` (a 44 px target) and a link inside a sentence is a plain unclassed `<a>` or `Link`. Request to the foundation owner (section 12): give `ButtonLink` an `external` prop so this file can go.

### 1.3 Page states (the five client pages and the dashboard)

One pattern, from 00 §5.9 and the "loaded flag" of 00 §5.14:

| State | Renders | Copy key |
|---|---|---|
| First load | `LoadingState` with a label naming the thing | `…loading` keys below |
| Load failed | `ErrorState` with retry (calls the page's `load`) | `common.loadErrorTitle`, `common.loadErrorBody`, `common.retry` |
| 403 or 404 | `EmptyState`, action `ButtonLink` to the dashboard | `common.forbiddenTitle`, `common.forbiddenBody`, `common.toHome` |
| Reload after a filter, month or save | the old content stays, wrapped in an element with `aria-busy="true"`; no skeleton, no height jump | |
| Loaded, nothing to show | `EmptyState` (texts per page) | |

A page never shows an error and an empty text together.

### 1.4 Links

- Every in-app link of this group builds its address with `localeHref(path, locale)` from `experience/ui/format.ts`, in client pages as well as server components. Do **not** use `hrefFor` from `useUrlLocale` for links: `withLocale` copies the whole current query onto the target (so `?month=` and `?category=` would leak into every link) and appends `?…` even when the target already has a query (an inbox item's `href` can be `/gst?from=…&to=…`). Client pages still take `locale` from `useUrlLocale()`.
- The element is `next/link` `Link` or `ButtonLink`, so navigation no longer reloads the page. `InboxItemCard`, `QuestionCard`, `DashboardSections` and `ExplainLink` stay free of hooks, so `renderToStaticMarkup` keeps working in the unit tests.
- Monthly and Activity write their own query with `router.replace(localeHref(pathname + "?month=" + month, locale))`, and the same for `category` (no `category` parameter for "Everything").

### 1.4b Labels looked up by a computed key

`t()` returns the dotted path when a key is missing, which would print a raw key. Wherever the key is built from data, read the map and use `labelFrom(map, value, fallback)`:

| Lookup | Map | Fallback en / es |
|---|---|---|
| `dashboard.parts.<key>` | `messages[locale].experience.dashboard.parts` | Another amount / Otro importe |
| `dashboard.assumptions.<key>` | `…dashboard.assumptions` (fill the `{…}` params after the lookup) | the line is not rendered |
| `monthly.steps.<key>` | `…monthly.steps` | Another check / Otra comprobación |
| `monthly.statuses.<status>` | `…monthly.statuses` | Unknown status / Estado desconocido |
| `inbox.urgency.<n>` | `…inbox.urgency` | the text of urgency 1 |
| `activity.filters.<name>` | `…activity.filters` | the text of `other` |

Add the three fallback texts as `dashboard.partUnknown`, `monthly.stepUnknown` and `monthly.statusUnknown`.

### 1.5 Shared copy added to `experience.json` → `common`

Existing keys keep their text unless listed. `common.back` ("Back to the overview") is unused today and is deleted in both files.

| Key | en | es |
|---|---|---|
| `loadErrorTitle` | This could not be loaded | No se pudo cargar |
| `loadErrorBody` | Nothing was lost. Check your connection and try again. | No se ha perdido nada. Revisa tu conexión e inténtalo de nuevo. |
| `forbiddenTitle` | You cannot open this | No puedes abrir esto |
| `forbiddenBody` | Your role in this business does not include this page. Ask the owner if you need it. | Tu rol en este negocio no incluye esta página. Pide acceso al propietario si lo necesitas. |
| `toHome` | Back to Home | Volver a Inicio |
| `newTab` | opens in a new tab | se abre en una pestaña nueva |
| `loading` (changed) | Loading… | Cargando… |

## 2. Dashboard (`/business/<id>`)

Files: `src/app/(app)/business/[businessId]/page.tsx`, `src/modules/experience/ui/DashboardSections.tsx`, new `src/modules/experience/ui/OverviewError.tsx` (client), new `src/modules/experience/ui/BusinessNotOpen.tsx`.

### 2.1 Functions today and after

| # | Function today | After |
|---|---|---|
| F1 | No identity redirects to `/login` | Unchanged |
| F2 | Access denied, not found or inactive redirects to `/portfolio` (locale dropped) | Redirect keeps `?locale=`. A business the user belongs to that is waiting, rejected or paused shows a notice page instead (2.4) |
| F3 | Locale from `?locale=es` | Unchanged; the inline `copy` object moves to `experience.json` → `dashboard` |
| F4 | Hero: eyebrow, `h1` business name, role text, Active or Inactive badge | `PageHeader` with `title` = business name. Under it one line: role through `humanLabel("role", …)` and the `StatusBadge`. No eyebrow, no dark hero |
| F5 | "Add invoice photos" to `/upload` | `PageHeader` `actions`: `ButtonLink variant="primary"`, same text, same target |
| F6 | Overview-failed alert, no retry | `OverviewError`: `ErrorState` with retry that calls `router.refresh()` |
| F7 | Metric "In the bank" with hint | Money row, left card, `data-testid="bank-balance"`, plus a link "Open Bank and cash" |
| F8 | Metric "Profit this year" with date range | Money row, right card, `data-testid="profit"`; label becomes "Loss this year" when negative; plus a link "Open Reports" |
| F9 | "Needs you": count or "Nothing needs you right now.", top 3 titles as text | First card. The three titles are links to each item's own page. A failed source shows a warning instead of the all-clear (2.4) |
| F10 | "Open the inbox" | Same card, `ButtonLink variant="primary"` |
| F11 | "Do the monthly check" | Same card, `ButtonLink` secondary |
| F12 | "Next deadlines": up to 3, or "Nothing is due in the coming year." | Second card; each row is `obligationTitle` and the due date; new link "See the calendar" |
| F13 | "To set aside": Estimate pill, intro, total, parts or "Nothing to set aside…" | Card, `data-testid="set-aside"`; `Badge tone="warning"`; total at `--lh-text-2xl`, `data-testid="set-aside-total"` |
| F14 | "What this assumes" with "Official page" links | `<details class="lh-disclosure">` inside the card, list keeps `data-testid="assumptions"`; links through `ExternalLink` |
| F15 | "Left out" list | Second `<details class="lh-disclosure">` in the same card |
| F16 | Link card "Documents" count | Counters row, left, `Link` to `/documents` |
| F17 | Link card "Invoices needing review" count | Counters row, right, `Link` to `/invoices` |
| F18 | "Recent uploads": file name, ISO time, raw status, or empty state | `DataTable`: File (link to `/documents`), Uploaded (`formatDateTime`), Status (`Badge` with `humanLabel("documentStatus", …)`); `EmptyState` when none |
| F19 | `attention.unavailableSources` computed, never shown | Shown (2.4) |
| F20 | Shell | Plan 00 |
| new | | `ButtonLink variant="quiet"` "See activity" to `/activity` at the foot (00 §13) |

### 2.2 Layout

The root is `<div class={home.page}>`: `display: grid; gap: var(--lh-space-6); max-width: 55rem` (one max width for the whole page, which removes the 20 px misalignment of P2-1). DOM order is the same at every width:

1. `PageHeader` and the role line.
2. `OverviewError` (only when the overview failed).
3. Row A `home.pair`: **Needs you** | **Next deadlines**.
4. Row B `home.figures`: **In the bank** | **Profit this year**.
5. **To set aside** (full width).
6. Row C `home.figures`: **Documents** | **Invoices needing review**.
7. **Recent uploads** (full width).
8. "See activity" link.

| Width | Row A | Rows B and C | Figures |
|---|---|---|---|
| 390, 412 | one column: Needs you, then Next deadlines. With the 56 px header and the page header (title plus full-width primary button), the "Needs you" heading, the count and the first item are in the first screen | **two columns** (`repeat(2, minmax(0, 1fr))`, gap 12 px; each card about 173 px at 390, 184 px at 412) | money `--lh-text-xl` (22 px), counters `--lh-text-xl` |
| 1280 | two columns, `minmax(0, 1.2fr) minmax(0, 1fr)`, gap 24 px, `align-items: start` | two columns, gap 24 px | money `--lh-text-2xl` (28 px), counters `--lh-text-xl` (22 px), so money is larger than counts (P1-7) |

The switch from one to two columns for Row A is at 900 px. Figures use `font-variant-numeric: tabular-nums`, weight 700, colour `--lh-ink`. Every card is `lh-card`. Lists inside a card are plain rows separated by a 1 px `--lh-border` line; no bordered box inside a card (00 §5.14).

- **Needs you** rows: each of the three items is a `Link` filling the row, `min-height: 48px`, title left (through `humanizeServerText`), a chevron right (`aria-hidden`). Below the list: `lh-actions` with the two buttons.
- **Next deadlines** rows: title, then "Due 15 Dec 2026" in `--lh-text-sm` muted. Not links; one `ButtonLink variant="quiet"` under the list: "See the calendar".
- **Money cards**: figure, label (weight 600), hint in `--lh-text-sm` muted, then a `ButtonLink variant="quiet"`.
- **To set aside**: `h2` with the badge beside it, intro, total, part rows (label left, amount right), then the two disclosures. Both are closed by default at every width.
- **Counters**: the whole card is a `Link` (figure over label), `min-height: 72px`; hover changes the border to `--lh-brand`, no lift.
- **Recent uploads**: `DataTable` with `caption` "Recent uploads" (visible, it replaces the `h2`), `primary` column File. Under 640 px it becomes cards (00 §5.8).

### 2.3 Copy

Moves from the inline object to `experience.json` → `dashboard` (existing `dashboard.*` keys keep their text unless listed):

| Key | en | es |
|---|---|---|
| `add` | Add invoice photos | Subir fotos de facturas |
| `loss` | Loss this year | Pérdida de este año |
| `attentionPartial` | We could not check everything, so there may be more than this list shows. | No pudimos comprobarlo todo, así que puede haber más de lo que muestra esta lista. |
| `attentionUnknown` | We could not check what needs you. Open the inbox and try again in a moment. | No pudimos comprobar qué necesita tu atención. Abre la bandeja e inténtalo en un momento. |
| `openBank` | Open Bank and cash | Abrir Banco y efectivo |
| `openReports` | Open Reports | Abrir Informes |
| `seeCalendar` | See the calendar | Ver el calendario |
| `seeActivity` | See activity: who did what, and when | Ver la actividad: quién hizo qué y cuándo |
| `documents` | Documents | Documentos |
| `review` | Invoices needing review | Facturas por revisar |
| `recent` | Recent uploads | Cargas recientes |
| `colFile` | File | Archivo |
| `colUploaded` | Uploaded | Subido |
| `colStatus` | Status | Estado |
| `noRecent` | No uploads yet | Aún no hay cargas |
| `noRecentHint` | Take a photo of an invoice or add one from your computer and it will appear here. | Haz una foto a una factura o súbela desde el ordenador y aparecerá aquí. |
| `active` / `inactive` | Active / Inactive | Activo / Inactivo |
| `assumptionsTitle` (changed) | What this figure assumes | Qué supone esta cifra |
| `notOpen.pendingTitle` | {name} is waiting for approval | {name} está esperando aprobación |
| `notOpen.pendingBody` | We are checking the request. You can open the business as soon as it is approved. Nothing you entered was lost. | Estamos revisando la solicitud. Podrás abrir el negocio en cuanto se apruebe. No se ha perdido nada de lo que escribiste. |
| `notOpen.rejectedTitle` | {name} was not approved | {name} no fue aprobado |
| `notOpen.rejectedBody` | The request for this business was turned down. Contact support if you think this is a mistake. | La solicitud de este negocio fue rechazada. Escribe a soporte si crees que es un error. |
| `notOpen.pausedTitle` | {name} is paused | {name} está en pausa |
| `notOpen.pausedBody` | This business cannot be opened right now. Its records are kept. Contact support to open it again. | Este negocio no se puede abrir ahora mismo. Sus registros se conservan. Escribe a soporte para volver a abrirlo. |
| `notOpen.toPortfolio` | Go to your businesses | Ir a tus negocios |

The "Left out" heading (`dashboard.excludedTitle`) and "Estimate" (`common.estimate`) keep their text; e2e depends on both.

### 2.4 P0 and P1 fixes

- **P1-1 pending business.** In `page.tsx`, in the `catch`: when the error is `AuthorizationError` with code `BUSINESS_ACCESS_DENIED` and `error.reason` is `BUSINESS_PENDING`, `BUSINESS_REJECTED` or `BUSINESS_SUSPENDED` of `BUSINESS_ACCESS_DENIAL_REASONS` (import the constant from `src/modules/tenancy/tenant-context.ts`; do not compare string literals), call `listUserBusinesses(identity, deps, true)`. If the list holds this `businessId`, render `<BusinessNotOpen name={summary.name} reason={…} locale={locale} />`: a root `<div>` with `PageHeader` (title from the table above), a `Notice tone="info"` (`tone="warning"` for rejected) with the body, and a `ButtonLink` to `/portfolio?locale=<locale>`. If the list does not hold it, or for any other handled error, `redirect(`/portfolio?locale=${locale}`)`. The membership check is what stops the page from telling a stranger that a business exists. Whether a waiting business is in the requester's list was not verified; the e2e of 11.2 decides. If it is not, the page keeps redirecting (now with the locale) and you report it under section 12 so group A shows the reason on the portfolio.
- **P1-2 order on a phone.** Layout 2.2: "Needs you" is first, the two money cards share one row.
- **P1-3 money.** `pounds` becomes `formatMoney` (1.2). In the profit card, when `profit.pence < 0`: label `dashboard.loss` and the figure is `formatMoney(Math.abs(pence))`, so the word carries the sign and there is no double negative. Colour stays `--lh-ink` in both cases.
- **P1-4 machine text.** `formatDateTime(upload.createdAt, locale)`; `humanLabel("documentStatus", upload.status, locale)` inside a `Badge` (`neutral`; `warning` for a status that waits for the owner); the file name links to `/documents`.
- **P1-5 affordance.** Attention rows are links to `item.href` (through `localeHref`).
- **P1-6 false reassurance.** In the "Needs you" card:

| `total` | `unavailableSources` | Shown |
|---|---|---|
| 0 | 0 | `dashboard.attentionNone` ("Nothing needs you right now.") |
| over 0 | 0 | count line and the list |
| over 0 | over 0 | `Notice tone="warning"` with `attentionPartial`, then the count line and the list |
| 0 | over 0 | `Notice tone="warning"` with `attentionUnknown`. **The all-clear sentence is not rendered.** |

  The overview-failed alert becomes `OverviewError` with a retry.
- **P1-7 two metric systems.** One card style and the sizes of 2.2.

### 2.5 P2 worth doing

P2-1 (one max width), P2-2 (no hero, `PageHeader` sizes), P2-3 (total at 2xl, the two lists in disclosures with token margins), P2-5 (links on the money cards). P2-4 is a follow-up (section 12).

## 3. Inbox (`/inbox`)

Files: `inbox/page.tsx`, `InboxItemCard.tsx`, `QuestionCard.tsx`, `src/modules/experience/sentence.ts` (one line).

### 3.1 Functions today and after

| # | Function today | After |
|---|---|---|
| F1 | Fetch on mount and locale change; loading, forbidden, error with retry, ready | Same fetch; states of 1.3 |
| F2 | `h1` "Inbox" and intro | `PageHeader`, shorter description |
| F3 | Unavailable-sources warning | `Notice tone="warning"`, same two texts, directly under the header |
| F4 | Questions card: sentence, date, answer buttons that `POST …/bank/suggestions`, "Something else" link to `/movements`, "no suggestion" text | Same card, same call and body. The first 2 questions are shown; a button reveals the rest (3.2) |
| F5 | "N more bank lines are waiting. See all bank lines" | Same, at the foot of the questions card |
| F6 | Save feedback paragraph at the top | Success: toast (3.3). Failure: `Notice tone="error"` inside the question card, above its buttons |
| F7 | Reload after each answer | Same, with the old content kept on screen (1.3) and focus moved (3.4) |
| F8 | Item cards: title, urgency badge and due date, "Why we ask", "If you leave it", "Open" | Same content. Most urgent items are listed first, above the questions; the rest after |
| F9 | Empty card "Nothing needs you right now." and hint | `EmptyState`, only when there are no items, no questions **and no failed source** |
| F10 | "Where the app stops": topic title, body, "Official guidance", "Hand your books to your accountant", note | Same section, last, `aria-labelledby` kept so the region is still named "Where the app stops" |
| F11 | Shell | Plan 00 |

### 3.2 Layout

Root `<div class={home.page}>` (max width 55rem, gap 24 px). Order at every width:

1. `PageHeader`.
2. Source warning (F3).
3. **Most urgent**: `<section>` with `h2` and `<ul aria-label={inbox.urgentList}>` of the items with urgency 3. Rendered only when there is at least one.
4. **Questions** card (`lh-card`, `h2`, intro). Questions 1 and 2 are rendered; when there are more, a `Button variant="secondary" fullWidth` "Show {count} more questions" renders the rest and then disappears. Each question is an `lh-inset` box: the sentence (`--lh-text-lg`, weight 700), the date, the answers.
5. **Also waiting**: `<section>` with `h2` (only when the urgent section is also shown) and `<ul aria-label={inbox.title}>` of the items with urgency 2 and 1.
6. `EmptyState` (F9).
7. **Where the app stops** card.

| Width | Item cards and questions | Answer buttons | Stop topics |
|---|---|---|---|
| 390, 412 | one column, full width | stacked, full width, **12 px gap**, each at least 44 px | one column; the two links stack |
| 1280 | one column, 55rem | a wrapping row, 12 px gap | two columns (`repeat(2, minmax(0, 1fr))`), links in a row |

Item card (`InboxItemCard`), each an `<li class="lh-card">` keeping `data-testid="inbox-item"` and `data-item`:
- Head: the title as `<h3>` (through `humanizeServerText`), then `Badge`: `negative` for urgency 3, `warning` for 2, `neutral` for 1, with the due date after " · " as today.
- Two lines, each `<p>`: the label in weight 600 followed by the sentence, both through `humanizeServerText`. The labels "Why we ask" and "If you leave it" keep their exact text; they are no longer uppercase. The `<dl>` is replaced by these paragraphs.
- `lh-row-actions` with one `ButtonLink` (secondary): `Open<span class="sr-only">: {title}</span>`.
- Urgency 3 cards get a 1 px `--lh-danger` border in place of `--lh-border`. No side stripe.

Question card (`QuestionCard`), keeping `data-testid="statement-question"`, `data-movement` and `role="group"` with the sentence as `aria-label`:
- Links in both cards use `localeHref`, as today.
- Every answer is `Button variant="secondary"`, `disabled` while a save is running (all questions, as today). One tap still saves; no confirmation is added, because the toast names what was saved.
- "Something else" is `ButtonLink variant="quiet"` to `/movements`.
- The stop links: "Official guidance" is `ExternalLink button`; "Hand your books to your accountant" is `ButtonLink` (secondary) when the address starts with `/business/`, and a plain `<a class="lh-button lh-button-secondary" href download>` with the label `stops.handoffDownload` when it starts with `/api/`.

### 3.3 Copy (`experience.json` → `inbox`, `stops`)

| Key | en | es |
|---|---|---|
| `inbox.intro` (changed) | Everything that needs you. The most urgent comes first. | Todo lo que necesita tu atención. Lo más urgente va primero. |
| `inbox.loading` | Loading your inbox… | Cargando tu bandeja… |
| `inbox.urgentTitle` | Most urgent | Lo más urgente |
| `inbox.urgentList` | Most urgent | Lo más urgente |
| `inbox.restTitle` | Also waiting | También pendiente |
| `inbox.questionsIntro` (changed) | Tap the answer that fits. One tap saves it. | Toca la respuesta que encaje. Con un toque se guarda. |
| `inbox.showMore` | Show {count} more questions | Mostrar {count} preguntas más |
| `inbox.showMoreOne` | Show 1 more question | Mostrar 1 pregunta más |
| `inbox.moreOne` | 1 more bank line is waiting. | Espera 1 línea más del banco. |
| `inbox.savedAs` | Saved as {label}. | Guardado como {label}. |
| `inbox.savedMatch` | Saved. Matched with {label}. | Guardado. Emparejado con {label}. |
| `inbox.notAllowed` | Your role can look at this but cannot answer it. | Tu rol puede ver esto, pero no responderlo. |
| `inbox.saveError` (changed) | That was not saved. Try again. | No se guardó. Inténtalo de nuevo. |
| `inbox.emptyAfterAnswers` | That was the last question. | Esa era la última pregunta. |
| `stops.handoffDownload` | Download a pack for your accountant | Descargar un paquete para tu contador |

`inbox.saved` is deleted. `inbox.more` is used for 2 or more, `inbox.moreOne` for 1 (today "1 more bank lines are waiting").

### 3.4 P0 and P1 fixes

- **P1-1 order.** Layout 3.2: urgent items, then questions, then the rest.
- **P1-2 feedback far from the button.** `useToast().show(…)` with `inbox.savedAs` when `chosen.kind === "heading"` and `inbox.savedMatch` when it is `"item"`. A 403 from the save shows `inbox.notAllowed` in place of `inbox.saveError`. On failure the page keeps `{ movementId, text }` and the matching `QuestionCard` gets an `error` prop, rendered as `Notice tone="error"` directly above its answers.
- **P1-3 focus lost.** `QuestionCard` gets `ref` forwarding to its first answer button. After a successful reload: focus the first answer of the question that now stands where the answered one stood; if there is none, the first question; if there are no questions left, focus the "Also waiting" `h2`, or the `EmptyState` title, each with `tabIndex={-1}`. When the last question was answered and items remain, the toast is followed by nothing else; `inbox.emptyAfterAnswers` is the `sr-only` text of a `role="status"` paragraph so a screen reader hears it.
- **P1-4 one tap, 8 px apart, three filled buttons.** 12 px gap; all answers secondary (also required by "one primary per view"); the toast says what was saved, so a wrong tap is seen at once. No undo (1.1). That the category can be changed afterwards on another page was not verified, so the toast does not promise it.
- **False reassurance in the inbox (found in planning).** The empty state is rendered only when `items.length === 0 && questions.length === 0 && unavailableSources === 0`. With a failed source and nothing else, the page shows the warning and the stop card, and no all-clear.
- **Amounts in questions.** `sentence.ts:11`: replace `` `£${formatPence(question.amountPence)}` `` with `formatMoney(question.amountPence)` (relative import of `src/ui/format`), so `£1250.00` reads `£1,250.00`. This is the one edit outside the UI folders; `£240.00` and the unit test's sentence stay the same.

### 3.5 P2 worth doing

P2-1 ("Open: {title}" for screen readers), P2-2 (dates through `humanizeServerText`; telling two "Check the invoice from …" items apart needs the server, follow-up), P2-3 (new-tab notice, download label), P2-5 (`LoadingState`, a way back from "forbidden"). P2-4 is done by type only: the labels become inline and lose the uppercase; nothing is hidden.

## 4. Monthly check (`/monthly`)

File: `monthly/page.tsx`.

### 4.1 Functions today and after

| # | Function today | After |
|---|---|---|
| F1 | Fetch, default month = last finished; loading, forbidden, error without retry | Same call; states of 1.3 with retry; a guard against late responses |
| F2 | `h1` and intro | `PageHeader` |
| F3 | Month field; a valid value refetches | `Field` + `TextInput type="month"`, with "Previous month" and "Next month" buttons; the month is kept in the URL as `?month=YYYY-MM` |
| F4 | Summary line | `Notice`: `success` when in order, `warning` (not error) when steps are open |
| F5 | Step list: title, status badge, detail | Same, `data-testid="monthly-step"` and `data-status` kept; each open step gets a link to the page that resolves it |
| F6 | "There are no checks to run yet." | `EmptyState` |
| F7 | "Open the inbox" when not all done | Same, `ButtonLink variant="primary"` after the list |
| F8 | Shell | Plan 00 |

### 4.2 Layout

Root `<div class={home.page}>`, max width 45rem. Order: `PageHeader`; month row; summary `Notice`; step list; inbox button.

- Month row (`home.monthRow`): `Button iconOnly` "‹" (`aria-label` `monthly.previous`), the `Field`, `Button iconOnly` "›" (`aria-label` `monthly.next`), aligned to the bottom of the input. The next button is disabled when the shown month is the current calendar month. At 390 and 412 the field fills the space between the two 44 px buttons; at 1280 the field is 16rem wide and the row is left-aligned.
- Step: `<li class="lh-card">`: head row with the title as `<h2 class={home.stepTitle}>` (`--lh-text-md`, weight 700) and the `Badge` (`warning` for open, `positive` for done, `neutral` for not needed); the detail through `humanizeServerText`; for open steps an `lh-row-actions` with one `ButtonLink` (secondary).
- Same single column at 390, 412 and 1280.

Link of each open step (label = `monthly.goTo` with the frozen nav label of the target):

| Step key | Target | en label | es label | Checked in source |
|---|---|---|---|---|
| `bank_covered` | `/movements/import` | Import a bank statement | Importar un extracto | yes: the statement import page |
| `tray_empty` | `/inbox` | Go to Inbox | Ir a Bandeja | yes: the bank questions |
| `bank_reconciled` | `/bank` | Go to Bank and cash | Ir a Banco y efectivo | yes: `bank/page.tsx` is the only page with the reconcile action (the critique's `/movements` is wrong) |
| `loans_split` | `/bank` | Go to Bank and cash | Ir a Banco y efectivo | yes: loans are on `bank/page.tsx` |
| `payroll_tied` | `/payroll` | Go to Staff pay | Ir a Nóminas | yes: pay runs are posted there |
| `suspense_nil` | `/movements` | Go to Movements | Ir a Movimientos | **no**: the check says "Give each of those payments a category" (`ledger/close-checks.ts`); which page does that was not confirmed |
| `ledger_in_step` | `/ledger` | Go to Books | Ir a Libros | **no**: the check says "Run the books update"; no control with that name was found |

For the two unconfirmed rows: open the target page in the running app. If it has the action the sentence names, keep the link. If not, render no link for that step and list it in your report; do not guess another page.

### 4.3 Copy (`experience.json` → `monthly`)

| Key | en | es |
|---|---|---|
| `loading` | Loading the monthly check… | Cargando la revisión mensual… |
| `previous` | Previous month | Mes anterior |
| `next` | Next month | Mes siguiente |
| `monthHint` | Year and month, for example 2026-11. | Año y mes, por ejemplo 2026-11. |
| `goTo` | Go to {page} | Ir a {page} |
| `importStatement` | Import a bank statement | Importar un extracto |
| `emptyTitle` | No checks to run yet | Aún no hay revisiones que hacer |
| `emptyBody` | Checks appear once the business has bank accounts or statements. | Las revisiones aparecen cuando el negocio tiene cuentas de banco o extractos. |

`monthly.empty` is deleted (replaced by the two keys above). All other `monthly.*` texts stay.

### 4.4 P0 and P1 fixes

- **P1-1 dead ends.** The link table of 4.2.
- **P1-2 wrong month.** `load` moves into a `useEffect` keyed on `[businessId, month]` with the `current` flag pattern of `activity/page.tsx:21-33`. The month comes from `useSearchParams().get("month")`; the field and the two buttons call `router.replace` as in 1.4. While a month loads the list stays, with `aria-busy="true"`.
- **P1-3 English details in Spanish.** Not fixable in this group (1.1). `humanizeServerText` fixes the ISO dates in them. Follow-up in section 12.

### 4.5 P2 worth doing

P2-1 (buttons and a hint; `monthHint` is shown as the `Field` hint, which is also what a browser without a month picker needs), P2-2 (warning tone), P2-3 (neutral badge for "Not needed"), P2-4 (step titles are headings), P2-5 (retry).

## 5. Activity (`/activity`)

File: `activity/page.tsx`.

### 5.1 Functions today and after

| # | Function today | After |
|---|---|---|
| F1 | Fetch on mount and on filter change, safe against late responses; loading, forbidden, error without retry | Same; states of 1.3 with retry; the list stays while a filter loads |
| F2 | `h1` and intro | `PageHeader` |
| F3 | Nine filter buttons with `aria-pressed`, group named "Show" | `Chips` with `label` "Show" and the same nine options and texts; the choice is kept in the URL as `?category=` |
| F4 | Entries newest first: sentence, actor, time | Same, grouped under day headings; `data-testid="activity-entry"` and `data-category` kept; time in Jersey time |
| F5 | "Nothing has happened yet." | Two `EmptyState` texts: nothing yet, or nothing in this filter (with "Show everything") |
| F6 | At most 200 entries, silently | A line says so when 200 are shown |
| F7 | Shell | Plan 00; plus the new link from the dashboard |

### 5.2 Layout

Root `<div class={home.page}>`, max width 45rem. Order: `PageHeader`; `Chips`; cap line (only when `entries.length === 200`); day groups.

- Day group: `<section>` with an `<h2 class={home.dayHeading}>` (`--lh-text-sm`, weight 700, muted): `activity.today`, `activity.yesterday`, else `formatDate` of the day. The day of an entry is its date in `Europe/London`: take it from `new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/London" }).format(new Date(entry.at))`, which gives `YYYY-MM-DD`.
- Entry: `<li>` row (rows separated by a 1 px line inside one `lh-card` per day): the sentence (weight 600), then `{actor} · <time dateTime={entry.at}>{formatDateTime(entry.at, locale)}</time>` in `--lh-text-sm` muted.
- 390 and 412: chips wrap (three rows at 390; this is kept, see 1.1). 1280: chips on one or two rows. The list is one column at every width.

### 5.3 Copy (`experience.json` → `activity`)

| Key | en | es |
|---|---|---|
| `loading` | Loading the activity… | Cargando la actividad… |
| `today` | Today | Hoy |
| `yesterday` | Yesterday | Ayer |
| `capped` | Showing the latest 200 entries. Older ones are kept but not listed here. | Se muestran las 200 entradas más recientes. Las anteriores se conservan, pero no se listan aquí. |
| `emptyTitle` | Nothing has happened yet | Todavía no ha pasado nada |
| `emptyBody` | Every change in this business will be listed here with who made it. | Aquí aparecerá cada cambio en este negocio y quién lo hizo. |
| `emptyFilterTitle` | Nothing in this filter | No hay nada con este filtro |
| `emptyFilterBody` | There are other entries. Show everything to see them. | Hay otras entradas. Muestra todo para verlas. |
| `showAll` | Show everything | Mostrar todo |
| `someone` (changed) | A team member | Alguien del equipo |

`activity.empty` is deleted.

### 5.4 P0 and P1 fixes

- **P0-1 not reachable.** Fixed by plan 00 (More sheet, sidebar). This plan adds the dashboard link (2.1).
- **P1-1 entries that say nothing.** Add the sentences of 5.5 under `activity.types`. The server already looks the type up there (`activity.ts:84`), so no code changes. Then run, from the repository root, `grep -rhoE "(type|auditType): \"[a-z_]+\"" src/modules src/app | sort -u` and add a sentence in both files for any audited type that still has none; report those in your summary.
- **P1-2 UTC.** `formatDateTime` (1.2).
- **P1-3 silent cap.** The `capped` line. "Show older" is a follow-up.

### 5.5 New `activity.types` sentences

| Type | en | es |
|---|---|---|
| `account_confirmed_unused` | A bank account was marked as not used in a period. | Se marcó una cuenta bancaria como no usada en un periodo. |
| `account_heading_imported` | Categories were imported. | Se importaron categorías. |
| `account_heading_renamed` | A category was renamed. | Se cambió el nombre de una categoría. |
| `account_heading_activated` | A category was switched on. | Se activó una categoría. |
| `account_heading_deactivated` | A category was switched off. | Se desactivó una categoría. |
| `account_template_imported` | The workbook template was imported. | Se importó la plantilla del libro. |
| `business_requested` | The business was requested. | Se solicitó el negocio. |
| `cash_counted` | The cash was counted. | Se contó el efectivo. |
| `category_created` | An invoice category was added. | Se añadió una categoría de facturas. |
| `coding_rule_created` | A rule for bank lines was added. | Se añadió una regla para las líneas del banco. |
| `contact_merged` | Two contacts were merged into one. | Se unieron dos contactos en uno. |
| `distribution_recorded` | A payment to the owners was recorded. | Se registró un pago a los propietarios. |
| `filing_input_identifier_read` | A tax number was viewed for a filing. | Se consultó un número fiscal para una presentación. |
| `filing_input_saved` | Details for a filing were saved. | Se guardaron datos para una presentación. |
| `filing_pack_approved` | A filing was approved. | Se aprobó una presentación. |
| `filing_pack_built` | A filing was prepared. | Se preparó una presentación. |
| `filing_pack_exported` | A filing was downloaded. | Se descargó una presentación. |
| `filing_recorded_filed` | A filing was marked as filed. | Se marcó una presentación como presentada. |
| `filing_recorded_paid` | A filing was marked as paid. | Se marcó una presentación como pagada. |
| `financial_year_created` | A year was added. | Se añadió un ejercicio. |
| `financial_year_dates_updated` | The dates of a year were changed. | Se cambiaron las fechas de un ejercicio. |
| `financial_year_closed` | A year was closed. | Se cerró un ejercicio. |
| `gst_correction_recorded` | A GST correction was recorded. | Se registró una corrección de GST. |
| `gst_correction_reported` | A GST correction was reported to Revenue Jersey. | Se comunicó una corrección de GST a Revenue Jersey. |
| `handoff_exported` | A pack for the accountant was downloaded. | Se descargó un paquete para el contador. |
| `join_request_approved` | A request to join was approved. | Se aprobó una solicitud de acceso. |
| `join_request_rejected` | A request to join was turned down. | Se rechazó una solicitud de acceso. |
| `ledger_account_added` | A category was added to the books. | Se añadió una categoría a los libros. |
| `ledger_account_renamed` | A category in the books was renamed. | Se cambió el nombre de una categoría de los libros. |
| `ledger_adjustment_recorded` | A correction was added to the books. | Se añadió una corrección a los libros. |
| `ledger_heading_mapped` | An invoice category was linked to the books. | Se vinculó una categoría de facturas con los libros. |
| `loan_created` | A loan was added. | Se añadió un préstamo. |
| `loan_repayment_split` | A loan repayment was split into capital and interest. | Se separó una cuota de préstamo en capital e intereses. |
| `money_account_created` | A bank or cash account was added. | Se añadió una cuenta de banco o efectivo. |
| `money_account_opening_balance_set` | The starting balance of an account was set. | Se fijó el saldo inicial de una cuenta. |
| `movement_kind_set` | A movement was given a type. | Se asignó un tipo a un movimiento. |
| `ownership_transferred` | The business was passed to a new owner. | El negocio pasó a un nuevo propietario. |
| `project_created` | A project was added. | Se añadió un proyecto. |
| `sales_bad_debt_relief_accepted` | GST relief on an unpaid sales invoice was accepted. | Se aceptó la devolución de GST de una factura de venta impagada. |
| `statement_balances_set` | The balances of a bank statement were entered. | Se introdujeron los saldos de un extracto. |
| `statement_evidence_attached` | A bank statement file was attached. | Se adjuntó el archivo de un extracto. |
| `statement_period_reconciled` | A statement period was matched with the records. | Se cuadró un periodo de extracto con los registros. |

## 6. Explain (`/explain/<figureKey>`)

Files: `explain/[figureKey]/page.tsx`, `ExplainLink.tsx`.

### 6.1 Functions today and after

| # | Function today | After |
|---|---|---|
| F1 | Fetch; loading, missing (404 or 403), error without retry | Same; `LoadingState`; missing is an `EmptyState` with a way back; error has a retry |
| F2 | `h1` "How was this worked out?" | `PageHeader`: same title, `description` = the name of the figure, `back` = the page the figure is on |
| F3 | Sentence card, `data-testid="explain-sentence"` | Same, first on the page |
| F4 | Primary button "Official page" (first rule's source, new tab) | Same place and target, `ExternalLink button` |
| F5 | "The rules behind it": name, Value, From, Read on, "Official page" link | Same; the name through `ruleTitle`, the value through `ruleValue`, dates through `formatDate`; the link reads "Official page for this rule" |
| F6 | Not-advice footnote | Same |
| F7 | `ExplainLink` beside a figure; unknown key renders nothing | Same props and behaviour; a `Link` with a 44 px target |
| F8 | Shell | Plan 00 (no nav highlight, 00 §3.1) |

### 6.2 Layout

Root `<div class={home.page}>`, max width 45rem, one column at 390, 412 and 1280.

1. `PageHeader`. `back`: `{ href, label }` by the figure's area, taken from `explanation.area` when loaded and from the key's prefix before that (`gst.` → `/gst`, "GST"; `yearend.` → `/year-end`, "Year end" / "Cierre del año"; `payroll.` → `/payroll`, "Staff pay" / "Nóminas"; anything else → the dashboard, "Home" / "Inicio"). The labels are the frozen nav labels, read from `messages[locale].gst.nav.gst`, `.yearend.nav.yearEnd`, `.payroll.nav.payroll`.
2. Sentence card (`lh-card`): the sentence at `--lh-text-lg`, weight 700; then the F4 link.
3. Rules card (`lh-card`, `h2`): each rule is an `lh-inset` box with an `<h3>` title and a `<dl>` laid out as label left, value right (two columns, `minmax(7rem, auto) 1fr`); labels are `--lh-text-sm`, weight 600, muted, normal case. Then the rule's link (`ExternalLink` without `button`, quiet style).
4. Footnote, `--lh-text-sm` muted.

`ExplainLink`: `<Link class={home.explainLink}>` with `display: inline-flex; align-items: center; min-height: var(--lh-target); min-width: var(--lh-target); font-size: var(--lh-text-sm); color: var(--lh-brand)`, text unchanged. It is used inside a table cell on the GST page (`gst/page.tsx:180`), where the inline-link exemption of the 44 px gate does not apply; the explicit target makes it pass on every host page. Its props do not change, so groups D and E need no edit.

### 6.3 Copy (`experience.json` → `explain`)

| Key | en | es |
|---|---|---|
| `loading` | Loading the explanation… | Cargando la explicación… |
| `ruleSource` | Official page for this rule | Página oficial de esta regla |
| `notFoundTitle` | Nothing to explain here | Aquí no hay nada que explicar |
| `notFound` (kept, now the body) | There is nothing to explain for this figure. | No hay nada que explicar para esta cifra. |
| `days` / `day` | {count} days / 1 day | {count} días / 1 día |
| `ruleFallback` | A rule from the official tables | Una regla de las tablas oficiales |

`explain.ruleNames` (keys are the rule key with `.` replaced by `_`, because `t()` splits on dots):

| Key | en | es |
|---|---|---|
| `gst_standard_rate` | GST standard rate | Tipo general de GST |
| `gst_return_due` | When a GST return is due | Cuándo vence la declaración de GST |
| `tax_self_employed_payment_dates` | Payment dates for the self-employed | Fechas de pago para autónomos |
| `tax_capital_allowance_rate` | Capital allowance rate | Tipo de amortización fiscal |
| `employer_return_due_days` | When the employer return is due | Cuándo vence la declaración de empleador |
| `employer_default_itis_rate` | Income tax rate when there is no rate notice | Tipo de impuesto cuando no hay aviso de tipo |
| `contributions_class1_primary_rate` | Employee's social security rate | Tipo de seguridad social del empleado |
| `contributions_class1_secondary_rate` | Employer's social security rate | Tipo de seguridad social del empleador |
| `contributions_standard_limit_monthly` | Monthly earnings limit for social security | Límite mensual de ingresos para la seguridad social |

`explain.figureNames` (keys as in `explain.figures`):

| Key | en | es |
|---|---|---|
| `gst_box_1` … `gst_box_8` | GST return, box 1 … box 8 | Declaración de GST, casilla 1 … casilla 8 |
| `gst_settlement` | GST return, the result | Declaración de GST, el resultado |
| `yearend_profit` | Year end, profit | Cierre del año, beneficio |
| `yearend_add_back` | Year end, costs added back | Cierre del año, gastos que se suman de nuevo |
| `yearend_allowances` | Year end, capital allowances | Cierre del año, amortización fiscal |
| `yearend_losses` | Year end, losses used | Cierre del año, pérdidas usadas |
| `yearend_taxable` | Year end, taxable profit | Cierre del año, beneficio imponible |
| `yearend_stock_closing` | Year end, closing stock | Cierre del año, stock final |
| `yearend_cost_of_goods_sold` | Year end, cost of goods sold | Cierre del año, coste de lo vendido |
| `yearend_asset_book_value` | Year end, book value of assets | Cierre del año, valor en libros de los activos |
| `yearend_unpaid_owed` | Year end, bills you still owed | Cierre del año, facturas que aún debías |
| `yearend_unpaid_owed_to_you` | Year end, invoices still owed to you | Cierre del año, facturas que aún te debían |
| `payroll_gross` | Staff pay, pay before deductions | Nóminas, paga antes de deducciones |
| `payroll_tax` | Staff pay, income tax | Nóminas, impuesto sobre la renta |
| `payroll_contributions` | Staff pay, employee's social security | Nóminas, seguridad social del empleado |
| `payroll_employer` | Staff pay, your social security | Nóminas, tu seguridad social |
| `payroll_net` | Staff pay, pay to staff | Nóminas, paga al personal |

Write the eight box keys out one by one in the JSON. A figure key with no name shows no description.

### 6.4 P0 and P1 fixes

- **P1-1 raw rule keys and `5/100`.** `ruleTitle` and `ruleValue` (1.2). The page never prints `rule.name` or an unformatted ratio.
- **P1-2 dead end, no figure name.** `PageHeader` `back` and `description` (6.2).

### 6.5 P2 worth doing

P2-1 (different labels for the two kinds of link, new-tab notice), P2-2 (one `h1` size, from `PageHeader`), P2-3 (retry, way back).

## 7. Calendar (`/calendar`)

File: `calendar/page.tsx`; `calendar.module.css` is deleted.

### 7.1 Functions today and after

| # | Function today | After |
|---|---|---|
| F1 | Fetch; loading, error, forbidden (no retry) | Same; states of 1.3 |
| F2 | Eyebrow, `h1` "Calendar", intro | `PageHeader` (no eyebrow) |
| F3 | Watch warnings: message, sales and limit, action pills that do nothing | `Notice tone="warning"` per warning: message as title, the two figures through `formatMoney`, then "What you can do" as a list (7.4) |
| F4 | "Send today's reminders"; success text; no failure branch | `Button` secondary with `busy`; a hint says who gets them; success toast; failure `Notice` |
| F5 | Link "Change the business profile" | Same, `ButtonLink variant="quiet"` beside the reminders block |
| F6 | Period list: title, due date, "Overdue", status badge, where, fee, window, filed or paid date and reference | Same content in four groups (7.2); titles through `obligationTitle`; dates through `formatDate`; money through `formatMoney` |
| F7 | Per-period form: status, "Filed on" or "Paid on", "Reference", "Save", inline result | Same fields and the same `PATCH` body, inside an "Update status" disclosure on each row |
| F8 | "Nothing falls due in this period." | `EmptyState` with a link to the profile |
| F9 | Disclaimer | Same, last |
| F10 | Shell | Plan 00 |

### 7.2 Layout

Root `<div class={home.page}>` (no `<main>`, no `page-card` wrapper), max width 55rem. Order: `PageHeader`; warnings; reminders block; the four groups; disclaimer.

Groups, from `groupPeriods(data.periods, data.today)`. A group with no rows is not rendered.

| Group | Heading (`h2`) | Rendering |
|---|---|---|
| `overdue` | Overdue (count) | open list |
| `soon` | Next 30 days (count) | open list |
| `later` | `<details class="lh-disclosure">` with summary "Later (count)" | closed |
| `done` | `<details class="lh-disclosure">` with summary "Filed or paid (count)" | closed |

When `overdue` and `soon` are both empty and `later` has rows, `later` is rendered open (`open` attribute), so the page is never a row of closed boxes.

Row (`<li class="lh-card">`; overdue rows get a 1 px `--lh-danger` border):
- Head: `<h3>` = `obligationTitle(kind, periodKey, locale)` at `--lh-text-lg`; beside it the `Badge` with `labelFrom(profile.status, period.status, …)`: `positive` for filed and paid, `warning` for approved and ready to review, `neutral` otherwise.
- Due line: "Due 15 Dec 2026", and for overdue rows a `Badge tone="negative"` "Overdue".
- Facts as a `<dl>` (label left, value right): Where, Fee, the annual-confirmation window, "Filed on … , reference …", "Paid on … , reference …", each only when it exists, as today. An unknown authority shows `calendar.authorityUnknown`, never the key.
- `<details class="lh-disclosure">` with summary "Update status": the form. `Field` + `Select` for the status (six options); when the draft is `filed` a `Field` + `TextInput type="date"` "Filed on" with the hint `calendar.todayHint`; when `paid` the same for "Paid on"; for both a `Field optional` + `TextInput` "Reference" (`maxLength={200}`); a `Notice tone="error"` directly above the button when the save failed; `Button variant="secondary"` "Save" with `busy`, `busyLabel` and `<span class="sr-only">: {title}</span>`. The disclosure stays open while its draft differs from the stored status.

| Width | Row head | Facts | Form |
|---|---|---|---|
| 390, 412 | title, then badge under it | one fact per line, label over value when the value is long | fields stacked, button full width |
| 1280 | title left, badge right | two columns of facts | fields in a wrapping row (`home.inlineForm`: `display: flex; flex-wrap: wrap; gap: 12px 16px; align-items: end`), each field 14rem wide |

Reminders block (`lh-card`): the button, the hint under it, and the profile link. At 1280 the profile link sits at the right end of the same row.

### 7.3 Copy (`profile.json`)

| Key | en | es |
|---|---|---|
| `calendar.loading` (changed) | Loading the calendar… | Cargando el calendario… |
| `calendar.groups.overdue` | Overdue ({count}) | Vencidas ({count}) |
| `calendar.groups.soon` | Next 30 days ({count}) | Próximos 30 días ({count}) |
| `calendar.groups.later` | Later ({count}) | Más adelante ({count}) |
| `calendar.groups.done` | Filed or paid ({count}) | Presentadas o pagadas ({count}) |
| `calendar.update` | Update status | Cambiar el estado |
| `calendar.todayHint` | Today is filled in. Change it if it was another day. | Está puesta la fecha de hoy. Cámbiala si fue otro día. |
| `calendar.saving` | Saving… | Guardando… |
| `calendar.savedAs` | Saved. {title} is now "{status}". | Guardado. {title} ahora está «{status}». |
| `calendar.saveErrorTitle` | The status was not changed | No se cambió el estado |
| `calendar.remindHint` | Sends an email to the owner, managers and bookkeepers about anything that is due soon and not yet filed or paid. | Envía un correo al propietario, a los gestores y a quienes llevan las cuentas sobre lo que vence pronto y aún no está presentado ni pagado. |
| `calendar.reminding` | Sending… | Enviando… |
| `calendar.remindedOne` | 1 reminder sent. | 1 recordatorio enviado. |
| `calendar.remindedNone` | Nothing was due for a reminder today. | Hoy no había nada que recordar. |
| `calendar.remindError` | The reminders were not sent. Try again in a moment. | No se enviaron los recordatorios. Inténtalo de nuevo en un momento. |
| `calendar.emptyTitle` | Nothing falls due in the next 12 months | No vence nada en los próximos 12 meses |
| `calendar.emptyBody` | If that looks wrong, check the answers in the business profile. | Si no te cuadra, revisa las respuestas del perfil del negocio. |
| `calendar.authorityUnknown` | Another office | Otro organismo |
| `calendar.kindUnknown` | A deadline | Una fecha límite |
| `calendar.statusUnknown` | Unknown status | Estado desconocido |
| `watch.whatYouCanDo` | What you can do | Qué puedes hacer |
| `watch.actions.continue` (changed) | Keep using this app as you do now | Seguir usando esta app como hasta ahora |
| `watch.actions.review_registration` (changed) | Read the official GST guidance on gov.je | Leer la guía oficial de GST en gov.je |
| `watch.openFilings` | Go to Filings | Ir a Declaraciones |
| `errors.BUSINESS_ACCESS_DENIED` | You do not have access to this business. | No tienes acceso a este negocio. |
| `errors.INSUFFICIENT_CAPABILITY` | Your role can look at this but cannot change it. | Tu rol puede ver esto, pero no cambiarlo. |
| `errors.INACTIVE_BUSINESS` | This business is paused, so nothing can be changed. | Este negocio está en pausa, así que no se puede cambiar nada. |
| `errors.INVALID_ANSWER` | One of the answers is not valid. Check the fields and try again. | Una de las respuestas no es válida. Revisa los campos e inténtalo de nuevo. |
| `errors.INVALID_REQUEST` | That could not be read. Reload the page and try again. | No se pudo leer. Recarga la página e inténtalo de nuevo. |
| `errors.GST_SCHEME_NOT_ALLOWED` | That GST scheme cannot start on this date. Choose another date or scheme. | Ese régimen de GST no puede empezar en esta fecha. Elige otra fecha u otro régimen. |
| `errors.INVALID_RANGE` | Those dates are not valid. | Esas fechas no son válidas. |
| `errors.INVALID_TRANSITION` | The status cannot go straight to that step. It has to be approved first, and only an owner or manager can move it back. | El estado no puede pasar directamente a ese paso. Antes tiene que aprobarse, y solo un propietario o gestor puede devolverlo atrás. |
| `errors.PERIOD_NOT_FOUND` | This deadline no longer exists. Reload the calendar. | Esta fecha límite ya no existe. Recarga el calendario. |
| `errors._unknown` | Something went wrong. Try again in a moment. | Algo salió mal. Inténtalo de nuevo en un momento. |

`calendar.reminded` is kept for 2 or more. `calendar.saved`, `calendar.saveError`, `calendar.eyebrow` and `calendar.empty` are deleted. `profile.errors` is a new top-level section used by Calendar and Profile through `labelFrom(copy.errors, code, copy.errors._unknown)`; a failed response without a code uses `_unknown`, and a 403 without a code uses `INSUFFICIENT_CAPABILITY`. The `{reason}` code is never printed.

### 7.4 P0 and P1 fixes

- **P1-1 bare controls.** Every control is a primitive (7.2). Target: 0 of the 40 (390, 412) and 70 (1280) small targets, 0 of the 18 and 33 small inputs.
- **P1-2 flat list.** Groups and the "Update status" disclosure.
- **P1-3 raw period keys.** `obligationTitle`; the row title is an `h3` at 18 px against a 28 px `h1` under 640 px (ratio 1.56).
- **P1-4 silent failures.** `save` and `remind` are wrapped in `try`/`catch`; each has its own `busy` flag (per period id for `save`), so a second tap cannot double-send. Save success: toast `calendar.savedAs`, then reload with the list kept on screen. Save failure (response not ok, or the request threw): the row's `Notice` with `calendar.saveErrorTitle` and the mapped sentence. Remind success: toast (`remindedNone` for 0, `remindedOne` for 1, `reminded` otherwise). Remind failure: `Notice tone="error"` directly above the button, with `errors.INSUFFICIENT_CAPABILITY` for a 403 and `calendar.remindError` otherwise.
- **P1-5 forty identical controls.** The `sr-only` title in every Save button; each status `Field` gets `aria-describedby` pointing at the row's `h3` id as well as its own hint.
- **P1-6 warning actions.** They become a list under "What you can do": `continue` is plain text; `export_handoff_pack` is the text followed by a `Link` "Go to Filings" (`/filings`, where the pack is exported; same target as the inbox stop card's fallback); `review_registration` is plain text, because the warning carries no address. An unknown action key is not rendered. The warning is a `Notice`, not a `<section aria-label>`, so the extra landmarks go.

### 7.5 P2 worth doing

P2-1 (the `todayHint`; the default stays today, because "I filed it just now" is the common case), P2-2 (`remindHint`; the recipients were verified in `reminders.ts:10,18-26`), P2-3 (root `<div>`, no region per warning), P2-4 (one card style).

## 8. Business profile (`/profile`)

File: `profile/page.tsx`; `profile.module.css` is deleted.

### 8.1 Functions today and after

| # | Function today | After |
|---|---|---|
| F1 | Fetch; loading, error, forbidden | Same; states of 1.3 |
| F2 | Result box: profile code and "The app can prepare your filings.", or the unsupported variant | `Notice tone="success"`, or `tone="error"` when unsupported, same texts; it has `tabIndex={-1}` and receives focus after a save |
| F3 | "Applies from" date, required, default today | Same field, moved to the save block with a hint |
| F4 | "The business": year end (two number inputs), legal form, trading name, start date, licence | Open section; year end is two `Select`s (month names, days) |
| F5 | "GST": four fields | Open section |
| F6 | "People": employer | Disclosure |
| F7 | "Company": seven fields | Disclosure, rendered when the legal form is "Company" or any of its seven keys has a stored answer; retail turnover is asked in pounds |
| F8 | "How you are paid": four takings methods, stock, vehicles, home | Disclosure; the methods have translated labels |
| F9 | "Things the app does not support": seven selects | Disclosure |
| F10 | "Renewal dates": two dates | Disclosure |
| F11 | "Reminders": lead days | Disclosure; the field accepts a comma on every phone keyboard |
| F12 | "Identifiers": six inputs, masked stored value as placeholder, "Remove" toggle | Disclosure; the stored value is shown as text; "Remove" is outside the label, says what will happen and is confirmed on save |
| F13 | "Save answers" (`PUT`), "Saved." or an error with a code | Same request built by `planProfileSave`; honest messages (8.4) |
| F14 | Link "Calendar" | Same, in the save block |
| F15 | Shell | Plan 00 |

### 8.2 Layout

Root `<div class={home.page}>` (no `<main>`, no outer `page-card`), max width 55rem. Order: `PageHeader`; result `Notice`; the `<form>`: sections; save block.

Sections. "The business" and "GST" are `<fieldset class="lh-card">` with a `<legend>` styled as an `h2` (`--lh-text-xl`). Every other section is `<details class="lh-disclosure">` whose summary reads "{section} · {answered} of {total} answered" and whose content is a `<fieldset>` with an `sr-only` legend. Counting: a key counts as answered when its form value is not empty; for identifiers, when a value is stored or typed. A disclosure that contains a field with an error is opened before `focusFirstInvalid` runs.

Fields inside a section sit in `home.fieldGrid`:

| Width | Grid | Controls |
|---|---|---|
| 390, 412 | one column | full width, 44 px high, 16 px text |
| 1280 | `repeat(2, minmax(0, 1fr))`, gap 16 px 24 px, `align-items: start` (fixes P2-2) | the takings fieldset and the year end span both columns |

Controls:
- Selects: `Field` + `Select`. The empty option ("Not answered") is rendered **only when the key has no stored answer** (8.4).
- Year end: one `<fieldset>` with the legend "Financial year end" and two `Field`s side by side: Month (`Select`, twelve options, names from `Intl.DateTimeFormat(locale === "es" ? "es-ES" : "en-GB", { month: "long", timeZone: "UTC" })`, values 1 to 12) and Day (`Select`, 1 to `daysInMonth(month)`). Changing the month to one with fewer days sets the day to the last valid one.
- Dates: `Field` + `TextInput type="date"`.
- Takings: `<fieldset>` with the legend; four `<label class="lh-choice">` with native checkboxes; labels from `page.options.takings_methods`.
- Trading name: `Field` + `TextInput` (`maxLength={200}`).
- Retail turnover: `Field` (label in pounds) + `AmountInput` (unsigned). The form state for this key holds the pounds text; `planProfileSave` receives `String(parsePounds(text))` (pence, from `src/modules/accounting/money.ts`), and on load the pounds text is `formatPence(Number(stored))`. An empty box stays `""`. A non-empty text that `parsePounds` rejects, or a negative amount, is a `Field` error.
- Reminder days: `Field` with the hint, `TextInput inputMode="text" pattern="[0-9, ]*"`. On submit `normalizeLeadDays`; a non-empty value that then fails `/^\d{1,3}(,\d{1,3}){0,5}$/` is a `Field` error.
- Identifiers: per kind a `Field` whose hint is `identifierStored` with the masked value (or `identifierNone`), then the `TextInput` (`autoComplete="off"`, `maxLength={100}`, no placeholder), then, **outside the label**, a `Button variant="secondary"`: "Remove" when a value is stored. Pressing it disables the input, shows `Notice tone="warning"` `identifierWillRemove` under the field and changes the button to "Keep it"; pressing "Keep it" undoes it. The `"\u0000"` marker in state stays as today.

Save block (`lh-card`, last in the form): the "Applies from" `Field` with its hint; any save `Notice`; `lh-actions` with `Button variant="primary"` "Save answers" (`busy`, `busyLabel`) and the `ButtonLink variant="quiet"` "Calendar". At 390 and 412 the button is full width; at 1280 the date field is 14rem wide and the button and link are in one row.

### 8.3 Copy (`profile.json` → `page`)

| Key | en | es |
|---|---|---|
| `intro` (changed) | Your answers decide which filings the app prepares and when they fall due. | Tus respuestas deciden qué presentaciones prepara la app y cuándo vencen. |
| `loading` (changed) | Loading the business profile… | Cargando el perfil del negocio… |
| `effectiveFrom` (changed) | These answers apply from | Estas respuestas se aplican desde |
| `effectiveFromHint` | The date the change became true. Use today if you are not sure. | La fecha en que el cambio empezó a ser cierto. Usa hoy si no lo sabes. |
| `answeredCount` | {section} · {answered} of {total} answered | {section} · {answered} de {total} respondidas |
| `fields.yearEnd` (changed) | Financial year end | Cierre del ejercicio |
| `fields.retail_turnover_pence` (changed) | Retail turnover for the year (£) | Facturación minorista del año (£) |
| `fields.reminder_lead_days` (changed) | Remind me this many days before | Avísame con tantos días de antelación |
| `reminderHint` | One number, or several with commas between them, for example 30, 7. | Un número, o varios separados por comas, por ejemplo 30, 7. |
| `reminderError` | Use whole numbers up to 999 with commas between them, for example 30, 7. | Usa números enteros hasta 999 separados por comas, por ejemplo 30, 7. |
| `turnoverError` | Type an amount in pounds, for example 250000 or 250000.00. | Escribe un importe en libras, por ejemplo 250000 o 250000.00. |
| `options.takings_methods.bank_transfer` | Bank transfer | Transferencia bancaria |
| `options.takings_methods.card_terminal` | Card machine | Datáfono |
| `options.takings_methods.cash` | Cash | Efectivo |
| `options.takings_methods.online` | Online payments | Pagos por internet |
| `sections.identifiers` (changed) | Tax and registration numbers | Números fiscales y de registro |
| `sections.limits` (changed) | Things the app cannot handle | Cosas que la app no puede llevar |
| `identifierHelp` (changed) | Stored encrypted and shown with most characters hidden. They appear in full only on the filing they belong to. | Se guardan cifrados y se muestran con casi todos los caracteres ocultos. Solo aparecen completos en la presentación a la que pertenecen. |
| `identifierStored` | Saved: {masked}. Type a new one to replace it. | Guardado: {masked}. Escribe uno nuevo para sustituirlo. |
| `identifierNone` | Nothing saved yet. | Aún no hay nada guardado. |
| `identifierKeep` | Keep it | Conservarlo |
| `identifierWillRemove` | This number will be removed when you save. | Este número se quitará cuando guardes. |
| `removeConfirmTitle` | Remove {labels}? | ¿Quitar {labels}? |
| `removeConfirmBody` | The stored number is deleted. A filing that needs it will ask for it again. | El número guardado se elimina. Una presentación que lo necesite volverá a pedirlo. |
| `removeConfirm` | Remove and save | Quitar y guardar |
| `removeCancel` | Keep the numbers | Conservar los números |
| `saving` | Saving… | Guardando… |
| `savedCount` | Saved. {count} changes apply from {date}. | Guardado. {count} cambios se aplican desde el {date}. |
| `savedOne` | Saved. 1 change applies from {date}. | Guardado. 1 cambio se aplica desde el {date}. |
| `savedNotShown` | Saved for {date}. This page shows the answers that apply today, so the fields still show today's answer. | Guardado para el {date}. Esta página muestra las respuestas que valen hoy, así que los campos siguen mostrando la respuesta de hoy. |
| `nothingChanged` | Nothing has changed, so nothing was saved. | No ha cambiado nada, así que no se guardó nada. |
| `cannotClear` | An answer cannot be removed once it is saved. Type the new value, or put the old one back. | Una respuesta no se puede quitar una vez guardada. Escribe el nuevo valor o vuelve a poner el anterior. |
| `cannotClearTakings` | Keep at least one way of taking money ticked. | Deja marcada al menos una forma de cobrar. |
| `notSavedTitle` | Nothing was saved | No se guardó nada |
| `saveErrorTitle` | The answers were not saved | No se guardaron las respuestas |
| `leaveWarning` | You have changes that are not saved. | Tienes cambios sin guardar. |

`page.saved`, `page.saveError`, `page.eyebrow`, `page.month` and `page.day` are replaced: `saved` and `saveError` are deleted; `month` and `day` stay as the labels of the two selects; `eyebrow` is deleted. Error sentences come from `profile.errors` (7.3).

### 8.4 P0 and P1 fixes

- **P1-1 bare controls.** Primitives (8.2). Target: 0 of the 43 (390) and 45 (412) small targets, 0 of the 38 small inputs.
- **P1-2 one long form.** Two open sections and six disclosures with their counts; the Company section follows the rule of 8.1; after a save, focus moves to the result `Notice`, which is scrolled into view, so the owner sees what the answers now select. No sticky bar: it would sit over focused fields above the tab bar, and with the sections collapsed the save block is a short scroll away.
- **P1-3 false "Saved."** The submit handler, in this order:
  1. Validate the year-end day, and the reminder days and the turnover **only when they are not empty** (an empty value skips validation and goes to `planProfileSave` as `""`, where it is treated like any other empty field); on any error set the `Field` errors, open their sections, call `focusFirstInvalid(form)` and stop.
  2. `plan = planProfileSave(…)`.
  3. If `plan.blocked` is not empty: each blocked field gets the `Field` error `cannotClear` (`cannotClearTakings` for the takings fieldset), a `Notice tone="error"` titled `notSavedTitle` is shown directly above the Save button, `focusFirstInvalid` runs, and **no request is sent**. Selects cannot reach this state, because the empty option is not offered once an answer is stored.
  4. If `plan.sent === 0`: `Notice tone="info"` with `nothingChanged` above the button. No request, no success message.
  5. If `plan.removed` is not empty: `await confirm({ title: removeConfirmTitle with the labels joined by ", ", body: removeConfirmBody, confirmLabel: removeConfirm, cancelLabel: removeCancel, tone: "danger" })`; stop when it resolves `false`.
  6. Send the `PUT`. On success: `apply(view)`, then a toast with `savedOne` or `savedCount` (`count` = `plan.sent`, `date` = `formatDate(effectiveFrom, locale)`). Then compare every answer that was sent with `view.answers[key]` in the response. The response is computed at today (`service.ts:117,138`), so an answer dated in the future, or dated before a later answer that already exists, does not show. When at least one sent answer differs from the response, also show `Notice tone="info"` with `savedNotShown` above the button and leave it there until the next edit. Then focus the result `Notice`.
  7. On failure (response not ok, or the request threw): `Notice tone="error"` titled `saveErrorTitle` with the sentence from `profile.errors`, above the button. No code is printed.
  The word "Saved" appears only in step 6.
- **P1-4 units and keyboards.** Retail turnover in pounds with `AmountInput`; reminder days with a text keyboard, a hint and client validation (8.2).
- **P1-5 identifier "Remove".** 8.2: outside the label, visible state, "Keep it", confirmation on save.

### 8.5 P2 worth doing

P2-1 (takings labels), P2-2 (`align-items: start`), P2-3 (year-end selects), P2-4 ("Applies from" beside Save with a hint), P2-5 (root `<div>`), P2-6 (states of 1.3). Also: a `beforeunload` listener while the form differs from the loaded view (browsers show their own text; `leaveWarning` is used for the in-app case below). In-app links on the page (`Calendar`) call `confirm({ title: leaveWarning, confirmLabel: "Leave" / "Salir", cancelLabel: "Stay" / "Quedarme", tone: "default" })` when the form is dirty; add `page.leave` and `page.stay` for those two labels.

## 9. Primitives: what replaces what

| Today | Replaced by |
|---|---|
| `styles.page`, `.dashboard-page`, `operational-page`, `page-shell`, `page-card` wrappers, the two `<main>` roots | root `<div class={home.page}>` |
| `header` + `h1`, `.dashboard-hero`, `.page-eyebrow`, `.page-title` | `PageHeader` |
| `styles.button`, `styles.buttonPrimary`, `.dashboard-cta`, bare `<button>` | `Button`, `ButtonLink`, `ExternalLink` |
| `styles.form` input, bare `input`, `select` | `Field` + `TextInput` / `Select` / `AmountInput`; `lh-choice` for checkboxes |
| `styles.notice`, `styles.problem`, inline-styled alert, `styles.warning`, `styles.result` | `Notice` |
| "Saved." paragraphs and spans | `useToast` |
| (none) | `useConfirm` for identifier removal and leaving a dirty form |
| `styles.card`, `styles.item`, `.metric`, `.uploads`, calendar and profile `.item`, `.section` | `lh-card`; `lh-inset` for a box inside a card |
| `styles.badge`, `styles.badgeTop`, `styles.estimate`, calendar `.badge` | `Badge` |
| `styles.filters`, `styles.filter` | `Chips` |
| `.upload-list` | `DataTable` |
| "Loading…" paragraphs | `LoadingState` |
| error and forbidden paragraphs | `ErrorState`, `EmptyState` |
| `.dashboard-empty`, `page-empty`, muted empty paragraphs | `EmptyState` |
| bare `h3` + `ul` (set aside), long sections | `lh-disclosure` |
| `pounds`, `longDate`, `dateTime`, the calendar's own `date` and `pounds` | `formatMoney`, `formatDate`, `formatDateTime`, `formatMonth` |
| `role.replace("_", " ")`, `upload.status`, `method.replace(/_/g, " ")`, `rule.name`, `period.periodKey`, `{reason}` codes, `kind.replace(/_/g, " ")` | `humanLabel("role")`, `humanLabel("documentStatus")`, `labelFrom`, `ruleTitle`, `obligationTitle`, `profile.errors` |

## 10. Files the builder may edit

Pages:
- `src/app/(app)/business/[businessId]/page.tsx`
- `src/app/(app)/business/[businessId]/inbox/page.tsx`
- `src/app/(app)/business/[businessId]/monthly/page.tsx`
- `src/app/(app)/business/[businessId]/activity/page.tsx`
- `src/app/(app)/business/[businessId]/explain/[figureKey]/page.tsx`
- `src/app/(app)/business/[businessId]/calendar/page.tsx`; delete `calendar/calendar.module.css`
- `src/app/(app)/business/[businessId]/profile/page.tsx`; delete `profile/profile.module.css`

Shared UI of the group, under `src/modules/experience/ui/`:
- edit: `DashboardSections.tsx`, `InboxItemCard.tsx`, `QuestionCard.tsx`, `ExplainLink.tsx`, `format.ts`
- new: `home.module.css`, `server-text.ts`, `period-label.ts`, `rule-display.ts`, `calendar-groups.ts`, `profile-save.ts`, `ExternalLink.tsx`, `OverviewError.tsx`, `BusinessNotOpen.tsx`
- not edited: `experience.module.css`

One exception outside the UI folders: `src/modules/experience/sentence.ts`, line 11 only (3.4).

Messages, both locales in the same commit, without reordering or reformatting:
- `src/i18n/messages/en/experience.json` and `es/experience.json`: every section **except `members`** (group F) **and `nav`** (frozen, 00 §2.2).
- `src/i18n/messages/en/profile.json` and `es/profile.json`: every section **except `nav`**. The texts of `kinds`, `periodWords`, `authority`, `status`, `unsupported` and `watch.<kind>` are read by server code too (`src/modules/profile/registration.ts`); add keys, and change only the texts this plan lists.

Tests:
- `tests/unit/experience/render.test.tsx` (assertions listed in 11.1)
- new `tests/unit/experience/home-helpers.test.ts`
- `tests/e2e/experience/dashboard.spec.ts`, `inbox.spec.ts`, `answer.spec.ts` (assertions listed in 11.2)
- new `tests/e2e/experience/home-gates.spec.ts`, `home-functions.spec.ts`
- `tests/e2e/experience/helpers.ts`: only to add helpers; `signIn` there is already replaced by the foundation (00 §9 step 8)

Not yours: `tests/e2e/experience/members.spec.ts`, `capture.spec.ts` and `confirm.spec.ts` are not edited; they must stay green as they are (11.2 lists what they pin). No file under `src/app/api/**`, no other file under `src/modules/**`, no foundation file, no page of another group.

## 11. Acceptance

Commands are those of 00 §11.3. Run unit files one at a time; run `tests/e2e/experience` alone.

### 11.1 Unit

`tests/unit/experience/home-helpers.test.ts` (pure functions):
- `humanizeServerText("GST return for 2026-04-01 to 2026-06-30", "en")` is `"GST return for 1 Apr 2026 to 30 Jun 2026"`; text without a date is returned unchanged; `"2026-13-45"` is left as it is.
- `periodLabel`: `("class2_contribution", "2026-12", "en")` is `"December 2026"`; `("gst_return", "2026-Q4", "en")` is `"Oct to Dec 2026"`; `("gst_return", "2026", "en")` is `"2026"`; `("manpower_return", "2027-1", "en")` is `"first return of 2027"`; `("personal_tax_payment", "2026-balance", "en")` is `"2026, balance"`; `("business_name_renewal", "2027-03-01", "en")` is `""`; `("employer_return", "weird", "en")` is `""`. The same cases in Spanish. For every case the result does not contain the raw key unless the key is a bare year.
- `obligationTitle("class2_contribution", "2026-12", "en")` is `"Class 2 contribution, December 2026"`; an unknown kind gives `"A deadline, …"` and never contains `_`.
- `ruleValue`: `"5/100"` → `"5%"`; `"65/1000"` → `"6.5%"`; `"6062.00"` → `"£6,062.00"`; `"15"` → `"15 days"`; `"11-30 in the year; 05-31 after; balance 11-30 after"` → `"30 Nov in the year; 31 May after; balance 30 Nov after"`.
- `ruleTitle`: for every rule name used in `FIGURES` (import it from `src/modules/experience/explain.ts`), in both locales, the result is not the key, has no `_` and is not the fallback. An unknown key gives the fallback.
- Every key of `FIGURE_KEYS` has an `explain.figureNames` entry in both locales.
- `groupPeriods` with today `2026-12-07`: due `2026-12-01` not started → `overdue`; due `2026-12-07` → `soon`; due `2027-01-06` → `soon`; due `2027-01-07` → `later`; any filed or paid → `done`, also when its date has passed.
- `planProfileSave`: a changed answer is sent with the effective date; an unchanged one is not; a stored answer now `""` is in `blocked` and not in `body.answers`; an answer never stored and still `""` is neither; stored takings `"cash"` now `""` is `blocked`; `"30, 7"` is sent as `"30,7"`; a changed year end adds `yearEnd` and counts 1; an identifier armed for removal is `null` in the body and listed in `removed`; with nothing changed `sent` is 0.
- `daysInMonth(2)` is 29, `daysInMonth(4)` is 30.
- Every type listed in 5.5 has an `activity.types` sentence in both locales (the test holds the list).

`tests/unit/experience/render.test.tsx` (existing, with these changes):
- Dashboard figures: `"£3800.00 In the bank"` becomes `"£3,800.00 In the bank"`; `"£3880.00 Profit this year"` becomes `"£3,880.00 Profit this year"`; `'data-testid="set-aside-total">£485.00'` stays; the Spanish line becomes `"£3,800.00 En el banco"`.
- New: with `profit.pence: -55_219` the text contains `"£552.19 Loss this year"` and neither `"£-"` nor `"-£"`.
- New, false reassurance: with `attention: { total: 0, top: [], unavailableSources: 1 }` the text does **not** contain `"Nothing needs you right now."` and does contain `"We could not check what needs you."`; with `unavailableSources: 0` and `total: 0` it contains `"Nothing needs you right now."`; with `total: 4` and `unavailableSources: 1` it contains both the count and `"We could not check everything"`.
- New: each attention title is inside an `<a` whose `href` is the item's `href` with `locale=en`.
- New: the three deadline rows read `"GST return, Oct to Dec 2026"`, `"Personal tax return, 2026"`, `"Class 2 contribution, January 2027"`; the markup does not contain `2026-Q4` or `2027-01`.
- Inbox item: the title assertion becomes `"GST return for 1 Oct 2026 to 31 Dec 2026"`; `"Why we ask It is due on 31 Jan 2027."`; the `href` assertion stays.
- Question card: compare the **text content** of the `<button>` elements with `["Motor costs", "Acme: INV-7"]` (the `Button` primitive may wrap the label); the disabled count stays 2; the sentence, the `href` and the "no `select`, `input`, `textarea`" lines stay.
- Explain link: both assertions stay.
- The `BANNED` checks stay.

`tests/unit/experience/owner-words.test.ts`, `tests/unit/i18n/message-parity.test.ts` and `tests/unit/profile/registration.test.ts` pass unchanged. Monthly and Explain now read `messages[locale].bank`, `.ledger`, `.payroll`, `.gst` and `.yearend` for nav labels, which adds those namespaces to the owner-words scan of these pages; none of the ten files holds any of the four words today (checked with `grep -ciE`).

### 11.2 Browser

`tests/e2e/experience/home-gates.spec.ts`. Seed with `design-seed.ts` (00 §9 step 9): the populated business and a second, fresh approved business. For each of the seven pages in both businesses, at **390 by 844 and 1280 by 800** in English, and at 390 in Spanish, call `runUiGates(page, width)` (00 §11.2), which asserts:
- no horizontal overflow (`document.documentElement.scrollWidth` at most the configured width);
- every visible interactive element at least 44 by 44 px at 390 (the helper's exemptions);
- every text input, select and textarea at least 16 px; no text under 12 px;
- exactly one `main` and one `h1`; `html lang` matches; `document.title` starts with the page title;
- no console errors, page errors or failed requests (`browserWithDiagnostics`);
- none of the raw-text patterns of 00 §11.2.

Before the gates on Calendar, open every "Update status" disclosure and the "Later" group; on Profile, open every section; on the dashboard, open both set-aside disclosures; on the inbox, press "Show more questions" when present. Run the same file at 412 by 915 once before reporting done. At 1280 `runUiGates` does not check target size (00 §11.2 checks it at 390 and 412), so this spec adds its own check at 1280: every visible `button`, `select`, `input`, `textarea`, `summary`, `[role=tab]` and `a.lh-button` inside `#main` is at least 44 px high, and at least 44 px wide unless it is a checkbox inside an `lh-choice` label. Add to the same spec, for this group's pages only: no visible text matches `/\b\d{4}-(Q[1-4]|\d{2})\b(?!-)/` on Calendar and the dashboard (period keys), `/\b(gst|tax|employer|contributions)\.[a-z_0-9]+\b/` or `/\b\d+\/\d+\b/` on Explain (rule keys and ratios), or `/\b[A-Z]{3,}(_[A-Z]+)+\b/` on any of the seven pages (error codes).

`tests/e2e/experience/home-functions.spec.ts`, at 390 and 1280 unless a line says otherwise. Each line is one function that must still work:

Dashboard
- "Add invoice photos" goes to `/upload`; "Open the inbox" to `/inbox`; "Do the monthly check" to `/monthly`; "See the calendar" to `/calendar`; "See activity" to `/activity`; the Documents card to `/documents`; the review card to `/invoices`; "Open Bank and cash" to `/bank`; "Open Reports" to `/reports`. Every one keeps `locale=en`.
- Clicking the first attention item lands on that item's own page (not the inbox).
- `bank-balance`, `profit`, `next-obligations`, `set-aside`, `set-aside-total`, `assumptions` test ids exist; after opening "What this figure assumes" the first assumption is visible; "Left out" is visible.
- Recent uploads shows the file name as a link, a date without `T` or `Z`, and "Needs review" (not `needs_review`).
- At 390 the top of the "Needs you" card is above the top of the "In the bank" card, and the two money cards have the same `top`.
- A business that is waiting for approval: the page shows "is waiting for approval" and a link to the portfolio, **or**, if the list does not hold it (2.4), the URL is `/portfolio?locale=en`. Record which in the report. A business id the user does not belong to always ends on `/portfolio`.

Inbox
- A question answer button posts and the toast says "Saved as Premises" (`expectToast`); the question count drops by one; focus is on a button inside a remaining question.
- With the save request failing (route the `POST` to a 500 with `page.route`), a `role="alert"` with "That was not saved" is inside the same question card; no toast.
- With `GET …/inbox` routed to return `{ items: [], questions: [], moreQuestions: 0, unavailableSources: 1, stops: [] }`, the page shows the source warning and does **not** contain "Nothing needs you right now.".
- "Something else" and "See all bank lines" go to `/movements`; an item's "Open" goes to its `href`; the stop card region is named "Where the app stops" and holds an external guidance link (`target="_blank"`) and the hand-off link.
- The first `inbox-item` on the page is a "Most urgent" one whenever one exists, and it is above the first `statement-question`.

Monthly
- "Previous month" changes the URL to `?month=` of the month before and the field shows it; reloading keeps it; "Next month" is disabled on the current month.
- Every step with `data-status="open"` has a link; "Open the inbox" is present when a step is open.
- The summary for open steps is not `role="alert"`.

Activity
- The nine chips exist as buttons; pressing "Downloads" sets `aria-pressed` and `?category=export`; reloading keeps it; entries have a day heading; "Show everything" in the filtered empty state clears the filter.
- No entry reads "Something else changed." in the seeded business.

Explain (`gst.box.6`)
- `explain-sentence` is visible; the description is "GST return, box 6"; the back link goes to `/gst`; the first rule title is "GST standard rate" and its value is "5%"; two rule links and the top link all have `target="_blank"`.
- An unknown key shows "Nothing to explain here" and a link back.

Calendar
- A group heading "Next 30 days" or "Overdue" is visible in the seeded business; the first row title has a month in words.
- Open "Update status" on the first row, choose "Filed": "Filed on" (prefilled with today) and "Reference" appear; Save shows a toast and the row moves to "Filed or paid".
- With the `PATCH` routed to `409 { error: { code: "INVALID_TRANSITION" } }`, a `role="alert"` inside that row reads "The status cannot go straight to that step" and does not contain `INVALID_TRANSITION`.
- "Send today's reminders": success shows a toast; with the `POST` routed to 500 a `role="alert"` "The reminders were not sent" appears.
- "Change the business profile" goes to `/profile`.

Profile
- Change "I hold stock" to Yes and save: toast "Saved. 1 change applies from"; focus is on the result box; after a reload the answer is Yes.
- **False "Saved."**: with a stored trading name, empty the field and press Save: no `PUT` is sent (assert with `page.on("request")`), a `role="alert"` reads "Nothing was saved", the field has `aria-invalid="true"` and the text "cannot be removed", and no toast appears. Pressing Save with nothing changed shows "Nothing has changed, so nothing was saved." and sends nothing.
- A select with a stored answer has no "Not answered" option; one without a stored answer has it.
- "Applies from" set to a date next year, change one answer, save: the page shows "Saved for" and "the fields still show today's answer".
- Remove a stored identifier: "Remove" shows "This number will be removed when you save." and the button reads "Keep it"; Save opens a dialog; Cancel sends nothing; "Remove and save" sends `null` for that kind.
- Reminder days "30, 7" saves; "abc" shows the field error and sends nothing. Retail turnover "250000" sends `"25000000"`.
- With the legal form "Sole trader" and no company answers the Company section is absent; choosing "Company" shows it.
- "Calendar" goes to `/calendar`.
- Field inventory, with every section opened: a control exists for each of the 31 labels of `profile.page.fields` (the year end counts as its two selects) and for each of the six `identifierLabels`; the four takings checkboxes are named Bank transfer, Card machine, Cash and Online payments. In Spanish no checkbox label is English.

Inventory checks that are easy to lose
- Dashboard: the role in words ("Owner") and the "Active" badge are under the business name.
- Calendar: the status select of a row has exactly the six options of `profile.status`; the disclaimer "Not tax advice." is on the page; with `GET …/obligations` routed to return one warning `{ kind: "accountant_guidance", level: "reached", currentPence: 30000000, limitPence: 25000000, actions: ["continue", "export_handoff_pack"] }` the page shows the message, "£300,000.00", "£250,000.00", "What you can do" and a link to `/filings`.
- True empty states, on the fresh business or with the `GET` routed to an empty answer: inbox ("Nothing needs you right now." with the hint), activity ("Nothing has happened yet"), calendar ("Nothing falls due in the next 12 months" with a link to the profile), monthly with `steps: []` ("No checks to run yet"), dashboard uploads ("No uploads yet"). In each, no `role="alert"` is on the page.
- A forbidden answer (route the page's `GET` to 403) on each of the five client pages shows "You cannot open this" and a link to the dashboard.

Existing specs, with these edits:
- `dashboard.spec.ts`: before the `assumptions` assertion (line 20) click the summary "What this figure assumes"; line 16 becomes `toContainText(/Profit this year|Loss this year/)`. Everything else stays.
- `inbox.spec.ts`: line 20 and line 34 accept a list named `/Inbox|Most urgent/` (`/Bandeja|Lo más urgente/`). Everything else stays.
- `answer.spec.ts`: line 35 becomes `await expectToast(page, "Saved as Premises")`. Everything else stays, including "What was this £240.00 to GARAGE LTD for?".

Pinned by specs this group does not edit; keep them exactly:
- `data-testid`: `inbox-item`, `statement-question`, `activity-entry`, `monthly-step`, `explain-sentence`, `bank-balance`, `profit`, `next-obligations`, `set-aside`, `set-aside-total`, `assumptions`, `attention`.
- Accessible names and texts: `h1` "Inbox" / "Bandeja" and "Monthly check"; link "Open" on an inbox item (the `sr-only` suffix keeps the substring); texts "Why we ask", "If you leave it", "Estimate" / "Estimación", "Left out", "Invoices needing review"; region "Where the app stops" with links "Official guidance" and "Hand your books to your accountant" (the latter when it points at `/filings`); button "Downloads" on Activity; entries "An invitation was accepted." and "Someone was invited to the business."; button named by the answer label and link "Something else" inside a question.
- `expectTouchTargets` in `tests/e2e/experience/helpers.ts:38` selects `a[class*='button']`; `lh-button` matches, so it keeps checking the new buttons.

### 11.3 Manual checks the builder reports

- Run `node /root/.claude/skills/impeccable/scripts/detect.mjs --json` on the files of section 10 and fix what it reports there.
- Baseline to beat, from `measurements.json`: Calendar 40 small targets and 18 small inputs at 390; Profile 43 and 38 at 390, 45 at 412; text under 12 px on all seven pages. Target: 0.
- Not testable here (00 §11.4): the month picker and the date pickers on a real iPhone, the comma on the iOS keyboard for reminder days, and Spanish monthly details and inbox titles, which stay English until the follow-up of section 12.

## 12. Requests and follow-ups outside this group

For the foundation owner:
- `ButtonLink` needs `external?: boolean` (new tab, `rel`, the new-tab notice); until then `ExternalLink` uses the `lh-button` classes.
- The shell for a business that is waiting, rejected or paused: the tab bar and sidebar should treat it as "no business open" (00 §3.3), so the tabs do not point at pages that redirect.
- `humanLabel("documentStatus")` must cover every value of `src/db/schema/documents.ts` (00 §5.10 already says so); the dashboard depends on it.

For group A: if the e2e of 11.2 shows that a waiting business is not in the requester's own list, the reason has to be shown on the portfolio page; the dashboard then only keeps the locale on redirect.

For the owners of the server modules (not built in this redesign):
- Inbox item sentences and monthly check details are English literals with ISO dates (`InboxSource.list` and `CloseCheck.run` take no locale). They need a locale or message keys.
- Profile answers cannot be cleared: `invalidAnswer` rejects an empty value. A "clear" operation is needed before the form can offer it.
- Activity: a cursor for entries older than the latest 200; the name of the object (invoice number, member) on each entry.
- Explain: figure keys for the set-aside parts (B-dashboard-P2-4).
- Calendar warnings: an address for the official guidance action.
- Bank questions: a way to undo a confirmed answer.
- Reminder emails print raw kinds and period keys (`reminders.ts:49-50`); outside the UI, noted because the same labels now exist in `period-label.ts`.
