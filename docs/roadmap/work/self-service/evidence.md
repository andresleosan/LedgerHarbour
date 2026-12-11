# Self-service acceptance evidence (Task 12)

Run on 2026-12-07 on branch `ss/acceptance`, all data synthetic (D15). Nothing was pushed. The gaps of the first run (repeated creates, the S2 year close, five routes that told a stranger 403) were closed afterwards on branch `ss/finish`; the figures below are from that branch.

## Batch verification

| Step | Result |
| --- | --- |
| `corepack pnpm lint` | clean |
| `corepack pnpm exec tsc --noEmit` | clean |
| `corepack pnpm exec vitest run --no-file-parallelism` | 234 files passed, 2 skipped; 2245 tests passed, 7 skipped, **0 expected failures** (`grep -rn "\.fails" tests` finds nothing: the five idempotency gaps are ordinary passing tests, in memory and PGlite) |
| `corepack pnpm build` | green |
| Performance test of Task 8 (`tests/performance/reports.test.ts`, run alone: 5000 statement lines, 1500 documents, PostgreSQL) | passed: every report under the 2 s limit |

## Browser suite, one folder at a time under `flock /tmp/lh-e2e.lock`, after the batch (`.next` removed first)

Run on `ss/finish` after its changes, one folder at a time, `.next` removed first: sales 1, payroll 1, settings 2, tenancy 5, year 3. `movements` was not re-run: it does not use a page this branch changed and its run waited for the shared browser lock. The earlier full run, before these changes, passed every folder:

auth 4, auth-onboarding 1, branding 3, documents 10, experience 12, filings 1, invoices 7, movements 2, navigation 2, onboarding 1, payroll 1, platform 11, production 1, reports 1, sales 1, settings 2, smoke 2, tenancy 5, year 3, yearend 1, `console-gate-synthetic.spec.ts` 5, `critical-path.spec.ts` 1. No `tests/e2e/acceptance` folder was added: no acceptance requirement needs a browser. There is no browser spec for the GST page; its new client key is covered by the route tests.

## The Task 12 acceptance tests

Every book runs in memory and in PostgreSQL (PGlite), through the real route handlers of `src/app/api` (generated route table, no ledger posting, no event-handler override, no repository writes). Each ends by asserting zero `domain_event_failed` audit events and a trial balance that sums to 0.

| Acceptance test | File | Result |
| --- | --- | --- |
| S1 book: year entered by uploads, statement CSVs and answers closes; self-employment pack taxable profit equals a figure computed in the test from a constant input table | `tests/acceptance/s1-book.test.ts` | pass, both modes |
| S2 book: GST from 2026-07-01, two quarterly packs equal the hand arithmetic, GST control account 0 after both payments (non-zero before); the 2026 year is closed, the self-employment pack equals figures worked out from the table, `gst_periods_filed` is done | `tests/acceptance/s2-book.test.ts` | pass, both modes. The book now runs on the calendar year 2026 (the April-to-March year was dropped: its last quarter, January to March 2027, cannot be filed before the year closes, so the check could not be done). The Q4 payment of 2027-01-18 goes in a 2027 year, opened after the 2026 year was closed. See finding 11 |
| C1 book: accounts pack figures equal the trial balance and the input table; 2027 opens on the same balance sheet | `tests/acceptance/c1-book.test.ts` | pass, both modes |
| E book: three monthly pay runs; `wages_payable`, `itis_payable`, `social_security_payable` are 0 after matched payments (non-zero before); three employer sheets and packs equal the runs | `tests/acceptance/e-book.test.ts` | pass, both modes |
| Every action in the four books run twice produces no second record or entry | the books above (S1 43 actions, S2 11, C1 17, E) plus the create replays in `s2-book.test.ts` and `e-book.test.ts` | pass, both modes. The five creates that had no key (`sales/invoices`, `sales/takings`, `gst/corrections`, `payroll/employees`, `payroll/runs`) now take a client key, see finding 1; each replay returns the first record and writes nothing more, and two requests with the same key at once make one invoice |
| User of business A gets 403 or 404 on every route of business B, generated from the route list | `tests/security/self-service-tenant-isolation.test.ts` | pass, both modes: 155 cases (144 from the route files plus 11 record routes), no 2xx to a stranger, no 5xx, B's state unchanged, anonymous 401 everywhere, viewer and accountant refused on every write. Every business route answers a stranger exactly as it answers a business that does not exist (the five pre-plan routes were fixed, finding 5) |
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
| `0f3f350` | Two invoices for a new customer at once (a double click) answered 500 `CONTACT_NAME_TAKEN` for the second: the customer contact is now found again after losing the race. |
| `18c5503` | PostgreSQL: `listAuditEvents` dropped each event's metadata, so the year-end check `unpaid_customers_confirmed` could never see the owner's confirmation and stayed open for ever (memory mode was right). |
| `4d9322a`, `97ce06a` | The five routes of finding 5 told a stranger 403 where a missing business gets 404. |

## Left failing, unproven or open, plainly

