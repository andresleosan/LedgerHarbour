# Self-Service Accounting and Jersey Filings Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development to run this plan. This is a master plan: each task is one workstream for one agent. Before writing code, the task's agent writes its own step-level plan with superpowers:writing-plans (test first, one action per step) from its task section, the spec, and the Contracts section below. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Turn LedgerHarbour from a cash book that fills an accountant's workbook into software a Jersey business owner uses to keep their own books and prepare their own filings.

**Architecture:** A double-entry ledger is derived from business events and stays invisible to the owner. Every domain (purchases, bank, sales, GST, year end, payroll) owns its own module and writes to the ledger through one contract; reports and filing packs read only from the ledger. Rates, thresholds and deadlines are dated rows in a rule register, never constants.

**Tech Stack:** Next.js (App Router), TypeScript, PostgreSQL with Drizzle schema files and hand-written SQL migrations, PGlite for tests, Vitest, Playwright, next-intl, zod. One new dependency: a PDF library, chosen in Task 0.

**Spec:** [2026-12-06-self-service-accounting-jersey-filings-design.md](../specs/2026-12-06-self-service-accounting-jersey-filings-design.md). Research and sources: [2026-12-06-jersey-accounting-research-review.md](../../research/2026-12-06-jersey-accounting-research-review.md). Requirement IDs (PRO-1, LED-4, …) are the spec's.

## How this plan is shaped

Thirteen tasks in four stages. Tasks inside a stage run at the same time, each in its own git worktree. The spec cannot be built as one fan-out: every domain needs the ledger contract, and packs and the inbox consume what the domains produce.

| Stage | Tasks | Agents at once | Starts when |
| --- | --- | --- | --- |
| 0. Contracts | Task 0 | 1 | Preconditions met |
| 1. Producers | Tasks 1 to 9 | 9 | Gate A passed |
| 2. Consumers | Tasks 10 and 11 | 2 | Gate B passed |
| 3. Acceptance | Task 12 | 1 | Gate C passed |

**Longest task.** Task 10 carries 16 requirements with only two agents working in Stage 2. Its pack kinds are separate files over one small framework (`buildPack`, the filing record), so once the framework is committed the controller may hand the company packs and the handoff archive to a third agent.

**Placement rule.** A task edits only the paths listed under its **Owns**. It imports Stage 0 contracts and code that already exists on `main`. A Stage 1 task never imports another Stage 1 task's new code; where it needs a sibling, it uses the contract interface and a hand-written fake in its tests. Stage 2 tasks may import Stage 1 code, because Stage 1 is merged before they start.

**This departs from the writing-plans default** (every step written here) because of size: the spec has 123 requirements. This file fixes what agents cannot decide alone: boundaries, names, signatures, values and tests. Each agent expands its own task.

### Preconditions

- [ ] Operator confirms the goal change (spec question Q-O4) and the three defaults Q-O1 to Q-O3.
- [ ] Operator allows extra local worktrees and branches named `ss/<task>` beside `avanzar`. Nothing is pushed.
- [ ] `git fetch origin && git merge --ff-only origin/main` in `/root/LedgerHarbour-avanzar` (the branch is 4 commits behind, 0 ahead).
- [ ] Spec, review and this plan are committed on `avanzar`. Worktrees start from a commit, and these files are untracked today.

### Gates

The controller runs each gate in `/root/LedgerHarbour-avanzar`. Agents do not.

- [ ] **Gate A** (after Task 0): batch verification passes; every contract in this file exists with the names given; the registry composes eleven empty registrations.
- [ ] **Gate B** (after Stage 1): merge `ss/profile`, `ss/ledger`, `ss/purchases`, `ss/bank`, `ss/sales`, `ss/gst`, `ss/yearend`, `ss/reports`, `ss/payroll` in that order; batch verification; browser tests by folder.
- [ ] **Gate C** (after Stage 2): merge `ss/filings`, `ss/experience`; batch verification; browser tests by folder.

Batch verification, from AVANZAR.md:

```bash
export PATH="$HOME/.nvm/versions/node/v26.12.1/bin:$PATH"
corepack pnpm lint && corepack pnpm exec tsc --noEmit && corepack pnpm exec vitest run --no-file-parallelism && corepack pnpm build
```

A conflict at a gate means a task broke the placement rule. The controller fixes it in that task's branch, not in the merge.

## Global Constraints

Every task's requirements include this section.

- **Work location.** Only in the task's own worktree. Never in `/root/LedgerHarbour`. No `git push`, no pull request, no change to `main`.
- **Private.** The repository is public. No client name, figure, document or anything from `/root/LedgerHarbour/docs/jersey-accounting-research/` enters code, tests, fixtures, commits or an agent brief. Tests use synthetic books (decision D15). No value from a `.env*` file is printed.
- **No external services.** No customer document or data goes to an outside reading, language-model or email service (decision D8). Adapters ship with fakes.
- **Additive.** New tables and columns only (principle 7). Migrations are tested in PGlite and applied to no real database.
- **Money.** Integer pence through `src/modules/accounting/money.ts`. No floating point on an amount (LED-3).
- **Rules are data.** A rate, threshold, deadline or form layout is read with `ruleAt()`. A literal such as `0.05` or `6062` in module code is a defect (principle 5, NFR-5).
- **Two modes.** Every repository has an in-memory and a PostgreSQL implementation that pass the same tests (NFR-2).
- **Idempotent.** Importing, approving or retrying twice never duplicates a record or a ledger entry (NFR-1).
- **Tenant isolation.** Every new table carries `business_id`; every route authorises the actor for the business before reading (SEC-1). Each task adds its routes to a test in `tests/security/`.
- **No government credentials.** No screen or table asks for or stores a login to a government service (SEC-2).
- **Identifiers.** TIN, Social Security number, GST number and similar pass through `encryptIdentifier()`, show masked, and never reach a log (SEC-3).
- **Audit.** Every approval, lock, unlock, rule or profile change and export calls `appendAuditEvent` (CTL-2).
- **Plain language.** No "debit", "credit", "journal" or "nominal" on a screen an owner uses (principle 4). English and Spanish for screens; documents for a Jersey authority in English (D13).
- **No tax advice.** Screens explain the app's own figure and link the official page (D7).
- **Never guess silently.** An unsure reading, category or treatment becomes a question (principle 2).
- **Tests.** Calculations that feed a filing are tested from worked examples on the official pages listed in the review, or from arithmetic on the rule register (NFR-3). Agents run focal files only: `corepack pnpm exec vitest run <file>`, one file at a time. Browser specs are written by the task in `tests/e2e/<slug>/` and run by the controller at the gate; the two Playwright helper files are untracked and exist only in the `avanzar` root. No `pnpm build` inside a task.
- **Styles.** Page styles live in the page's own folder. Only Task 0 and the gates edit `src/ui/AppShell.tsx`.
- **Existing code.** A task that owns files already on `main` keeps their exported signatures and the `emit()` calls Task 0 added. It may add optional parameters.
- **Commits.** Conventional Commits, English, lower case, as the history.
- **Done** for a task means: its acceptance tests pass in memory and PostgreSQL modes on synthetic books, `tsc --noEmit` is clean, and its branch is committed. The spec's phase gates that need a real year, an accountant or Revenue Jersey are on the waiting list, not in a task.

## Review Focus

Inputs the spec implies and no requirement spells out. Each has a test in the task that owns the code.

1. **The owner imports a statement that overlaps one already imported.** Lines are not double-counted and the period still reconciles. Test in Task 4.
2. **An approved invoice is voided after its GST period was filed and locked.** The reversal posts in the open period and the filed return's figures do not move. Test in Task 2, return side in Task 6.
3. **The business registers for GST part-way through a year.** A purchase dated before the effective date posts gross with no GST; one dated on or after posts net plus GST. Test in Task 0 (`splitGst`) and Task 6.
4. **Line GST does not add up to the document's GST by a penny.** The document total wins, the difference goes on the largest line, and the entry balances. Test in Task 3.
5. **An invoice is paid in two parts, one after the year end.** The unpaid part stays a creditor at the year end and clears next year. Test in Task 4, year-end list in Task 7.

## Contracts (Task 0 delivers all of these)

Names here are fixed. Later tasks rely on them exactly.

### Tables and migrations

Each migration has a rollback file and a Drizzle schema file `src/db/schema/<name>.ts`. Until Gate B a task may change columns of the tables in its own migration; it may not add, drop or rename a table. A table needed late goes in `0023_late`, written at a gate.

