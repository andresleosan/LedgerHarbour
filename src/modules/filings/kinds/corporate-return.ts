import { createHash } from "node:crypto";

import type { PdfBlock } from "../../pdf/render";
import { monthDayIn } from "../../profile/dates";
import { COMPANY_ACTIVITIES } from "../../profile/answers";
import { answersFromState, loadProfileState } from "../../profile/reader";
import { profitAndLoss } from "../../reports";
import { ruleAt } from "../../rules";
import { canonicalJson, yearSnapshot } from "../../yearend/close";
import { taxBridge } from "../../yearend/tax-bridge";
import type { BuildContext, PackBuilder } from "../builder";
import { readFilingInput, yearEndingIn } from "../inputs";
import { dateText, figureBlock, figureRows, filedRecordBlocks, officialBlocks } from "../layout";
import { QUESTION_ES } from "../questions-es";
import { type PackBlocker, FILING_ERROR_CODES, FilingError, type BuiltPack, type PackFigure } from "../types";
import { OFFICIAL_URLS } from "./official-urls";

/** The key under which the owner's inputs for the return of a year are stored (`saveFilingInput`). */
export const CORPORATE_RETURN_INPUT_KEY = "corporate_return";

/** What the books do not hold and the online return asks for or needs attached. */
export interface CorporateReturnInput {
  /** The industry (SIC) code the form asks for. Required. */
  sicCode?: string;
  /** A document of this business: the signed copy of the accounts. */
  signedAccountsDocumentId?: string;
  /** A document of this business: the owner's own tax computation, if there is one. Optional. */
  computationDocumentId?: string;
}

/** The answer the form offers when the company has none of the listed activities. */
export const NONE_OF_THE_ABOVE = "None of the above";
const NOT_COVERED = "This business is not covered by the none-of-the-above answer.";
const MAX_SIC = 20;
const YEAR_KEY = /^\d{4}$/;
const RETURN_DUE = /^(\d{2}-\d{2}) after the year of assessment$/;

/** Whole pounds from pence, half away from zero, in integers only. */
export function wholePounds(pence: number): number {
  const absolute = Math.abs(pence);
  const pounds = Math.trunc(absolute / 100) + (absolute % 100 >= 50 ? 1 : 0);
  return pence < 0 && pounds !== 0 ? -pounds : pounds;
}

const pounds = (key: string, label: string, pence: number): PackFigure => ({ key, label, kind: "pounds", value: wholePounds(pence) });

