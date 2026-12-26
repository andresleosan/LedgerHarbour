import { createHash } from "node:crypto";

import { formatPence } from "../../accounting/money";
import { CONTROL } from "../../ledger/standard-chart";
import type { PdfBlock } from "../../pdf/render";
import { addMonthsClamped } from "../../profile/dates";
import { balanceSheet, profitAndLoss, type BalanceSheet, type ProfitAndLoss } from "../../reports";
import { ruleAt } from "../../rules";
import { assetRegister } from "../../yearend/assets";
import { canonicalJson, yearSnapshot } from "../../yearend/close";
import type { BuildContext, PackBuilder } from "../builder";
import { dateText, figureRows, moneyText } from "../layout";
import { readFilingInput, yearEndingIn } from "../inputs";
import { type PackBlocker, FILING_ERROR_CODES, FilingError, type BuiltPack, type PackFigure } from "../types";

/** The key under which the owner's inputs for the accounts of a year are stored (`saveFilingInput`). */
export const COMPANY_ACCOUNTS_INPUT_KEY = "company_accounts";

/**
 * What the books do not hold and the accounts need. Every field is required before the pack can be approved.
 * `accountingPrinciples` is the owner's own statement of the principles the accounts follow (question Q-A1): the app
 * never names a framework for them.
 */
export interface CompanyAccountsInput {
  /** The director who signs the approval statement. */
  signingDirector?: string;
  /** ISO date on which the directors approve the accounts. */
  approvalDate?: string;
  accountingPrinciples?: string;
}

const MAX_NAME = 200;
const MAX_PRINCIPLES = 2000;
const YEAR_KEY = /^\d{4}$/;
const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

const isCalendarDate = (value: unknown): value is string => {
  const match = typeof value === "string" ? ISO_DATE.exec(value) : null;
  return match !== null && new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]))).toISOString().slice(0, 10) === value;
};

const cleanText = (value: unknown, max: number): string | null => (typeof value === "string" && value.trim() !== "" && value.trim().length <= max ? value.trim() : null);

/** A line of a statement or note: `current` null makes it a sub-heading. `prior` null prints a dash. */
interface Row {
  label: string;
  current: number | null;
  prior: number | null;
}

const LINE_LABELS: Record<string, string> = {
  "assets.fixed": "Fixed assets",
  "assets.bank": "Cash at bank",
  "assets.current": "Money owed to the company, stock and other current assets",
  "liabilities.current": "Money owed, due within one year",
  "liabilities.long_term": "Money owed, due after more than one year",
  "equity.capital": "Share capital",
  "equity.reserves": "Reserves",
  "equity.drawings": "Drawings",
  "equity.retained": "Profit brought forward",
  "equity.profit_year": "Profit for the year",
};

const lineLabel = (key: string): string => LINE_LABELS[key] ?? key.split(".").pop()!.replace(/_/g, " ").replace(/^./, (first) => first.toUpperCase());

function writeRows(csv: string[][], statement: string, rows: Row[]): void {
  for (const row of rows) csv.push([statement, row.label, row.current === null ? "" : formatPence(row.current), row.prior === null ? "" : formatPence(row.prior)]);
}

