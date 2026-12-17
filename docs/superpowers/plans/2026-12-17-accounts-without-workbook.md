# Accounts and categories without the workbook — Implementation Plan (LH-079)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** An owner without an accountant's workbook adds bank and cash accounts, gets renameable standard categories, and imports and sorts statements; a workbook uploaded later changes nothing already sorted.

**Architecture:** `money_accounts.sheet_name` becomes nullable (migration 0025). Standard categories are ordinary `account_headings` rows built from the business's own chart, at positions from 100000 (template positions are sheet columns, at most 16384), each mapped to its chart account; the template import ignores them. Every place that sent the owner to the workbook first offers the standard categories instead.

**Tech Stack:** Next.js App Router, TypeScript, drizzle + PostgreSQL, PGlite in tests, Vitest, Playwright, next-intl style messages in `src/i18n/messages/{en,es}.json`.

**Spec:** `docs/superpowers/specs/2026-12-17-accounts-without-workbook-design.md`

## Global Constraints

- Work in `/root/LedgerHarbour-avanzar`; every command starts with `export PATH="$HOME/.nvm/versions/node/v26.12.1/bin:$PATH"` and runs through `corepack pnpm`.
- Migrations are additive or relaxing only, tested in PGlite, never applied to a real database by the builder.
- Standard heading position base: `100_000`. Excluded chart keys: `cos.opening_stock`, `cos.closing_stock`, `expense.depreciation`, `expense.bad_debts`, `income.own_use_goods`.
- Copy in English and Spanish; no client data, names or figures in tests or commits (synthetic workbook in `tests/fixtures/workbook/`).
- Commits: Conventional Commits in English, lower case, with the session's co-author trailer.
- Vitest files run one at a time (`corepack pnpm exec vitest run <file>`); browser tests by folder (`corepack pnpm test:e2e <folder>/`), after `rm -rf .next` if a build ran.

## Review Focus

1. Two active accounts without a sheet in one business: both repositories accept them (Task 1, Task 2).
2. Two requests that both trigger the standard categories at once: one set, every row mapped (Task 3).
3. A workbook uploaded after standard categories were used: categories, movements and mappings unchanged; the download names them (Task 3, Task 4).
4. A business with a workbook and an account without a sheet: the download names the account, never prints "null" (Task 4).
5. A read-only member cannot create categories or set a sheet (Task 2, Task 3).

---

### Task 1: The sheet of an account becomes optional in the database

**Files:**
- Create: `src/db/migrations/0025_money_account_sheet_optional.sql`, `src/db/migrations/rollback/0025_money_account_sheet_optional_down.sql`
- Modify: `src/db/migration-runner.ts` (new step after `IDEMPOTENCY_KEYS_STEP`, its exports, the later-checks list), `src/db/test-database.ts:89-102`, `src/db/schema/money-movements.ts:38`
- Modify: `src/modules/accounting/money-repository.ts:24-33,228-232`, `src/modules/accounting/postgres-money-repository.ts:149-150`
- Test: `tests/integration/postgres/test-database-migrations.test.ts`, `tests/integration/postgres/native-schema.test.ts`, `tests/integration/postgres/money-repository.test.ts`

**Interfaces:**
- Produces: `MoneyAccount.sheetName: string | null`; repository `updateAccount` writes `sheetName`; runner exports `applyMoneyAccountSheetOptionalMigration`, `rollbackMoneyAccountSheetOptionalMigration`, `checkMoneyAccountSheetOptionalMigration`; step `{ version: "0025_money_account_sheet_optional", label: "optional account sheet", tables: [], columns: [] }`.

