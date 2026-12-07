# Plan 00: shell and shared foundation

LedgerHarbour UI redesign, 2026-12-07. This plan fixes everything that more than one page group touches: navigation, tokens, shared primitives, document language, safe areas, shared tests. It is built **first and alone**. The six group plans (A to F) are built afterwards, in parallel, on top of it.

Everything here is a decision. Where a builder would otherwise have to choose, the choice is written down.

## 0. How to read this plan

- Paths are relative to the repository root. The brief calls the shell `src/components/AppShell.tsx`; the real file is `src/ui/AppShell.tsx`. There is no `src/components/` and no global CSS file today.
- "Phone" means a viewport under 900 px wide (bottom bar). "Narrow" means under 640 px (tables become cards). These are the only two breakpoints the foundation uses.
- Mode: this is app UI (Operate). The incumbent look (navy ink, teal brand, off-white ground) is kept and tightened; nothing is rebranded.
- Skill notes. `impeccable` asked for a `PRODUCT.md` interview and offered an update; there is no user in this run, so neither was done and no `PRODUCT.md` was created. The existing code was used as the design authority. `critica-de-diseno` is written for work against an external visual reference; there is none here, so only its rule "every number comes from code or a computed value, never from a screenshot" was applied. All contrast ratios below were computed with the WCAG formula from the hex values.

## 1. Critique claims checked against the code

| Claim (critique README) | Result | Evidence |
|---|---|---|
| Phone bar shows 8 tabs, 9.6 px labels, splits words | Confirmed. 9 tabs for a platform admin. | `AppShell.tsx:279`: `.shell-nav a { font-size: .6rem; overflow-wrap: anywhere }`; six hard-coded `businessLinks` plus Inbox and Calendar (`mobile: true`), plus Admin |
| At least 10 destinations are `mobile: false` | Confirmed, 12: monthly, bank, sales, contacts, ledger, gst, payroll, reports, year-end, filings, profile, activity | the eleven `src/modules/*/registration.ts` files |
| `/activity` has no link on a phone | Confirmed | only reference is `experience/registration.ts:10` |
| `/projects` has no link anywhere | Confirmed | no `href` to it in `src` |
| `MAX_MOBILE_NAV_ITEMS = 5` caps registered items (group D) | Confirmed as written. Planning note, not a critique error: the cap counts registry items only; the six hard-coded links never count, which is how the bar reaches 8. | `registry/shell-nav.ts`, `AppShell.tsx:13-20,300-305` |
| Desktop sidebar clips its list | Confirmed | `AppShell.tsx:119`: `max-height: calc(100vh - 36px); overflow-y: auto` |
| Settings tabs miss chart, members, projects | Confirmed. `/settings/chart` is linked only from the ledger page. | `AppShell.tsx:22-29` |
| `<html lang="es">` hard-coded, same Spanish `<title>` on every page | Confirmed | `src/app/layout.tsx:5,15` |
| A second `<main>` inside the shell's `<main>` | Confirmed on 25 pages under `src/app/(app)` | `grep "<main" src/app/(app)` |
| Input borders 2.07:1 to 2.14:1 | Confirmed by computation: `#9fbab1` 2.07, `#9bb7b0` 2.14, `#8ba6a0` 2.61, `#a9c4bc` 1.86 on white | `AppShell.tsx:117,144,151,183` |
| 616 and 620 targets under 44 px, 127 inputs under 16 px on 8 pages, small text on 73 of 78 | Confirmed by re-summing `measurements.json` | iphone-390: 616 of 2078; android-412: 620 of 2048 |
| Only Sales overflows sideways | Confirmed in `measurements.json` | |
| `inputMode="decimal"` on fields that need a minus | Confirmed in code (`gst/page.tsx:330`, hint `gst.json:95`; `settings/accounts/page.tsx`, hint `en.json:410`). That the iOS keypad has no minus key is **source-inferred**, not device-tested. | |
| `env(safe-area-inset-bottom)` is inert | Confirmed in code: no `viewport` export, so no `viewport-fit=cover`. Behaviour on a real iPhone is source-inferred. | `src/app/layout.tsx` |
| "Destructive one-tap actions have no confirmation (remove member, void, close period)" | **Partly wrong.** Void, write-off, delete movement, delete import, unlock period, cancel takings and payouts, replace workbook and deactivate currency all call `window.confirm` (12 call sites in 11 files). Remove member and remove administrator really have none (`settings/members/page.tsx:39-55`). Locking a period has none either. | `grep -rn window.confirm src` |
| Shell falls back to the first active business on `/portfolio` | Confirmed | `AppShell.tsx:64-65` |
| `next-intl` in use | Not a critique claim, noted for builders: it is in `package.json` but imported nowhere. Locale is the `?locale=` query only. | |

The critique's suggested label size of 11 px is below this plan's floor; 12 px is used.

## 2. Build order and ownership

1. **Foundation** (this plan): one builder, alone, on its own branch. Nothing else starts until its gate (section 11.1) is green and it is merged.
2. **Groups A to F**: in parallel, each in its own worktree, branched from the merged foundation.
3. **Final gate** (section 11.2): after all six groups are merged.
4. **Cleanup**: the foundation builder deletes `src/ui/styles/legacy.css` rules that no page uses any more.

### 2.1 Files the foundation owns

Group builders do not edit these. If a group needs a change in one, it is written in that group's report and done by the foundation owner.

Shell and layout:
- `src/app/layout.tsx`, `src/app/(app)/layout.tsx`, `src/app/(app)/loading.tsx`, `src/app/(app)/error.tsx`, `src/app/(platform)/layout.tsx`, `src/app/(platform)/loading.tsx`, `src/app/(platform)/error.tsx`
- `src/middleware.ts`
- `src/ui/AppShell.tsx`, `src/ui/platform/PlatformShell.tsx`, `src/ui/BusinessSwitcher.tsx`, `src/ui/LanguageSwitcher.tsx`, `src/ui/OnboardingSignOut.tsx`, `src/ui/RouteStates.tsx`, `src/ui/StatusBadge.tsx`, `src/ui/platform/StatusBadge.tsx`, `src/ui/useUrlLocale.ts`
- new: `src/ui/shell/nav-model.ts`, `src/ui/shell/TabBar.tsx`, `src/ui/shell/MoreSheet.tsx`, `src/ui/shell/Sidebar.tsx`, `src/ui/shell/SettingsNav.tsx`, `src/ui/shell/AccountMenu.tsx`, `src/ui/shell/LocaleSync.tsx`
- new: `src/app/(app)/ui-kit/page.tsx`, `src/app/(app)/ui-kit/UiKitGallery.tsx`

Styles (all new):
- `src/ui/styles/tokens.css`, `base.css`, `shell.css`, `primitives.css`, `platform.css`, `legacy.css`

Primitives (all new, under `src/ui/primitives/`):
- `Button.tsx`, `Field.tsx`, `TextInput.tsx`, `Select.tsx`, `Textarea.tsx`, `AmountInput.tsx`, `amount-text.ts`, `SegmentedChoice.tsx`, `Notice.tsx`, `Toast.tsx`, `ConfirmDialog.tsx`, `Sheet.tsx`, `DataTable.tsx`, `States.tsx`, `PageHeader.tsx`, `Badge.tsx`, `Tabs.tsx`, `Chips.tsx`, `form.ts`, `index.ts`
- `src/ui/labels/human-label.ts`, `src/ui/format.ts`

i18n and registry:
- `src/i18n/config.ts`, `src/i18n/locale.ts`, new `src/i18n/messages/en/ui.json` and `src/i18n/messages/es/ui.json`
- `src/modules/registry/contract.ts`, `src/modules/registry/index.ts`, `src/modules/registry/shell-nav.ts` (owned so nobody changes them; this plan leaves all three unchanged)

Tests and scripts:
- `tests/e2e/navigation/*`, `tests/e2e/branding/logo-assets.spec.ts`, new `tests/e2e/foundation/*`
- the shared e2e plumbing every group uses: `tests/e2e/fixtures.ts`, `tests/e2e/fixtures/*`, `tests/e2e/helpers/business.ts`, `tests/e2e/helpers/browser-api.ts`, new `tests/e2e/helpers/session.ts`, new `tests/e2e/helpers/ui-gates.ts`, new `tests/e2e/helpers/design-seed.ts`
- `tests/unit/ui/*`, `tests/unit/registry/shell-nav.test.ts`, `tests/unit/i18n/message-parity.test.ts`
- `scripts/design-review/*`, `scripts/playwright-server.ts`

Configuration (nobody else edits these; no dependency is added by anyone):
- `package.json`, `pnpm-lock.yaml`, `tsconfig.json`, `next.config.ts`, `vitest.config.ts`, `playwright.config.ts`

### 2.2 Files the foundation does not own, with the rule for each

