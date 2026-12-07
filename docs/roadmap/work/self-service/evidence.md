# Self-service acceptance evidence (Task 12)

Run on 2026-12-07 on branch `ss/acceptance`, all data synthetic (D15). Nothing was pushed.

## Batch verification

| Step | Result |
| --- | --- |
| `corepack pnpm lint` | clean |
| `corepack pnpm exec tsc --noEmit` | clean |
| `corepack pnpm exec vitest run --no-file-parallelism` | 233 files passed, 2 skipped; 2215 tests passed, 7 skipped, **10 expected failures** (the idempotency gap below: 5 create routes, each checked in both modes, kept visible with `it.fails`; the suite is green only because they are expected to fail) |
| `corepack pnpm build` | green |
| Performance test of Task 8 (`tests/performance/reports.test.ts`, run alone: 5000 statement lines, 1500 documents, PostgreSQL) | passed: every report under the 2 s limit |

## Browser suite, one folder at a time under `flock /tmp/lh-e2e.lock`, after the batch (`.next` removed first)

All folders passed, none flaky:

auth 4, auth-onboarding 1, branding 3, documents 10, experience 12, filings 1, invoices 7, movements 2, navigation 2, onboarding 1, payroll 1, platform 11, production 1, reports 1, sales 1, settings 2, smoke 2, tenancy 5, year 3, yearend 1, `console-gate-synthetic.spec.ts` 5, `critical-path.spec.ts` 1. No `tests/e2e/acceptance` folder was added: no acceptance requirement needs a browser.

## The Task 12 acceptance tests

Every book runs in memory and in PostgreSQL (PGlite), through the real route handlers of `src/app/api` (generated route table, no ledger posting, no event-handler override, no repository writes). Each ends by asserting zero `domain_event_failed` audit events and a trial balance that sums to 0.

| Acceptance test | File | Result |
| --- | --- | --- |
| S1 book: year entered by uploads, statement CSVs and answers closes; self-employment pack taxable profit equals a figure computed in the test from a constant input table | `tests/acceptance/s1-book.test.ts` | pass, both modes |
| S2 book: GST from 2026-07-01, two quarterly packs equal the hand arithmetic, GST control account 0 after both payments (non-zero before) | `tests/acceptance/s2-book.test.ts` | **partial**, both modes: the GST part passes. S2 does not approve the year, build the self-employment pack or check `gst_periods_filed` (S1 covers the year close without GST), and it runs on an April-to-March year so the January payment falls inside it. 3 create-replay checks are known gaps (below) |
| C1 book: accounts pack figures equal the trial balance and the input table; 2027 opens on the same balance sheet | `tests/acceptance/c1-book.test.ts` | pass, both modes |
| E book: three monthly pay runs; `wages_payable`, `itis_payable`, `social_security_payable` are 0 after matched payments (non-zero before); three employer sheets and packs equal the runs | `tests/acceptance/e-book.test.ts` | pass, both modes |
| Every action in the four books run twice produces no second record or entry | the books above (S1 43 actions, S2 11, C1 17, E) | **partial / fail**: passes for every upload, import, approve, allocate, reconcile, year-end, pack, filed and paid action and for keyed creates; **fails for creates without a client key**: a replayed `POST sales/invoices` makes a second invoice and a second ledger entry (also takings, GST corrections, employees, runs). See finding 1 |
| User of business A gets 403 or 404 on every route of business B, generated from the route list | `tests/security/self-service-tenant-isolation.test.ts` | pass, both modes: 155 cases (144 from the route files plus 11 record routes), no 2xx to a stranger, no 5xx, B's state unchanged, anonymous 401 everywhere, viewer and accountant refused on every write. 5 pre-plan routes still answer a stranger differently from a missing business (finding 5) |
| No table, column, form field or message key matches `/password\|credential\|onegov\|government.?login/i` | `tests/security/self-service-forbidden-words.test.ts` | pass (migrations 0013 on, Drizzle schema, the 11 message namespaces in both languages, every file under `src/app`) |
| No rule value from the list is a literal in `src/modules/**` outside `rules/` (syntax-tree scan, comments and tests excluded, pounds and pence) | `tests/security/self-service-rule-literals.test.ts` | pass; two coincidences allowed by file and literal (PDF type size 12.5, column width 220) |
| Every rule row has `sourceUrl` and `readOn`; every rule a module reads exists | `tests/acceptance/rules-register.test.ts` plus `expectRulesSourced` in each book on the rows the real packs list | pass |
| Performance test of Task 8 | `tests/performance/reports.test.ts` | pass |
| Batch verification and browser suite by folder | above | pass |
| `data-location.md` lists each place and confirms none is outside Jersey, the EEA or the UK | `data-location.md` | **cannot be confirmed**: see below |