- [ ] **Step 1: Failing tests.** In `money-repository.test.ts`: `"keeps two active accounts without a sheet"` (create two bank accounts with `sheetName: null` in one business → both stored); `"writes the sheet on update"` (update a sheetless account to `"Bank"` → `findAccount` returns `"Bank"`). In `test-database-migrations.test.ts`: extend the 0013–0024 test to apply, roll back and reapply 0025 (expected results `{ version: "0025_money_account_sheet_optional", applied: true }` then `applied: false` on repeat), and add `"refuses to roll back 0025 while an account has no sheet"` (insert a sheetless account → rollback rejects, the row is still there). In `native-schema.test.ts`, the latest version becomes 0025.
- [ ] **Step 2:** Run `corepack pnpm exec vitest run tests/integration/postgres/money-repository.test.ts` and the two migration files: FAIL (NOT NULL violation, unknown step).
- [ ] **Step 3:** Migration `ALTER TABLE money_accounts ALTER COLUMN sheet_name DROP NOT NULL;` in the BEGIN/COMMIT style of 0024; rollback `SET NOT NULL`. Drizzle column without `.notNull()`. In-memory constraint compares sheets only when both are non-null. Postgres `updateAccount` sets `sheetName`.
- [ ] **Step 4:** Rerun the three files: PASS.
- [ ] **Step 5:** Commit `feat(db): an account no longer needs a workbook sheet`.

### Task 2: Accounts without a workbook, and choosing a sheet later

**Files:**
- Modify: `src/modules/accounting/money-service.ts:268-290` (`assertAccountFree`, `createMoneyAccount`), add `setMoneyAccountSheet`
- Modify: `src/modules/accounting/money-repository.ts:71,100` and `money-route-support.ts:18-29` (remove `TEMPLATE_REQUIRED`), `src/i18n/messages/{en,es}.json` (`moneySettings.errors.TEMPLATE_REQUIRED` removed)
- Modify: `src/app/api/businesses/[businessId]/money-accounts/route.ts:13`, `.../money-accounts/[accountId]/route.ts:13-35`
- Test: `tests/unit/accounting/money-service.test.ts`, `tests/security/money-permissions.test.ts`

**Interfaces:**
- Consumes: Task 1's nullable `sheetName`.
- Produces: `createMoneyAccount(businessId, input: { name: string; kind: MoneyAccountKind; sheetName?: string | null }, actor, deps?)`; `setMoneyAccountSheet(businessId, accountId: string, sheetName: string | null, actor, deps?): Promise<MoneyAccount>` (audit `money_account_sheet_set`); POST body `sheetName` optional and nullable, plus `locale?: "en" | "es"` used by Task 3; PATCH body `sheetName?: string | null`.

- [ ] **Step 1: Failing tests** in `money-service.test.ts` (replace the test that expected `TEMPLATE_REQUIRED`): `"adds a bank account without a workbook"` (`sheetName` null); `"adds two accounts without a sheet"`; `"refuses a sheet when there is no workbook"` → `UNKNOWN_TEMPLATE_SHEET`; `"sets and clears an account's sheet once a workbook exists"`; `"refuses a sheet another active account uses"` → `SHEET_ALREADY_USED`. In `money-permissions.test.ts`: `"a read-only member cannot set an account's sheet"`.
- [ ] **Step 2:** Run both files: FAIL.
- [ ] **Step 3:** Implement. A given sheet needs a stored workbook that has it; no workbook and no sheet is valid.
- [ ] **Step 4:** Rerun: PASS. Also run `tests/unit/accounting/statement-import-service.test.ts` and `tests/unit/accounting/transfer-service.test.ts` (they create accounts).
- [ ] **Step 5:** Commit `feat(accounts): add bank and cash accounts without the accountant's workbook`.

### Task 3: Standard categories when there is no workbook

**Files:**
- Modify: `src/modules/accounting/heading-service.ts` (constant, predicate, `applyHeadingImport` ignores standard rows)
- Create: `src/modules/ledger/standard-headings.ts`, `src/app/api/businesses/[businessId]/headings/standard/route.ts`
- Modify: `src/app/api/businesses/[businessId]/money-accounts/route.ts` (after a successful POST, call `ensureStandardHeadings`)
- Test: create `tests/unit/ledger/standard-headings.test.ts`, `tests/integration/ledger/standard-headings-postgres.test.ts`; extend `tests/security/money-permissions.test.ts`