- `src/modules/*/registration.ts`: owned by their modules. Not edited by anyone in this redesign. Navigation works from the fields they already have (section 3.2).
- `src/i18n/messages/en.json` and `es.json` (base files): several groups have keys there. Rule: a group edits only its own top-level sections and never reorders or reformats the file. Sections: `landing`, `auth`, `onboarding`, `platform` belong to A; `documents`, `documentList`, `invoices`, `movements`, `statementImport` to C; `yearSummary` to E; `categories`, `currencies`, `workbookSettings`, `moneySettings` to F. The foundation adds nothing there.
- `src/i18n/messages/<locale>/<namespace>.json`: owned by the group that owns the pages of that namespace, with the same per-section rule where two groups share a file: in `experience.json` the `members` section belongs to F (settings members, invitations) and the rest to B; in `ledger.json` the `chart` section belongs to F and the rest to E.
- **Every `nav` label is frozen** (`experience.nav.*`, `profile.nav.*`, `bank.nav.bank`, `sales.nav.sales`, `gst.nav.gst`, `payroll.nav.payroll`, `reports.nav`, `yearend.nav.yearEnd`, `filings.nav.filings`, `ledger.nav.ledger`, `purchases.contacts.nav`). A group that wants a different word asks the foundation owner, because a longer label can break the one-line tab.
- `src/ui/auth/AuthForm.tsx`, `src/app/page.tsx`, `src/app/page.module.css`, `src/app/onboarding/**`, `src/ui/platform/PlatformAdminPanel.tsx`, `src/ui/platform/ActionDialog.tsx`, `src/ui/platform/platform-date.ts`: group A. They must consume the tokens and primitives; `ActionDialog` is replaced by `ConfirmDialog` with children.
- Every `page.tsx` and CSS module under `src/app/(app)/business/[businessId]/**` and `src/modules/experience/ui/**`: the group that has that page.

## 3. Mobile navigation

### 3.1 The destination table

Every route has exactly one home. "Child" means it is reached from its parent page and highlights the parent's nav entry.

| Route (after `/business/<id>`) | `key` | Source | Phone | Group in More sheet and sidebar |
|---|---|---|---|---|
| `` (dashboard) | `home` | shell | tab 1 | Day to day |
| `/inbox` | `inbox` | registry | tab 2 | Day to day |
| `/upload` | `upload` | shell | tab 3 | Day to day |
| `/calendar` | `calendar` | registry | tab 4 | Day to day |
| `/monthly` | `monthly` | registry | More | Day to day |
| `/invoices` | `invoices` | shell | More | Money in and out |
| `/invoices/<id>` | child of `invoices` | | | |
| `/documents` | `documents` | shell | More | Money in and out |
| `/movements` | `movements` | shell | More | Money in and out |
| `/movements/import` | child of `movements` | | | |
| `/bank` | `bank` | registry | More | Money in and out |
| `/sales` | `sales` | registry | More | Money in and out |
| `/sales/invoices/<id>` | child of `sales` | | | |
| `/contacts` | `contacts` | registry | More | Money in and out |
| `/payroll` | `payroll` | registry, only if `profile.employer` | More | Money in and out |
| `/gst` | `gst` | registry, only if `profile.gst.registered` | More | Tax and year |
| `/year` | `year` | shell | More | Tax and year |
| `/year-end` | `year-end` | registry | More | Tax and year |
| `/filings` | `filings` | registry | More | Tax and year |
| `/reports` | `reports` | registry | More | Books and reports |
| `/ledger` | `ledger` | registry | More | Books and reports |
| `/explain/<figureKey>` | child, no highlight | | | |
| `/activity` | `activity` | registry | More | Books and reports |
| `/profile` | `profile` | registry | More | Your business |
| `/settings/members` and the six other settings sub-pages (3.5) | `settings` | shell | More | Your business |
| `/members` (join requests) | `requests` | shell | More | Your business |
| `/projects` | `projects` | shell | More | Your business |
| `/portfolio` | `portfolio` | shell | More (tab 1 when no business is open) | Account |
| `/admin` | `admin` | shell, platform admins only | More | Account |

The fifth tab is **More**. It is a button, not a link.

### 3.2 Which `NavItem` fields drive it

No change to `NavItem`, `ShellNavItem`, `shellNavForBusinesses`, `MAX_MOBILE_NAV_ITEMS` or any `registration.ts`. The existing unit tests of the registry stay as they are.

- `visible(profile)`: applied on the server as today. An item that is not visible is in no tab, no sheet, no sidebar.
- `key`: identity. The shell looks the group up in `NAV_GROUP_BY_KEY` (in `src/ui/shell/nav-model.ts`). A key that is not in the map goes to the last group, "Other", so a future registration shows up without a shell change. The key is also the `data-nav-key` attribute tests use.
- `href`, `labelKey` (already resolved to `label.en` and `label.es`), `icon`: rendered as today.
- `order`: position inside a group and among tab candidates. Ties (gst and payroll are both 60, profile and filings both 80) are broken by `key` in ascending alphabetical order.
- `mobile`: "candidate for a primary tab". The shell takes the merged list (shell items plus registry items), keeps those with `mobile === true`, sorts by `order` then `key`, and gives the **first three** the tab slots 2 to 4. Slot 1 is always Home, slot 5 is always More. Every other item, whatever its flag, is in the More sheet.

Shell items live in `nav-model.ts` in the same shape as registry items, so there is one code path:

| key | href | order | mobile | label en / es | icon |
|---|---|---|---|---|---|
| home | `` | 0 | fixed slot 1 | Home / Inicio | `M3 11l9-8 9 8M5 10v10h14V10` |
| upload | `/upload` | 15 | true | Upload / Cargar | existing `upload` |
| invoices | `/invoices` | 32 | false | Supplier invoices / Facturas de proveedores | existing `invoices` |
| documents | `/documents` | 34 | false | Documents / Documentos | existing `documents` |
| movements | `/movements` | 36 | false | Movements / Movimientos | existing `movements` |
| year | `/year` | 68 | false | Year / Ejercicio | existing `year` |
| settings | `/settings/members` | 95 | false | Settings / Configuración | existing `settings` |
| requests | `/members` | 96 | false | Join requests / Solicitudes de acceso | `M16 11a4 4 0 10-8 0M4 21c0-4 4-6 8-6M19 14v6M16 17h6` |
| projects | `/projects` | 97 | false | Projects / Proyectos | `M3 7h7l2 2h9v11H3z` |

With today's registrations the tabs are therefore: **Home, Inbox (10), Upload (15), Calendar (20), More**. In Spanish: Inicio, Bandeja, Cargar, Calendario, Más.

Label rule: a nav label uses the same key noun as the `h1` of the page it opens (it may be shorter). Shell labels are in `ui.json`; registry labels are frozen (2.2). A group that renames an `h1` so that it no longer matches tells the foundation owner.

`buildNavModel(shellItems, registryItems)` is a pure function in `nav-model.ts` returning `{ tabs: Item[] (max 4, Home first), groups: Array<{ id, items }>, all: Item[] }`. `isCurrent(item, businessPath)` is also pure: `home` is current only on an exact match; `settings` is current when the path starts with `/settings/`; any other item is current on an exact match or a `href + "/"` prefix.

Group ids, labels and order (in `ui.json` under `shell.groups`): `day` Day to day / Día a día; `money` Money in and out / Entradas y salidas; `tax` Tax and year / Impuestos y ejercicio; `books` Books and reports / Libros e informes; `business` Your business / Tu negocio; `other` Other / Otros (rendered only when it has items); `account` Account / Cuenta.

### 3.3 The bar

- Component `src/ui/shell/TabBar.tsx`, rendered by `AppShell`, shown under 900 px, `position: fixed; bottom: 0; left: 0; right: 0`.
- It is `<nav class="shell-tabbar" aria-label="Workspace">` (Spanish: "Espacio de trabajo"), the same accessible name as today. The sidebar is `<nav class="shell-sidebar-nav">` with the same name. Both are in the markup; CSS shows exactly one (`display: none` on the other), so exactly one is in the accessibility tree at any width.
- Five equal columns (`grid-template-columns: repeat(5, minmax(0, 1fr))`). Each tab: icon 24 px over a label, `min-height: var(--lh-tabbar-h)` (3.5rem, 56 px at default size), so each target is about 75 by 56 px at 390.
- Label: `font-size: var(--lh-text-xs)` (12 px), weight 600, `white-space: nowrap; overflow-wrap: normal; hyphens: none`. No short and long label pairs; the `.shell-nav-short` and `.shell-nav-long` spans are removed.
- Current tab: `aria-current="page"`, text and icon in `--lh-brand-strong`, background `--lh-brand-soft` on a pill behind the icon (56 by 28 px, radius pill). No inset stripe. The More tab gets the current style when the current page is not one of the four tabs.
- When no business is open (`/portfolio`, `/invitations/accept`): the bar shows two tabs, Portfolio and More. The fallback to the first active business (`AppShell.tsx:65`) is removed, so business tabs never point at a business the user did not choose.
- Links are `next/link` `Link`, with the locale kept by `hrefFor` as today.

### 3.4 The More sheet

