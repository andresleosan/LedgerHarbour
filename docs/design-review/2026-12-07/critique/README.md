# LedgerHarbour design critique, 2026-12-07

Scope: all 46 pages (45 routes in the brief plus the `/` landing), 78 captures per viewport (47 page definitions, that is the 46 routes plus the pending-business view, and 31 `-empty` variants), three viewports. The critique is split in six files, one per page group. This README merges what repeats across pages and says what was and was not tested.

| File | Group | Pages | P0 | P1 | P2 |
|---|---|---|---|---|---|
| `A-entry-admin.md` | entry and admin | 13 | 1 | 31 | 46 |
| `B-home.md` | home | 7 | 1 | 38 | 36 |
| `C-money-in-out.md` | money in and out | 8 | 1 | 33 | 30 |
| `D-sales-gst-payroll.md` | sales, GST, payroll | 4 | 2 | 29 | 38 |
| `E-year-reports.md` | year and reports | 5 | 1 | 28 | 27 |
| `F-settings-members.md` | settings and members | 9 | 1 | 40 | 40 |
| Total | | 46 | 7 | 199 | 217 |

Every page section lists its functions as F1, F2, ... (taken from the source, not from the screenshots) so that a plan can state which ones it keeps. Findings are tied to a screenshot file, a measurement field or a source line. The counts are the sub-agents' own tallies; two of them (D and the dashboard shell items in B) were not recounted line by line.

## Cross-page issues

### Shell and navigation (every business page)
- **The phone bottom bar hides most of the app.** It shows 8 tabs with 9.6 px labels that split mid-word ("Document/s", "Movement/s", at 390 and 412). Sales, GST, Payroll, Bank, Suppliers, Year end, Reports, Filings, Books (ledger) and Activity are registered `mobile: false` (the group reports add Profile, Members and Projects as having no phone tab either) and have no other link on most paths, so a phone user can reach them only through an Inbox or Calendar item or by typing the URL. Two pages are reachable from nowhere (`/activity` on phones, `/projects` anywhere). Evidence: B-activity-P0-1, E-year-end-P0-1, C-shell-P1-1, D-shell-P1-3.
- **On desktop the sidebar clips.** It scrolls inside itself at 1280x800 and the list stops at "Sales" (Profile, Activity and more are below the fold of the sidebar). No page shows the business name outside the dashboard, and the business switcher is at the very end of every phone page.
- **Settings tabs are incomplete.** `/settings/chart`, `/members` and `/projects` have no tab or highlight; the chart page's h1 "Your categories" collides with "Categories" (F group).
- **Document structure.** `<html lang="es">` is hard-coded over English screens, every page carries the same Spanish `<title>`, and a second `<main>` is nested inside the shell's `<main>` on several pages (A, B, C, D, E, F all report it).

### Tokens and typography
- Form-field borders are about 2.07:1 to 2.14:1 against white, below the 3:1 non-text minimum (WCAG 1.4.11). Reported by A, C, D, E, F.
- Text under 12 px appears on 73 of 78 pages at every viewport (`textUnder12px`), including the 9.6 px bottom-bar labels.
- The peach secondary button means both "Delete" and "Approve" (C-shell-P1-6); teal success styling is used for errors on Payroll (D-pay-P1-2).
- Controls on Calendar and Profile are unstyled browser defaults (13.33 px text, 19 to 41 px high).

### Forms on mobile
- Measured: text inputs under 16 px (iOS Safari zooms on focus) on 8 pages at 390 and 412, 127 inputs in total (admin, calendar, profile, year-end, and others). Year-end inputs are 14.4 px and its buttons 37 px high.
- Measured: 616 interactive elements under 44x44 px at 390 (of 2078 checked) and 620 at 412 (of 2048); every one of the 78 pages has at least one. Inline links in running text are already excluded. This measure is strict (44 px); WCAG 2.2 AA itself requires 24 px.
- `inputMode="decimal"` is used on fields that need a minus sign (GST corrections, account opening balance): the iOS decimal keypad has no minus key. Source-inferred, needs a device check (D-gst-P0-1, F-accounts-P1-1).
- Errors appear at the top of long pages far from the button that failed (Year end, Payroll), or behind a modal backdrop (admin actions). Success is often silent. Destructive one-tap actions have no confirmation (remove member, void, close period).

### Tables and lists on mobile
- The populated Sales invoices table is 769 px wide; the page itself pans sideways on phones (screenshots 705 px wide; see "Tested" for how this was found).
- Ledger balance tables (`min-width: 30rem`), Filings (34 identical rows, Action column cut off: "Pre", "Prepar") and the admin card-tables (misaligned multi-line cells) lose their key columns at 390 and 412.
- Raw machine text reaches owners: `user-1`, `business-1`, `needs_review`, `suspense_nil`, `bank:<uuid>`, `gst.standard_rate`, `2026-12`, `£-552.19`, UTC times in US order.

## Top 10 problems overall