**Interfaces:**
- Produces: `STANDARD_HEADING_POSITION = 100_000` and `isStandardHeading(heading: Pick<AccountHeading, "position">): boolean` in `heading-service.ts`; `ensureStandardHeadings(businessId: BusinessId, locale: SupportedLocale, actor: OnboardingActor, deps?: LedgerDeps): Promise<{ created: number }>` (capability `edit_finance`, audit `standard_headings_created` with `{ created }`); `POST /api/businesses/:id/headings/standard` with body `{ locale }` → 200 `{ created }`.
- Rules: runs only when the business has no heading at all; rows are the active `income`, `cost_of_sales` and `expense` accounts of `chartOf`, minus the excluded keys, in chart order; `position = 100_000 + index`, `templateValue = account.key`, `valueType "number"`, group `income | cost_of_sales | expenses`, active, mapped with `setHeadingAccount`. Spanish names come from a key → name map in the same file; a chart account the owner renamed or added keeps its own name. Each call also maps any standard row left unmapped. A unique-position conflict means another request won: re-read and return `{ created: 0 }`.

- [ ] **Step 1: Failing tests** in `standard-headings.test.ts`: `"creates one active heading per income, cost of sales and expense account, mapped to it"` (sole trader: every row's `templateValue` is a chart key and `listHeadingMap` maps the row to that key); `"leaves out stock, depreciation, bad debts and goods taken for own use"`; `"names them in Spanish and keeps a renamed chart name"` (es: `expense.bank_charges` → `"Comisiones y gastos del banco"`; a chart account renamed to `"Rent"` stays `"Rent"`); `"does nothing when the business has headings"` → `{ created: 0 }`; `"a workbook uploaded later leaves standard categories and their movements alone"` (seed, record a movement on `expense.bank_charges`, import the synthetic template's headings → the standard row keeps position, `templateValue`, `isActive`, `blockedReason: null` and mapping; the movement keeps its `headingId`). In `standard-headings-postgres.test.ts`: `"two requests at once create one set, all mapped"` (`Promise.all` of two calls → row count equals one set; no row unmapped). Security: `"a read-only member cannot create the standard categories"`.
- [ ] **Step 2:** Run the three files: FAIL.
- [ ] **Step 3:** Implement as the Interfaces block says.
- [ ] **Step 4:** Rerun: PASS. Also run `tests/integration/postgres/heading-repository.test.ts` and `tests/integration/ledger/unmapped-headings-export.test.ts`.
- [ ] **Step 5:** Commit `feat(ledger): standard categories for a business without a workbook`.

### Task 4: The workbook download names what it needs; the year page asks for nothing else

**Files:**
- Modify: `src/modules/accounting/export-service.ts:163-172` (`ACCOUNT_SHEET_MISSING` carries `sheetName: null` for a sheetless account), `src/app/(app)/business/[businessId]/year/page.tsx:140-160` and its blocker sentences
- Modify: `src/i18n/messages/{en,es}.json` (`yearSummary`)
- Test: `tests/unit/accounting/export-service.test.ts`

**Interfaces:**
- Consumes: Task 1, Task 3 (`isStandardHeading`).
- Produces: year page copy — without a workbook, an info note instead of the warning: es «Si trabajas con un contador, sube su libro y podrás descargarlo relleno.» / en "If you work with an accountant, upload their workbook to download it filled in.", with a link to `settings/workbook`; the annex download stays available. A sheetless account: es «Elige en Ajustes › Cuentas la hoja del libro de {account}.» / en "Choose the workbook sheet for {account} in Settings › Accounts."