- Component `src/ui/shell/MoreSheet.tsx`, built on the `Sheet` primitive (native `<dialog>` opened with `showModal()`), so focus trapping, Escape and the backdrop come from the browser.
- Opens from the More tab and from the business name button in the phone header. Closes on Escape, on backdrop tap, on the Close button (44 by 44 px, top right, `aria-label` "Close" / "Cerrar") and when any link in it is followed.
- Layout: bottom sheet, full width, `max-height: 85dvh`, internal vertical scroll, radius `--lh-radius-lg` on the top corners, `padding-bottom: calc(var(--lh-space-4) + env(safe-area-inset-bottom))`.
- Content, top to bottom:
  1. Heading "Menu" / "Menú" (the dialog's `aria-labelledby`).
  2. The business switcher (the `BusinessSwitcher` component, list form): every business, the open one marked `aria-current="page"`, inactive ones not links.
  3. The groups of 3.2 in order, each with an `<h3>` and a list. Every item that is not a tab appears here. Rows: icon, label, 48 px high, full width.
  4. Group "Account": Portfolio, Administration (platform admins only), the signed-in name and email as text, the language switcher, the Sign out button.
- The sheet's markup is always rendered (closed), so `renderToStaticMarkup` tests can read every destination.

### 3.5 Sidebar (900 px and wider) and settings sub-nav

- `src/ui/shell/Sidebar.tsx`: the same `groups` from `buildNavModel`, plus the tab items placed in their groups, so it lists every destination. Group headings are `<h2>` in `--lh-text-xs`, weight 700, colour `--lh-ink-muted`, normal case, no letter-spacing.
- At the top: the current business (name, role in words, status badge). With more than one business, a "Switch business" / "Cambiar de negocio" `<details>` lists the others. This replaces the always-open "Authorized businesses" card and frees about 150 px.
- Rows are 40 px high on desktop (pointer devices; above the 24 px WCAG 2.2 AA minimum). Current row: `--lh-brand-soft` background, `--lh-brand-strong` text, weight 700. The `box-shadow: inset 3px 0 0` stripe is removed.
- The aside is `position: sticky; top: 0; height: 100dvh; overflow-y: auto; scrollbar-gutter: stable`. On mount and on route change the current row is scrolled into view with `scrollIntoView({ block: "nearest" })`. A bottom scroll shadow (`background-attachment: local` technique) shows when more rows are below.
- `src/ui/shell/SettingsNav.tsx`, shown when the business path starts with `/settings/`. Seven tabs, in this order: Members (`/settings/members`), Accounts and year (`/settings/accounts`), Workbook (`/settings/workbook`), Invoice categories / Categorías de facturas (`/settings/categories`), Book categories / Categorías de los libros (`/settings/chart`), Currencies (`/settings/currencies`), Danger zone (`/settings/danger-zone`). Join requests and Projects are not tabs: they are rows of their own in "Your business" (3.1), so each is one tap from the More sheet. `aria-label` "Settings" / "Configuración" as today.
  - 640 px and wider: wraps. Under 640: one row that scrolls sideways inside its own box (`overflow-x: auto; scroll-snap-type: x proximity`), the current tab scrolled into view. This is the one allowed sideways scroll; the page itself never scrolls sideways.
  - Tabs are 44 px high. Current tab: `--lh-ink` background, white text (13.65:1).

### 3.6 Header

- Under 900 px: one row, 56 px high plus `env(safe-area-inset-top)`. Left: the logo link to `/portfolio` (same `img`, class `.shell-brand`, rendered 60 by 40 px). Right of it, filling the row: a button with the open business's name (one line, ellipsis) and a chevron, 44 px high, that opens the More sheet. With no business open it reads "Choose a business" / "Elige un negocio". Language and Sign out are not in the phone header; they are in the sheet.
- 900 px and wider: logo 108 by 72 px left; `AccountMenu` right (language switcher, name and email, Sign out), every control at least 44 px high.
- `AccountMenu` is one component rendered twice (header on desktop, sheet on phone); the copy that does not apply is `display: none`, so it is out of the accessibility tree. Tests select the visible one.
- The first focusable element of the page is a skip link "Skip to content" / "Saltar al contenido" to `#main`.
- The shell renders the only `<main id="main" class="shell-main">`. Groups change their page root from `<main>` to `<div>` (25 pages; listed for them in section 13).

### 3.7 Platform shell

`PlatformShell.tsx` keeps its top tab row (four items, a different job from the owner app) with these changes: tabs and Sign out 44 px high; text never under 12 px; every `href` goes through `hrefFor` so `?locale=` is kept (A-admin-P1-5); the inline `<style>` moves to `src/ui/styles/platform.css` on tokens; `min-height: 100dvh`; `ToastProvider` and `ConfirmProvider` mounted.

## 4. Design tokens

### 4.1 Where they live

`src/ui/styles/tokens.css`, on `:root`, imported first in `src/app/layout.tsx`, followed by `base.css`, `shell.css`, `primitives.css`, `platform.css`, `legacy.css`. Because they are on `:root` and not on `.app-shell`, the landing, auth, onboarding and platform pages can use them.

`AppShell.tsx` ends with **no `<style>` element**. Its 187 lines of CSS are split:
- lines 103 to 136 (reset, shell, switcher, badges, focus) are rewritten on tokens into `base.css` and `shell.css`;
- lines 137 to 287 (page classes: `.page-*`, `.primary-button`, `.upload-*`, `.invoice-*`, `.review-*`, `.settings-*`, `.money-*`, `.movement-*`, `.workbook-*`, `.danger-*`, `.year-*` and the page rules inside the 650 px media query) move to `legacy.css`. They are used by up to 32 page files each, so they must keep working until the groups migrate. `legacy.css` is frozen: groups neither edit nor extend it. The foundation retunes it only as listed in 4.6.
- `RouteStates.tsx` and `PlatformShell.tsx` lose their `<style>` elements the same way.

All selectors in `base.css` are wrapped in `:where()` (specificity 0), so the inline styles that entry pages still carry until group A migrates them keep winning.

### 4.2 Colour

| Token | Value | Use | Contrast |
|---|---|---|---|
| `--lh-bg` | `#f7f8f5` | page ground, flat (the radial gradient glow is removed) | |
| `--lh-surface` | `#ffffff` | cards, inputs, sheets | |
| `--lh-surface-sunken` | `#eef3f1` | disabled inputs, neutral badge, table header | |
| `--lh-ink` | `#17313b` | text, headings | 13.65 on surface, 12.80 on bg |
| `--lh-ink-muted` | `#49636b` | secondary text, hints, placeholders | 6.40 on surface, 6.01 on bg, 5.71 on sunken |
| `--lh-ink-inverse` | `#ffffff` | text on ink, brand or danger | 13.65 on ink, 5.39 on brand, 6.44 on danger |
| `--lh-brand` | `#0b7772` | primary button fill, links | 5.39 on surface, 5.06 on bg |
| `--lh-brand-strong` | `#075b57` | primary hover, current nav text | 7.95 on surface, 6.57 on brand-soft |
| `--lh-brand-soft` | `#d9eeea` | current nav, success notice, positive badge | ink on it 11.29 |
| `--lh-border` | `#cbd9d5` | card and divider lines (decorative only, 1.46) | never the only boundary of a control |
| `--lh-border-control` | `#5f7a75` | border of inputs, selects, textareas, secondary buttons, checkboxes | 4.64 on surface, 4.35 on bg (minimum is 3) |
| `--lh-danger` | `#a63a2c` | danger button fill, error text, invalid border | 6.44 on surface, 5.70 on danger-soft |
| `--lh-danger-strong` | `#8a3329` | danger hover, text on danger-soft | 8.12 on surface, 7.19 on danger-soft |
| `--lh-danger-soft` | `#fdeee9` | error notice ground, negative badge | |
| `--lh-warning-ink` | `#6b4708` | warning text | 7.53 on warning-soft |
| `--lh-warning-soft` | `#fff3d6` | warning notice ground, pending badge | |
| `--lh-focus` | `#8b452f` | focus ring on light grounds | 7.02 on surface, 6.59 on bg |
| `--lh-focus-inverse` | `#ffffff` | focus ring inside ink or brand areas | 13.65 on ink |
| `--lh-overlay` | `rgb(23 49 59 / .48)` | dialog and sheet backdrop | |

Rules: one accent (teal). Danger red appears only on destructive actions and errors. No gradients, no glow, no coloured side stripes. Light theme only; `color-scheme: light` moves to `:root` in `tokens.css`.

Legacy aliases, kept in `tokens.css` because four CSS files outside the shell use them: `--lh-navy: var(--lh-ink)`, `--lh-teal: var(--lh-brand)`, `--lh-teal-dark: var(--lh-brand-strong)`, `--lh-off-white: var(--lh-bg)`, `--lh-muted: var(--lh-ink-muted)`, `--lh-coral-focus: var(--lh-focus)`, `--lh-coral: #b4532a` (was `#d46d42`, 3.46; now 4.99 on white). `--lh-surface`, `--lh-border` and `--lh-danger` keep their names.

### 4.3 Type

Font: `--lh-font: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif`. "Inter" is removed from the stack: no font file is shipped, so it never loaded. No web font is added. Amounts use `font-variant-numeric: tabular-nums`.

| Token | Size | Use |
|---|---|---|
| `--lh-text-xs` | 0.75rem (12 px) | tab labels, badges, table header. The floor: nothing smaller. |
| `--lh-text-sm` | 0.875rem (14 px) | hints, secondary lines, sidebar rows |
| `--lh-text-md` | 1rem (16 px) | body, inputs, buttons |
| `--lh-text-lg` | 1.125rem (18 px) | h3, card titles |
| `--lh-text-xl` | 1.375rem (22 px) | h2 |
| `--lh-text-2xl` | 1.75rem (28 px) | h1 under 640 px, large figures |
| `--lh-text-3xl` | 2.25rem (36 px) | h1 at 640 px and wider |

Line height 1.5 for text, 1.2 for headings. Weights: 400, 600, 700 only (750, 800 and 850 are replaced). No uppercase labels with letter-spacing; `.page-eyebrow` and `.shell-label` lose `text-transform` and `letter-spacing` in `legacy.css`. Heading letter-spacing: `-0.01em` at 2xl and 3xl, none elsewhere.

### 4.4 Spacing, radii, elevation, sizes

- Spacing: `--lh-space-1` 4 px, `-2` 8, `-3` 12, `-4` 16, `-5` 20, `-6` 24, `-8` 32, `-10` 40, `-12` 48, `-16` 64. Only these values in new CSS.
- Radii: `--lh-radius-sm` 6 px (badges, small chips), `--lh-radius-md` 10 px (buttons, inputs), `--lh-radius-lg` 16 px (cards, dialogs, sheets), `--lh-radius-pill` 999 px (status badge, tab indicator, language switcher only).
- Elevation: cards are flat with a 1 px `--lh-border`. One shadow, `--lh-shadow-overlay: 0 12px 32px rgb(23 49 59 / .18)`, for dialog, sheet and toast only. The fixed bar has a 1 px top border, no shadow.
- Sizes: `--lh-target: 2.75rem` (44 px), `--lh-tabbar-h: 3.5rem`, `--lh-header-h: 3.5rem`, `--lh-sidebar-w: 15.5rem`, `--lh-content-max: 77.5rem`.
- Layers: `--lh-z-bar: 20`, `--lh-z-sheet: 40`, `--lh-z-dialog: 50`, `--lh-z-toast: 60`.
- Motion: `--lh-dur: 160ms`, `ease-out`, on colour and opacity only. The `translateY(-1px)` hover lift is removed. The existing `prefers-reduced-motion` rule moves to `base.css` unchanged.

### 4.5 `base.css` floors (apply to every page from day one)

- `:where(input, select, textarea) { font: inherit; font-size: max(1rem, 16px); }`
- `:where(button, [role="button"]) { font: inherit; }`
- `:where(ul, ol)[class] { padding: 0; margin: 0; list-style: none; }` is **not** added (it would change existing lists); instead `.settings-items, .request-list` get `padding: 0; list-style: none` in `legacy.css` (C-shell-P2-4).
- Focus: `:where(a, button, input, select, textarea, summary, [tabindex]):focus-visible { outline: 3px solid var(--lh-focus); outline-offset: 2px; }`; inside `.lh-on-dark`, `.invoice-hero`, `.review-preview` the colour is `--lh-focus-inverse`.
- `.sr-only` as today.

### 4.6 Retuning of `legacy.css` (the only edits to moved rules)

- `.page-input`, `.page-textarea`, `.tertiary-button`, `.filter-button`, `.sign-out`: border `var(--lh-border-control)`.
- `.secondary-button`: becomes neutral, identical to `.tertiary-button` (white, control border, ink text). The peach style that meant both "delete" and "approve" is gone. Groups then give each such button its real variant through `Button`.
- `.danger-warning`: `border: 1px solid var(--lh-danger); border-radius: var(--lh-radius-md)` instead of `border-left: 4px`.
- `.filter-button` and `.settings-nav a`: `min-height: 44px`.
- `.page-back`: `display: inline-flex; align-items: center; min-height: 44px`.
- `.status-badge` and `.movement-origin`: `font-size: var(--lh-text-xs)`.
- Every hex colour replaced by the nearest token; every font size under 0.75rem raised to `--lh-text-xs`.

## 5. Shared primitives

All under `src/ui/primitives/`, exported from `src/ui/primitives/index.ts`. Class names start with `lh-` and are styled in `primitives.css`. Group builders **must** use these and must not write their own button, input, error, toast, dialog, table or state styles.

No dependency is added. There is no jsdom in this repository, so unit tests render with `renderToStaticMarkup` (as `tests/unit/ui/route-states.test.ts` does) and test extracted pure functions; behaviour that needs a browser is tested in Playwright on the `/ui-kit` page (section 5.15).

### 5.1 Button

`Button.tsx` exports `Button` and `ButtonLink`.

```ts
interface ButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, "className"> {
  variant?: "primary" | "secondary" | "danger" | "quiet"; // default "secondary"
  busy?: boolean;          // sets aria-busy and disabled; the label stays visible
  busyLabel?: string;      // replaces the label while busy, for example "Saving…"
  icon?: ReactNode;        // optional 20 px icon before the label
  iconOnly?: boolean;      // square 44 px; requires aria-label
  fullWidth?: boolean;
}
interface ButtonLinkProps { href: string; variant?: ButtonProps["variant"]; children: ReactNode; fullWidth?: boolean; }
```

- `type` defaults to `"button"`.
- Variants: primary = `--lh-brand` fill, white text; secondary = white, `--lh-border-control` border, ink text; danger = `--lh-danger` fill, white text; quiet = no border, `--lh-brand` text, underlined on hover.
- One primary button per view or dialog. Danger is only for an action that removes or cannot be undone, and it always goes through `ConfirmDialog` or `useConfirm`.
- A group of buttons sits in `<div class="lh-actions">`: a wrapping row with 8 px gap; under 640 px the buttons stack full width with the primary first.

Acceptance:
- Rendered box at least 44 by 44 px at every viewport (`min-height` and `min-width: var(--lh-target)`), font 16 px, weight 600.
- Disabled: `--lh-surface-sunken` fill, `--lh-ink-muted` text, `cursor: not-allowed`; no opacity trick.
- `iconOnly` without `aria-label` throws in development.
- Static markup of each variant contains `class="lh-button lh-button-<variant>"` and `type="button"`.

### 5.2 Field, TextInput, Select, Textarea

`Field.tsx` wraps one control with its label, hint and error and wires the ids.

```ts
interface FieldProps {
  label: string;
  hint?: string;
  error?: string | null;     // shown directly under the control
  optional?: boolean;        // appends "(optional)" / "(opcional)" to the label
  children: (control: { id: string; "aria-describedby"?: string; "aria-invalid"?: true }) => ReactNode;
}
```

`TextInput`, `Select` and `Textarea` take the native props (minus `className`) and render `lh-input`. Typical use: `<Field label=… error=…>{(c) => <TextInput {...c} value=… onChange=… />}</Field>`.

Acceptance:
- Control font size 16 px at every viewport, `min-height: 44px`, 1 px `--lh-border-control` border (4.64:1), radius md, padding 10 px 12 px.
- Label is a real `<label for>`, above the control, 16 px, weight 600. Hint is 14 px `--lh-ink-muted`, between label and control.
- Error: `<p class="lh-field-error" id=… role="alert">` immediately after the control, 14 px, `--lh-danger`, starting with a 16 px warning icon (so colour is not the only signal). The control gets `aria-invalid="true"`, a `--lh-danger` border 2 px wide, and the error id in `aria-describedby` (after the hint id).
- `form.ts` exports `focusFirstInvalid(form: HTMLFormElement): void`, which focuses the first `[aria-invalid="true"]` control and scrolls it into view. Every submit handler that finds errors calls it.
- Checkboxes and radios are native, 20 by 20 px, `accent-color: var(--lh-brand)`, inside `<label class="lh-choice">` with `min-height: 44px` and 10 px gap.

### 5.3 AmountInput (signed amounts without a minus key)

`AmountInput.tsx` plus the pure helpers in `amount-text.ts`.

```ts
interface AmountInputProps {
  value: string;                       // the same text parsePounds accepts: "", "12.50", "-250.00"
  onValueChange: (text: string) => void;
  signed?: boolean;                    // default false
  signLabels?: { positive: string; negative: string }; // required when signed
  id?: string; disabled?: boolean; "aria-describedby"?: string; "aria-invalid"?: true;
}
```

How it works, exactly:
- The text box is `<input type="text" inputMode="decimal" autoComplete="off">` and only ever holds the **magnitude** (digits and one decimal point). It is prefixed by a fixed "£".
- When `signed`, a `SegmentedChoice` with two options sits above the box. The options are words that say what the sign means on that page, passed in `signLabels`: for GST corrections "More GST was due" / "Less GST was due"; for an opening balance "In credit" / "Overdrawn". Choosing the negative option makes the emitted value start with `-`. Nobody has to type a minus.
- `onValueChange` receives sign plus magnitude in the form `parsePounds` already accepts (`src/modules/accounting/money.ts`). No API, server code or stored value changes.
- If the user types or pastes a leading `-` or `−` (hardware keyboard, Android keypad, paste of `-12.50`), it is removed from the box and the negative option is selected. When `signed` is false the minus is dropped.
- Commas: when the text also has a point, commas are thousands separators and are removed (`1,234.50`). When it has no point, a comma followed by exactly three digits at the end is a thousands separator (`1,250` is 1250); a single comma followed by one or two digits is the decimal mark and becomes a point (`45,50` is 45.50; the iOS decimal keypad shows a comma under a Spanish region setting, source-inferred). `£` and spaces are removed.
- A zero magnitude with the negative option selected emits `0`-form text without the minus, as `parsePounds` treats `-0` as 0.

`amount-text.ts`:
```ts
export function splitAmount(value: string): { negative: boolean; magnitude: string };
export function joinAmount(negative: boolean, magnitude: string): string;
export function cleanMagnitude(raw: string): { magnitude: string; sawMinus: boolean };
```

`SegmentedChoice.tsx`: `{ legend: string; options: Array<{ value: string; label: string }>; value: string; onChange(value): void; name: string }`, rendered as a `<fieldset>` of visually joined radio labels, each at least 44 px high.

Acceptance:
- Unit (pure): `cleanMagnitude("-12.50")` gives `{ "12.50", true }`; `"−3"` gives `{ "3", true }`; `"12,5"` gives `"12.5"`; `"45,50"` gives `"45.50"`; `"1,250"` gives `"1250"`; `"£1,234.50"` gives `"1234.50"`; `joinAmount(true, "250.00")` is `"-250.00"`; `joinAmount(true, "0")` is `"0"`; for every case `parsePounds(joinAmount(...))` does not throw when the magnitude is a valid amount.
- Browser (`/ui-kit`, 390 px): typing `250` then choosing the negative option shows the emitted value `-250`; pasting `-12.50` selects the negative option and leaves `12.50` in the box; the input's computed font size is 16 px; both segment targets are at least 44 px high.
- Device check, not automatable here: on an iPhone the decimal keypad opens and a negative amount can be entered using only the keypad and the two options.

### 5.4 Notice (inline message)

`Notice.tsx`: `{ tone: "error" | "success" | "warning" | "info"; title?: string; children: ReactNode; action?: ReactNode }`.

- A full 1 px border in the tone colour, the soft ground of the tone, a 20 px icon, radius md, padding 12 px 16 px. No left stripe.
- `role="alert"` for error, `role="status"` otherwise.
- Placement rule for groups: an error that belongs to an action is a `Notice tone="error"` **inside the same form or section, directly above the button that failed**. A field's own error is the `Field` error, not a `Notice`. No error is rendered only at the top of a long page, and none behind a dialog (dialog errors go in the dialog's `error` prop).

