import { selfEmployedPaymentDates } from "../../profile/obligations";
import { ruleAt } from "../../rules";
import type { BuildContext, PackBuilder } from "../builder";
import { readFilingInput, yearContaining } from "../inputs";
import { dateText, figureBlock, figureRows, moneyText } from "../layout";
import { FILING_ERROR_CODES, FilingError, type BuiltPack, type PackFigure } from "../types";
import { OFFICIAL_URLS } from "./official-urls";

/** Owner input `assessment`: the figures from Revenue Jersey's own assessment, in pence. A figure left out is not known yet. */
export interface AssessmentInput {
  firstPaymentPence?: number | null;
  secondPaymentPence?: number | null;
  balancePence?: number | null;
}

const known = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value) && value >= 0;

/**
 * FIL-3. The dates of the three payments of a year of assessment with the owner's own figures from their assessment, and
 * the monthly Class 2 reminder. The app does not estimate a bill: Revenue Jersey's assessment is the authority.
 */
export const soleTraderPaymentsBuilder: PackBuilder = {
  async build(context: BuildContext): Promise<BuiltPack> {
    const { businessId, periodKey, deps } = context;
    if (!/^\d{4}$/.test(periodKey)) throw new FilingError(FILING_ERROR_CODES.INVALID_REQUEST, { periodKey });
    const yearOfAssessment = Number(periodKey);
    const ruleDate = `${periodKey}-12-31`;
    const dates = await selfEmployedPaymentDates(yearOfAssessment, ruleDate);
    const year = await yearContaining(deps, businessId, ruleDate);
    const assessment = year ? await readFilingInput<AssessmentInput>(deps, businessId, year.id, "assessment") : null;
    const class2Day = (await ruleAt("contributions.class2_due_day", ruleDate)).value;
    const amount = (value: number | null | undefined) => (known(value) ? value : null);
    const payments: Array<{ key: string; label: string; date: string; pence: number | null }> = [
      { key: "first", label: "First payment on account", date: dates.first, pence: amount(assessment?.firstPaymentPence) },
      { key: "second", label: "Second payment on account", date: dates.second, pence: amount(assessment?.secondPaymentPence) },
      { key: "balance", label: "Balance of the year's tax", date: dates.balance, pence: amount(assessment?.balancePence) },
    ];
    const figures: PackFigure[] = payments.flatMap((payment): PackFigure[] => [
      { key: `${payment.key}_date`, label: `${payment.label}: due date`, kind: "text", value: payment.date },
      { key: `${payment.key}_amount`, label: `${payment.label}: amount from your assessment`, kind: "pence", value: payment.pence },
    ]);
    figures.push({ key: "class2_due_day", label: "Class 2 contributions: day of the following month they are due", kind: "number", value: Number(class2Day) });
    const missing = payments.filter((payment) => payment.pence === null);
    const warnings = missing.length > 0 ? [`Enter the amounts from your assessment for: ${missing.map((payment) => payment.label.toLowerCase()).join(", ")}. The app does not estimate them.`] : [];
    const next = payments.find((payment) => payment.date >= context.today && payment.pence !== null);
    return {
      title: `Tax payments for the year of assessment ${periodKey}`,
      figures,
      blocks: [
        { type: "heading", text: `Tax payments for ${periodKey}`, level: 1 },
        { type: "table", columns: ["Payment", "Due", "Amount"], rows: payments.map((payment) => [payment.label, dateText(payment.date), payment.pence === null ? "not entered" : moneyText(payment.pence)]), alignRight: [2] },
        { type: "paragraph", text: `Class 2 contributions are billed monthly and are due by day ${class2Day} of the following month.` },
        { type: "paragraph", text: "The figures are the ones you entered from your assessment. Revenue Jersey's assessment is the authority." },
        figureBlock(figures.filter((figure) => figure.key.endsWith("_date"))),
      ],
      csvRows: figureRows(figures),
      ruleRows: [await ruleAt("tax.self_employed_payment_dates", ruleDate), await ruleAt("contributions.class2_due_day", ruleDate)],
      evidenceIds: [],
      officialUrl: OFFICIAL_URLS.selfEmployed,
      payByDate: next?.date ?? null,
      payPence: next?.pence ?? null,
      financialYearId: null,
      warnings,
      blockers: [],
      identifiers: "none",
    };
  },
};