## Defects found by the acceptance tests and fixed

| Commit | Defect |
| --- | --- |
| `19728ec` | Product fix decided before: a new business showed two overdue Class 2 contributions on day one. The owner-facing listing leaves out deadlines due before the activation day or before the first financial year, unless something was recorded against them. |
| `7db7cb0` | PostgreSQL: `bank/open-items` dropped the ITIS and contributions items (sources read at once). Now read one after another. |
| `aa3f527` | `year-end` action `own_use` answered 500 (undefined body); in PostgreSQL two OCR jobs in one millisecond shared an id and the second was refused as a conflict. |
| `064984d` | `confirmUnpaidSuppliers` had no caller: a year with an unpaid supplier invoice could not close without an owner note. The year-end confirm now answers it, once per range. |
| `84d54ac` | PostgreSQL: every GST route answered 404, because the service read the in-memory tenancy repository. |
| `2f5dcad` | A payment to Revenue Jersey coded to the GST account was counted as input GST in the next return (a refund shown where GST was payable). |
| `6082588` | GST pack warnings were listed twice. |
| `ec5b9dc` | A settlement payment to Revenue Jersey made the next return warn that its GST line was unmarked. |

## Left failing, unproven or open, plainly

1. **Creates without a client key are not idempotent (NFR-1 gap).** `POST sales/invoices`, `sales/takings`, `gst/corrections` (S2) and `payroll/employees`, `payroll/runs` without a `payRunId` (E) make a second record when sent twice; each is an `it.fails` named KNOWN GAP, and E also asserts that nothing reaches the books until a run is posted. Retrying after a failed request is safe; sending a successful create twice is not. With a `payRunId`, replay is safe. A key (for example an `Idempotency-Key`) on these routes would close it; not built here.
2. **Rule rows marked † (CTL-5) were not re-read.** The Budget debate is on 2026-12-08, after this run. Seed values were not changed.
3. **Pay runs for hourly staff dated before 2026-04-01 are refused** (`RULE_MISSING`, 422): `employer.minimum_wage_hourly` is seeded only from 2026-04-01. The refusal is plain and nothing is guessed, but January to March 2026 hourly pay needs a row before a real customer.
4. **Data location (SEC-4) cannot be confirmed.** `.env.example` sets `GOOGLE_CLOUD_LOCATION=us` for the optional Document AI reader, which is outside the allowed area; the shipped reader is local Tesseract. The regions of the database, document storage, hosting, sign-in and backups are not in the code: to confirm by operator. See `data-location.md`.
5. **Five routes from before this plan still tell a stranger that a business id exists** (403 for a business that is there, 404 or a different code for one that is not): `GET` and `PATCH members/[membershipId]`, `POST ownership/transfer`, `GET` and `POST projects/[projectId]/members`. Never data, always 403 or 404. Named in `EXISTENCE_VISIBLE` in the sweep. Record routes (`documents/[id]`, `invoices/[id]`) answer a foreign id 403 and an unknown id 404, pinned by older tests.
6. **`POST join-requests` is open by design** to any signed-in person (201 for a real business, 400 for an unknown one). A product decision.
7. **Test-environment load order, not reproduced outside the mock.** The books and the sweep replace `getPersistenceContext` with `vi.mock`. When the route modules or the registry are first imported while that mock factory is still evaluating (a module cycle through `repository-factory`), code reached by a dynamic import (`resolveGstDependencies`, the registry's open-item sources) read the real in-memory context instead of the test's PostgreSQL one: a GST route answered 404 and open items came back empty. Debug output showed the in-memory tenancy repository in that case. A running server has no mock and one module instance, so no production defect is claimed; the S2 book and the sweep import the modules first (comments in both say why). Run `ISO_LAZY_IMPORTS=1 pnpm exec vitest run tests/security/self-service-tenant-isolation.test.ts -t postgres` to see it.
8. **Year approval does not close the money year**: a following year can only be created after `PATCH financial-years/[yearId]` closes the open one. Treated as design.
9. **No route for the read-only opening position**; carrying a year forward needs no action because the ledger is continuous.
10. The self-employment pack in S1 uses no capital assets and no Class 2 input, so no statutory rate is in the test's own arithmetic; capital allowances and Class 2 are covered by the Task 7 and Task 10 tests, not by these books.