| Migration | Tables and columns added | Owner after Task 0 |
| --- | --- | --- |
| `0013_rules_profile` | `rules`, `business_profiles`, `profile_facts`, `obligations`, `obligation_periods`, `reminders_sent` | Task 1 (`rules` stays with Task 0) |
| `0014_ledger` | `accounts`, `heading_account_map`, `journal_entries`, `journal_lines`, `period_locks` | Task 2 |
| `0015_purchases` | `contacts`, `invoice_lines`; `invoices.contact_id`, `invoices.supplier_gst_number`; `invoice_codings.gst_treatment`, `invoice_codings.gst_amount`, `invoice_codings.is_asset` | Task 3 |
| `0016_bank` | `statement_periods`, `coding_rules`, `allocations`, `loans`; `movements.kind`, `movements.statement_period_id`, `movements.coded_by_rule_id` | Task 4 |
| `0017_sales` | `sales_invoices`, `sales_invoice_lines`, `takings`, `settlements` | Task 5 |
| `0018_gst` | `gst_adjustments` | Task 6 |
| `0019_year_end` | `assets`, `asset_events`, `allowance_pools`, `year_end_answers` | Task 7 |
| `0020_payroll` | `employees`, `pay_runs`, `pay_lines`, `benefits_in_kind` | Task 9 |
| `0021_filings` | `filing_packs`, `distributions` | Task 10 |
| `0022_roles` | `accountant` and `viewer` added to the membership role type | Task 0 |

Every new table: `id text primary key`, `business_id text not null` with the composite foreign key pattern of `0010_money_movements`, `created_at timestamptz not null default now()`. Amounts are `numeric(14,2)`.

### Ledger: `src/modules/ledger/contract.ts`

```ts
export type AccountKey = string;            // "bank:<moneyAccountId>", "trade_creditors", "expense.motor", ...
export const SOURCE_KINDS = ["purchase_invoice", "movement", "transfer", "sales_invoice", "sales_credit_note", "takings", "settlement",
  "bad_debt", "bad_debt_relief", "input_gst_reversal", "gst_correction", "pay_run", "adjustment", "opening_position",
  "accrual", "prepayment", "stock", "depreciation", "private_use"] as const;
export type SourceKind = (typeof SOURCE_KINDS)[number];
export type AccountType = "income" | "cost_of_sales" | "expense" | "asset" | "liability" | "equity";
export type TaxTreatment = "allowable" | "not_allowable" | "part_private" | "capital";

export interface Account {
  key: AccountKey; name: string; type: AccountType;
  reportLine: string;                       // line of the profit and loss account or balance sheet
  selfEmploymentField: number | null;       // numbered field of the self-employment section (sole trader)
  defaultGstTreatment: GstTreatment; taxTreatment: TaxTreatment; parentKey: AccountKey | null;
}

export interface JournalLineInput {
  account: AccountKey; debitPence: number; creditPence: number;   // exactly one is non-zero
  contactId?: string; gstTreatment?: GstTreatment; gstSide?: "sale" | "purchase"; memo?: string;
}
export interface PostingInput {
  businessId: BusinessId; sourceKind: SourceKind; sourceId: string;
  date: string;                             // ISO date; decides the period
  narrative: string; documentId?: string; lines: JournalLineInput[];
}
export interface JournalEntry extends PostingInput { id: string; version: number; postingKey: string; reversesEntryId: string | null; createdAt: string; }

export interface LedgerStore {
  post(input: PostingInput): Promise<JournalEntry[]>;
  voidSource(businessId: BusinessId, sourceKind: SourceKind, sourceId: string, date: string): Promise<JournalEntry[]>;
  listEntries(businessId: BusinessId, filter: { from?: string; to?: string; account?: AccountKey; sourceKind?: SourceKind; sourceId?: string }): Promise<JournalEntry[]>;
  balances(businessId: BusinessId, range: { from?: string; to: string }): Promise<Map<AccountKey, number>>; // debit positive
  lock(businessId: BusinessId, range: { from: string; to: string; kind: "month" | "gst_period" | "year"; reason: string }, actorId: UserId): Promise<void>;
  unlock(businessId: BusinessId, range: { from: string; to: string }, reason: string, actorId: UserId): Promise<void>;
  isLocked(businessId: BusinessId, date: string): Promise<boolean>;
}
export interface ChartReader { listAccounts(businessId: BusinessId): Promise<Account[]>; accountForHeading(businessId: BusinessId, headingId: string): Promise<AccountKey | null>; }

export async function assertPeriodOpen(store: LedgerStore, businessId: BusinessId, date: string): Promise<void>; // throws LedgerError("PERIOD_LOCKED")
export class LedgerError extends Error { constructor(readonly code: "UNBALANCED" | "PERIOD_LOCKED" | "UNKNOWN_ACCOUNT" | "EMPTY_ENTRY") { super(code); } }
```

Behaviour of `post`, fixed for both stores:

- The store versions entries itself; callers pass no version. Today's invoices and movements carry none.
- No live entry for `(sourceKind, sourceId)`: write version 1. `postingKey` is `` `${sourceKind}:${sourceId}:${version}` `` and is unique.
- A live entry with the same date and the same lines: return it and write nothing. This is what makes a retry and a second back-fill harmless.
- A live entry that differs: write a reversal of it, then the new entry as the next version. The reversal is dated the original date if that date is open, otherwise `input.date`.
- Debits must equal credits exactly, or `LedgerError("UNBALANCED")`.
- A date in a locked period raises `LedgerError("PERIOD_LOCKED")`.

Also in Task 0: `src/modules/ledger/memory-ledger-store.ts` (`createMemoryLedgerStore(): LedgerStore`) and `src/modules/ledger/standard-chart.ts`:

```ts
export const CONTROL = {
  tradeCreditors: "trade_creditors", tradeDebtors: "trade_debtors", gst: "gst_control", cardClearing: "card_clearing",
  wagesPayable: "wages_payable", itisPayable: "itis_payable", socialSecurityPayable: "social_security_payable",
  ownerCapital: "owner_capital", ownerDrawings: "owner_drawings", shareCapital: "share_capital", reserves: "reserves",
  directorLoan: "director_loan", fixedAssets: "fixed_assets", accumulatedDepreciation: "accumulated_depreciation",
  accruals: "accruals", prepayments: "prepayments", stock: "stock", loans: "loans", suspense: "suspense",
} as const;
export const SYSTEM = {
  sales: "income.sales", salesRefunds: "income.refunds", purchases: "cos.purchases", openingStock: "cos.opening_stock",
  closingStock: "cos.closing_stock", paymentFees: "expense.payment_fees", wages: "expense.wages",
  employerContributions: "expense.employer_contributions", depreciation: "expense.depreciation",
  badDebts: "expense.bad_debts", loanInterest: "expense.loan_interest", ownUseGoods: "income.own_use_goods",
} as const;
export function bankAccountKey(moneyAccountId: string): AccountKey;              // "bank:<id>"
export function standardChart(legalForm: "sole_trader" | "company" | "partnership"): Account[];
```

`standardChart("sole_trader")` has one expense account for each of the fourteen expense lines of the self-employment section, with `selfEmploymentField` set from the official form (review source T5). The agent reads the form; it does not invent the lines.

### Rules: `src/modules/rules/`

```ts
export interface Rule { name: string; value: string; validFrom: string; startVerified: boolean; sourceUrl: string; readOn: string; }
export async function ruleAt(name: string, date: string): Promise<Rule>;         // latest row with validFrom <= date; throws RuleMissingError
export async function penceRuleAt(name: string, date: string): Promise<number>;  // value parsed with parsePounds
export async function rateRuleAt(name: string, date: string): Promise<{ numerator: number; denominator: number }>; // "5/100", "5/105"
```

`rules-seed.ts` holds every row of the spec's "Rule register seed" table with its review source link and `readOn: "2026-12-06"`. Names are `area.rule`, for example `gst.standard_rate`, `gst.registration_threshold`, `gst.cash_accounting_limit`, `gst.simplified_invoice_limit`, `gst.error_limit_quarterly`, `gst.error_limit_monthly`, `contributions.class1_primary_rate`, `contributions.class1_secondary_rate`, `contributions.upper_band_rate`, `contributions.standard_limit_monthly`, `contributions.upper_limit_monthly`, `contributions.minimum_earnings_monthly`, `employer.default_itis_rate`, `employer.minimum_wage_hourly`, `tax.capital_allowance_rate`, `tax.car_cost_cap`, `tax.accountant_guidance_turnover`, `company.annual_confirmation_fee`. Plan decision: `watch.warning_ratio` is `90/100` (PRO-5 says "approach" and gives no figure). A changed rule is a new row (CTL-5).