- [ ] **Step 1: Failing tests** in `export-service.test.ts`: `"an account without a sheet blocks the workbook and names the account"` (blocker `{ code: "ACCOUNT_SHEET_MISSING", accountId, sheetName: null }`); `"a movement on a standard category blocks the workbook as an unusable heading"` (blocker `UNUSABLE_HEADING` lists the standard heading id).
- [ ] **Step 2:** Run: FAIL.
- [ ] **Step 3:** Implement; the year page shows the note when `NO_TEMPLATE` is a blocker, and the annex link outside the blocked branch in that case.
- [ ] **Step 4:** Run: PASS.
- [ ] **Step 5:** Commit `feat(year): without a workbook the year page asks for nothing`.

### Task 5: Screens offer the standard categories instead of the workbook

**Files:**
- Create: `src/ui/standard-categories/UseStandardCategories.tsx` (button: POST `headings/standard` with the page locale, then calls `onDone`)
- Modify: `src/app/(app)/business/[businessId]/settings/accounts/AccountsView.tsx:225-400`, `invoices/[invoiceId]/CodingBlock.tsx`, `movements/MovementsClient.tsx:285-289`, `settings/chart/ChartView.tsx:243-247`, `settings/workbook/WorkbookView.tsx` (list headings even without a workbook, with rename), `src/i18n/messages/{en,es}.json`
- Test: update `tests/e2e/settings/accounts.spec.ts`; create `tests/e2e/money-in-out/accounts-without-workbook.spec.ts`

**Interfaces:**
- Consumes: Task 2 routes, Task 3 route.
- Produces: accounts form always available to editors; sheet select only with a workbook, first option es «Sin hoja por ahora» / en "No sheet yet" (sends `null`); a sheetless account's line reads es «Cuenta de banco» or «Caja» with no sheet; with a workbook, a sheetless account shows a sheet select that PATCHes `sheetName`. Empty states (invoice coding, movements, chart): es «Aún no hay categorías. Usa las categorías estándar de la app; si trabajas con un contador, puedes subir su libro.» with the button es «Usar las categorías estándar» / en "Use the standard categories" and a secondary link to the workbook.

- [ ] **Step 1: Failing browser test** `accounts-without-workbook.spec.ts`, Spanish and English, at 390 and 1280 px: a new business with an open year and no workbook adds a bank account; the account line shows no sheet; importing the synthetic CSV and choosing «Comisiones y gastos del banco» for a line saves it. Update `accounts.spec.ts` where it expected the workbook-first empty state.
- [ ] **Step 2:** Run `corepack pnpm test:e2e tests/e2e/money-in-out/accounts-without-workbook.spec.ts` and `tests/e2e/settings/`: FAIL.
- [ ] **Step 3:** Implement the screens and copy; remove `noTemplate`, `templateLink` and the workbook gate on the add button.
- [ ] **Step 4:** Rerun both: PASS. Then `tests/e2e/movements/` and `tests/e2e/experience/`.
- [ ] **Step 5:** Commit `feat(ui): accounts and categories without the accountant's workbook`.

### Task 6: Docs, card and batch check

**Files:**
- Modify: `docs/production-activation.md` (0025 and its rollback in the migration list), `docs/roadmap/AVANZAR.md` (Meta: the workbook is optional since 2026-12-17, LH-079), `docs/roadmap/tasks/LH-079.json`, `docs/roadmap/ESTADO.md`, `docs/roadmap/COLA.md`

- [ ] **Step 1:** Batch check: `corepack pnpm lint && corepack pnpm exec tsc --noEmit && corepack pnpm exec vitest run --no-file-parallelism && corepack pnpm build` → all pass (a PGlite timeout under load is rerun alone before blaming the change).
- [ ] **Step 2:** Update the docs and the card (evidence with commands and results), regenerate COLA, add the ESTADO line.
- [ ] **Step 3:** Commit `docs(roadmap): lh-079 accounts without the workbook`. Do not push: the operator applies 0025 first.