Acceptance: static markup has the role; text colour on ground is at least 4.5:1 (danger-strong on danger-soft 7.19; brand-strong on brand-soft 6.57; warning 7.53; ink on sunken 12+).

### 5.5 Toast

`Toast.tsx` exports `ToastProvider` and `useToast()`.

```ts
const toast = useToast();
toast.show({ message: string, tone?: "success" | "info" }); // default "success"
```

- Rule for groups: **success after an action is a toast; errors are never a toast.** Pages outside a shell (login, register, onboarding) use `Notice tone="success"` instead.
- `ToastProvider` is mounted once in `AppShell` and once in `PlatformShell`. Its live region is `<div class="lh-toast-region" aria-live="polite">`, always in the DOM, **with no `role`**; each toast is `<div class="lh-toast">`, also without a role. Reason: 37 e2e specs use an unscoped `page.getByRole("status")` (118 uses); an always-present `role="status"` would make every one of them ambiguous.
- `tests/e2e/helpers/ui-gates.ts` exports `expectToast(page, text)`. A group that turns an inline success message into a toast changes that spec's assertion from `getByRole("status")` to `expectToast`.
- A toast stays 6 seconds, pauses while hovered or focused, has a 44 px dismiss button (`aria-label` "Dismiss" / "Cerrar aviso"). At most three are shown; a fourth removes the oldest.
- Position: under 900 px, centred, `bottom: calc(var(--lh-tabbar-h) + env(safe-area-inset-bottom) + var(--lh-space-3))`; at 900 px and wider, bottom right, 24 px from the edges.