1. **Most of the app is unreachable on a phone** (bottom bar of 8 tiny tabs, at least 10 destinations `mobile: false`, Activity and Projects have no link). B-activity-P0-1, E-year-end-P0-1, B-shell-P1-1/2.
2. **A new user cannot finish registering.** Register says "Account ready", login rejects unverified emails, and no verification mail is sent from this repo (no `sendEmailVerification` in `src`). A-register-P0-1. Downgrade if verification is sent from outside the repo.
3. **Danger zone Deactivate and Reactivate can never succeed**: the service always throws `PLATFORM_ADMIN_REQUIRED`, the page shows a generic retry message. F-danger-P0-1.
4. **Loan repayment asks for a "Statement line ID"** that no screen shows. C-bank-P0-1.
5. **Payroll lets you save an employee without TIN or social security number, then the employer return fails**, with no edit or add-numbers control on the page. D-pay-P0-1.
6. **Negative amounts cannot be typed on iPhone** in GST corrections (and the opening balance hint): decimal keypad has no minus. D-gst-P0-1 (source-inferred).
7. **Wide tables break phones**: Sales makes the whole page pan (705 px), Ledger and Filings cut off columns. D-sales-P1-1/6, E-ledger-P1-1, E-filings-P1-2.
8. **Touch and zoom failures at scale**: 616 targets under 44 px at 390, 127 inputs under 16 px (iOS focus zoom), text under 12 px on 73 pages, input borders at 2.07:1.
9. **Developer text and ids shown to owners** (`user-1`, `needs_review`, ten of the 13 year-end checks as keys, `bank:<uuid>`), which an owner with no accounting background cannot act on. B-dashboard-P1-3, E-year-end-P1-1, F-members, E-ledger-P1-2.
10. **Errors and confirmations are in the wrong place**: errors far from the failing button or behind a modal, silent success (Year end approve), one-tap destructive actions, false reassurance ("Saved." when Profile cannot clear an answer; "Nothing needs you" after a failed source). E-year-end-P1-2, A-admin-P1-1, F-members, B-profile-P1-3, B-dashboard-P1-6.

Also notable, not in the top ten: signed-out invitees lose `?token` and land on `/onboarding` (A-auth-continue-P1-2); the Reports page loads forever with no financial year (E-reports-P1-1); Approve on invoice detail ignores unsaved edits (C-detail-P1-3).

## What was tested

- A dev server (`next dev`, test harness env, in-memory persistence, fake OCR) was seeded over HTTP with an invented business "Harbour Bakes": template workbook, 2026 year in progress, GST registration and an employer profile, bank and cash accounts, 14 movements, a bank statement import with 6 waiting lines, 3 sales invoices (one overdue) and a day of takings, 2 uploaded supplier invoices needing review, one employee with a posted and a draft pay run, a prepared self-employment filing sheet, 2 project requests and 1 pending invitation. A second approved business with no setup, a pending business, a fresh user, an invitee and a platform admin cover the other states.
- 78 captures at each of three viewports, 234 in all, 390 viewport-only "fold" shots on the two phones: desktop 1280x800; 390x844 with an iPhone user agent; 412x915 with an Android user agent. All 234 opened. Two pages redirect by design (`/auth/continue` goes to `/portfolio`; a pending business goes to `/portfolio`).
- Measured on every capture: horizontal overflow, touch targets under 44x44, text inputs under 16 px, text under 12 px, console errors and failed requests, fixed bottom nav and what it covers. Result: no console errors and no failed requests anywhere.
- Measurements: `docs/design-review/2026-12-07/measurements.json`. Script: `scripts/design-review/capture.pw.ts` (config beside it; run one viewport per server with `LH_DR_VIEWPORTS`). Images are in `/root/LedgerHarbour-design-shots/2026-12-07/<group>/` and are not in git.

## What was not tested, and measurement caveats

- **WebKit did not run.** `playwright install webkit` downloaded the browser, but it will not launch: the host lacks gtk4, gstreamer, pango and other system libraries, and installing system packages was out of scope. The "iPhone" captures are Chromium with an iPhone user agent, touch and `isMobile`, not Safari. Every iOS claim in the critique is inferred from CSS and source and labelled so.
- **axe-core did not run**: `@axe-core/playwright` is not installed and no dependency may be added. The WCAG 2.2 checks are manual, from source and CSS values.
- **No Samsung Internet, no forced dark mode, no OS text scaling, no real keyboard or safe-area behaviour.** These are source-inferred only.
- **Only default page states were captured.** Dialogs, forms with validation errors, the Takings and Payouts tabs, split coding and the merge card, join-request rows and any Spanish page (`?locale=es`) were not captured; they come from source only.
- **The `-empty` business is not truly empty** on some pages: the inbox, activity and dashboard each show one item, the calendar about 18 periods, and the categories, currencies and danger-zone shots are identical to the populated ones. Real empty states are described from source only.
- **Six captures caught a loading state**: `inbox` and `inbox-empty` (desktop), `calendar` (iphone and android), `bank-empty` (android and desktop), `filings-empty` (android). The critiques say where they did not use them.
- **Overflow measure was corrected after the run.** The first check compared against `window.innerWidth`, which grows when Chromium shrinks an overflowing mobile page to fit. It read false for Sales at 390 and 412 although the screenshots are 705 px wide. The script now compares against the configured width, and the two entries in `measurements.json` were corrected by hand (note inside each). No other page overflows.
- **`hiddenBehindNav` is unreliable on settings-workbook** (771 px at 390, 753 at 412): the four "covered" controls are empty-text elements in closed `<details>`; the group F critique judged it an artefact.
- The Next.js dev indicator (a round "N" button) is hidden in the mobile shots but visible bottom-left in the desktop shots; ignore it.
- **The dev server grows to about 8 GB during a long run and crashed twice** (connection refused for the rest of the run). It is a dev-only finding, not a product finding; it is why capture runs one viewport per server. `next build` plus `next start` was not tried.
- Findings rely on one seed and one machine; sub-agents (Sonnet) wrote the group critiques from the screenshots, the measurements and the source, and three claims were spot-checked by the capture author (no `sendEmailVerification` in `src`; the 705 px Sales width; the workbook artefact). The rest were not independently re-verified and should be confirmed in the planning step before any P0 is acted on.