Triaged on 2026-12-11 by the roadmap loop: item 2 went to LH-068 and LH-069, 3 to LH-066, 4 to LH-072, 11 and 12 to LH-067. Items 1 and 5 were already closed; 6, 8 and 9 are design; 7 and 10 are notes.

1. **Repeated creates (NFR-1): closed.** `POST sales/invoices`, `sales/takings`, `gst/corrections`, `payroll/employees` and `payroll/runs` take an optional `clientKey` in the body (letters, digits and `._:-`, up to 100). Migration `0024_idempotency_keys` adds a `client_key` column with a unique `(business_id, client_key)` constraint to `sales_invoices`, `takings`, `gst_adjustments`, `employees` and `pay_runs`, with its rollback; the key is stored with the record, inside the same transaction as the record, its ledger entries and its cash movement. A request with a key already stored (looked up after the permission check, before anything is written) returns the first record and writes nothing; a request that loses a race on the unique constraint returns the winner's record. One request that makes several rows (takings) stores `<key>/<row number>` on each. A GST correction takes its id from the key so the ledger entry it posts before the row is the same entry. The sales, GST and payroll pages hold one key per form and renew it after a save, so a double click or a retry is safe. Not covered: the same key sent with a different body returns the first record unchanged (no 422). A create sent without a key is still not repeat-safe; payroll runs with a `payRunId` were already safe.
2. **Rule rows marked † (CTL-5) were not re-read.** The Budget debate is on 2026-12-08, after this run. Seed values were not changed.
3. **Pay runs for hourly staff dated before 2026-04-01 are refused** (`RULE_MISSING`, 422): `employer.minimum_wage_hourly` is seeded only from 2026-04-01. The refusal is plain and nothing is guessed, but January to March 2026 hourly pay needs a row before a real customer.
4. **Data location (SEC-4) cannot be confirmed.** `.env.example` sets `GOOGLE_CLOUD_LOCATION=us` for the optional Document AI reader, which is outside the allowed area; the shipped reader is local Tesseract. The regions of the database, document storage, hosting, sign-in and backups are not in the code: to confirm by operator. See `data-location.md`.
5. **Existence of a business (the five pre-plan routes): closed.** `GET` and `PATCH members/[membershipId]`, `POST ownership/transfer` and `GET` and `POST projects/[projectId]/members` answer a person with no membership 404, the same as for a business that is not there (a suspended business too); a member without the capability still gets 403. `EXISTENCE_VISIBLE` is gone from the sweep, so the identical-answer check now covers every business route. Record routes (`documents/[id]`, `invoices/[id]`) still answer a foreign id 403 and an unknown id 404, pinned by older tests.
6. **`POST join-requests` is open by design** to any signed-in person (201 for a real business, 400 for an unknown one). A product decision.
7. **Test-environment load order, not reproduced outside the mock.** The books and the sweep replace `getPersistenceContext` with `vi.mock`. When the route modules or the registry are first imported while that mock factory is still evaluating (a module cycle through `repository-factory`), code reached by a dynamic import (`resolveGstDependencies`, the registry's open-item sources) read the real in-memory context instead of the test's PostgreSQL one: a GST route answered 404 and open items came back empty. Debug output showed the in-memory tenancy repository in that case. A running server has no mock and one module instance, so no production defect is claimed; the S2 book and the sweep import the modules first (comments in both say why). Run `ISO_LAZY_IMPORTS=1 pnpm exec vitest run tests/security/self-service-tenant-isolation.test.ts -t postgres` to see it.
8. **Year approval does not close the money year**: a following year can only be created after `PATCH financial-years/[yearId]` closes the open one. Treated as design.
9. **No route for the read-only opening position**; carrying a year forward needs no action because the ledger is continuous.
10. The self-employment pack in S1 uses no capital assets and no Class 2 input, so no statutory rate is in the test's own arithmetic; capital allowances and Class 2 are covered by the Task 7 and Task 10 tests, not by these books.
11. **Recording a GST return as filed does not lock its period, and the year-end check cannot be satisfied before approval for a quarter that ends on the last day of the year.** `gst_periods_filed` counts a period filed when its last day is locked (its own comment says filing locks it), but marking the return filed on the filings screen only moves the obligation. The owner could lock the period on the ledger screen, but a lock on 2026-12-31 makes every year-end entry (stock, depreciation) and the year approval itself answer `YEAR_LOCKED`, so for a year whose last quarter ends with it the check stays open until the year is approved, and approval needs the owner's note on it; once approved the year lock makes the check done. The S2 book does exactly that and asserts the check is done afterwards. Locking on filing was tried and refused for this reason. Left open: either the check should read the obligation status, or filing should lock and year-end entries should be allowed in a period locked only by a return. The check text "GST returns not filed" is also misleading for an owner who has recorded the filing.
12. **S2 year.** The book runs on the calendar year 2026, so both quarters of the year are filed when it closes. A year ending on 31 March needs the January-to-March return filed first, which falls after the year-end; the evidence does not cover that shape.
