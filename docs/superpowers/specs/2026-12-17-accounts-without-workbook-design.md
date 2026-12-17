# Accounts and categories without the accountant's workbook (LH-079)

Short design for part 1 of the operator's request of 17 December 2026. Parts 2 and 3 have their own cards
(LH-080, LH-081) and get their own design.

## Intent

An owner without an accountant's workbook cannot add a bank account today, so they cannot import a statement either.
The operator asked for that requirement to go: an owner adds an account and sorts what moves through it without the
workbook. The workbook stays available, but nothing outside the workbook download asks for it first.

## Today (read on 2026-12-17)

- A money account must name a workbook sheet: `sheet_name` is NOT NULL (`0010_money_movements.sql:23`),
  `createMoneyAccount` throws `TEMPLATE_REQUIRED` without a workbook (`money-service.ts:282`), and the accounts page
  shows only "add the workbook first".
- Categories (headings) come only from the workbook (`heading-service.ts:241`). Movements, invoice codings, rules, the
  import tray and inbox answers all point at a heading id (about 60 files), so without a workbook nothing can be sorted.
- A standard chart already exists per legal form (`standard-chart.ts`) and a heading can be mapped to one of its
  accounts (`chart-service.ts:86`). Template heading positions are sheet columns, at most 16,384
  (`read-template.ts:73`).
- Database migrations reach production by hand: the publisher refuses to publish until the operator has applied them
  (`scripts/deploy/production.sh:63-65`).

## Goals

1. A business without a workbook adds bank and cash accounts with no sheet, and imports statements into them.
2. Without a workbook, the business gets the standard categories: the income, cost of sales and expense accounts of its
   own chart, each mapped to that account, named in the language of the person who triggers them, and renameable.
3. A workbook uploaded later changes neither those categories nor what was sorted with them. The workbook download asks
   for a sheet for each account without one, and names movements sorted with a standard category as needing a workbook
   heading.
4. No message outside the workbook download asks for the workbook first.

## Non-goals

Bank details on an account, PDF statements and any language model (LH-080, LH-081). Remapping standard categories to
workbook headings. Replacing headings with chart accounts in codings.

## Approaches

| Approach | Trade-off | Chosen |
| --- | --- | --- |
| Seed heading rows from the standard chart, mapped to their accounts | Data only; the 60 files that code to a heading work unchanged | Yes |
| Code movements and invoices to chart accounts directly | What the self-service spec (LED-4, line 629) describes, but it changes every coding path and its tables | No: too large for this request |
| Seed at business creation | Leaves existing businesses, including the operator's, without categories | No |

## Design

- **Optional sheet.** Migration `0025_money_account_sheet_optional` drops NOT NULL on `money_accounts.sheet_name`; the
  CHECK and the partial unique index already accept NULL. The rollback sets NOT NULL again and fails while a sheetless
  account exists. A sheet, when given, must be a sheet of the stored workbook and free; two sheetless accounts never
  collide. PATCH on an account sets or clears its sheet.
- **Standard categories.** `ensureStandardHeadings` runs only when the business has no workbook and no headings, inside
  one heading transaction, and is safe when two requests race (the unique position index decides; the loser re-reads).
  It is called when an account is created without a workbook and from a "Use the standard categories" action in the
  empty states that used to send the owner to the workbook. Rows: active income, cost of sales and expense accounts of
  the business's chart, without the year-end ones (opening and closing stock, depreciation, bad debts, goods taken for
  own use). Position `100000 + n`, above any sheet column; `template_value` is the chart key; the group follows the
  account type; each row is mapped to its account.
- **Workbook upload afterwards.** The heading import ignores rows at or above position 100000: they are never
  overwritten and never marked missing from the workbook.
- **Names.** English and Spanish names for the standard set live in code; an account the owner added to the chart keeps
  its own name. The owner renames a category where categories are listed.
- **Screens.** The accounts page offers the form without a workbook and a sheet picker when one exists. The empty
  states of invoice coding, movements and the chart page offer the standard categories first and the workbook second.
  The year page keeps the workbook download behind its own message and blocks nothing else.

## Decisions

| Decision | Who | Where |
| --- | --- | --- |
| Remove the workbook requirement for accounts and statements | Operator | Session of 2026-12-17, request item 1 |
| Without a workbook, use the app's standard list of categories, renameable; choose each account's sheet if a workbook comes later | Operator approved the proposal | Session of 2026-12-17, question «Parte 1» |
| Seeded heading rows (not chart-account codings), lazy seeding, position range, names in code | Builder's call | This document |
| Hold the push until the operator applies migration 0025 | Builder's call, from the publisher's rule | `scripts/deploy/production.sh:63-65` |

## Left to the builder

Exact copy, the place of the rename control, and the test list in the plan.