Dates: a seed row whose "From" is "current" gets `validFrom: "2026-01-01"` and `startVerified: false` on the `Rule`; the 2026 and 2027 contribution limits start on 1 January of their year; the minimum wage rows start `2026-04-01` and `2027-04-01`. A period before a rule's first row raises `RuleMissingError`, so books before 2026 are not supported until earlier rows are read from the official pages. Synthetic books are dated 2026, and pay runs in them are dated April 2026 or later.

### Profile: `src/modules/profile/contract.ts`

```ts
export type LegalForm = "sole_trader" | "company" | "partnership";
export type ProfileCode = "S1" | "S2" | "C1" | "C2" | "P" | "unsupported";
export type GstScheme = "invoice" | "cash" | "retail" | "annual";
export interface ProfileAt {
  legalForm: LegalForm; code: ProfileCode; unsupportedReason: string | null; employer: boolean;
  gst: { registered: boolean; scheme: GstScheme; frequency: "quarterly" | "monthly"; customsApproved: boolean } ;
  yearEnd: { month: number; day: number };
}
export interface ProfileReader { profileAt(businessId: BusinessId, date: string): Promise<ProfileAt>; }
```

A business with no answers reads as `{ legalForm: "sole_trader", code: "S1", employer: false, gst: { registered: false, scheme: "invoice", frequency: "quarterly", customsApproved: false }, yearEnd: { month: 12, day: 31 } }`, so today's businesses keep working.

### GST split: `src/modules/gst/contract.ts`

```ts
export type GstTreatment = "standard" | "zero_rated" | "exempt" | "outside_scope" | "import_goods" | "reverse_charge_services" | "ise_supply" | "unregistered_supplier";
export interface GstSplit { netPence: number; gstPence: number; }
export async function splitGst(input: { profile: ProfileAt; date: string; treatment: GstTreatment; grossPence: number; documentGstPence?: number }): Promise<GstSplit>;
```

Not registered at `date`: `{ netPence: grossPence, gstPence: 0 }` (GST-11). Registered and `standard`: `documentGstPence` when given, otherwise gross × `gst.standard_rate` ÷ (1 + rate). Every other treatment: zero GST.

### Events, open items and registration: `src/modules/registry/contract.ts`

```ts
export type DomainEvent =
  | { kind: "invoice_approved" | "invoice_payment_changed" | "invoice_voided"; businessId: BusinessId; invoiceId: string }
  | { kind: "movement_saved" | "movement_deleted"; businessId: BusinessId; movementId: string }
  | { kind: "movement_allocated"; businessId: BusinessId; movementId: string }
  | { kind: "statement_imported"; businessId: BusinessId; accountId: string; statementPeriodId: string };
export async function emit(event: DomainEvent, actorId: UserId): Promise<void>;   // awaits every handler in registration order

export interface OpenItem { source: string; id: string; account: AccountKey; contactName: string | null; date: string; reference: string | null; outstandingPence: number; } // + expects money in, - money out
export interface OpenItemSource {
  source: string;
  list(businessId: BusinessId): Promise<OpenItem[]>;
  settled(businessId: BusinessId, itemId: string, allocatedPence: number, date: string): Promise<void>; // called by the bank after an allocation changes
}
export interface Allocation { id: string; movementId: string; source: string; itemId: string; account: AccountKey; amountPence: number; date: string; }
export interface AllocationReader { forItem(businessId: BusinessId, source: string, itemId: string): Promise<Allocation[]>; forMovement(businessId: BusinessId, movementId: string): Promise<Allocation[]>; }
export interface AllocationWriter { allocate(businessId: BusinessId, movementId: string, parts: Array<{ source: string; itemId: string; amountPence: number }>, actorId: UserId): Promise<Allocation[]>; } // stores, calls each source's settled(), emits movement_allocated

export interface CloseCheck { key: string; run(businessId: BusinessId, range: { from: string; to: string }): Promise<{ status: "done" | "open" | "not_applicable"; detail: string }>; } // a year or a GST period
export interface InboxItem { id: string; kind: string; title: string; why: string; ifSkipped: string; href: string; urgency: 1 | 2 | 3; dueDate: string | null; }
export interface InboxSource { list(businessId: BusinessId, actorId: UserId): Promise<InboxItem[]>; }
export interface NavItem { key: string; href: string; labelKey: string; icon: string; order: number; mobile: boolean; visible(profile: ProfileAt): boolean; }

export interface Registration {
  eventHandlers: Array<(event: DomainEvent, actorId: UserId) => Promise<void>>;
  openItemSources: OpenItemSource[]; closeChecks: CloseCheck[]; inboxSources: InboxSource[]; navItems: NavItem[];
}
```

Each workstream has `src/modules/<slug>/registration.ts` exporting `registration: Registration`, created empty by Task 0 and edited only by its owner. `src/modules/registry/index.ts` composes the eleven and is edited only by Task 0 and the gates. Task 0 adds two things to today's services (`invoice-review-service.ts`, `invoice-payment-service.ts`, `money-service.ts`, `statement-import-service.ts`), with tests that pin them; later owners of those files keep both.

- **Lock guard, before the save.** Creating, changing or deleting a movement, or changing an invoice payment, whose date falls in a locked period calls `assertPeriodOpen` and is refused with nothing saved. Statement lines dated in a locked period are reported as rejected lines. Voiding an invoice that has no movement is allowed; its reversal lands in the open period.
- **`emit()`, after the save.** A handler that throws does not undo the save: `emit` stores an audit event `domain_event_failed` with the event and continues with the next handler. `backfillLedger` repairs the gap, and Task 2's close check `ledger_in_step` stays `open` until it has.

### Shared services

```ts
// src/modules/pdf/render.ts
export type PdfBlock = { type: "heading"; text: string; level: 1 | 2 } | { type: "paragraph"; text: string }
  | { type: "keyValues"; rows: Array<[string, string]> } | { type: "table"; columns: string[]; rows: string[][]; alignRight?: number[] } | { type: "signature"; label: string };
export async function renderPdf(document: { title: string; blocks: PdfBlock[] }): Promise<Uint8Array>;
// src/modules/shared/csv.ts
export function toCsv(rows: string[][]): string;
// src/modules/email/sender.ts
export interface EmailSender { send(message: { to: string; subject: string; text: string }): Promise<void>; }
export function resolveEmailSender(): EmailSender;                    // returns the fake; a real provider waits on the operator
// src/modules/security/identifier-crypto.ts
export function encryptIdentifier(plain: string): string;             // AES-256-GCM, key from LH_IDENTIFIER_KEY; a fixed test key in memory mode
export function decryptIdentifier(stored: string): string;
export function maskIdentifier(plain: string): string;                // all but the last three characters replaced
```

### Shared files (only Task 0 and the gates edit them)

`src/db/migration-runner.ts`, `src/db/test-database.ts`, `src/db/schema/index.ts`, `tests/integration/postgres/native-schema.test.ts`, `tests/integration/postgres/test-database-migrations.test.ts`, `src/modules/persistence/repository-factory.ts`, `src/modules/permissions/capabilities.ts`, `roles.ts`, `authorize.ts`, `src/i18n/**` (loader), `src/ui/AppShell.tsx`, `src/modules/registry/index.ts`, `package.json`, `pnpm-lock.yaml`.