Acceptance: static markup of the provider contains the live region and no `role="status"`; in the browser a shown toast does not overlap the bar (its bottom edge is above the bar's top edge) and can be dismissed by keyboard.

### 5.6 ConfirmDialog and useConfirm

`ConfirmDialog.tsx` exports `ConfirmDialog`, `ConfirmProvider` and `useConfirm()`.

```ts
interface ConfirmDialogProps {
  open: boolean;
  title: string;                 // a question naming the thing: "Remove Ana from this business?"
  body?: ReactNode;              // what happens and whether it can be undone
  confirmLabel: string;          // a verb: "Remove", not "OK"
  cancelLabel: string;
  tone?: "danger" | "default";   // default "danger"
  busy?: boolean;
  error?: string | null;         // shown inside the dialog, above the buttons
  confirmPhrase?: string;        // when set, the user must type it to enable Confirm (danger zone)
  children?: ReactNode;          // extra fields, for example a reason
  onConfirm: () => void;
  onCancel: () => void;
}
const confirm = useConfirm();
if (!(await confirm({ title, body, confirmLabel, cancelLabel, tone }))) return;
```

- Native `<dialog>` with `showModal()`. Escape and the backdrop call `onCancel`. Focus returns to the trigger on close.
- Initial focus: Cancel when `tone` is danger, Confirm otherwise.
- Width `min(100% - 32px, 30rem)`, radius lg, the overlay shadow. Under 640 px the two buttons stack full width, Confirm first.
- `useConfirm` is the drop-in replacement for the 12 `window.confirm` call sites (and the `window.prompt` in settings categories becomes a `ConfirmDialog` with a field); `ConfirmProvider` is mounted in both shells. The controlled `ConfirmDialog` is for dialogs that carry fields or must show a server error (`ActionDialog` in the admin panel becomes this).
- Rule for groups: every action that deletes, removes access, voids, unlocks, deactivates or replaces data goes through one of the two. `window.confirm` is not used anywhere after the redesign.

Acceptance: static markup has `<dialog`, `aria-labelledby` pointing at the title, both labels, and the error text when `error` is set. Browser: opens, traps focus, Escape cancels, Confirm resolves `true`, focus returns to the trigger, buttons at least 44 px high, with `confirmPhrase` the Confirm button is disabled until the phrase matches.

### 5.7 Sheet

`Sheet.tsx`: `{ open: boolean; onClose(): void; title: string; children: ReactNode }`. A native `<dialog>` drawn as a bottom sheet (3.4). Used by the More sheet; groups may use it for long filter sets on phones. Acceptance as for the More sheet in 11.1.

### 5.8 DataTable (table that becomes cards)

`DataTable.tsx`.

```ts
interface Column<Row> {
  key: string;
  header: string;                         // also the label shown in card mode
  cell: (row: Row) => ReactNode;
  align?: "start" | "end";                // "end" for amounts; adds tabular-nums
  primary?: boolean;                      // exactly one column: the card's title
  hideLabelInCard?: boolean;
}
interface DataTableProps<Row> {
  caption: string;                        // visible above the table, or sr-only with captionHidden
  captionHidden?: boolean;
  columns: Column<Row>[];
  rows: Row[];
  rowKey: (row: Row) => string;
  actions?: (row: Row) => ReactNode;      // Buttons or ButtonLinks, last column / card footer
  empty: ReactNode;                       // an EmptyState, rendered instead of the table when rows is empty
  footer?: ReactNode;                     // optional totals row content
}
```

- One DOM for both layouts: a real `<table>` with explicit `role="table"`, `rowgroup`, `row`, `columnheader`, `cell`, so the semantics survive the display change. Every `<td>` starts with `<span class="lh-table-label" aria-hidden="true">{header}</span>`, hidden at 640 px and wider.
- 640 px and wider: normal table inside `<div class="lh-table-wrap" role="region" aria-label={caption} tabindex="0">` with `overflow-x: auto`, so a table wider than its card scrolls inside the box, never the page. Header row on `--lh-surface-sunken`, 12 px weight 700; cells 14 px 12 px padding; row lines `--lh-border`.
- Under 640 px: `thead` is `sr-only`; each `tr` is a card (1 px border, radius lg, 16 px padding, 12 px gap between cards); the `primary` cell is first, full width, 16 px weight 700, no label; every other cell is a two-column grid, label (14 px muted) left and value right-aligned; the actions cell is last, full width, buttons stacked or wrapped at 44 px. `overflow-x` is `visible`; nothing is wider than the card.
- Long unbroken values (references, file names) use `overflow-wrap: anywhere`.

Acceptance:
- Static markup: one `<table>`, a caption, one `th` per column, one label span per data cell, `empty` instead of the table for no rows.
- Browser on `/ui-kit` with an 8-column, 12-row sample: at 390 and 412 px `document.documentElement.scrollWidth` is at most the viewport width, the header row is not visible, every row shows all eight labels and values, action targets are at least 44 px; at 1280 px it is a table with a visible header.

### 5.9 Empty, loading and error states

`States.tsx`.

```ts
interface EmptyStateProps { title: string; body: string; action?: ReactNode }
interface LoadingStateProps { label: string; rows?: number }              // default 3 skeleton rows
interface ErrorStateProps { title: string; body: string; retry?: { label: string; onClick: () => void } }
```

- `EmptyState`: a plain block in the place of the list (no illustration, no icon tile). The title says what is missing, the body says why and what to do, the `action` is the one `Button` or `ButtonLink` that fills it. Groups write three different texts where they apply: nothing yet, nothing matches the filter (action: clear the filter), no permission.
- `LoadingState`: `role="status"`, the `label` in `sr-only` text naming what is loading ("Loading your invoices…"), skeleton rows with the existing shimmer, which stops under reduced motion.
- `ErrorState`: `role="alert"`, title, body that says what failed and that saved data is safe, and a retry `Button variant="primary"`.
- `RouteStates.tsx` is rebuilt on `LoadingState` and `ErrorState` and keeps its two exports and its texts, so `tests/unit/ui/route-states.test.ts` stays green.

Acceptance: static markup has the roles and texts; the retry button is at least 44 px high; no state renders the words "No data".

### 5.10 Human labels

`src/ui/labels/human-label.ts`. Purpose: a raw key, id or code never reaches an owner.

```ts
type LabelDomain =
  | "documentStatus" | "invoiceStatus" | "salesInvoiceStatus" | "jobStatus"
  | "role" | "businessStatus" | "requestStatus" | "closeCheck" | "lockKind" | "accountKey";
interface LabelContext {
  accounts?: ReadonlyArray<{ id: string; name: string }>;       // money accounts, for "bank:<id>"
  people?: ReadonlyArray<{ userId: string; displayName: string }>;
}
export function humanLabel(domain: LabelDomain, value: string, locale: SupportedLocale, context?: LabelContext): string;
export function actorLabel(userId: string, locale: SupportedLocale, people?: LabelContext["people"]): string;
export function labelFrom(map: Record<string, string>, value: string, fallback: string): string;
```

- Dictionaries are in `ui.json` under `labels.<domain>.<value>`, in both locales. Each domain also has `labels.<domain>._unknown`, for example "Unknown status" / "Estado desconocido", "Another check" / "Otra comprobación", "An account" / "Una cuenta".
- `humanLabel` never returns its input. An unknown value returns the domain's `_unknown` text.
- `accountKey`: `bank:<id>` returns the name of the account with that id from `context.accounts`, or "A bank or cash account" / "Una cuenta de banco o efectivo" when it is not found; any other key is looked up in `labels.accountKey` (seeded from `src/modules/ledger/standard-chart.ts`).
- `actorLabel`: the display name from `people`, else "A team member" / "Alguien del equipo". It never returns `user-1`.
- `closeCheck` is seeded with every key of `registry.closeChecks` (the 13 year-end checks and the GST one).
- `labelFrom` is for enums that belong to a single group: the group keeps the map in its own namespace file and passes it in, so `ui.json` stays foundation-only.
- The builder seeds the cross-page domains from the source enums: `src/db/schema/documents.ts`, `src/db/schema/invoices.ts`, the sales invoice status type in `src/modules/sales`, `src/db/schema/jobs.ts`, `src/db/schema/memberships.ts` (roles, with the words the members page already uses in `experience.json` `members.roles`: Owner, Manager, Bookkeeper, Accountant, Viewer; replaces `business.role.replace("_", " ")` in `BusinessSwitcher`), `src/db/schema/join-requests.ts`, the lock kinds in `src/modules/ledger`.

Acceptance (unit, `tests/unit/ui/human-label.test.ts`):
- For every value of every seeded enum and every `registry.closeChecks` key, and for both locales, `humanLabel` returns a string that is not the input, does not contain `_`, and is not the `_unknown` text.
- `humanLabel("documentStatus", "something_new", "en")` returns the `_unknown` text.
- `humanLabel("accountKey", "bank:abc", "en", { accounts: [{ id: "abc", name: "Barclays" }] })` is `"Barclays"`; without context it contains neither `bank:` nor `abc`.
- `actorLabel("user-1", "es")` is "Alguien del equipo".

### 5.11 Formatting

`src/ui/format.ts`, one place for the three formatters that exist today (`reports/view.ts`, `experience/ui/format.ts`, `platform/platform-date.ts`).

```ts
export function formatMoney(pence: number): string;                          // "£6,198.17", "-£552.19"
export function formatDate(isoDate: string, locale: SupportedLocale): string;      // "7 Dec 2026" / "7 dic 2026"
export function formatDateTime(iso: string, locale: SupportedLocale): string;      // Europe/London time
export function formatMonth(month: string, locale: SupportedLocale): string;       // "2026-12" -> "December 2026" / "diciembre de 2026"
export function formatDateRange(from: string, to: string, locale: SupportedLocale): string;
```

- Money is written the same in both languages: pound sign first, comma thousands, point decimals, minus before the pound sign. This matches what the amount fields accept.
- Dates use `en-GB` and `es-ES`; a calendar date is formatted in UTC from its `YYYY-MM-DD`; a timestamp is shown in `Europe/London` (Jersey time).
- Groups replace their local formatters with these; the foundation does not edit module files.

Acceptance (unit): `formatMoney(-55219)` is `"-£552.19"`; `formatMoney(619817)` is `"£6,198.17"`; `formatDate("2026-12-15", "en")` is `"15 Dec 2026"`; `formatMonth("2026-12", "es")` is `"diciembre de 2026"`; `formatDateTime("2026-07-01T12:00:00Z", "en")` shows 13:00.

### 5.12 PageHeader

`PageHeader.tsx`: `{ title: string; description?: string; back?: { href: string; label: string }; actions?: ReactNode }`.

- Renders the optional back link (44 px high, text "‹ {label}", where the label is the **name of the page it goes to**), the page's only `<h1>` (2xl under 640 px, 3xl above), the description (16 px muted) and the actions in `lh-actions`.
- Sets `document.title` to `"{title} · LedgerHarbour"` in an effect that depends on `title`, so every page gets its own title in the active language. The browser test checks that the title is still the page's after a client navigation away and back (Next re-applies the root default on navigation; the effect must run after it).
- No eyebrow line.
- Rule for groups: every page starts with `PageHeader` inside a root `<div>` (not `<main>`). A top-level page has no back link (the nav shows where it is); a child page links to its parent.

Acceptance: static markup has one `h1`; the back link is an `<a>` with the label; unit test of the title string builder.

### 5.13 Badge

`Badge.tsx`: `{ tone: "positive" | "negative" | "warning" | "neutral"; children: ReactNode }`, 12 px weight 700, radius pill, padding 4 px 8 px, no dot. `src/ui/StatusBadge.tsx` and `src/ui/platform/StatusBadge.tsx` become thin wrappers over it and keep their props.

### 5.14 Small shared patterns

Several groups need the same small things; they are defined once here so no group invents its own.

- **Tabs inside a page** (Sales: invoices, takings, payouts). `Tabs.tsx`: `{ label: string; tabs: Array<{ id: string; label: string }>; value: string; onChange(id): void }`, rendered as `role="tablist"` with `role="tab"` buttons, 44 px high, arrow keys move between tabs, same look as the settings sub-nav (current: `--lh-ink` ground, white text). The panel is the caller's, with `role="tabpanel"` and `aria-labelledby`.
- **Filter chips** (activity categories, supplier invoice filters). `Chips.tsx`: `{ label: string; options: Array<{ value: string; label: string }>; value: string; onChange(value): void }`, a labelled group of `aria-pressed` buttons, 44 px high, radius md, wrapping. Pressed: `--lh-brand-soft` ground, `--lh-brand-strong` text, 1 px `--lh-brand` border. Replaces `.filter-button`.
- **Disclosure** for long pages: native `<details class="lh-disclosure">` with a `<summary>` at least 44 px high, 16 px weight 600, a chevron that turns when open. No component.
- **Card**: `class="lh-card"` (surface, 1 px `--lh-border`, radius lg, padding 16 px under 640 and 24 px above, no shadow). A box inside a card is `class="lh-inset"` (`--lh-surface-sunken`, radius md, no border). A bordered card is never placed inside a bordered card.
- **Row actions**: the actions of one list row or table row sit in `<div class="lh-row-actions">`. Under 640 px they are a two-column grid (one column when there is a single action), not a full-width stack; a row shows at most two actions, further ones go behind a "More" `Button variant="quiet"` that opens a `Sheet`. `lh-actions` (full-width stack) is only for the actions of a form or a page.
- **Loaded flag**: a list shows `LoadingState` until the first load ends, `ErrorState` with retry when it failed, and `EmptyState` only when it loaded without error and has no rows. An error and an empty text are never shown together.

Acceptance: `tabs.test.tsx` and `chips.test.tsx` check roles, `aria-selected` and `aria-pressed` in static markup; on `/ui-kit` every tab, chip and summary is at least 44 px high at 390 px.

### 5.15 The `/ui-kit` page

`src/app/(app)/ui-kit/page.tsx` renders every primitive in every state inside the real shell, with sample data that is plainly labelled as sample. It calls `notFound()` unless `process.env.LEDGERHARBOUR_PLAYWRIGHT_HARNESS === "true"` or `process.env.NODE_ENV === "development"`. (The e2e server runs with `AUTH_MODE=firebase` and the harness flag, see `scripts/playwright-server.ts`, so an `AUTH_MODE` guard would hide the page from the tests.) It gives the browser tests a target before any page is migrated, and gives group builders a live reference. It has no nav entry.

## 6. `<html lang>` and titles

- `src/middleware.ts`: after the production check, compute `locale = resolveLocale(request.nextUrl.searchParams.get("locale"))` and return `NextResponse.next({ request: { headers } })` with the request header `x-lh-locale` set to it. An incoming `x-lh-locale` header from the client is overwritten.
- `src/app/layout.tsx`: becomes `async`, reads `(await headers()).get("x-lh-locale")`, passes it through `resolveLocale`, and renders `<html lang={locale}>`. It imports the six style files, exports `viewport` (section 7), and replaces the static `metadata` with `generateMetadata()` that returns the title default "LedgerHarbour" and the description in the active language (texts in `ui.json` under `meta`).
- `src/ui/shell/LocaleSync.tsx` (client, inside `<Suspense>` in the root layout body): on every change of the `locale` query parameter it sets `document.documentElement.lang`. This is needed because a `Link` navigation does not re-render the root layout.
- The source of the locale stays the `?locale=` query; no cookie is introduced. The default stays `en`.
- `LanguageSwitcher` labels are always "English" and "Español" (with the tilde), each link has `lang="en"` or `lang="es"` and is at least 44 px high.

Acceptance: a server response for `/login?locale=es` contains `<html lang="es"`; for `/login` it contains `<html lang="en"`; after clicking the language switcher (client navigation) `document.documentElement.lang` matches the new locale; `document.title` on a migrated page is in the active language.

## 7. Safe areas and the fixed bar

- `src/app/layout.tsx` exports `viewport: Viewport = { width: "device-width", initialScale: 1, viewportFit: "cover", themeColor: "#f7f8f5", colorScheme: "light" }`. Zoom is not disabled (no `maximumScale`, no `userScalable`).
- Bar: height `calc(var(--lh-tabbar-h) + env(safe-area-inset-bottom))`, `padding-bottom: env(safe-area-inset-bottom)`, `padding-left: max(var(--lh-space-2), env(safe-area-inset-left))`, the same on the right.
- Header: `padding-top: env(safe-area-inset-top)`; header and body side padding `max(var(--lh-space-4), env(safe-area-inset-left))` and the same on the right.
- Content under 900 px: `.shell-body { padding-bottom: calc(var(--lh-tabbar-h) + env(safe-area-inset-bottom) + var(--lh-space-6)); }`. `--lh-tabbar-h` is in rem, so the reserved space grows with the system font size together with the bar.
- `html { scroll-padding-bottom: calc(var(--lh-tabbar-h) + env(safe-area-inset-bottom) + var(--lh-space-4)); scroll-padding-top: var(--lh-space-4); }` under 900 px, so a focused control is never left behind the bar (WCAG 2.4.11).
- Heights: `.app-shell` and `.platform-shell` use `min-height: 100vh; min-height: 100dvh;` (the first line is the fallback). The sidebar uses `height: 100dvh`. Sheets use `max-height: 85dvh`. No new rule uses `100vh` alone.
- The other files that use `100vh` belong to group A (`src/ui/auth/AuthForm.tsx` twice, the three onboarding pages, `src/app/page.module.css`); group A applies the same two-line pattern.

Acceptance: at 390 and 412 px, after scrolling to the end of a page, the bottom edge of the last element inside `#main` is above the top edge of the bar; tabbing through a long form never leaves the focused element's box intersecting the bar; `grep -rn "100vh" src` finds only lines that are followed by a `100dvh` line.

## 8. Functions of the shell today and where each lives after

Nothing is removed.

| # | Function today (`AppShell.tsx` unless noted) | After |
|---|---|---|
| 1 | Logo link to `/portfolio`, `aria-label` "LedgerHarbour" | Header, all sizes, same link, same `img` and `.shell-brand` class |
| 2 | Language switcher (English, Español), keeps the path and query, `aria-current` | Desktop: header. Phone: More sheet, Account group. Same component |
| 3 | Signed-in name and email (hidden on phones today) | Desktop: header. Phone: More sheet, Account group (now visible) |
| 4 | Sign out: Firebase sign-out, then the server action | Desktop: header. Phone: More sheet. Same form and handler, as a `Button` |
| 5 | Business switcher: every business, active ones are links to their dashboard with `aria-current`, inactive ones are not links, role and Active or Inactive badge | Desktop: top of the sidebar (current business, the others under "Switch business"). Phone: top of the More sheet, opened by the business name in the header. Role through `humanLabel("role")` |
| 6 | Portfolio link with `aria-current` | Desktop: sidebar, Account group. Phone: More sheet; a tab when no business is open |
| 7 | Administration link for platform admins | Desktop: sidebar, Account group. Phone: More sheet |
| 8 | Six business links: Upload, Invoices / review, Documents, Movements, Year, Settings | Shell items in `nav-model.ts` (3.2): sidebar on desktop; Add is a tab, the rest are in the More sheet |
| 9 | Disabled nav items when no business is open | The business groups are not rendered at all when no business is open; the sidebar shows a line "Choose a business to see its pages" / "Elige un negocio para ver sus páginas" |
| 10 | Registry nav items per business, filtered by `visible(profile)` on the server | Unchanged server side; rendered through `buildNavModel` |
| 11 | `aria-current="page"` on the current item; Settings current on any `/settings/` path | `isCurrent` in `nav-model.ts`, same rule; Join requests and Projects get their own rows and highlight |
| 12 | `?locale=` and the rest of the query kept on every nav link | Same `hrefFor`; now also in `PlatformShell` |
| 13 | Settings sub-nav (6 tabs) on `/settings/` paths | `SettingsNav` with 7 tabs (adds Book categories, 3.5) |
| 14 | Dashboard reachable only through the business switcher | Home tab and Home sidebar row |
| 15 | Route loading skeleton and route error with retry (`RouteStates.tsx`) | Same exports, built on `LoadingState` and `ErrorState` |
| 16 | Focus ring on links, buttons, inputs, textareas, selects, summaries; white ring on dark heroes | `base.css` (4.5) |
| 17 | `prefers-reduced-motion` rule | `base.css`, unchanged |
| 18 | Shared classes (`primary-button`, `page-input`, `page-card`, `status-badge`, `sr-only`, and the page classes) | `legacy.css`, working until every page is migrated; `sr-only` permanent in `base.css` |
| 19 | Phone bottom padding so content clears the bar | Section 7, now tied to the bar's real height |
| 20 | `(app)/layout.tsx`: redirect to `/login` without a session, business list, platform admin check, Firebase config, `extraNav` | Unchanged |
| 21 | Platform shell: brand link to `/admin`, four tabs, language, name and email, sign out | Unchanged structure, section 3.7 |
| 22 | `OnboardingSignOut` | Same behaviour, rendered with `Button variant="secondary"` |

## 9. Step list for the foundation builder

Each step ends with its check. Commands are in section 11.3.

0. Copy the two untracked e2e helpers from the avanzar copy into the worktree (they are not in git): `cp /root/LedgerHarbour-avanzar/.playwright-alt.config.ts /root/LedgerHarbour-avanzar/.playwright-alt-server.ts .`. Add `resolve: { alias: { "@": <absolute path of src> } }` to `vitest.config.ts`: shell files import with `@/`, the config has no alias today, and the only existing UI unit test imports a file without `@/` imports (whether Vitest resolves `@/` without it was not verified; the alias is harmless either way). Check: a throwaway test that renders `BusinessSwitcher` with `renderToStaticMarkup` passes.
1. Add `ui.json` (en, es) with `shell`, `meta`, `labels`, `common` (Close, Cancel, optional, Dismiss, Loading); register the `ui` namespace in `src/i18n/config.ts`; add `"ui"` to the namespace list in `tests/unit/i18n/message-parity.test.ts`. Check: the parity test passes.
2. Create the six style files; move the CSS out of `AppShell.tsx`, `PlatformShell.tsx` and `RouteStates.tsx` as in 4.1; import them in `src/app/layout.tsx`. Check: the existing e2e folders `tests/e2e/navigation` and `tests/e2e/smoke` still pass before any markup change.
3. `nav-model.ts` with `buildNavModel` and `isCurrent`, and its unit test. Check: section 11.1 unit list.
4. Primitives and patterns 5.1 to 5.14 with their unit tests, then the `/ui-kit` page.
5. Rebuild `AppShell` on `TabBar`, `MoreSheet`, `Sidebar`, `SettingsNav`, `AccountMenu`; mount `ToastProvider` and `ConfirmProvider`; add the skip link and `id="main"`. Rebuild `PlatformShell` (3.7).
6. Middleware header, async root layout, `generateMetadata`, `viewport`, `LocaleSync` (sections 6 and 7).
7. Rewrite the pinned tests: `tests/e2e/navigation/shell-layout.spec.ts` (five tabs, More sheet, seven settings tabs), `tests/e2e/navigation/business-switcher.spec.ts` (switcher inside the sidebar and the sheet; `.language-switcher` selected with `:visible`; no fallback business on `/portfolio`), `tests/e2e/branding/logo-assets.spec.ts` (logo size only if it asserts one). `tests/unit/registry/shell-nav.test.ts` and `tests/unit/profile/registration.test.ts` must pass unchanged. Run `grep -rln "Workspace\|shell-nav\|Sign out\|Authorized businesses" tests/e2e` and fix every other spec that drove the old bar (seven files match today).
8. Shared e2e plumbing. Create `tests/e2e/helpers/session.ts` with the one `signIn(page, email)`; replace the 30 copies of `async function signIn` in the specs with an import of it (mechanical; no other change to group specs). In `helpers/business.ts`, read the new business id from the JSON response of the create request (`page.waitForResponse` on the POST the create-business form sends) instead of matching `business-…` in the status text, because the redesign removes raw ids from the screen. Contract with group A: the helper finds the login form by the label "Work email", the button "Continue with email" and a status that contains "Signed in as", and the create form by the label "Business name" and the button "Submit request". Group A keeps those five accessible names, or names the new ones in its report so the foundation owner changes `session.ts` and `business.ts` in the same merge.
9. Move the seeding code of `scripts/design-review/capture.pw.ts` into `tests/e2e/helpers/design-seed.ts` (the capture script imports it; it already runs with the same server environment as the e2e suite, `createPlaywrightServerEnv`), write `tests/e2e/helpers/ui-gates.ts` and the foundation specs (section 11).
10. Run `node /root/.claude/skills/impeccable/scripts/detect.mjs --json src/ui src/app/layout.tsx` once and fix what it reports in foundation files.

## 10. Rules the group builders follow (summary)

- Use the primitives and patterns of section 5. No new button, input, error, toast, dialog, table, tab, chip, card or state styles; no `window.confirm`; no `<style>` elements; no hex colours, only tokens.
- Page root is a `<div>` that starts with `PageHeader`. One `<h1>` per page.
- No text under 12 px; inputs 16 px; every control at least 44 by 44 px under 900 px (inline links inside a sentence are exempt, as in the critique's measure).
- Errors next to the control or directly above the failing button; success as a toast.
- Tables through `DataTable`; no element wider than the viewport.
- No raw key, id or ISO string in the UI: `humanLabel`, `labelFrom`, `actorLabel`, `format.ts`.
- New texts go in the group's own namespace files, in both locales in the same commit.
- A group that needs a new nav destination or a new token asks the foundation owner; it does not edit the files of 2.1.

## 11. Acceptance tests

### 11.1 Foundation gate (must pass before any group starts)

Unit, in `tests/unit/ui/` (render with `renderToStaticMarkup`, mock `next/navigation` as `route-states.test.ts` does):
- `nav-model.test.ts`: with the real `registry.navItems` and a profile where GST and employer are on, `tabs` keys are `home, inbox, upload, calendar`; every visible registry key and every shell key appears exactly once in `all`; ties sort by key (`gst` before `payroll`, `filings` before `profile`); an unknown key lands in `other`; with GST and employer off, `gst` and `payroll` are absent everywhere; `isCurrent` cases for `home` (exact match only), `settings` on `/settings/chart`, `requests` on `/members`, a child path (`/movements/import` highlights `movements`).
- `app-shell.test.tsx`: static markup for a phone-agnostic render contains the two `nav` elements named "Workspace" (`.shell-tabbar` and `.shell-sidebar-nav`), five tab elements in the first, a `dialog` that contains a link for every item of `all` that is not a tab, the business names, both language links, the Sign out button, exactly one `<main id="main">`, and no `<style`. The same in Spanish with the Spanish labels.
- `button.test.tsx`, `field.test.tsx`, `amount-text.test.ts`, `amount-input.test.tsx`, `notice.test.tsx`, `toast.test.tsx`, `confirm-dialog.test.tsx`, `data-table.test.tsx`, `states.test.tsx`, `page-header.test.tsx`, `human-label.test.ts`, `format.test.ts`: the acceptance lines of section 5.
- `tokens.test.ts`: reads `tokens.css`, computes WCAG contrast for the pairs of table 4.2 and asserts text pairs are at least 4.5 and `--lh-border-control` on `--lh-surface` and on `--lh-bg` is at least 3; asserts no `font-size` below `0.75rem` or `12px` in the six style files.
- `route-states.test.ts` and `tests/unit/i18n/message-parity.test.ts` pass (the parity test now covers `ui.json`).

Browser, `tests/e2e/foundation/shell-<width>.spec.ts` (one file per viewport, one shared body in `tests/e2e/foundation/shell-body.ts`), seeded with `design-seed.ts` (GST registration and employer profile on, so GST and Staff pay are visible; two businesses; a platform admin), run at **390 by 844, 412 by 915 and 1280 by 800**, in **English and Spanish**:
- Shell pages `/business/<id>`, `/business/<id>/movements`, `/business/<id>/settings/workbook`, `/portfolio`, `/admin`, and `/ui-kit`:
  - no horizontal overflow: `document.documentElement.scrollWidth <= viewport width` (the configured width, not `innerWidth`);
  - no console errors, page errors or failed requests (the existing `browserWithDiagnostics` fixture);
  - `document.documentElement.lang` equals the locale;
  - exactly one `main` element **inside the shell chrome and `/ui-kit`** (pages are checked in the final gate).
- Shell chrome (header, bar, sheet, sidebar, settings nav) and everything on `/ui-kit`: every visible interactive element is at least 44 by 44 px at 390 and 412, with the same exemptions as `capture.pw.ts` lines 279 to 287; every text input, select and textarea has a computed font size of at least 16 px; no visible text node is under 12 px.
- Navigation reaches every destination. At 390 and 412: the bar has five tabs; each tab label is on one line (`scrollWidth <= clientWidth`, element height under 20 px) in both locales; for every item in the expected list (built from the same `buildNavModel` the app uses, for the seeded profile) the test opens the More sheet when the item is not a tab, clicks the item, and expects the URL path and an `h1`. `/activity` and `/projects` are in that list. At 1280: the same through the sidebar, scrolling the row into view first. All seven settings tabs are reached.
- More sheet: opens from the More tab and from the business name; focus moves inside; Escape closes and returns focus; switching to the second business lands on its dashboard; Sign out ends on `/login`.
- Bar clearance: on `/business/<id>/movements` at 390, after scrolling to the end, the last element of `#main` ends above the bar.
- Primitives on `/ui-kit`: the browser lines of 5.3, 5.5, 5.6, 5.8, 5.12 and 5.14.

### 11.2 Final gate (after the six groups are merged)

`tests/e2e/foundation/final-gate.spec.ts`, skipped unless `LH_UI_FINAL_GATE` is set. It iterates the full page list of `capture.pw.ts` (46 routes plus the `-empty` variants) and applies `runUiGates(page, width)` from `tests/e2e/helpers/ui-gates.ts` to the whole page. It runs **one viewport per server start**, chosen by the variable (`LH_UI_FINAL_GATE=390`, then `412`, then `1280`, then `es-390`): the design capture showed the dev server growing to about 8 GB and crashing when all viewports ran against one server. Checks:
- no horizontal overflow; no console errors, page errors or failed requests;
- zero interactive elements under 44 by 44 px at 390 and 412 (same exemptions);
- zero text inputs under 16 px; zero text nodes under 12 px;
- exactly one `main`, exactly one `h1`;
- `html lang` matches; `document.title` is not the default;
- no visible text matching `/\b(needs_review|suspense_nil|user-\d+|business-\d+|bank:[0-9a-f-]{8,})\b/` or an ISO timestamp `/\d{4}-\d{2}-\d{2}T\d{2}:/`;
- every destination is reachable by nav from the dashboard.

The `es-390` run uses `?locale=es` and checks overflow, single-line tab labels, `html lang` and the raw-text pattern.

Each group runs `runUiGates` on its own pages in its own spec before it reports done; the helper is the single definition of the gate.

Baseline to beat (from `measurements.json`): 616 small targets at 390, 620 at 412, 127 small inputs, 73 pages with small text, 1 overflowing page. Target: 0 in each.

### 11.3 Commands (from `AGENTS.md`)

```
export PATH="$HOME/.nvm/versions/node/v26.12.1/bin:$PATH"
corepack pnpm exec vitest run tests/unit/ui/<file> --no-file-parallelism
corepack pnpm exec vitest run --no-file-parallelism
corepack pnpm lint
rm -rf .next; PLAYWRIGHT_HTML_OPEN=never LH_E2E_PORT=3101 flock /tmp/lh-e2e-3101.lock corepack pnpm exec playwright test --config .playwright-alt.config.ts tests/e2e/foundation --reporter=line
```

`.playwright-alt.config.ts` and `.playwright-alt-server.ts` are untracked files that exist only in `/root/LedgerHarbour-avanzar`; every builder copies them into its own worktree first (step 0 of section 9). Run e2e folders one at a time (`tests/e2e/foundation`, then `tests/e2e/navigation`, then `tests/e2e/branding`). `shell.spec.ts` is split into three files by viewport (`shell-390.spec.ts`, `shell-412.spec.ts`, `shell-1280.spec.ts`) that share one body, so a crash costs one viewport, not the run. Under load a PGlite unit file can time out at 30 s and Chromium can report "Page crashed"; rerun that file alone before blaming the change. The Playwright projects stay Chromium; the phone runs set viewport, `isMobile`, `hasTouch` and the user agents of `capture.pw.ts`.

### 11.4 Not testable on this machine (manual device check for the operator)

WebKit does not launch here, so these stay source-inferred until checked on a real iPhone and a real Android phone: no zoom when an input gets focus; the decimal keypad and the sign options in `AmountInput`, including a Spanish region; the bar clearing the home indicator; `100dvh` with the browser toolbar shown and hidden; the keyboard not covering the focused field; system font size at 200 %.

## 12. Spanish and English parity

- Every new text is in `ui.json` in both locales; `message-parity.test.ts` fails on a missing key.
- No user-visible string is written inline in a foundation component. The inline `copy` object of `AppShell.tsx:71-95`, the `settingsLinks` labels and the texts of `BusinessSwitcher`, `LanguageSwitcher` and `RouteStates` move to `ui.json`.
- The shell e2e runs in both locales (11.1); the unit test of `app-shell` renders both.
- Longest tab label is "Calendario" (10 characters, about 64 px at 12 px weight 600) in a 74 px tab at 390: it fits on one line; the test asserts it.

## 13. Out of scope here: findings that belong to the page groups

The foundation gives the tools; these are fixed in the group plans.

- **A (entry and admin):** registration says "Account ready" but login rejects unverified emails (A-register-P0-1); invitees losing `?token` (A-auth-continue-P1-2); post-login routing; the three different locale toggles and "Espanol" on auth and onboarding; the generic `button {}` rules in create-business and join-business; landing page type sizes and its 44 px targets; admin card-tables and ids instead of names (move to `DataTable`, `humanLabel`); admin errors behind the dialog (move to `ConfirmDialog` with `error`); the `100vh` lines in A's files; portfolio role strings.
- **B (home):** `£-552.19`, US-order dates and raw statuses on the dashboard (use `format.ts`, `humanLabel`); "Nothing needs you" after a failed source; "Saved." when Profile cannot clear an answer; unstyled controls on Calendar and Profile; the pending-business redirect that loses its reason; a "See activity" link on the dashboard.
- **C (money in and out):** loan repayment asking for a "Statement line ID" (C-bank-P0-1); breadcrumbs that link to the wrong page (use `PageHeader` back rules); Approve styled as a warning and ignoring unsaved edits; bank page length; list row layout; delete confirmations through `useConfirm`.
- **D (sales, GST, payroll):** the Sales table that makes the page pan (move to `DataTable`); GST corrections and other signed fields (move to `AmountInput signed`); saving an employee without TIN or social security number (D-pay-P0-1); success styling used for errors on Payroll; takings and payouts dialogs.
- **E (year and reports):** year-end inputs at 14.4 px and buttons at 37 px; ten of thirteen checks shown as keys (labels come from `humanLabel("closeCheck")`, texts reviewed by E); errors far from the button; silent approve; Reports loading forever with no financial year; Ledger and Filings tables; `bank:<uuid>` in the ledger.
- **F (settings and members):** Danger zone Deactivate and Reactivate that always fail (F-danger-P0-1); remove member and remove administrator with no confirmation; `user-1` in members (use `actorLabel`); the opening balance sign (use `AmountInput signed`); the "Your categories" and "Categories" page titles (the tab labels are fixed here in 3.5; the `h1` texts are F's).
- **Shared by two groups, decided in their plans with the tools above:** long pages with no orientation (use `lh-disclosure`); read-only roles that learn it only from a 403 (a `Notice tone="info"` on load); jargon ("workbook", "template", "heading", "trial balance") and the role glossary.
- **Every group:** change the page root from `<main>` to `<div>` and adopt `PageHeader`. The 25 pages are: year, invoices, invoices/[invoiceId], filings, bank, sales, sales/invoices/[invoiceId], ledger, payroll, gst, reports, profile, calendar, upload, movements, movements/import, projects, members, and settings accounts, workbook, members, chart, danger-zone, categories, currencies. Also remove page-level `<style>` elements (portfolio, dashboard, documents, contacts, projects, the three onboarding pages, `AuthForm`, `PlatformAdminPanel`).

Not done by anyone in this redesign: a dark theme, a web font, cookie-based locale, a change of the registry contract, new routes.