/** FIL-5: the figures the online company return asks for, by name and in whole pounds, with what to attach. */
export const corporateReturnBuilder: PackBuilder = {
  async build(context: BuildContext): Promise<BuiltPack> {
    const { businessId, periodKey, deps } = context;
    if (!YEAR_KEY.test(periodKey)) throw new FilingError(FILING_ERROR_CODES.INVALID_REQUEST, { periodKey });
    const year = await yearEndingIn(deps, businessId, periodKey);
    if (!year) throw new FilingError(FILING_ERROR_CODES.INVALID_REQUEST, { reason: "no_financial_year", periodKey });
    const answers = answersFromState(await loadProfileState(deps.profile.repository, businessId), year.endDate);
    if (answers.legal_form !== "company") throw new FilingError(FILING_ERROR_CODES.INVALID_REQUEST, { reason: "not_a_company" });

    const range = { from: year.startDate, to: year.endDate };
    const pnl = await profitAndLoss(businessId, range, { comparative: false, monthly: false }, deps.reports);
    const income = pnl.sections.find((section) => section.key === "income")!;
    const bridge = await taxBridge(deps.yearEnd, businessId, year.id);

    const stored = await readFilingInput<CorporateReturnInput>(deps, businessId, year.id, CORPORATE_RETURN_INPUT_KEY);
    const sicCode = typeof stored?.sicCode === "string" && stored.sicCode.trim() !== "" && stored.sicCode.trim().length <= MAX_SIC ? stored.sicCode.trim() : null;
    const documentOf = async (id: unknown): Promise<string | null> => {
      if (typeof id !== "string" || !id) return null;
      const document = await deps.documents.findById(id);
      return document && document.businessId === businessId ? document.id : null;
    };
    const signedId = await documentOf(stored?.signedAccountsDocumentId);
    const computationId = await documentOf(stored?.computationDocumentId);

    const blockers: PackBlocker[] = [];
    const warnings: string[] = [];
    if (!sicCode) blockers.push({ en: "The industry (SIC) code is not recorded yet; add the code the return asks for.", es: "Falta el código de actividad (SIC) que pide la declaración." });
    for (const question of bridge.questions) if (!question.answered) blockers.push({ en: `An answer is needed before the taxable profit can be relied on: ${question.label}`, es: QUESTION_ES });
    if (stored?.signedAccountsDocumentId && !signedId) blockers.push({ en: "The signed accounts document is not among your documents; upload it again.", es: "Las cuentas firmadas no están entre tus documentos: súbelas otra vez." });
    if (!signedId) warnings.push("The signed accounts are still to add: sign the accounts pack, upload the signed copy and record it here.");

    // The activity answer decides whether "None of the above" is the one to offer.
    const activity = (COMPANY_ACTIVITIES as readonly string[]).includes(answers.company_activity ?? "") ? answers.company_activity! : null;
    let substance: string | null = null;
    if (activity === "none") substance = NONE_OF_THE_ABOVE;
    else if (activity === null) blockers.push({ en: "The business activity question is not answered yet; the economic substance answer depends on it.", es: "Falta decir a qué se dedica el negocio: de eso depende la respuesta sobre sustancia económica." });
    else {
      substance = "Not supported";
      blockers.push({ en: NOT_COVERED, es: "Este negocio no encaja en la respuesta «ninguna de las anteriores»." });
    }

    const dueRule = await ruleAt("tax.corporate_return_due", year.endDate);
    const dueMatch = RETURN_DUE.exec(dueRule.value);
    if (!dueMatch) throw new FilingError(FILING_ERROR_CODES.INVALID_REQUEST, { reason: "return_due_rule" });
    const dueDate = monthDayIn(Number(year.endDate.slice(0, 4)) + 1, dueMatch[1]);
    const rules = [dueRule, await ruleAt("tax.company_standard_rate", year.endDate)];

    const addBacks = bridge.addBacks.map((line, index) => pounds(`add_back_${index + 1}`, `Add-back: ${line.label}`, line.pence));
    const statement: PackFigure[] = [
      pounds("gross_turnover", "Gross turnover", income.current.pence),
      pounds("accounting_profit", "Accounting profit or loss", bridge.accountingProfitPence),
      ...addBacks,
      pounds("capital_allowances", "Capital allowances claimed", bridge.capitalAllowancesPence),
      pounds("losses_brought_forward", "Losses brought forward and used", bridge.lossesBroughtForwardPence),
      pounds("taxable_profit", "Taxable profit", bridge.taxableProfitPence),
    ];
    const details: PackFigure[] = [
      { key: "sic_code", label: "Industry (SIC) code", kind: "text", value: sicCode },
      { key: "economic_substance", label: "Economic substance: activity answer", kind: "text", value: substance },
    ];
    const attachments: PackFigure[] = [
      { key: "signed_accounts", label: "Signed accounts", kind: "text", value: signedId ? "Added" : "Still to add" },
      { key: "computation", label: "Tax computation (optional)", kind: "text", value: computationId ? "Added" : "Not added" },
    ];

    const blocks: PdfBlock[] = [
      { type: "heading", text: "Type these figures into the online company return", level: 1 },
      { type: "paragraph", text: "These figures come from your records, in whole pounds, listed by name. The numbering of the online form is not shown because its layout has not been checked against the live form. The app files nothing and gives no tax advice; you file the return yourself." },
      { type: "keyValues", rows: [["Financial year", `${dateText(year.startDate)} to ${dateText(year.endDate)}`], ["Return due", dateText(dueDate)]] },
      { type: "heading", text: "Company details", level: 2 },
      figureBlock(details),
      { type: "paragraph", text: substance === NONE_OF_THE_ABOVE ? `On the form the economic substance question offers "${NONE_OF_THE_ABOVE}". You confirm that answer on the form yourself.` : "The economic substance answer cannot be offered for this business." },
      { type: "heading", text: "Figures the form asks for (whole pounds)", level: 2 },
      figureBlock(statement.slice(0, 2)),
      { type: "heading", text: "Accounting profit to taxable profit", level: 2 },
      figureBlock(statement.slice(2)),
      { type: "paragraph", text: "Each figure is rounded to whole pounds on its own, so a line may differ by a pound from the sum of the others." },
      { type: "heading", text: "Attachments to add", level: 2 },
      figureBlock(attachments),
      ...officialBlocks({ officialUrl: OFFICIAL_URLS.companyReturn, payByDate: null, payPence: null }),
      ...filedRecordBlocks(),
    ];

    const figures: PackFigure[] = [
      ...details,
      ...statement,
      ...attachments,
      { key: "return_due", label: "Return due", kind: "text", value: dueDate },
      { key: "content_hash", label: "Content check (hash of the printed pages)", kind: "text", value: createHash("sha256").update(canonicalJson(blocks)).digest("hex") },
    ];
    const snapshot = await yearSnapshot(deps.yearEnd, businessId, year.id);
    if (!snapshot?.valid) warnings.push("The financial year is not approved yet, so the figures can still change.");

    return {
      title: `Company tax return worksheet ${year.startDate} to ${year.endDate}`,
      figures,
      blocks,
      csvRows: figureRows(figures),
      ruleRows: rules,
      evidenceIds: [...new Set([...income.current.entryIds, ...pnl.netProfit.current.entryIds, ...(signedId ? [signedId] : []), ...(computationId ? [computationId] : [])])],
      officialUrl: OFFICIAL_URLS.companyReturn,
      payByDate: null,
      payPence: null,
      financialYearId: year.id,
      warnings,
      blockers,
      identifiers: "none",
    };
  },
};