- **Persistence.** `PersistenceContext` gains `ledgerStore`, `chartReader`, `profileReader`, `allocationReader`, `allocationWriter` and one repository slot per workstream that stores data (`profileRepository`, `ledgerRepository`, `purchasesRepository`, `bankRepository`, `salesRepository`, `gstRepository`, `yearEndRepository`, `payrollRepository`, `filingRepository`). Each slot's interface and its two factories (`createMemory…`, `createPostgres…`) live in `src/modules/<slug>/repository.ts`, created as stubs by Task 0 and filled by the owner. A stub that is called before its owner fills it throws `NotBuiltYet`.
- **Messages.** The loader merges `src/i18n/messages/<locale>/<namespace>.json` over the existing `en.json` and `es.json`. One namespace per workstream, named as its slug. The existing key-parity test covers the new files.
- **Capabilities.** Added: `approve_filing`, `unlock_period`, `raw_journal`, `manage_payroll`, `read_payroll_identifiers`. Matrix: `owner_admin` all; `general_admin` and `administrator` (the spec's bookkeeper) `read_finance`, `edit_finance`, `manage_payroll`; `accountant` `read_finance`, `raw_journal`; `viewer` `read_finance` (CTL-1).
- **Navigation.** `AppShell` renders `navItems` from the registry, filtered by `visible(profile)`, at most five with `mobile: true`.

### Synthetic books: `tests/helpers/synthetic-books.ts`

```ts
export async function syntheticBusiness(kind: "S1" | "S2" | "C1" | "E", persistence: PersistenceContext): Promise<{ businessId: BusinessId; ownerId: UserId; yearId: string; bankAccountId: string; cashAccountId: string }>;
```

Year 2026-01-01 to 2026-12-31, one bank and one cash account, invented supplier and customer names. Each workstream adds its own records in `tests/helpers/synthetic/<slug>.ts`.

---

## Stage 0

### Task 0: Contracts and shared ground

**Requirements:** LED-4, LED-5, CTL-5, SEC-3.

**Owns:** every file under [Contracts](#contracts-task-0-delivers-all-of-these); `src/db/**`; `tests/integration/postgres/native-schema.test.ts` and `test-database-migrations.test.ts`; `tests/unit/ledger/contract.test.ts`, `tests/unit/rules/**`, `tests/unit/registry/**`, `tests/unit/pdf/**`, `tests/unit/security/identifier-crypto.test.ts`, `tests/unit/gst/split.test.ts`.

**Produces:** everything in Contracts. **Consumes:** existing code only.

**Acceptance tests (exact values):**

- [ ] `post()` of a purchase with lines `expense.motor` debit 10000, `gst_control` debit 500, `trade_creditors` credit 10500 returns one entry; the same input again returns the same entry id and `listEntries` has length 1.
- [ ] `post()` of the same source with the expense line changed to 9000 and the creditor to 9500 leaves three entries: the original, a reversal whose `reversesEntryId` is the original's id, and version 2. `balances()` reflects only version 2.
- [ ] Lines debit 10000 and credit 9999 raise `LedgerError` with code `UNBALANCED`.
- [ ] After `lock({ from: "2026-01-01", to: "2026-03-31", kind: "gst_period" })`, a post dated `2026-02-10` raises `PERIOD_LOCKED`; `voidSource` of an entry dated `2026-02-10` with `date: "2026-04-02"` writes its reversal on `2026-04-02`.
- [ ] `ruleAt("contributions.standard_limit_monthly", "2026-06-30")` has value `6062.00`; at `"2027-01-01"` it is `6312.00`. `ruleAt("gst.standard_rate", "2026-12-06")` is `5/100`. Every seed row has a non-empty `sourceUrl`.
- [ ] `splitGst` with a not-registered profile and gross 10500 gives net 10500, GST 0. Registered, `standard`, gross 10500, no document GST: net 10000, GST 500. Registered, `standard`, `documentGstPence: 499`: net 10001, GST 499. Registered, `zero_rated`: GST 0.
- [ ] `standardChart("sole_trader")` contains every key in `CONTROL` that applies to a sole trader and fourteen expense accounts with distinct `selfEmploymentField` values; `standardChart("company")` contains `share_capital`, `reserves`, `director_loan` and no `owner_drawings`.
- [ ] Approving an invoice through the existing service calls a registered handler once with `kind: "invoice_approved"`; the same for the five other existing-service events. A handler that throws leaves the invoice approved, stores `domain_event_failed`, and the next handler still runs.
- [ ] With January 2026 locked, creating, editing and deleting a movement dated `2026-01-20` are each refused with `PERIOD_LOCKED` and the money account balance is unchanged.
- [ ] `ruleAt("gst.standard_rate", "2025-12-31")` raises `RuleMissingError`.
- [ ] `maskIdentifier("JY123456C")` is `"******56C"`; `decryptIdentifier(encryptIdentifier(x)) === x`; two encryptions of the same text differ.
- [ ] `renderPdf` output starts with the bytes `%PDF-`.
- [ ] All migrations `0013` to `0022` apply in PGlite after `0012`; the rollbacks of `0013` to `0021` apply in reverse; the pinned table list and migration order tests pass. `0022` adds values to an enumerated type, which PostgreSQL cannot remove, so its rollback file is a documented no-op and is left out of the reverse test.

**Steps the agent's own plan must contain:**

- [ ] Choose the PDF library: `pdfkit` unless `corepack pnpm audit --audit-level high` fails with it; record the version and reason in the commit message.
- [ ] Write the migrations from the spec's Data model and each task's requirements, then the schema files, runner entries, PGlite loader and pins (search for `0012_invoice_payments` to find all five places).
- [ ] Extend existing types for the added columns (`InvoiceCoding.gstTreatment`, `Movement.kind` with values `ordinary`, `owner_in`, `owner_out`, `loan_repayment`, default `ordinary`).
- [ ] Batch verification, then commit on `avanzar`.

## Stage 1 (nine tasks in parallel)

Branch `ss/<slug>` from the Gate A commit. Each task fills its own `repository.ts` and `registration.ts`.

### Task 1: Business profile, obligations and calendar (`profile`)

**Requirements:** PRO-1, PRO-2, PRO-3, PRO-4, PRO-5, PRO-6, FIL-11.

**Owns:** `src/modules/profile/**` (except `contract.ts`, which it may extend but not change); `src/app/(app)/business/[businessId]/profile/**` and `calendar/**`; `src/app/api/businesses/[businessId]/profile/**` and `obligations/**`; `src/i18n/messages/*/profile.json`; migration `0013` tables other than `rules`; `tests/**/profile/**`.

**Consumes:** `ruleAt`, `LedgerStore.balances` (rolling turnover on income accounts), `encryptIdentifier`, `EmailSender`. **Produces:** the real `ProfileReader`; `listObligationPeriods(businessId, range)` and `setObligationStatus(businessId, obligationKind, periodKey, status, meta)` with statuses `not_started`, `books_incomplete`, `ready_to_review`, `approved`, `filed`, `paid`; nav items `calendar` and `profile`; inbox items for deadlines.

**Acceptance tests:**

- [ ] Answers "sole trader, not GST registered, no employees" give code `S1`; adding GST registration effective `2026-07-01` gives `S1` at `2026-06-30` and `S2` at `2026-07-01`.
- [ ] A company answering "financial services" gives `unsupported` with a reason; the same for retail turnover of 200000000 pence or more, a relevant economic-substance activity, and a non-sterling bank account.
- [ ] Obligations for `S1` with year end 31 December 2026: personal return online due `2027-07-31`; payments on account `2026-11-30` and `2027-05-31`; balance `2027-11-30`; Class 2 monthly on the 15th; manpower `2027-01-31` and `2027-07-31`.
- [ ] GST quarter ending `2026-12-31` is due `2027-01-31`; a period ending `2027-02-15` is due `2027-03-17`.
- [ ] Company with year end `2026-12-31`: accounts approval due `2027-10-31`; corporate return due `2027-11-30`; annual confirmation window `2027-01-01` to `2027-02-28` with fee 22200 pence.
- [ ] Employer return for November 2026 is due `2026-12-15`; benefits in kind for 2026 due `2027-01-15`.
- [ ] Rolling 12-month taxable sales of 27000000 pence raise the GST registration warning; 26999999 do not. Sole-trader turnover above 10000000 pence shows the accountant guidance with "continue" and "export handoff pack".
- [ ] A reminder for the same obligation period and lead time is sent once; `filed` and `paid` are stored separately.
- [ ] A stored TIN is ciphertext in the repository and masked in the API response.

### Task 2: Ledger (`ledger`)

**Requirements:** LED-1, LED-2, LED-3, LED-6, LED-7, LED-8, LED-9, LED-10.

**Owns:** `src/modules/ledger/**` except `contract.ts`, `memory-ledger-store.ts` and `standard-chart.ts`; `src/app/(app)/business/[businessId]/ledger/**` and `settings/chart/**`; `src/app/api/businesses/[businessId]/ledger/**`; `src/i18n/messages/*/ledger.json`; migration `0014`; `tests/**/ledger/**` except `contract.test.ts`; `scripts/db/backfill-ledger.ts`.

**Consumes:** contracts; existing `MoneyRepository`, `InvoiceRepository`, `InvoiceCodingRepository`, `HeadingRepository` (read only); `splitGst`; `AllocationReader`. **Produces:** `createPostgresLedgerStore(db)`; the real `ChartReader`; event handlers that post today's events; `backfillLedger(businessId): Promise<{ posted: number; skipped: number }>`; `trialBalance(businessId, range): Promise<Array<{ account: Account; openingPence: number; movementPence: number; closingPence: number }>>`; `recordAdjustment(...)`; lock and unlock routes; close checks `suspense_nil` and `ledger_in_step` (each `bank:<id>` balance equals its money account).

Posting rules for today's events (accruals, decision D10):

| Event | Entry |
| --- | --- |
| Invoice approved | Debit each coding's account net; debit `gst_control` the GST; credit `trade_creditors` the gross. A credit note is the mirror. |
| Movement with origin `invoice` | Debit `trade_creditors`, credit `bank:<account>`. |
| Invoice `paid_privately` | Debit `trade_creditors`; credit `owner_capital` (sole trader) or `director_loan` (company). |
| Movement with allocations | Bank against each allocation's `account`. |
| Movement with a heading and no allocation | Bank against `accountForHeading`, GST split by the account's default treatment. |
| Movement with neither | Bank against `suspense`. |
| Movement `kind` `owner_in` / `owner_out` | Bank against `owner_capital` / `owner_drawings` (sole trader) or `director_loan` (company). |
| Transfer | Credit one bank account, debit the other, one entry. |

Income, cost and expense lines carry `gstTreatment` and `gstSide`, which is what Task 6 reads.

**Acceptance tests:**

- [ ] The contract tests of Task 0 pass against the PostgreSQL store unchanged.
- [ ] Not registered: approving an invoice of 10500 coded to one heading, then paying it from the bank, gives `trade_creditors` 0, the expense account 10500 debit, the bank 10500 credit. Registered with GST 500: expense 10000, `gst_control` 500 debit.
- [ ] `backfillLedger` on the synthetic S1 business posts one entry per movement and per approved invoice; a second run reports `posted: 0` and writes no reversal; the trial balance sums to zero; each `bank:<id>` closing balance equals the money account's balance from `money-service`.
- [ ] Voiding an approved invoice dated in a locked GST period writes the reversal in the first open period and leaves `balances()` for the locked range unchanged (Review Focus 2).
- [ ] A heading with no mapping makes `trialBalance` return an `unmappedHeadings` list and the workbook export still succeeds (LED-6).
- [ ] `unlock` without the `unlock_period` capability is refused; with it, an audit event with the reason is stored.
- [ ] The owner renames a standard account and adds their own under a standard parent; the new account takes the parent's `type`, `reportLine` and `selfEmploymentField`.
- [ ] "Move 5000 from one category to another" writes one balanced entry with the explanation; the raw journal route answers 403 for a role without `raw_journal`.

### Task 3: Purchases, contacts and reading (`purchases`)

**Requirements:** EVI-1, EVI-5, AUT-1, AUT-2, AUT-5, AUT-7, CON-1.

**Owns:** `src/modules/invoices/**`, `src/modules/documents/**`, `src/modules/purchases/**` (contacts live here); the `invoices`, `upload`, `documents` and new `contacts` pages and their API routes; `src/i18n/messages/*/purchases.json`; migration `0015`; `tests/**/invoices/**`, `tests/**/documents/**`, `tests/**/purchases/**`.

**Consumes:** `splitGst`, `ProfileReader`, `ChartReader`, `ruleAt`. **Produces:** contacts with defaults; invoice lines; the GST treatment picker on each coding (GST-1 values); open item source `purchase_invoice` (account `trade_creditors`, negative outstanding); inbox items for documents to confirm; close check `unpaid_suppliers_confirmed`.

**Acceptance tests:**

- [ ] The fake reader returning two lines (6000 and 4000 net, GST 300 and 200) yields an invoice with two `invoice_lines`, each with a confidence, and a total of 10500.
- [ ] Lines with GST 250 and 249 against a document GST of 500: the document total wins, the extra penny goes on the larger line, and the codings sum to the gross (Review Focus 4).
- [ ] After approving one invoice from a supplier coded to a heading with treatment `standard` and paid from the bank account, the next document from the same supplier name arrives pre-filled with that heading, treatment and account, and still requires the owner's approval.
- [ ] A registered business claiming input GST on a document with no supplier GST number and a gross above `gst.simplified_invoice_limit` is sent to review with the reason; at or below the limit it is allowed (GST-2 rule, AUT-5).
- [ ] An invoice whose total differs from the sum of its lines cannot be approved until the owner resolves it.
- [ ] `settled()` with 6000 against an approved invoice of 10000 leaves `payment_status` `unpaid` and outstanding −4000; a further 4000 sets it `paid` with the account and date of the last allocation. The `0012` check constraint is unchanged.
- [ ] Changing the payment of an invoice whose payment date is in a locked period is refused with `PERIOD_LOCKED` and nothing changes.
- [ ] Two contacts merged: both names' invoices list under one contact; the merge writes an audit event.
- [ ] Uploading a loan agreement with type `loan` and year 2026 lists it under the business's other documents.
- [ ] The existing invoice, review, payment and void tests still pass, and the six `emit()` pins of Task 0 still pass.

### Task 4: Bank and cash (`bank`)

**Requirements:** EVI-2, EVI-3, EVI-7, AUT-3, AUT-4, AUT-6, BNK-1, BNK-2, BNK-3, BNK-4, BNK-5, BNK-6, BNK-7.

**Owns:** `src/modules/bank/**`; `src/modules/accounting/statement-csv.ts`, `statement-import-service.ts`, `money-service.ts`, `money-repository.ts`, `postgres-money-repository.ts`; the `movements` pages, the new `bank` pages, and the `statement-imports`, `transfers`, `movements`, `money-accounts` and new `bank` API routes; `src/i18n/messages/*/bank.json`; migration `0016`; `tests/**/accounting/**`, `tests/e2e/movements/**`, `tests/**/bank/**`.

**Consumes:** `OpenItemSource` list from the registry; `ChartReader`; `emit`. **Produces:** the real `AllocationReader` and `AllocationWriter`; `suggestForMovement(businessId, movementId): Promise<Array<{ type: "match" | "rule" | "category"; reason: string; confidence: number }>>`; close checks `bank_reconciled`, `bank_covered`, `tray_empty`, `loans_split`; inbox items for lines to code; open item source `loan`.

**Acceptance tests:**

- [ ] Opening 100000, movements +50000 and −20000, statement closing 130000: the period reconciles. Closing 131000: difference 1000 is shown and marking it reconciled is refused.
- [ ] Importing January to March and then February to April adds only April's lines; the February and March lines count once; both periods still reconcile (Review Focus 1).
- [ ] An account with statements for January and March shows February as uncovered; the close check `bank_covered` is `open` until the owner confirms the account was unused.
- [ ] A rule "description contains `FUEL`, money out → heading X" codes a matching line of a later import, stores the rule id on the movement, and switching the rule off lists that movement as a past effect without changing it.
- [ ] A line of −10500 with the supplier's name in the description and one unpaid invoice of 10500 dated within the window is offered as a match and is not applied until confirmed. Two invoices of 10500 from that supplier: both are offered, none applied.
- [ ] One line of −20000 allocated to invoices of 12000 and 8000 settles both. An invoice of 10000 paid by lines of 6000 on `2026-12-20` and 4000 on `2027-01-10` has outstanding −4000 at `2026-12-31` and 0 after (Review Focus 5).
- [ ] Editing or deleting a statement movement dated in a locked period is refused with `PERIOD_LOCKED`; importing a file with lines in a locked period imports the open lines and lists the locked ones as rejected.
- [ ] A movement of kind `owner_in` on a sole trader is listed as money the owner put in and needs no heading.
- [ ] A loan repayment of 50000 split 42000 capital and 8000 interest is stored with both parts.
- [ ] Cash count of 12000 against a book balance of 12500 shows a difference of −500.
- [ ] A PDF attached to a statement period is stored as evidence and creates no movements.

### Task 5: Sales (`sales`)

**Requirements:** EVI-4, SAL-1, SAL-2, SAL-3, SAL-4, SAL-5, SAL-6.

**Owns:** `src/modules/sales/**`; the `sales` pages and API routes; `src/i18n/messages/*/sales.json`; migration `0017`; `tests/**/sales/**`.

**Consumes:** `LedgerStore`, `splitGst`, `ProfileReader`, `renderPdf`, `AllocationReader`, `AllocationWriter`, today's `createMovement`, `CONTROL`, `SYSTEM`. **Produces:** open item sources `sales_invoice` (account `trade_debtors`), `takings` and `settlement` (account `card_clearing`); `listBadDebts(businessId, range)` with each one's relief-eligible date; inbox items; close check `unpaid_customers_confirmed`.

| Event | Entry |
| --- | --- |
| Sales invoice issued | Debit `trade_debtors` gross; credit the income account net; credit `gst_control` GST. |
| Takings recorded | Debit `card_clearing` gross for every method; credit income net; credit `gst_control`. The cash part also records a movement into the cash account, allocated to the takings, so the cash book and the ledger agree. |
| Settlement recorded | Debit `expense.payment_fees` the fees; debit `income.refunds` the refunds; credit `card_clearing` fees plus refunds. The payout itself clears `card_clearing` through a bank allocation. |
| Bad debt written off | Debit `expense.bad_debts` net; credit `trade_debtors`. |
| Bad debt relief accepted | Source kind `bad_debt_relief`: debit `gst_control` the GST; credit `trade_debtors`. Task 6 counts this source kind in box 7. |

**Acceptance tests:**

- [ ] Invoices are numbered in sequence per business with no gap after a failed request retried.
- [ ] For a registered business the PDF text contains "Tax invoice", the serial number, date, tax point, both names, the supplier GST number, and net 100000, GST 5000, gross 105000 with "5%". For a business not registered it contains no GST line.
- [ ] A credit note for 30000 of a 100000 invoice leaves 70000 outstanding. `settled()` with 40000 then leaves 30000, and with a further 30000 the invoice is paid.
- [ ] Takings of 105000 by card for a registered business post income 100000 and GST 5000. A settlement with gross 105000, fees 1838, refunds 2100 leaves `card_clearing` at 101062, which a bank line of +101062 allocated to it clears to 0.
- [ ] A service charge cannot be saved without the answers "compulsory?" and "how is it passed to staff?".
- [ ] An invoice dated `2026-01-10` written off on `2026-03-01` is relief-eligible from `2026-07-10`.
- [ ] Cash takings of 20000 appear once as income and once in the cash account; banking them two days later is a transfer from cash to bank and income stays 20000.

### Task 6: GST (`gst`)

**Requirements:** GST-1, GST-2, GST-3, GST-4, GST-5, GST-7, GST-8, GST-9, GST-10, GST-11.

**Owns:** `src/modules/gst/**` except `contract.ts`; the `gst` pages and API routes; `src/i18n/messages/*/gst.json`; migration `0018`; `tests/**/gst/**` except `split.test.ts`.

**Consumes:** `LedgerStore.listEntries` (lines carry `gstTreatment` and `gstSide`), `ProfileReader`, `AllocationReader`, `ruleAt`. **Produces:** `computeGstReturn(businessId, period: { from: string; to: string }): Promise<{ boxes: [number, number, number, number, number, number, number, number]; lines: Record<1 | 2 | 3 | 4 | 5 | 6 | 7 | 8, string[]>; warnings: string[] }>` (pence; `lines` are journal entry ids); `gstChecks(businessId, period)`; `recordCorrection(...)`; close check `gst_periods_filed`; inbox items.

**Acceptance tests:**

- [ ] Synthetic quarter: standard sales net 1000000 (GST 50000); zero-rated sales 200000; exempt sales 50000; Jersey purchases net 300000 with GST 15000; Jersey purchases 100000 from unregistered suppliers; wages 300000; imports 80000 with import GST 4000 paid, not Customs-approved. Boxes: 1 = 1200000, 2 = 200000, 3 = 1000000, 4 = 400000, 5 = 80000, 6 = 50000, 7 = 19000, 8 = 31000 payable.
- [ ] The same quarter with the business Customs-approved: box 5 = 80000, box 7 = 15000, box 8 = 35000.
- [ ] A credit note larger than the quarter's sales gives a negative box 6 and box 8 shown as refundable.
- [ ] Box 6 above 5% of box 3, or box 7 above 5% of boxes 4 plus 5, produces the warning the form gives; an uncoded line in the period or an unreconciled bank blocks approval.
- [ ] Retail scheme: takings of 105000 give output GST 5000 (`5/105`).
- [ ] Cash accounting: an invoice issued in quarter 1 and paid in quarter 2 appears in quarter 2's boxes.
- [ ] Annual accounting: one return due 31 January and an interim payment due 31 July; turning the scheme on above the rule's turnover limit is refused.
- [ ] A correction with GST effect 25000 on a quarterly return is carried to the current return; 25001 is not, and is stored as awaiting Revenue Jersey with the disclosure figures. Monthly: 8300 carried, 8301 not.
- [ ] Input GST of 2500 on a supplier invoice dated `2026-01-15` and unpaid is reversed in the period containing `2026-07-15` and claimed again in the period it is paid.
- [ ] Exempt sales of 5% of total sales pass the simple test; above 5% the business is marked not supported for GST with the handoff pack offered.
- [ ] A purchase dated the day before the registration date contributes to no box; one dated on the date does (Review Focus 3).
- [ ] After a period is locked, a void of one of its invoices leaves `computeGstReturn` for that period unchanged and shows in the current period (Review Focus 2).
- [ ] An entry with source kind `bad_debt_relief` of 2500 adds 2500 to box 7.

### Task 7: Year end (`yearend`)

**Requirements:** EVI-6, YE-1, YE-2, YE-3, YE-4, YE-5, YE-6, YE-7, YE-8, YE-9, YE-10.

**Owns:** `src/modules/yearend/**`; the `year-end` pages and API routes; `src/i18n/messages/*/yearend.json`; migration `0019`; `tests/**/yearend/**`. It may import, not edit, today's year summary and annex code.

**Consumes:** `LedgerStore` (post, lock, unlock, balances), `ChartReader` (`taxTreatment`), `OpenItemSource` list, `CloseCheck` list from the registry, `ProfileReader`, `ruleAt`. **Produces:** `taxBridge(businessId, yearId): Promise<{ accountingProfitPence: number; addBacks: Array<{ label: string; pence: number; guidanceUrl: string }>; capitalAllowancesPence: number; lossesBroughtForwardPence: number; taxableProfitPence: number }>`; `assetRegister(businessId, at)`; `yearSnapshot(businessId, yearId)`; `openingPosition` entry; close checks `stock_entered`, `assets_reviewed`.

**Acceptance tests:**

- [ ] General pool brought forward 1000000, additions 200000, disposal proceeds 100000: allowance 275000, carried forward 825000. Confirm the order of operations against the worked example on the capital allowances page (review source T11) before fixing it.
- [ ] A non-commercial vehicle costing 3000000 enters its own pool at 2200000; allowance 550000.
- [ ] Pool 50000 and proceeds 80000 give a balancing charge of 30000 added to profit.
- [ ] A nine-month first period gives nine twelfths of the annual allowance.
- [ ] Allowances above the year's profit are limited to the profit and the rest is carried forward.
- [ ] Opening stock 500000, purchases 2000000, closing count 600000: cost of goods sold 1900000.
- [ ] Accounting profit 3000000 with depreciation 200000, fines 5000 and capital allowances 275000 gives taxable profit 2930000, each line with its guidance link. Entertaining is listed as a question, not decided.
- [ ] Home costs of 240000 at a stated 20% business share move 48000 to the allowable category.
- [ ] A recurring insurance invoice of 120000 dated `2026-10-01` covering twelve months is proposed as a prepayment of 90000 at `2026-12-31`, posted only when confirmed.
- [ ] With an open item source reporting a supplier invoice of 10000 with −4000 outstanding at `2026-12-31`, the year-end unpaid list shows 4000 owed and the balance sheet creditor is 4000 (Review Focus 5).
- [ ] Approval is refused while any close check is `open` without an owner's note. Approval locks the year, stores a snapshot with a hash and the rule rows used, and next year's opening balances equal this year's closing balance sheet accounts.
- [ ] Reopening needs `unlock_period` and a reason and marks the snapshot and its filing packs invalid.
- [ ] A guided opening position (bank 100000, one unpaid supplier invoice 20000, one asset at cost 300000, capital as the balancing figure) posts one balanced entry dated the day before the first year.

### Task 8: Reports (`reports`)

**Requirements:** REP-1, REP-2, REP-3, REP-4, REP-5, REP-6, REP-8, CON-2.

**Owns:** `src/modules/reports/**`; the `reports` pages and API routes; `src/i18n/messages/*/reports.json`; `tests/**/reports/**`; `tests/performance/reports.test.ts`.

**Consumes:** `LedgerStore.listEntries` and `balances`, `ChartReader`, `renderPdf`, `toCsv`. **Produces:** `profitAndLoss(businessId, range, options: { comparative: boolean; monthly: boolean })`, `balanceSheet(businessId, at, options: { comparative: boolean })`, `cashByMonth(businessId, yearId)`, `agedBalances(businessId, at, side: "suppliers" | "customers")`, `gstAccount(businessId, range)`. Every figure in every result carries `entryIds: string[]`.

**Acceptance tests:**

- [ ] On a memory ledger with sales 5000000, cost of sales 2000000 and expenses 1500000, the profit and loss shows gross profit 3000000 and net profit 1500000, grouped by `reportLine`.
- [ ] The balance sheet at the year end balances, and the comparative column equals last year's closing figures.
- [ ] An open supplier item dated 45 days before the report date appears in the 31 to 60 days column.
- [ ] A figure's `entryIds` open entries whose lines sum to that figure, and each entry with a `documentId` links to its document.
- [ ] PDF and CSV downloads contain the same figures as the screen; Spanish labels on screen with the Spanish locale.
- [ ] With 5000 statement lines and 1500 documents posted to the PostgreSQL store, each report returns in under two seconds.

### Task 9: Payroll (`payroll`)

**Requirements:** PAY-1, PAY-2, PAY-3, PAY-4, PAY-6, PAY-7, PAY-8, PAY-9.

**Owns:** `src/modules/payroll/**`; the `payroll` pages and API routes; `src/i18n/messages/*/payroll.json`; migration `0020`; `tests/**/payroll/**`.

**Consumes:** `LedgerStore`, `ruleAt`, `ProfileReader`, `renderPdf`, `encryptIdentifier`, `CONTROL`, `SYSTEM`. **Produces:** `employerReturnRows(businessId, month: string): Promise<Array<Record<string, string>>>` with one row per employee holding the fields of the online form (review source E1); open item sources `net_pay` (account `wages_payable`), `itis_payment` and `contributions_payment`; close check `payroll_tied`; inbox items.

Pay run entry: debit `expense.wages` gross and `expense.employer_contributions` the secondary contribution; credit `wages_payable` net, `itis_payable` the ITIS, `social_security_payable` primary plus secondary.

**Acceptance tests (2026 rule rows):**

- [ ] Gross 300000 at the default ITIS rate: ITIS 66000, primary 18000, secondary 19500, net 216000.
- [ ] Gross 700000: primary 36372, secondary 39403 plus 2345 on the 93800 above the standard limit.
- [ ] Gross 3000000: the upper-band contribution is 53925 on 2157000.
- [ ] A run dated January 2027 uses the 2027 limits (standard 631200).
- [ ] Earnings below `contributions.minimum_earnings_monthly`, and the rounding of each deduction, follow the worked examples on the contribution tables page (review source E4). The agent reads the page and writes those examples as tests before coding.
- [ ] An employee with no rate notice is taxed at `employer.default_itis_rate`; a notice dated before the current year is flagged.
- [ ] An hourly rate below `employer.minimum_wage_hourly` for the run's date is flagged (1359 pence on `2026-06-01`, 1397 on `2027-04-01`).
- [ ] A director holding 50% or more has no Class 1 contributions calculated and still has ITIS on a salary.
- [ ] An employee with no TIN or Social Security number blocks `employerReturnRows`.
- [ ] The payslip PDF text contains gross pay, each deduction with its purpose, net pay, the payment method and the ITIS rate.
- [ ] An imported monthly summary (CSV) posts the same entry as a calculated run with the same figures and calculates nothing.
- [ ] No route or function in the module initiates a payment.

## Stage 2 (two tasks in parallel)

Branch from the Gate B commit. These tasks may import Stage 1 code.

### Task 10: Filing packs (`filings`)

**Requirements:** GST-6, FIL-1, FIL-2, FIL-3, FIL-4, FIL-5, FIL-6, FIL-7, FIL-8, FIL-9, FIL-10, FIL-12, FIL-13, FIL-14, PAY-5, CTL-3.

**Owns:** `src/modules/filings/**`; the `filings` pages and API routes; `src/i18n/messages/*/filings.json`; migration `0021`; `tests/**/filings/**`.

**Consumes:** `computeGstReturn`, `gstChecks`, `taxBridge`, `yearSnapshot`, `assetRegister`, the reports functions, `employerReturnRows`, `setObligationStatus`, `ChartReader`, `renderPdf`, `toCsv`, today's workbook export. **Produces:** `buildPack(businessId, obligationKind, periodKey, actor): Promise<FilingPack>` where a pack holds `version`, `figures`, `pdf`, `csv`, `sha256`, `ruleRows`, `evidenceIds`, `officialUrl`, `payByDate`, `payPence`; `recordFiled(...)`; `recordPaid(...)`; `handoffArchive(businessId, yearId): Promise<Uint8Array>`.

One pack kind per obligation: `gst_return`, `self_employment`, `sole_trader_payments`, `company_accounts`, `corporate_return`, `employer_return`, `benefits_in_kind`, `manpower_return`, `annual_confirmation`, `distributions`, `partnership`. Build `partnership` last.

**Acceptance tests:**

- [ ] The GST pack for Task 6's synthetic quarter prints the eight figures in form order, the registration number and TIN unmasked on the pack only, the form's address `https://empret.jsytax.je/gstsecure/its_gstwebret.aspx`, pay-by date `2027-01-31` for a quarter ending `2026-12-31`, and amount 31000.
- [ ] The self-employment pack lists 30 fields in the order of the official section (review source T5), each expense field equal to the sum of the accounts carrying its `selfEmploymentField`, and taxable profit equal to `taxBridge`.
- [ ] The Class 2 deductible share is 52% of contributions up to the standard limit plus all of the 2.5% band, from rule rows.
- [ ] The company accounts PDF contains the cover, the directors' approval statement with date and signing director, the profit and loss account, the balance sheet and the six notes, each with last year's figures; the balance sheet figures equal `balanceSheet()`.
- [ ] The corporate worksheet lists figures by name in whole pounds and offers "none of the above" for economic substance on profile `C1`.
- [ ] The employer return sheet has one page per employee with the fields of `employerReturnRows`.
- [ ] Approving a pack needs `approve_filing`, freezes the PDF, CSV and hash, and sets the obligation to `approved`. Building again after a change produces version 2 linked to version 1 with the changed figures listed.
- [ ] `recordFiled` and `recordPaid` are separate and store date, reference and the confirmation document.
- [ ] A pack whose year was reopened is shown as invalid.
- [ ] The handoff archive contains the trial balance, ledger, statements, asset register, unpaid lists, GST workings, every document, and the filled workbook when a template is loaded.
- [ ] A distribution is recorded with date and amount, and the screen says a voucher is required without computing tax.

### Task 11: Owner experience and control (`experience`)

**Requirements:** REP-7, EXP-1, EXP-2, EXP-3, EXP-4, EXP-5, EXP-6, CTL-1, CTL-2, CTL-4, SEC-6, SEC-7.

**Owns:** `src/modules/experience/**`; `src/app/(app)/business/[businessId]/page.tsx`, the new `inbox`, `monthly`, `activity` pages, and the `members` and `settings/members` pages; their API routes; `src/i18n/messages/*/experience.json`; `docs/terms/**`, `docs/support-boundary.md`; `tests/**/experience/**`.

**Consumes:** the composed registry (`inboxSources`, `closeChecks`, `navItems`), `ruleAt`, the reports functions, `listObligationPeriods`, `handoffArchive` through its route. **Produces:** the inbox, the dashboard, `explain(figureKey)` views, the monthly routine, member invitations for `accountant` and `viewer`, the activity log screen, the business archive download.

**Acceptance tests:**

- [ ] With a fake registry of three sources, the inbox lists items by urgency then due date, and each shows what is asked, why, and what happens if skipped.
- [ ] A statement-line question renders as a sentence with the amount and answer buttons, and no text matches `/debit|credit|journal|nominal/i` on any owner screen (a test walks the owner routes).
- [ ] The dashboard shows bank balance, profit this year, the next three obligations, and a set-aside figure labelled "estimate" with its assumptions listed.
- [ ] Every computed figure on the GST, year-end and payroll screens has a "how was this worked out?" view showing one sentence and the rule row's `sourceUrl`.
- [ ] A question the app must not answer shows the official guidance link and the handoff pack, and no recommendation.
- [ ] An accountant invited by the owner can read every report, can open the raw journal in an open period, and receives 403 on approve, lock, unlock and payroll identifiers. A viewer receives 403 on every write.
- [ ] The activity screen lists posting, approval, lock, unlock, rule, profile and export events with actor and time.
- [ ] No code path deletes a record or document younger than ten years; the archive download contains every document of the business.
- [ ] Browser specs for inbox, capture, confirm and answer at 390 px and 1280 px are written; they run at Gate C.
- [ ] `docs/terms/terms-of-use.md` states the owner's responsibility for filings, that the app is software and not an accountancy or tax advice service, and the unsupported businesses; `docs/support-boundary.md` states what support staff may and may not do.

## Stage 3

### Task 12: Acceptance (`acceptance`)

**Requirements:** SEC-1, SEC-2, SEC-4, NFR-1, NFR-2, NFR-3, NFR-4, NFR-5.

**Owns:** `tests/acceptance/**`, `tests/e2e/acceptance/**`, `tests/security/self-service-*.test.ts`, `docs/roadmap/work/self-service/**`; the shared files, for fixes only.

**Consumes:** everything. **Produces:** the evidence that the build meets the spec on synthetic books.

**Acceptance tests:**

- [ ] **S1 book**, in memory and in PostgreSQL: a synthetic sole trader's year entered only through routes (uploads, statement CSVs, answers) closes, and the self-employment pack's taxable profit equals a figure computed independently in the test from the same inputs.
- [ ] **S2 book:** the same with GST from `2026-07-01`; two quarterly packs; the GST control account after both payments is 0.
- [ ] **C1 book:** a synthetic company year; accounts pack figures equal the trial balance; next year opens with the same balance sheet.
- [ ] **E book:** three monthly pay runs; `wages_payable`, `itis_payable` and `social_security_payable` are 0 after the matched payments; the three employer sheets equal the runs.
- [ ] Every action in the four books run twice produces no second record or entry.
- [ ] A user of business A receives 403 or 404 on every new route of business B (generated from the route list).
- [ ] No table, column, form field or message key added by this plan (migrations `0013` on, the eleven new message namespaces, routes under the new areas) matches `/password|credential|onegov|government.?login/i`.
- [ ] No module file outside `src/modules/rules/` contains one of these rule values as a literal, in pounds or pence: `6062`, `27632`, `6312`, `28766`, `13.59`, `13.97`, `22000`, `300000`, `1250000`, `5/105`, `0.065`, `0.125`.
- [ ] Every rule row used by any pack in the four books has a `sourceUrl` and `readOn`.
- [ ] The performance test of Task 8 passes on the merged branch.
- [ ] Batch verification and the browser suite by folder pass; the results go in `docs/roadmap/work/self-service/evidence.md`.
- [ ] `docs/roadmap/work/self-service/data-location.md` lists each place customer data is processed and confirms none is outside Jersey, the EEA or the UK.

## Waiting on a person (in no task)

| Item | Requirement | Waits for | What is built meanwhile |
| --- | --- | --- | --- |
| Employer return XML | FIL-15 | Specification v1.07b from Revenue Jersey and one accepted real file (Q-R2) | The typed sheet (Task 10) |
| Benefits in kind file | FIL-15 | Its specification (Q-R2) | The checklist and figures (Task 10) |
| Company and personal return XML | FIL-15 | Revenue Jersey's answer (Q-R1) | Worksheets (Task 10) |
| Corporate return box numbers | part of FIL-5 | Sight of the screens with a real login and consent (Q-R3) | Figures by name |
| Reading movements from statement PDFs | part of EVI-3 | Real layouts and a balance check per page | PDF kept as evidence (Task 4) |
| Forwarding address | EVI-8 | An inbound email service: operator decision and spend | Nothing |
| Assistant and language-model suggestions | EXP-7 | Operator authorisation per provider (D8, Q-O3) | Rule-based suggestions (Task 4) |
| Real reminder emails | part of PRO-4 | An email provider: operator decision and spend | Fake sender, reminders logged |
| Identifier key in production | part of SEC-3 | Operator sets `LH_IDENTIFIER_KEY` | Code and tests with a test key |
| Migrations and back-fill on production data | part of LED-7 | Operator, after a backup | Tested in PGlite on synthetic books |
| Registration with the information commissioner | SEC-5 | Operator | Nothing |
| Publishing the terms of use | part of SEC-6 | Operator and legal review | The text (Task 11) |
| "One real year" phase gates | Spec, Delivery order | A real customer, an accountant (Q-A1 to Q-A3), the JFSC (Q-J1) | Synthetic acceptance (Task 12) |
| Cash basis, home-office flat rate | D10 | Revenue Jersey (Q-R4) | Accruals |
| Rule rows marked † | CTL-5 | The Budget debate of 8 December 2026 | Re-read and add rows before Task 12 |

## Requirement map

Each requirement is in exactly one row.

| Where | Requirements |
| --- | --- |
| Task 0 | LED-4, LED-5, CTL-5, SEC-3 |
| Task 1 | PRO-1, PRO-2, PRO-3, PRO-4, PRO-5, PRO-6, FIL-11 |
| Task 2 | LED-1, LED-2, LED-3, LED-6, LED-7, LED-8, LED-9, LED-10 |
| Task 3 | EVI-1, EVI-5, AUT-1, AUT-2, AUT-5, AUT-7, CON-1 |
| Task 4 | EVI-2, EVI-3, EVI-7, AUT-3, AUT-4, AUT-6, BNK-1, BNK-2, BNK-3, BNK-4, BNK-5, BNK-6, BNK-7 |
| Task 5 | EVI-4, SAL-1, SAL-2, SAL-3, SAL-4, SAL-5, SAL-6 |
| Task 6 | GST-1, GST-2, GST-3, GST-4, GST-5, GST-7, GST-8, GST-9, GST-10, GST-11 |
| Task 7 | EVI-6, YE-1, YE-2, YE-3, YE-4, YE-5, YE-6, YE-7, YE-8, YE-9, YE-10 |
| Task 8 | REP-1, REP-2, REP-3, REP-4, REP-5, REP-6, REP-8, CON-2 |
| Task 9 | PAY-1, PAY-2, PAY-3, PAY-4, PAY-6, PAY-7, PAY-8, PAY-9 |
| Task 10 | GST-6, FIL-1, FIL-2, FIL-3, FIL-4, FIL-5, FIL-6, FIL-7, FIL-8, FIL-9, FIL-10, FIL-12, FIL-13, FIL-14, PAY-5, CTL-3 |
| Task 11 | REP-7, EXP-1, EXP-2, EXP-3, EXP-4, EXP-5, EXP-6, CTL-1, CTL-2, CTL-4, SEC-6, SEC-7 |
| Task 12 | SEC-1, SEC-2, SEC-4, NFR-1, NFR-2, NFR-3, NFR-4, NFR-5 |
| Waiting | EVI-8, FIL-15, EXP-7, SEC-5 |

## Running it on this machine

- 16 cores and about 36 GB free were measured on 2026-12-06. Nine agents at once is the cap for Stage 1, on the condition that agents run focal test files only.
- Each worktree needs `corepack pnpm install --frozen-lockfile` once.
- Browser tests run only at gates, by folder, one run at a time (`flock /tmp/lh-e2e.lock`). PGlite tests time out under load; rerun the file alone before blaming the change.
- An agent's brief is its task section, the Global Constraints, the Contracts, and the paths of the spec and review. Nothing else.

## Task cards (not created yet)

The roadmap loop picks up cards as soon as they exist, and `AVANZAR.md` still states the old goal. Create these only after the preconditions.

| Card | Title | Depends on |
| --- | --- | --- |
| LH-047 | Contracts and shared ground | — |
| LH-048 | Business profile, obligations and calendar | LH-047 |
| LH-049 | Ledger | LH-047 |
| LH-050 | Purchases, contacts and reading | LH-047 |
| LH-051 | Bank and cash | LH-047 |
| LH-052 | Sales | LH-047 |
| LH-053 | GST | LH-047 |
| LH-054 | Year end | LH-047 |
| LH-055 | Reports | LH-047 |
| LH-056 | Payroll | LH-047 |
| LH-057 | Filing packs | LH-048 to LH-056 |
| LH-058 | Owner experience and control | LH-048 to LH-056 |
| LH-059 | Acceptance | LH-057, LH-058 |
