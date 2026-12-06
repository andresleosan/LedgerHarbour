# LedgerHarbour as the Business's Own Accountant: Self-Service Bookkeeping and Jersey Filings — Design

## Status

Written on 2026-12-06 from the operator's brief of the same day. It has not been
reviewed by the operator, by a Jersey accountant, by Revenue Jersey or by the JFSC.
Nothing here is built. Every decision names its source; the ones marked **default** are
the prudent option taken without an answer and are listed again in
[Decisions](#decisions) and [Open questions](#open-questions).

Source keys:

- **Brief** — the operator's request of 2026-12-06: improve the app so a business only
  uploads invoices and bank statements, the accounting is automated, the app exports the
  documents to submit to Jersey's government systems, and a business owner uses
  LedgerHarbour as their personal business accountant in place of paying one. The brief
  also asked for the existing research to be questioned against independent research
  before this spec was written.
- **Review** — [the research review](../../research/2026-12-06-jersey-accounting-research-review.md),
  with its numbered sources, all read on 2026-12-06.
- **Report** — the private research report of 2026-12-02. It is not in this repository.
- **App** — the code in production, `origin/main` at `5a701c3`.
- **LH-012** — [the invoice-photo-to-workbook design](2026-11-19-lh-012-invoice-photo-to-accounts-workbook-design.md).
- **Simplest** — the simplest reversible option that satisfies the brief.

## Goal

A Jersey business owner uploads what they already have (purchase invoices and receipts,
bank statements, a record of sales) and answers the questions only they can answer. The
app keeps the books, tells them what is due and when, and produces each Jersey filing
ready to submit, with every figure traceable to its document.

### This changes the goal of the roadmap

The current goal in [`docs/roadmap/AVANZAR.md`](../../roadmap/AVANZAR.md) is to fill the
accountant's Excel workbook and leave every calculation to the accountant. LH-012 states
that "the app still does not become a ledger". This design reverses that: the app does
the accountant's calculations. Source: **Brief**.

The workbook export stays. It becomes one of several outputs: the way to hand a year to
an accountant when the business wants one or the case is outside what the app supports
(decision D2). This spec does not edit `AVANZAR.md` or create task cards; the operator
decides when the roadmap goal changes.

### What "no accountant" can honestly mean

Source: **Review**.

Supported by the law as read:

- No Jersey law was found that requires an accountant for a sole trader or an ordinary
  private company. A private company needs no audit and files no accounts with the
  registry. Its accounts may follow any generally accepted accounting principles, named
  in the accounts, approved by the directors and signed by one of them.
- A sole trader files their own personal return and is told not to attach schedules or
  receipts.
- "Accountant" is not a protected title.

Limits the product must respect:

1. **The owner files and declares.** Every filing except the employer return is typed
   into a government web form by the owner, under the owner's own login. The app
   prepares; it never submits on the owner's behalf and never holds a government
   credential (decision D5).
2. **The app is software the owner operates, not a service performed for them.** If
   LedgerHarbour staff review, correct or file a customer's figures, that matches the
   JFSC's examples of accountancy and tax compliance services to third parties, which
   need JFSC registration and Revenue Jersey's approved tax agent status (decision D6).
3. **The app explains its own figures and quotes official guidance. It does not give
   individual tax advice.** "Advice about the tax affairs of another person" is a
   regulated activity (decision D7).
4. **Some businesses still need a professional.** The app says so at onboarding instead
   of producing a filing it cannot stand behind (see
   [Supported businesses](#supported-businesses)).
5. Revenue Jersey guidance says a sole trader with turnover above £100,000 "should" have
   accounts prepared by a qualified accountant. The app shows this guidance to the owner
   when their turnover passes that figure and lets them continue or export a handoff
   pack.

The marketing sentence that these limits support is: **"Upload your records, answer a
few questions, and file your own Jersey returns."** A promise of "no accountant, ever"
is not supported until an accountant has reviewed the outputs (question Q-A1) and the
JFSC has answered Q-J1.

## Supported businesses

Source: **Review**, **Simplest**. Order of support is decision D3.

| Profile | Description | Filings the app prepares | Phase |
| --- | --- | --- | --- |
| **S1** | Sole trader, not GST-registered, no employees | Self-employment section of the personal return; manpower return; payment calendar | 1 |
| **S2** | S1 plus GST registration | S1 plus the GST return | 2 |
| **C1** | Private company taxed at 0%, owner-managed, Jersey-resident, no relevant economic-substance activity | Annual accounts; corporate return worksheet; annual confirmation checklist; distributions record | 3 |
| **C2** | C1 plus GST registration | C1 plus the GST return | 3 |
| **E** | Any of the above with employees or paid directors | Combined Employer Return; benefits in kind; payslips | 4 |
| **P** | General partnership | Partnership notification worksheet; partners' shares | 5 |

**Not supported: the app records the books and exports a handoff pack, and says why.**
Companies taxed at 10% or 20% (financial services, utilities, Jersey rental or property
development income); large corporate retailers (retail turnover of £2 million or more);
companies with a relevant economic-substance activity; groups and consolidated accounts;
public companies and any company required to appoint an auditor; partial exemption for
GST beyond the simple 5% test; international services entities; non-sterling bank
accounts; stock held under a costing method other than a year-end count; businesses
outside Jersey.

The onboarding questions decide the profile. A business whose answers change (it
registers for GST, hires, incorporates, passes £2 million of retail turnover) is moved
to the new profile from an effective date, and its earlier periods keep the rules they
were prepared under.

## What exists today

Source: **App**. The report of 2 December read an older copy and understates this.

| Area | In production | Missing for this goal |
| --- | --- | --- |
| Tenancy | Businesses, memberships, permissions, projects, platform approval, English and Spanish | Business profile for tax; accountant (read-only) role |
| Evidence | Private upload (PDF, JPEG, PNG), camera capture, storage adapters, download | Sales documents, statement PDFs as evidence, payroll documents |
| Reading | OCR jobs (Tesseract on the server, Google Document AI adapter), header fields with confidence, invoice number recovery from PDF text, duplicate detection | Line items, GST amount and rate per line, supplier GST number |
| Purchases | Review screen, coding to headings with splits, credit notes, paid / unpaid / paid privately, void | Supplier records, GST treatment, asset flag, part payments |
| Money | Money accounts (bank, cash), opening balances, signed movements, manual movements, transfers | Reconciliation against statement balances, coverage gaps |
| Bank | CSV statement import with column mapping, duplicate protection, "to code" tray | Coding rules, PDF statements, matching to unpaid invoices and sales |
| Chart | Headings imported from the accountant's template, six groups | A standard chart; mapping to statements, tax boxes and GST |
| Year | Financial years (one open), year summary, closing annex, filled-workbook export with control report | Ledger, statements, adjustments, close, lock |
| Sales | Nothing beyond a positive movement on an income heading | Everything |
| Tax, payroll, filings | Nothing | Everything |

The existing model is single-entry: one signed movement of money through one account
with one heading. It has no creditors, debtors, GST or equity accounts.

## Principles

1. **Evidence first.** Every figure in a report or filing opens the entries behind it,
   and every entry opens its document. Source: **Report**, **LH-012**.
2. **Never guess silently.** A reading, a category or a tax treatment the app is not
   sure of is a question for the owner, never a quiet default. Source: **App** (the
   statement reader "never guesses"), **Report**.
3. **Record each event once.** A purchase paid by bank is one invoice, one statement
   line and one link between them; never two expenses. Source: **Report**.
4. **The owner sees plain language.** No debits and credits on any screen the owner must
   use. The ledger is internal. Source: **Brief** ("like their personal accountant").
5. **Rules have dates.** Every rate, threshold, deadline and form layout is data with a
   valid-from date and a source, never a constant in code. Source: **Report**,
   **Review** (2027 limits are already published; the Budget is pending).
6. **Approved means frozen.** A filed period cannot change. A correction is a new,
   linked entry in an open period. Source: **Report**, **App** (approved invoices are
   immutable).
7. **Additive.** New tables and columns only; existing data keeps working. Source:
   **AVANZAR.md** (migrations are additive).
8. **Private by construction.** No client name, figure or document enters this public
   repository, a log, or an external service that has not been authorised. Source:
   **AVANZAR.md**.

## Functional requirements

Requirement IDs are stable so task cards can cite them.

### A. Business profile and obligations (PRO)

- **PRO-1 Onboarding questions.** Legal form (sole trader, company, partnership); trading
  name; start date; financial year end; GST registered (number, effective date, scheme,
  return frequency); employees or paid directors; business licence held; for a company:
  incorporation date, Jersey tax residence, activities that set the tax rate, relevant
  economic-substance activities, shareholders above the reporting threshold; main ways of
  taking money (bank transfer, card terminal, cash, online); stock held; vehicles and home
  used for the business. Each answer carries an effective date and who gave it.
- **PRO-2 Profile decision.** The answers select a profile from
  [Supported businesses](#supported-businesses) or mark the business as not supported
  with the reason and the handoff pack offered.
- **PRO-3 Obligation register.** For the profile, the app lists every recurring
  obligation with its period, due date, payment date, where it is filed and who must do
  it: personal return, payments on account, Class 2 bills, GST returns, corporate return,
  company tax payments, employer return, benefits in kind, manpower returns, annual
  confirmation, business-name renewal, accounts approval within ten months.
- **PRO-4 Calendar and reminders.** One screen of what is due, in date order, with
  status: not started, books incomplete, ready to review, approved, filed, paid.
  Reminders by email at configurable lead times. Filed and paid are separate states.
- **PRO-5 Threshold watch.** The app warns when rolling 12-month taxable sales approach
  £300,000 (GST registration), when a sole trader's turnover passes £100,000 (guidance on
  using an accountant), when a cash-accounting or annual-accounting business nears its
  scheme limit, and when a company's retail turnover nears £2 million.
- **PRO-6 Identifiers.** TIN, GST registration number, employer reference, business
  licence reference and JFSC registration number are stored once, encrypted at rest,
  shown masked, and printed on the relevant filing pack only.

### B. Evidence intake (EVI)

- **EVI-1 Purchase invoices and receipts.** As today: photo, PDF or image, one or many
  at once.
- **EVI-2 Bank statements.** CSV as today. Each import records the account, the date
  range covered and, where the file gives them, the opening and closing balance. The
  original file is kept as evidence.
- **EVI-3 Statement PDFs.** A PDF statement can be attached to a statement period as
  evidence from phase 1. Reading movements out of a PDF is phase 5 and only for layouts
  that pass a balance check on every page (decision D9).
- **EVI-4 Sales records.** Three kinds: sales invoices issued in the app (SAL-1);
  a daily or weekly takings summary typed or photographed (SAL-3); a card processor or
  marketplace settlement report as CSV (SAL-4).
- **EVI-5 Other documents.** Loan agreements, asset purchase papers, the business
  licence, payroll papers, prior-year accounts and returns. Stored against the business
  with a type and a year.
- **EVI-6 Opening position.** For a business that starts mid-life: a guided entry of the
  closing position of the last period (bank and cash, unpaid supplier and customer
  invoices, stock, assets with cost and date, loans, tax pools, losses brought forward,
  capital or share capital), with the prior accounts attached as evidence.
- **EVI-7 Duplicates and gaps.** The app rejects the same file twice, flags a probable
  duplicate invoice (same supplier, number or date and amount), detects overlapping
  statement ranges without double-counting, and shows months with no statement for an
  active account.
- **EVI-8 Forwarding address.** A private email address per business that turns
  attachments into uploads. Phase 5.

### C. Reading and automatic coding (AUT)

- **AUT-1 Fields read from a purchase document.** Supplier name, supplier GST number,
  invoice number, date, due date, currency, net, GST and gross totals, and each line with
  description, amount and GST rate where the document shows them. Each field carries a
  confidence and the place on the page it was read from.
- **AUT-2 Supplier memory.** The first approved invoice of a supplier teaches the
  category, the GST treatment and the usual payment account; the next one arrives
  pre-filled. This extends today's "last heading used with this supplier".
- **AUT-3 Statement rules.** After coding a statement line the owner can save a rule
  ("description contains …, money out → this category, this GST treatment"). Rules apply
  to later imports. Every automatic coding records which rule made it, and a rule can be
  switched off with its past effects listed.
- **AUT-4 Suggestions.** Where no rule or memory applies, the app proposes a category
  with a reason. A suggestion is never posted without the owner's confirmation unless the
  owner has turned on auto-approval for that rule or supplier.
- **AUT-5 Confidence is not a tax decision.** A well-read invoice still needs a category
  and GST treatment from memory, a rule or the owner. Low reading confidence, a missing
  supplier GST number on a claim for input GST, or a total that does not equal its lines
  sends the document to review.
- **AUT-6 Matching.** A statement line is matched to: an unpaid purchase invoice (same
  amount, date window, supplier name in the description); an unpaid sales invoice; a
  takings or settlement record; a transfer between the business's own accounts; a payroll
  payment; a tax or contribution payment. One line can settle several invoices and one
  invoice can be settled by several lines. Ambiguous matches are offered, not applied.
- **AUT-7 Reading provider.** Reading stays behind the existing adapter. A language
  model may be added behind the same adapter for line items and suggestions only where
  D8 allows it.

### D. Contacts (CON)

- **CON-1 Suppliers and customers.** Name, GST number, address, default category, default
  GST treatment, default payment terms. Created automatically from the first document and
  merged by the owner when two spellings are the same business.
- **CON-2 Balances.** What is owed to each supplier and by each customer, with age, from
  the ledger.

### E. Sales (SAL)

- **SAL-1 Sales invoices.** Create, number in sequence, send as PDF. For a GST-registered
  business the PDF meets the invoice Direction: the words "tax invoice", serial number,
  date and tax point, supplier and customer names, supplier GST number, description, and
  net, GST and gross with the rate. Credit notes reverse an invoice in whole or part.
- **SAL-2 Receipts against invoices.** A statement line or a cash receipt settles one or
  more invoices; part payment leaves the rest open.
- **SAL-3 Takings.** For shops and hospitality: one record per day or week with totals by
  method (cash, card, online, vouchers) and by GST treatment, optionally with the till
  report attached. Cash banked later is matched to the takings, not counted again.
- **SAL-4 Settlements.** A processor payout is the gross sales it covers, less fees, less
  refunds. The app clears the gross against the takings, records the fee as a cost and
  the net as the bank receipt.
- **SAL-5 Tips, service charges, deposits and vouchers.** Each is a named type at
  capture, because its GST treatment depends on facts the owner must state (for a service
  charge: whether it is compulsory and how it is passed to staff).
- **SAL-6 Bad debts.** An invoice written off is recorded with its date; GST bad debt
  relief is offered when six months have passed since the sale.

### F. Bank and cash (BNK)

- **BNK-1 Reconciliation.** For each account and statement period: opening balance plus
  movements equals the closing balance on the statement. A period that does not tie is
  shown with the difference and cannot be marked reconciled.
- **BNK-2 Coverage.** Each account shows which dates are covered by an imported
  statement and which are not. A year cannot be closed with an uncovered gap unless the
  owner confirms the account was unused.
- **BNK-3 Uncoded tray.** As today, extended with suggestions (AUT-3, AUT-4, AUT-6) and
  bulk confirm.
- **BNK-4 Owner's money.** Money the owner puts in or takes out, and business costs paid
  from the owner's pocket (today's "paid privately"), are first-class types. For a sole
  trader they move capital and drawings; for a company they move the director's loan
  account.
- **BNK-5 Loans.** A loan has an opening amount and a lender; each repayment is split
  into capital and interest by the owner or from the lender's statement.
- **BNK-6 Cash.** A cash account can be counted: the owner enters the amount in the till
  on a date and the app shows the difference.
- **BNK-7 Sterling only.** A payment in another currency is recorded at the sterling
  amount that left the account, as today. Foreign-currency accounts are out of scope.

### G. Ledger (LED)

- **LED-1 Derived double entry.** Every business event (purchase invoice approved,
  payment, sale, receipt, takings, settlement, transfer, owner's money, payroll run, tax
  payment, year-end adjustment) produces one balanced journal entry through a posting
  rule. The owner never types a debit or a credit. Decision D1.
- **LED-2 Idempotent and traceable.** Each entry has a posting key derived from its
  source event and version. Posting the same event twice does nothing. Changing or
  voiding an event in an open period reverses the old entry and posts the new one; both
  stay visible.
- **LED-3 Precision.** Amounts are stored in pence as integers or exact decimals. Every
  entry balances exactly. Rounding to whole pounds happens only on a form that asks for
  it.
- **LED-4 Standard chart.** A LedgerHarbour chart per legal form, with these properties
  per account: type (income, cost of sales, expense, asset, liability, equity); the line
  of the profit and loss account or balance sheet it reports under; for a sole trader,
  the numbered field of the self-employment section it feeds; default GST treatment;
  default tax treatment (allowable, not allowable, part private, capital). The owner sees
  category names, renames them and adds their own under a standard parent.
- **LED-5 Control accounts.** Bank and cash per money account; trade creditors; trade
  debtors; GST; card clearing; wages; ITIS and Social Security payable; owner's capital
  and drawings or share capital, reserves and director's loan; fixed assets and
  accumulated depreciation; accruals and prepayments; stock; loans; suspense.
- **LED-6 Template headings.** A business that imported an accountant's template keeps
  its headings. Each heading is mapped once to a standard account; unmapped headings
  block statements but not the workbook export.
- **LED-7 Existing data.** Every existing movement and approved invoice is posted through
  the same rules by a one-off, repeatable back-fill. Approvals already given stay valid.
- **LED-8 Periods and locks.** Financial years as today, divided into months and GST
  periods. A locked period accepts no entry. Unlocking needs the owner role, a reason,
  and is recorded.
- **LED-9 Manual adjustments.** A guided form ("move an amount from one category to
  another", "record something not in the bank") that writes a balanced entry with an
  explanation and optional evidence. A raw journal screen exists only for the accountant
  role.
- **LED-10 Trial balance.** Opening, movement and closing per account for any period,
  with the entries behind each figure. It always balances, and the bank and cash accounts
  equal the money accounts.

### H. GST (GST)

Applies when the profile is GST-registered. Rules: **Review** sources G1 to G9.

- **GST-1 Treatments.** Each purchase and sale line has one: standard 5%; zero-rated;
  exempt; outside the scope; import of goods; services from outside Jersey (reverse
  charge); supply to an international services entity; purchase from a supplier not
  registered for GST. The treatment decides the boxes; the amount of GST is read from the
  document or computed.
- **GST-2 Input GST evidence.** GST on a purchase is claimed only where the document is a
  tax invoice showing the supplier's GST number, or a simplified retail receipt within
  the simplified-invoice limit. Otherwise the gross amount is the cost and the owner is
  told why.
- **GST-3 Schemes.** Invoice basis (default); cash accounting; retail scheme (output GST
  is 5/105 of takings); annual accounting (one return due 31 January, one interim
  payment by 31 July). Each is switched on from an effective date and checked against its
  eligibility rule.
- **GST-4 The return.** For each period the app computes the eight boxes exactly as the
  form defines them: 1 net taxable sales including zero-rated and excluding exempt;
  2 zero-rated sales and supplies to international services entities; 3 box 1 less box 2;
  4 net purchases and expenses from Jersey suppliers whether or not GST was charged,
  excluding wages, contributions and fines; 5 imports and services bought from outside
  Jersey; 6 GST on sales; 7 GST reclaimable on boxes 4 and 5, import GST paid, and bad
  debt relief; 8 payable or refundable. Each box opens its lines.
- **GST-5 Checks before approval.** No uncoded line in the period; bank reconciled to the
  period end; box 6 not above 5% of box 3 and box 7 not above 5% of boxes 4 and 5 (the
  form warns on both); unusual movement against the previous period explained.
- **GST-6 Filing pack.** A one-page sheet laid out like the online form with the header
  values (registration number, TIN, period) and the eight figures to type, the declaration
  fields, the link to the form, and the amount and date to pay. After filing, the owner
  records the date and any reference and attaches the confirmation; payment is recorded
  when the bank line appears.
- **GST-7 Imports.** The owner states whether the business is Customs-approved. If it is,
  import value goes to box 5 and no import GST is claimed. If not, GST paid to Customs is
  recorded from the Customs document and claimed in box 7.
- **GST-8 Errors in a filed period.** A correction whose GST effect is £250 or less (£83
  for a monthly return) is carried to the current return. Above that the app does not
  adjust any return: it prepares the figures for a voluntary disclosure letter and marks
  the item as awaiting Revenue Jersey.
- **GST-9 Unpaid supplier invoices.** Input GST claimed on an invoice still unpaid after
  six months is reversed in the period it reaches six months, and claimed again when
  paid.
- **GST-10 Partial exemption.** The app computes the simple test (exempt supplies not
  over 5% of total sales). A business that fails it is not supported for GST and receives
  the handoff pack.
- **GST-11 Registration and deregistration.** GST applies from the effective date of
  registration. Before that date no GST is posted and purchases are gross.

### I. Year end (YE)

A guided close. Each step is a question in plain words with the reason it is asked.

- **YE-1 Unpaid at the year end.** Supplier invoices dated in the year and unpaid
  (creditors) and sales invoices unpaid (debtors) come from the records. The owner
  confirms the lists and adds anything received after the year end that belongs to it.
- **YE-2 Accruals and prepayments.** The app proposes them from recurring costs that
  straddle the year end (rent, insurance, subscriptions) and the owner confirms.
- **YE-3 Stock.** Opening stock from last year; the owner enters the year-end count at
  cost. Cost of goods sold follows. Goods taken for own use are entered at market value.
- **YE-4 Fixed assets.** Purchases above a business-set limit, or coded to an asset
  category, enter an asset register: description, date, cost, evidence. Disposals record
  date and proceeds. Book depreciation follows a method and rate per asset class set once
  by the owner from offered defaults.
- **YE-5 Capital allowances.** Separate from book depreciation: a general pool at 25% on
  the reducing balance; separate pools where the guidance requires them (assets used
  partly privately, expensive cars); the £22,000 cost cap on non-commercial vehicles;
  proceeds deducted from the pool with a balancing charge on any excess; pro-rating for a
  short or long period and for the first and last year; a claim limited to the year's
  profit with the rest carried forward. Glasshouses are out of scope.
- **YE-6 Private use.** For a sole trader: the business share of home costs, vehicle
  running costs with a mileage-based private percentage, and phone. The owner states the
  percentages once a year and they are applied to the categories concerned.
- **YE-7 Tax bridge.** Accounting profit to taxable profit: add back depreciation and
  categories marked not allowable (private costs, fines, drawings, own wages, general
  bad-debt provisions, charity payments); deduct capital allowances and losses brought
  forward. Entertaining is asked about, because it is allowable only when its sole
  purpose is to retain or acquire business. Each line names the guidance it follows.
- **YE-8 Close checklist.** Bank reconciled and covered; tray empty; suspense nil; unpaid
  lists confirmed; stock entered; assets reviewed; loans split; payroll tied to the
  returns; GST periods of the year filed. Each item is done, not applicable, or open with
  an owner's note.
- **YE-9 Approval and lock.** The owner approves the year. The app freezes a snapshot:
  the statements, the trial balance, the rule versions used and a list of evidence. The
  year locks and next year's opening position is created from it.
- **YE-10 Reopening.** A locked year is corrected by a prior-year adjustment in the
  current year, or reopened by the owner with a reason; a reopened year invalidates its
  snapshot and every filing pack built on it, visibly.

### J. Reports (REP)

- **REP-1** Profit and loss account for any period, with last year alongside, monthly
  columns on request.
- **REP-2** Balance sheet at any date, with last year alongside and a check that it
  balances.
- **REP-3** Money in and out by month per account.
- **REP-4** Who owes the business and whom it owes, by age.
- **REP-5** GST account: charged, reclaimed, paid, owed.
- **REP-6** Every figure opens the entries, each entry opens its document.
- **REP-7** Dashboard for the owner: money in the bank; profit so far this year; an
  estimate of tax and contributions to set aside, labelled as an estimate with its
  assumptions; what needs attention; what is due next.
- **REP-8** Download as PDF and CSV. English and Spanish labels as in the rest of the
  app; documents intended for a Jersey authority are in English.

### K. Filing packs (FIL)

A filing pack is a frozen PDF and CSV for one obligation and period: the figures in the
order and wording of the official form, the workings, the evidence list, the link to the
official service, what to pay and when, and a place to record that it was filed. Source:
**Review** (how each filing is submitted).

- **FIL-1 GST return.** See GST-6.
- **FIL-2 Sole trader: self-employment section.** The 30 fields of the section in form
  order: trading details and accounts date; turnover; opening stock, purchases, closing
  stock, cost of goods sold; the fourteen expense lines; the owner's own Class 2
  contributions (the deductible share is computed: 52% of contributions up to the
  standard limit and all of the 2.5% band); total expenses and net profit; own-use goods;
  adjusted profit; capital allowances; losses brought forward; taxable profit. Decision
  D10 covers the accounting basis.
- **FIL-3 Sole trader: what to pay.** Payments on account (30 November in the year, 31 May
  after it) and the balance (30 November after it) as dates with the owner's own figures
  entered from their assessment; Class 2 bills monthly by the 15th. The app estimates and
  reminds; Revenue Jersey's assessment is the authority.
- **FIL-4 Company accounts.** A PDF set: cover, directors' approval statement with the
  date and the signing director, profit and loss account, balance sheet, notes
  (accounting policies, fixed assets, creditors, share capital, director's loan,
  related-party amounts), each with last year's figures. The accounts name the accounting
  principles they follow (question Q-A1). The owner approves in the app, downloads, signs
  and uploads the signed copy, which is what is attached to the return. A reminder runs to
  the ten-month limit.
- **FIL-5 Corporate return worksheet.** The figures the online form asks for, in form
  order and whole pounds: SIC code, gross turnover, accounting profit or loss, the tax
  bridge, the economic-substance answer ("none of the above" for profile C1), and the
  attachments to add (signed accounts, optional computation). Until the screens have been
  seen with a real login (Q-R3) the worksheet lists figures by name, not by box number.
- **FIL-6 Distributions.** Dividends and other distributions to shareholders, and loans
  to them, are recorded with date and amount. The app does not compute the shareholder's
  tax or the voucher categories; it produces the record and tells the owner a voucher is
  required. Phase 5 or handoff (decision D11).
- **FIL-7 Combined Employer Return.** See PAY-5.
- **FIL-8 Benefits in kind.** A yearly checklist per employee of benefits provided and
  their value, due 15 January; figures to type. File output only after the specification
  is obtained (Q-R2).
- **FIL-9 Manpower return (no employees).** Reminder for 31 January and 31 July with the
  position at 31 December and 30 June: business reference, each owner's name, Social
  Security number, residential status and whether they work over 25 hours a week.
- **FIL-10 Annual confirmation.** A January checklist of what myRegistry will ask the
  nominated person to confirm (registered office, directors and secretary, beneficial
  owners and controllers, members, share capital), kept current in the app during the
  year so a change is noticed within the 21 days the JFSC allows; the fee and the end of
  February deadline.
- **FIL-11 Business-name renewal and licence.** Reminders only.
- **FIL-12 Partnership.** Phase 5: profit shares per partner and the notification
  worksheet.
- **FIL-13 Filing record.** For every pack: version, who approved it and when, date
  filed, reference, confirmation document, amount and date paid. A pack changed after
  filing becomes a new version linked to the old one, with the difference shown.
- **FIL-14 Accountant handoff pack.** At any time: trial balance, ledger, statements,
  asset register, unpaid lists, GST workings and every document, as one archive; and the
  filled accountant's workbook where a template is loaded (the existing export).
- **FIL-15 File submission.** Where an authority accepts a file and its specification has
  been obtained and tested (the employer return first), the pack includes the file for
  the owner to upload. The app does not upload it.

### L. Payroll (PAY)

Phase 4. Rules: **Review** sources E1 to E7. Decision D4.

- **PAY-1 Employees.** Name, TIN, Social Security number, start and leave dates, contract
  type (full time, part time, zero hours), weekly hours, housing-and-work status and
  whether a licensed permission is used, registration card type, employment type
  (employed, subcontractor, exempt subcontractor), current effective rate with its notice
  date. Without a rate notice the default rate applies.
- **PAY-2 Pay run.** Monthly, or weekly with a running monthly total. For each employee:
  gross pay; ITIS at the effective rate; primary contribution up to the standard earnings
  limit; employer's secondary contribution up to the standard limit and the further rate
  between the standard and upper limits; the minimum earnings threshold; the rounding
  rules; net pay. Rates and limits come from the rule register by month.
- **PAY-3 Payslips.** A PDF per employee showing gross pay, each deduction and its
  purpose, net pay and how it is paid, and the ITIS rate applied; a year-end summary by
  the end of January.
- **PAY-4 Posting and matching.** The run posts wages, deductions and the employer's
  cost. Net pay and the two monthly payments (tax, contributions) are matched to
  statement lines.
- **PAY-5 Employer return.** Each month, by the 15th: first as a sheet per employee with
  the fields of the online form to type; then, once specification v1.07b has been obtained
  and a real file has been accepted (Q-R2), as an XML file the owner uploads. Nil and
  replacement returns are supported once the specification shows how.
- **PAY-6 Owner-directors.** A director holding 50% or more is treated as Class 2 for
  contributions; a salary or fee still carries ITIS and goes on the return. The app asks
  the shareholding and applies the treatment from the rule register.
- **PAY-7 Import instead of calculating.** A business that already runs payroll elsewhere
  uploads its monthly summary (CSV) and the app posts and matches it without calculating.
- **PAY-8 Checks.** Minimum wage per hour for hourly staff; a rate notice older than the
  current year; an employee with no TIN or Social Security number blocks the return.
- **PAY-9 The app never moves money.** It does not pay wages or remit tax. This keeps the
  product outside "administering money on behalf of other persons".

### M. The owner's experience (EXP)

Source: **Brief** ("like their personal business accountant").

- **EXP-1 One inbox.** Everything that needs the owner is in one list, most urgent first:
  documents to confirm, statement lines to code, questions, checks that failed, deadlines.
  Each item says what is asked, why, and what happens if it is skipped.
- **EXP-2 Questions in plain words.** "What was this £240.00 to the garage for?" with the
  likely answers as buttons. Never "select a nominal code".
- **EXP-3 Explanations.** Every computed figure has a "how was this worked out?" view with
  the rule in one sentence and a link to the official page it comes from.
- **EXP-4 Monthly routine.** A short monthly check: statements in, tray empty, anything
  unusual. Doing it monthly makes the year end a confirmation.
- **EXP-5 Mobile first.** Capture, confirm and answer on a phone; reports and filing packs
  readable on a phone and printable from a computer.
- **EXP-6 Where the app stops.** When a question is one the app must not answer (how to
  structure pay and dividends, whether an unusual item is taxable), it says so, shows the
  official guidance, and offers the handoff pack.
- **EXP-7 Assistant.** A conversational helper, if built, answers only from the business's
  own records and the rule register, cites both, and refuses individual tax advice
  (decision D7).

### N. Control, audit and retention (CTL)

- **CTL-1 Roles.** Owner (approves, files, unlocks), bookkeeper (records, cannot approve
  a filing or unlock), viewer, and accountant (read-only plus raw journals in an open
  period, invited by the owner). Payroll identifiers are visible only to the owner and a
  payroll permission.
- **CTL-2 Audit trail.** Who did what and when for every posting, approval, lock, unlock,
  rule change, profile change and export, as today's audit events, extended.
- **CTL-3 Snapshots.** Every approved pack and year is stored as generated, with the rule
  versions and a hash, and stays downloadable.
- **CTL-4 Retention.** Records and documents are kept ten years from creation for every
  business type (decision D12). Nothing is deleted automatically before then; a business
  that leaves receives its full archive.
- **CTL-5 Rule register.** A table of rules by jurisdiction, obligation, name, value,
  valid-from date and source link, seeded from [Rule register seed](#rule-register-seed).
  A change is a new row, never an edit. Reports and packs record the rows they used. A
  yearly task reviews the register against the official pages each January and after the
  Budget.

### O. Security, privacy and compliance (SEC)

- **SEC-1** Tenant isolation, private storage and permission checks as today, extended to
  every new table and route.
- **SEC-2** Government credentials are never requested or stored.
- **SEC-3** Tax identifiers and payroll data are encrypted at rest, masked on screen and
  never written to logs.
- **SEC-4 Data location.** Customer documents and data are processed in Jersey, the EEA
  or the UK. A provider in the United States is used only if it is in the EU–US Data
  Privacy Framework or bound by EU standard clauses with the Jersey addendum, and only
  after the operator authorises it (decision D8).
- **SEC-5 Registration.** The operator of LedgerHarbour registers with the Jersey Office
  of the Information Commissioner as a processor before a real customer's data is held,
  and offers customers a processing agreement.
- **SEC-6 Terms.** The terms of use state that the owner is responsible for their
  filings, that the app is software and not an accountancy or tax advice service, and
  which businesses are not supported.
- **SEC-7 Support boundary.** Support staff may explain how the app works. They do not
  change a customer's figures, choose a tax treatment for them or file for them
  (decision D6).

### P. Quality (NFR)

- **NFR-1** Importing the same file twice, approving twice or retrying a failed request
  never duplicates an entry.
- **NFR-2** The same behaviour in the in-memory test mode and in PostgreSQL, as LH-036
  requires today.
- **NFR-3** Every calculation that feeds a filing has tests built from the worked examples
  in the official guidance and from synthetic books, never from a client's data.
- **NFR-4** A year of a small business (5,000 statement lines, 1,500 documents) produces
  any report in under two seconds on the production server.
- **NFR-5** Each rule that ships carries its source link and the date it was read.

## Data model

Additive. Names are indicative; the plan fixes them.

| New | Purpose |
| --- | --- |
| `business_profiles`, `profile_facts` | Legal form, registrations and dated answers (PRO) |
| `obligations`, `obligation_periods` | The register and each period's status, filed and paid dates (PRO-3, FIL-13) |
| `rules` | The rule register (CTL-5) |
| `contacts` | Suppliers and customers (CON) |
| `invoice_lines` and GST columns on invoices and codings | Line detail and treatment (AUT-1, GST-1) |
| `sales_invoices`, `sales_invoice_lines`, `takings`, `settlements` | The sales side (SAL) |
| `allocations` | Links between statement lines and invoices, takings, payroll and tax payments (AUT-6) |
| `statement_periods` | Coverage and balances per import (EVI-2, BNK-1) |
| `coding_rules` | Saved rules and their history (AUT-3) |
| `accounts`, `heading_account_map` | The standard chart and the template mapping (LED-4, LED-6) |
| `journal_entries`, `journal_lines` | The ledger, with posting key and source (LED-1, LED-2) |
| `period_locks` | Months, GST periods and years (LED-8) |
| `assets`, `asset_events`, `allowance_pools` | Register, depreciation and capital allowances (YE-4, YE-5) |
| `loans` | Lender, balance and splits (BNK-5) |
| `year_end_answers` | The close questions and their answers (YE) |
| `filing_packs` | Frozen outputs with version and hash (FIL, CTL-3) |
| `employees`, `pay_runs`, `pay_lines` | Payroll (PAY) |

Existing tables stay. `movements` remains the record of money through an account;
`journal_entries` is derived from it and from the other events. `account_headings`
remains for businesses with a template.

## Delivery order

Source: **Review** (which filing is cheapest to reach), **App**, decision D3. Each phase
ends with something an owner can file.

| Phase | Ships | Done when |
| --- | --- | --- |
| **0. Foundations** | Business profile and obligation calendar (PRO); rule register (CTL-5); standard chart and template mapping (LED-4 to LED-6); ledger and back-fill (LED-1 to LED-3, LED-7); trial balance (LED-10); contacts (CON-1). Nothing changes for the owner except the calendar. | Every existing movement and invoice posts a balanced entry; re-running the back-fill changes nothing; ledger bank balances equal money-account balances on synthetic books and on a copy of production data. |
| **1. Sole trader, no GST (S1)** | Supplier memory, rules, suggestions and matching (AUT-2 to AUT-6); reconciliation and coverage (BNK); sales invoices and takings (SAL-1 to SAL-3); owner's money and loans; year-end close (YE); profit and loss, balance sheet and drill-down (REP); self-employment pack and payment calendar (FIL-2, FIL-3); manpower reminder (FIL-9); inbox (EXP); handoff pack (FIL-14). | One real closed year, entered from its documents by its owner, gives the same 30 figures as an independently prepared set, or every difference is explained. An accountant has reviewed the chart and tax mappings (Q-A1). |
| **2. GST (S2)** | Line reading and supplier GST number (AUT-1); treatments, schemes, return, checks, corrections (GST); settlements, tips and deposits (SAL-4, SAL-5); bad debts (SAL-6). | One real GST period reproduces an independently prepared return box for box. Synthetic cases pass for each treatment, each scheme switched on, credit notes, imports both ways, a £250 correction and a larger one. |
| **3. Company (C1, C2)** | Share capital, reserves, director's loan; accounts pack with approval and signed copy (FIL-4); corporate worksheet (FIL-5); annual confirmation checklist (FIL-10); distributions record (FIL-6); accountant role (CTL-1). | One real company year: accounts tie to the trial balance and every note; the owner completes the online return from the worksheet without needing a figure the worksheet lacks. |
| **4. Employer (E)** | Employees, pay runs, payslips, posting (PAY-1 to PAY-4); employer return sheet then XML (PAY-5); benefits in kind checklist (FIL-8); import route (PAY-7). | Three consecutive months for a real employer agree with the returns it actually filed. The XML is released only after Revenue Jersey has accepted a real file. |
| **5. Wider** | Statement PDF reading (EVI-3); forwarding address (EVI-8); partnerships (FIL-12); XML for company and personal returns if Revenue Jersey confirms the route (FIL-15); assistant (EXP-7); more settlement formats. | Per feature, as above. |

Requirements the table does not name, by phase:

- **Already in production, kept as they are:** EVI-1, EVI-2, AUT-7.
- **Phase 0:** LED-8, CTL-2, CTL-3, CTL-4, SEC-1, SEC-2, SEC-3, SEC-4.
- **Phase 1:** EVI-4, EVI-5, EVI-6, EVI-7, LED-9, CON-2, FIL-11, FIL-13.
- **Phase 2:** FIL-1 (the same thing as GST-6).
- **Phase 4:** FIL-7 (the same thing as PAY-5), PAY-6, PAY-8, PAY-9.
- **Every phase:** NFR-1 to NFR-5.

Before any phase is offered to a paying customer: SEC-5, SEC-6, SEC-7 and the answer to
Q-J1.

## Out of scope

Paying anyone or moving money; submitting anything to a government system; holding
government logins; live bank feeds (none exists for Jersey business accounts); tax
planning and advice; the owner's personal return beyond the self-employment section;
audit; consolidated accounts; multi-currency accounts; stock costing beyond a year-end
count; time tracking, quoting and inventory management; jurisdictions other than Jersey;
repairing or interpreting an accountant's template beyond what LH-012 does.

## Decisions

| # | Question | Decision | Source | State |
| --- | --- | --- | --- | --- |
| D1 | Does the app become a ledger? | Yes: a double-entry ledger derived from events, invisible to the owner. Statements, GST and filings read only from it. | **Brief**; a balance sheet, creditors and a GST account cannot come from a single-entry cash book | Decided by the brief |
| D2 | What happens to the accountant's workbook export? | It stays as the accountant handoff (FIL-14). It is no longer the goal. | **Brief**, **App**, **Simplest** | Default; confirm |
| D3 | Which business first? | The sole trader with no GST and no employees, then GST, then companies, then employers. It is the profile with the fewest filings, the most likely to have no accountant, and its target is 30 known figures. The report's order (general ledger and reconciliation for all, then GST, then year end) delays the first filing. | **Review**, **Simplest** | Default; depends on who the first real customer is |
| D4 | Calculate payroll or only import it? | Both. Calculation is small in Jersey; import serves businesses with payroll already. The XML waits for the specification and an accepted file. | **Review**; the report preferred import only | Default; confirm |
| D5 | Does the app submit filings? | No. It prepares packs and, where accepted, files for the owner to upload. | **Review**: only the employer return takes a file; agent filing needs approved status; credentials must not be held | Default; confirm |
| D6 | Will LedgerHarbour staff review or correct customers' books? | No. Self-service only, until JFSC registration and approved tax agent status are obtained, if ever. | **Review** (Schedule 2, approved agents) | Default; this is a business decision for the operator |
| D7 | May the app give tax advice? | No. It explains its own figures and cites guidance. | **Review** (tax advice is a regulated activity) | Default; confirm with Q-J1 |
| D8 | May documents go to an external reading or language-model service? | Not without the operator's authorisation per provider. Reading stays on the server by default. | **AVANZAR.md** (not authorised today), **Review** (transfer rules) | Open; operator |
| D9 | Bank data route | Statement files uploaded by the owner. No feed. PDF statement reading later and only with page-by-page balance checks. | **Review** (no open banking in Jersey), **App** | Decided by the facts |
| D10 | Accounting basis for a sole trader | Accruals: unpaid invoices, stock and prepayments are counted at the year end, because the return has stock fields and guidance counts expenses when incurred. | **Review** | Default; confirm with Q-A2 |
| D11 | Tax on distributions from a 0% company | Record only; no computation; handoff. | **Review** (voucher categories and shareholder tax are specialist) | Default |
| D12 | How long to keep records | Ten years for every business type. | **Review** (sources conflict between six and seven years for income tax; ten is the company rule) | Default |
| D13 | Languages | Screens in English and Spanish as today; documents for Jersey authorities in English. | **App** | Default |
| D14 | Where the rules live | In a dated rule register with sources, reviewed each January and after each Budget. | **Report**, **Review** (2027 limits published; Budget pending) | Decided |
| D15 | Is the report's client workbook used as a test fixture? | No. Tests use synthetic books only. The report and its notes stay out of the repository. | **AVANZAR.md** (public repository) | Decided |

## Open questions

**For the operator**

- Q-O1. Who is the first real customer: sole trader or company, GST-registered or not,
  with or without staff? This reorders phases 1 to 4 (D3).
- Q-O2. Is the product strictly self-service (D6), or does the business intend to offer
  reviewed books later? The second needs JFSC registration and approved-agent status.
- Q-O3. May a language-model or cloud reading service be used for line items and
  suggestions, and with which provider and location (D8)?
- Q-O4. Confirm that the roadmap goal in `AVANZAR.md` changes to the goal of this spec,
  and that the workbook export becomes a handoff (D2).

**For Revenue Jersey**

- Q-R1. The current XML schemas for company and personal returns, and whether a file
  prepared by third-party software is accepted from a taxpayer who is not an agent.
- Q-R2. The employer return specification v1.07b and the benefits-in-kind specification;
  whether any test submission exists; how nil and replacement returns are sent.
- Q-R3. Sight of the corporate return and personal return screens, through a real
  taxpayer's login with their consent, to fix field order and wording.
- Q-R4. Whether a small sole trader may report on a cash basis; the home-office flat
  rate; the statutory retention period for business records.

**For the JFSC**

- Q-J1. Whether self-service software, where the customer enters and approves their own
  figures and no staff member reviews, corrects or files, is outside Schedule 2. The
  consultation on the guidelines closes 26 January 2027.

**For a Jersey accountant (one paid review, before phase 1 is offered)**

- Q-A1. The accounting principles a small company's accounts should name, the format of
  the accounts pack, the standard chart, and the mapping of categories to the
  self-employment fields and to tax treatment.
- Q-A2. D10, and the default depreciation rates offered.
- Q-A3. Review of the first real year reproduced by the app (phase 1 and phase 3
  acceptance).

## Rule register seed

Values read on 2026-12-06; sources in the **Review**. Each becomes a dated row
(CTL-5). Items marked † conflict between official pages or are pending.

| Area | Rule | Value | From |
| --- | --- | --- | --- |
| GST | Standard rate | 5% | current |
| GST | Registration threshold, 12 months back or forward | £300,000 † (the Law says "exceeded"; guidance says "or more") | current |
| GST | Return and payment due | Last day of the month after the period; 30 days if the period does not end at a month end | 2022 |
| GST | Cash accounting limit | £1,250,000 turnover; exit † £1,250,000 or £1,500,000 | current |
| GST | Annual accounting | Turnover to £500,000, exit above £600,000; return 31 January; interim payment 31 July | current |
| GST | Retail scheme fraction | 5/105 | current |
| GST | Simplified invoice limit | £250 | current |
| GST | Error correctable on next return | £250 quarterly, £83 monthly | current |
| GST | Bad debt relief; reversal of unpaid input GST | Six months | current |
| GST | Late return; late payment | £100, then £100 a month from month 3 for up to 9 months; 10% | current |
| Income tax | Personal return | 31 May paper; 31 July online | current |
| Income tax | Self-employed payments | 30 November in the year; 31 May; balance 30 November after | current |
| Income tax | Corporate return | 30 November after the year of assessment; £300 late, then £100 a month | current |
| Income tax | Company rates | 0% standard; 10% financial services; 20% utilities, Jersey rent and property development; large corporate retailer from £2 million retail turnover | current |
| Income tax | Capital allowances | 25% reducing balance; cars capped at £22,000 cost; separate pools for part-private assets | current |
| Income tax | Shareholder reporting threshold | Above 2% † (5% proposed in the 2027 Budget) | current |
| Contributions | Class 1 primary; secondary | 6% to the standard limit; 6.5% to the standard limit plus 2.5% to the upper limit | current |
| Contributions | Monthly limits 2026 | Standard £6,062; upper £27,632; minimum earnings £618 | 2026-01 |
| Contributions | Monthly limits 2027 | Standard £6,312; upper £28,766; minimum earnings £647 | 2027-01 |
| Contributions | Class 2 | 12.5% to the standard limit; 2.5% to the upper limit; income of two years before; due the 15th | current |
| Contributions | Long-term care | Up to 1.5%, collected with income tax † (1.5% proposed for 2027) | current |
| Employer | Return and payment due | 15 days after the month end; £100 late | current |
| Employer | Default ITIS rate | 22% | current |
| Employer | Benefits in kind return | 15 January | current |
| Employer | Minimum wage | £13.59 from 1 April 2026; £13.97 from 1 April 2027 | as stated |
| Manpower | No employees | 31 January and 31 July | current |
| Company | Accounts prepared | Within 10 months of the period end; period at most 18 months | current |
| Company | Annual confirmation | 1 January to end of February; £220 in 2026, £222 in 2027 | as stated |
| Records | Kept | Company 10 years; GST 6 years; app keeps 10 for all | current |

The 2027 Budget was listed for debate on 8 December 2026. Re-read every row marked †
and the Budget's final text before phase 1 ships.