/** FIL-4: the accounts of a company year as a set of pages to download, sign and attach to the return. */
export const companyAccountsBuilder: PackBuilder = {
  async build(context: BuildContext): Promise<BuiltPack> {
    const { businessId, periodKey, deps } = context;
    if (!YEAR_KEY.test(periodKey)) throw new FilingError(FILING_ERROR_CODES.INVALID_REQUEST, { periodKey });
    const year = await yearEndingIn(deps, businessId, periodKey);
    if (!year) throw new FilingError(FILING_ERROR_CODES.INVALID_REQUEST, { reason: "no_financial_year", periodKey });
    const profile = await deps.gst.profiles.profileAt(businessId, year.endDate);
    if (profile.legalForm !== "company") throw new FilingError(FILING_ERROR_CODES.INVALID_REQUEST, { reason: "not_a_company" });

    const range = { from: year.startDate, to: year.endDate };
    const pnl: ProfitAndLoss = await profitAndLoss(businessId, range, { comparative: true, monthly: false }, deps.reports);
    const sheet: BalanceSheet = await balanceSheet(businessId, year.endDate, { comparative: true }, deps.reports);
    const priorEnd = sheet.comparativeAt!;
    const priorSheet: BalanceSheet = await balanceSheet(businessId, priorEnd, { comparative: true }, deps.reports);
    const priorRange = pnl.comparativeRange!;
    const hadPriorYear = (await deps.money.listYears(businessId)).some((candidate) => candidate.endDate < year.startDate);
    const prior = (pence: number): number | null => (hadPriorYear || pence !== 0 ? pence : null);
    const cell = (pence: number | null) => (pence === null ? "-" : moneyText(pence));

    const business = await deps.tenancy.findBusiness(businessId);
    const companyName = business?.name ?? "The company";

    const stored = await readFilingInput<CompanyAccountsInput>(deps, businessId, year.id, COMPANY_ACCOUNTS_INPUT_KEY);
    const signingDirector = cleanText(stored?.signingDirector, MAX_NAME);
    const approvalDate = isCalendarDate(stored?.approvalDate) ? stored!.approvalDate! : null;
    const principles = cleanText(stored?.accountingPrinciples, MAX_PRINCIPLES);

    const blockers: PackBlocker[] = [];
    if (!signingDirector) blockers.push({ en: "The signing director is not recorded yet; add the director who signs the accounts.", es: "Falta el administrador que firma las cuentas." });
    if (!approvalDate) blockers.push({ en: "The date the directors approve the accounts is not recorded yet.", es: "Falta la fecha en que los administradores aprueban las cuentas." });
    if (!principles) blockers.push({ en: "The accounting principles the accounts follow are not recorded yet; the directors state them, the app does not choose them.", es: "Faltan los principios contables que siguen las cuentas: los dicen los administradores, la app no los elige." });
    if (!sheet.check.balances) blockers.push({ en: "The balance sheet does not balance; put the books right before relying on these accounts.", es: "El balance no cuadra: corrige los libros antes de fiarte de estas cuentas." });
    const warnings: string[] = [];
    const snapshot = await yearSnapshot(deps.yearEnd, businessId, year.id);
    if (!snapshot?.valid) warnings.push("The financial year is not approved yet, so the figures can still change.");

    const months = Number((await ruleAt("company.accounts_months_after_period_end", year.endDate)).value);
    const limit = addMonthsClamped(year.endDate, months);
    const rules = [await ruleAt("company.accounts_months_after_period_end", year.endDate)];

    const thisHead = `Year ended ${dateText(year.endDate)}`;
    const priorHead = `Year ended ${dateText(priorEnd)}`;
    const csv: string[][] = [["Statement", "Line", thisHead, priorHead]];
    const table = (statement: string, rows: Row[]): PdfBlock => {
      writeRows(csv, statement, rows);
      return { type: "table", columns: ["", thisHead, priorHead], rows: rows.map((row) => [row.label, row.current === null ? "" : cell(row.current), row.current === null ? "" : cell(row.prior)]), alignRight: [1, 2] };
    };

    // Profit and loss account.
    const SECTION_NAMES = { income: "Income", cost_of_sales: "Cost of sales", expenses: "Expenses" } as const;
    const pnlRows: Row[] = [];
    for (const section of pnl.sections) {
      const accounts = section.lines.flatMap((line) => line.accounts).filter((account) => account.current.pence !== 0 || (account.comparative?.pence ?? 0) !== 0);
      if (accounts.length === 0 && section.key !== "income") continue;
      pnlRows.push({ label: SECTION_NAMES[section.key], current: null, prior: null });
      for (const account of accounts) pnlRows.push({ label: `  ${account.name}`, current: account.current.pence, prior: prior(account.comparative?.pence ?? 0) });
      pnlRows.push({ label: `Total ${SECTION_NAMES[section.key].toLowerCase()}`, current: section.current.pence, prior: prior(section.comparative?.pence ?? 0) });
      if (section.key === "cost_of_sales") pnlRows.push({ label: "Gross profit", current: pnl.grossProfit.current.pence, prior: prior(pnl.grossProfit.comparative?.pence ?? 0) });
    }
    pnlRows.push({ label: "Profit for the year", current: pnl.netProfit.current.pence, prior: prior(pnl.netProfit.comparative?.pence ?? 0) });

    // Balance sheet: every number comes from this one `balanceSheet()` result.
    const SECTION_TOTALS = { assets: "Total assets", liabilities: "Total money owed", equity: "Total equity" } as const;
    const sheetRows: Row[] = [];
    for (const section of sheet.sections) {
      sheetRows.push({ label: section.key === "assets" ? "Assets" : section.key === "liabilities" ? "Money owed" : "Equity", current: null, prior: null });
      for (const line of section.lines) {
        if (line.current.pence === 0 && (line.comparative?.pence ?? 0) === 0 && line.accounts.length === 0) continue;
        sheetRows.push({ label: lineLabel(line.key), current: line.current.pence, prior: prior(line.comparative?.pence ?? 0) });
        if (line.accounts.length > 1) for (const account of line.accounts) sheetRows.push({ label: `  ${account.name}`, current: account.current.pence, prior: prior(account.comparative?.pence ?? 0) });
      }
      sheetRows.push({ label: SECTION_TOTALS[section.key], current: section.current.pence, prior: prior(section.comparative?.pence ?? 0) });
      if (section.key === "liabilities") sheetRows.push({ label: "Net assets (total assets less total money owed)", current: sheet.netAssets.current.pence, prior: prior(sheet.netAssets.comparative?.pence ?? 0) });
    }

    const accountOf = (key: string) => sheet.sections.flatMap((section) => section.lines).flatMap((line) => line.accounts).find((account) => account.key === key);
    const shareCapital = accountOf(CONTROL.shareCapital);
    const directorLoan = accountOf(CONTROL.directorLoan);
    const priorAccountOf = (key: string) => priorSheet.sections.flatMap((section) => section.lines).flatMap((line) => line.accounts).find((account) => account.key === key);
    const loanNow = directorLoan?.current.pence ?? 0;
    const loanLast = directorLoan?.comparative?.pence ?? 0;
    const loanBeforeLast = priorAccountOf(CONTROL.directorLoan)?.comparative?.pence ?? 0;
    const loanMovement = loanNow - loanLast;
    const loanMovementLast = loanLast - loanBeforeLast;

    // Note 2: fixed assets from the asset register.
    const registerNow = await assetRegister(deps.yearEnd, businessId, year.endDate);
    const registerLast = await assetRegister(deps.yearEnd, businessId, priorEnd);
    const assets = new Map([...registerLast, ...registerNow].map((row) => [row.asset.id, row.asset] as const));
    const bookNow = new Map(registerNow.map((row) => [row.asset.id, row.bookValuePence] as const));
    const bookLast = new Map(registerLast.map((row) => [row.asset.id, row.bookValuePence] as const));
    const assetLines = [...assets.values()].sort((a, b) => a.acquiredOn.localeCompare(b.acquiredOn) || a.id.localeCompare(b.id));
    const fixedNow = sheet.sections.flatMap((section) => section.lines).find((line) => line.key === "assets.fixed");

    // Note 3: short-term amounts, from the balance sheet.
    const shortTerm = sheet.sections.find((section) => section.key === "liabilities")?.lines.find((line) => line.key === "liabilities.current");
    const shortRows: Row[] = [
      ...(shortTerm?.accounts ?? []).filter((account) => account.current.pence !== 0 || (account.comparative?.pence ?? 0) !== 0).map((account): Row => ({ label: account.name, current: account.current.pence, prior: prior(account.comparative?.pence ?? 0) })),
      { label: "Total due within one year", current: shortTerm?.current.pence ?? 0, prior: prior(shortTerm?.comparative?.pence ?? 0) },
    ];

    // Notes 5 and 6: the director's loan and the distributions recorded.
    const distributionsNow = await deps.repository.listDistributions(businessId, range);
    const distributionsLast = await deps.repository.listDistributions(businessId, priorRange);
    const total = (rows: Array<{ amountPence: number }>) => rows.reduce((sum, row) => sum + row.amountPence, 0);
    const listing = (head: string, rows: typeof distributionsNow): PdfBlock[] => rows.length === 0 ? [] : [
      { type: "paragraph", text: head },
      { type: "table", columns: ["Date", "Shareholder", "Amount"], rows: rows.map((row) => [row.date, row.shareholderName, moneyText(row.amountPence)]), alignRight: [2] },
    ];

    const fixedRows: Row[] = [{ label: "Fixed assets on the balance sheet", current: fixedNow?.current.pence ?? 0, prior: prior(fixedNow?.comparative?.pence ?? 0) }];
    const shareRows: Row[] = [{ label: "Share capital", current: shareCapital?.current.pence ?? 0, prior: prior(shareCapital?.comparative?.pence ?? 0) }];
    const loanRows: Row[] = [
      { label: "Owed to the director at the start of the year", current: loanLast, prior: prior(loanBeforeLast) },
      { label: "Movement in the year", current: loanMovement, prior: prior(loanMovementLast) },
      { label: "Owed to the director at the end of the year", current: loanNow, prior: prior(loanLast) },
    ];
    const relatedRows: Row[] = [
      { label: "Director's loan: movement in the year", current: loanMovement, prior: prior(loanMovementLast) },
      { label: "Distributions recorded in the year", current: total(distributionsNow), prior: prior(total(distributionsLast)) },
    ];

    const note = (title: string, ...blocks: PdfBlock[]): PdfBlock[] => [{ type: "heading", text: title, level: 2 }, ...blocks];
    const blocks: PdfBlock[] = [
      // Cover.
      { type: "heading", text: companyName, level: 1 },
      { type: "paragraph", text: "Annual accounts" },
      { type: "keyValues", rows: [["Financial year", `${dateText(year.startDate)} to ${dateText(year.endDate)}`], ["Company", companyName]] },
      { type: "heading", text: "Before you file", level: 2 },
      { type: "paragraph", text: "Download these accounts, sign them, and upload the signed copy. That signed copy is what you attach to the return." },
      { type: "paragraph", text: `The accounts are due within ${months} months of the end of the period: by ${dateText(limit)}.` },
      { type: "pageBreak" },
      // Directors' approval.
      { type: "heading", text: "Directors' approval", level: 1 },
      { type: "paragraph", text: `The directors approved these accounts for the year ended ${dateText(year.endDate)} on ${approvalDate ? dateText(approvalDate) : "(date not recorded)"}.` },
      { type: "keyValues", rows: [["Approval date", approvalDate ? dateText(approvalDate) : "(not recorded)"], ["Signed on behalf of the directors by", signingDirector ?? "(not recorded)"]] },
      { type: "signature", label: signingDirector ?? "Director" },
      { type: "pageBreak" },
      // Statements.
      { type: "heading", text: "Profit and loss account", level: 1 },
      table("Profit and loss account", pnlRows),
      { type: "pageBreak" },
      { type: "heading", text: "Balance sheet", level: 1 },
      table("Balance sheet", sheetRows),
      { type: "pageBreak" },
      // Notes.
      { type: "heading", text: "Notes to the accounts", level: 1 },
      ...note("Note 1: Accounting policies", { type: "paragraph", text: principles ?? "(The accounting principles are not recorded yet.)" }),
      ...note("Note 2: Fixed assets",
        assetLines.length === 0
          ? { type: "paragraph", text: "The asset register holds no fixed assets at either date." }
          : {
            type: "table", columns: ["Asset", "Acquired", "Cost", thisHead, priorHead],
            rows: assetLines.map((asset) => [asset.description, asset.acquiredOn, moneyText(asset.costPence), cell(bookNow.has(asset.id) ? bookNow.get(asset.id)! : null), cell(bookLast.has(asset.id) ? bookLast.get(asset.id)! : null)]),
            alignRight: [2, 3, 4],
          },
        table("Note 2: Fixed assets", fixedRows)),
      ...note("Note 3: Money owed to suppliers and other short-term amounts", table("Note 3: Short-term amounts", shortRows)),
      ...note("Note 4: Share capital", table("Note 4: Share capital", shareRows)),
      ...note("Note 5: Director's loan", table("Note 5: Director's loan", loanRows), { type: "paragraph", text: "A positive amount is owed by the company to the director; a negative amount is owed by the director to the company." }),
      ...note("Note 6: Related party transactions",
        table("Note 6: Related party transactions", relatedRows),
        ...listing(`Distributions recorded in the year ended ${dateText(year.endDate)}`, distributionsNow),
        ...listing(`Distributions recorded in the year ended ${dateText(priorEnd)}`, distributionsLast),
        { type: "paragraph", text: "Distributions are as recorded in the app. The app does not work out any tax on them." }),
    ];

    const figures: PackFigure[] = [
      { key: "financial_year_from", label: "Financial year from", kind: "text", value: year.startDate },
      { key: "financial_year_to", label: "Financial year to", kind: "text", value: year.endDate },
      { key: "turnover", label: "Income for the year (turnover)", kind: "pence", value: pnl.sections.find((section) => section.key === "income")?.current.pence ?? 0 },
      { key: "profit_for_year", label: "Profit for the year", kind: "pence", value: pnl.netProfit.current.pence },
      { key: "total_assets", label: "Total assets", kind: "pence", value: sheet.sections.find((section) => section.key === "assets")!.current.pence },
      { key: "net_assets", label: "Net assets", kind: "pence", value: sheet.netAssets.current.pence },
      { key: "share_capital", label: "Share capital", kind: "pence", value: shareCapital?.current.pence ?? 0 },
      { key: "director_loan", label: "Director's loan (owed to the director)", kind: "pence", value: loanNow },
      { key: "signing_director", label: "Signing director", kind: "text", value: signingDirector },
      { key: "approval_date", label: "Date the directors approve the accounts", kind: "text", value: approvalDate },
      { key: "accounting_principles", label: "Accounting principles stated by the directors", kind: "text", value: principles },
      { key: "filing_limit", label: "Accounts due by", kind: "text", value: limit },
      // Everything printed is in the hash, so a change in a note or last year's column makes a new version.
      { key: "content_hash", label: "Content check (hash of the printed pages)", kind: "text", value: createHash("sha256").update(canonicalJson(blocks)).digest("hex") },
    ];

    const entryIds = (list: Array<{ current: { entryIds: string[] }; comparative?: { entryIds: string[] } }>) => list.flatMap((item) => [...item.current.entryIds, ...(item.comparative?.entryIds ?? [])]);
    const evidenceIds = [...new Set([...entryIds(pnl.sections), ...entryIds(sheet.sections), ...distributionsNow.map((row) => row.id), ...distributionsLast.map((row) => row.id)])];

    return {
      title: `Company accounts ${range.from} to ${range.to}`,
      figures,
      blocks,
      csvRows: [...csv, [], ...figureRows(figures)],
      ruleRows: rules,
      evidenceIds,
      officialUrl: null,
      payByDate: null,
      payPence: null,
      financialYearId: year.id,
      warnings,
      blockers,
      identifiers: "none",
    };
  },
};
