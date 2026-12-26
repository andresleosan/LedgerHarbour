import { roundedShare } from "../../gst/return";
import type { AccountKey } from "../../ledger/contract";
import { answersFromState, loadProfileState } from "../../profile/reader";
import { rateRuleAt, ruleAt } from "../../rules";
import { taxBridge } from "../../yearend/tax-bridge";
import type { BuildContext, PackBuilder } from "../builder";
import { readFilingInput, yearEndingIn } from "../inputs";
import { figureBlock, figureRows, filedRecordBlocks, moneyText, officialBlocks } from "../layout";
import { QUESTION_ES } from "../questions-es";
import { type PackBlocker, FILING_ERROR_CODES, FilingError, type BuiltPack, type PackFigure } from "../types";
import { readIdentifierText } from "./common";
import { OFFICIAL_URLS } from "./official-urls";

/** The thirty numbered boxes of the self-employment section, in the order of the form (gov.je help page, read 2026-12-06). */
export const SELF_EMPLOYMENT_BOXES: ReadonlyArray<{ box: number; label: string }> = [
  { box: 1, label: "Business income" },
  { box: 2, label: "Value of stock from the previous financial period" },
  { box: 3, label: "Total purchases made this year" },
  { box: 4, label: "Value of unused stock at period end" },
  { box: 5, label: "Cost of goods or materials sold" },
  { box: 6, label: "Motor expenses: fuel" },
  { box: 7, label: "Motor expenses: maintenance" },
  { box: 8, label: "Motor expenses: vehicle insurance" },
  { box: 9, label: "Business travel expenses" },
  { box: 10, label: "Wages, salaries and other staff or subcontractor remuneration" },
  { box: 11, label: "Employees' social security contributions" },
  { box: 12, label: "Accountancy, legal and other professional fees" },
  { box: 13, label: "Lease payments" },
  { box: 14, label: "Business bank and other financial charges" },
  { box: 15, label: "Telephone, stationery, postage, cleaning and other office costs" },
  { box: 16, label: "Rent, rates, light, heat, power and business insurance costs" },
  { box: 17, label: "Repairs and maintenance of property and equipment" },
  { box: 18, label: "Loan interest for the purchase of plant and machinery used in the business" },
  { box: 19, label: "Other allowable business expenses" },
  { box: 20, label: "Standard earnings limit (your Class 2 contributions)" },
  { box: 21, label: "Additional self-employed contributions" },
  { box: 22, label: "Total allowable self-employed contributions" },
  { box: 23, label: "Total allowable expenses" },
  { box: 24, label: "Net profit or loss" },
  { box: 25, label: "Market value of goods and services for your own use" },
  { box: 26, label: "Adjusted net profit or loss" },
  { box: 27, label: "Capital allowances claim" },
  { box: 28, label: "Adjusted profits after capital allowances" },
  { box: 29, label: "Loss brought forward from earlier years and set off against this year's profits" },
  { box: 30, label: "Taxable profits" },
];

/** Owner input `class2_contributions`: what the owner paid in the year, read from their Class 2 statements. */
export interface Class2Input {
  /** Contributions paid on earnings up to the standard limit, in pence. */
  standardPence: number;
  /** Contributions paid in the additional (upper) band, in pence. */
  additionalPence: number;
}

/** Owner input `trading_details`: the unnumbered fields before box 1. */
export interface TradingDetailsInput {
  natureOfBusiness?: string;
  tradingAddress?: string;
}

/**
 * FIL-2. The deductible share of Class 2: a share (rule `contributions.class2_deductible_share`) of the contributions on
 * earnings up to the standard limit, plus all of the additional band.
 */
export async function class2Deductible(input: Class2Input, date: string): Promise<{ box20: number; box21: number; box22: number }> {
  const share = await rateRuleAt("contributions.class2_deductible_share", date);
  const box20 = roundedShare(input.standardPence, share.numerator, share.denominator);
  return { box20, box21: input.additionalPence, box22: box20 + input.additionalPence };
}

const isPence = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value) && value >= 0;

/** FIL-2: the thirty fields of the self-employment section for a financial year, with the workings behind each. */
export const selfEmploymentBuilder: PackBuilder = {
  async build(context: BuildContext): Promise<BuiltPack> {
    const { businessId, periodKey, deps } = context;
    if (!/^\d{4}$/.test(periodKey)) throw new FilingError(FILING_ERROR_CODES.INVALID_REQUEST, { periodKey });
    const year = await yearEndingIn(deps, businessId, periodKey);
    if (!year) throw new FilingError(FILING_ERROR_CODES.INVALID_REQUEST, { reason: "no_financial_year" });

    const accounts = await deps.yearEnd.chart.listAccounts(businessId);
    const balances = await deps.yearEnd.ledger.balances(businessId, { from: year.startDate, to: year.endDate });
    const evidence = new Set<string>();
    for (const entry of await deps.yearEnd.ledger.listEntries(businessId, { from: year.startDate, to: year.endDate })) evidence.add(entry.id);
    const byField = new Map<number, { type: string; keys: AccountKey[]; total: number }>();
    for (const account of accounts) {
      if (account.selfEmploymentField === null) continue;
      const slot = byField.get(account.selfEmploymentField) ?? { type: account.type, keys: [], total: 0 };
      slot.keys.push(account.key);
      slot.total += balances.get(account.key) ?? 0;
      byField.set(account.selfEmploymentField, slot);
    }
    /** Costs are debit balances; income and closing stock are credit balances, shown positive. */
    const credit = (field: number) => -(byField.get(field)?.total ?? 0);
    const debit = (field: number) => byField.get(field)?.total ?? 0;

    const bridge = await taxBridge(deps.yearEnd, businessId, year.id);
    const stored = await readFilingInput<Class2Input>(deps, businessId, year.id, "class2_contributions");
    const class2Entered = stored !== null && isPence(stored.standardPence) && isPence(stored.additionalPence);
    const class2 = await class2Deductible(class2Entered ? stored : { standardPence: 0, additionalPence: 0 }, year.endDate);

    const value = new Map<number, number>();
    value.set(1, credit(1));
    value.set(2, debit(2));
    value.set(3, debit(3));
    value.set(4, credit(4));
    value.set(5, value.get(2)! + value.get(3)! - value.get(4)!);
    for (let box = 6; box <= 19; box += 1) value.set(box, debit(box));
    value.set(20, class2.box20);
    value.set(21, class2.box21);
    value.set(22, class2.box22);
    let expenses = 0;
    for (let box = 6; box <= 19; box += 1) expenses += value.get(box)!;
    value.set(23, expenses + class2.box22);
    value.set(24, value.get(1)! - value.get(5)! - value.get(23)!);
    value.set(25, credit(25));
    value.set(26, value.get(24)! + value.get(25)!);
    value.set(27, bridge.capitalAllowancesPence);
    const beforeLosses = bridge.taxableProfitPence + bridge.lossesBroughtForwardPence - class2.box22;
    const adjustments = beforeLosses - (value.get(26)! - value.get(27)!);
    value.set(28, value.get(26)! - value.get(27)! + adjustments);
    value.set(29, bridge.lossesBroughtForwardPence);
    value.set(30, value.get(28)! - value.get(29)!);

    const ids = await readIdentifierText(context);
    const state = await loadProfileState(deps.profile.repository, businessId);
    const tradingName = answersFromState(state, year.endDate).trading_name ?? "";
    const details = await readFilingInput<TradingDetailsInput>(deps, businessId, year.id, "trading_details");

    const header: PackFigure[] = [
      { key: "tin", label: "Tax Identification Number (TIN)", kind: "text", value: ids.stored("tin") },
      { key: "trade_name", label: "Trade name", kind: "text", value: tradingName || null },
      { key: "nature_of_business", label: "Nature of business", kind: "text", value: details?.natureOfBusiness ?? null },
      { key: "trading_address", label: "Trading address", kind: "text", value: details?.tradingAddress ?? null },
      { key: "accounts_made_up_to", label: "Accounts made up to", kind: "text", value: year.endDate },
    ];
    const boxes: PackFigure[] = SELF_EMPLOYMENT_BOXES.map(({ box, label }) => ({ key: `box${box}`, label: `Box ${box}: ${label}`, kind: "pence", value: value.get(box)! }));
    const workings: PackFigure[] = [
      { key: "workings_adjustments", label: "Workings: adjustments that bring box 26 to the year-end tax bridge (items not allowable, private share, balancing charge, accounts with no box)", kind: "pence", value: adjustments },
      { key: "workings_bridge_taxable", label: "Workings: taxable profit in the year-end tax bridge", kind: "pence", value: bridge.taxableProfitPence },
    ];

    const blockers: PackBlocker[] = [];
    const warnings: string[] = [];
    if (ids.missing("tin")) blockers.push({ en: "The Tax Identification Number is not recorded yet; add it to your business details.", es: "Falta el número de identificación fiscal (TIN): añádelo en los datos del negocio." });
    if (!tradingName) warnings.push("No trade name is recorded in your business details.");
    for (const question of bridge.questions) if (!question.answered) blockers.push({ en: `Year-end question not answered: ${question.label}`, es: QUESTION_ES });
    if (!class2Entered) warnings.push("Your Class 2 contributions are not entered, so boxes 20 to 22 are empty. Enter what you paid, from your Class 2 statements, to work out the deductible share.");
    if (adjustments !== 0) warnings.push(`Box 28 includes an adjustment of ${moneyText(adjustments)} to match the year-end tax bridge (items you cannot deduct, accounts with no box, or a balancing charge), so boxes 26 and 27 alone do not add up to it. See "How box 28 was reached".`);
    if (!(await deps.yearEnd.repository.getAnswer(businessId, year.id, "year_snapshot"))) warnings.push("The year has not been approved yet; the figures may still change.");

    const printedHeader = header.map((figure) => (figure.key === "tin" ? { ...figure, value: ids.printed("tin") } : figure));
    const rules = [
      await ruleAt("contributions.class2_deductible_share", year.endDate),
      await ruleAt("contributions.class2_upper_rate", year.endDate),
      await ruleAt("contributions.standard_limit_monthly", year.endDate),
      await ruleAt("tax.capital_allowance_rate", year.endDate),
    ];
    return {
      title: `Self-employment section ${year.startDate} to ${year.endDate}`,
      figures: [...header, ...boxes, ...workings],
      blocks: [
        { type: "heading", text: "Type these figures into the self-employment section of your return", level: 1 },
        { type: "heading", text: "Trading details", level: 2 },
        figureBlock(printedHeader),
        { type: "heading", text: "Boxes 1 to 30, in the order of the form", level: 2 },
        figureBlock(boxes),
        { type: "heading", text: "How box 28 was reached", level: 2 },
        { type: "paragraph", text: `Adjustments of ${moneyText(adjustments)} bring the figure to the year-end tax bridge. The bridge lists:` },
        { type: "table", columns: ["Item", "Amount"], rows: [["Accounting profit", moneyText(bridge.accountingProfitPence)], ...bridge.addBacks.map((line) => [line.label, moneyText(line.pence)]), ["Capital allowances", moneyText(-bridge.capitalAllowancesPence)], ["Losses brought forward used", moneyText(-bridge.lossesBroughtForwardPence)], ["Taxable profit in the bridge", moneyText(bridge.taxableProfitPence)]], alignRight: [1] },
        ...officialBlocks({ officialUrl: OFFICIAL_URLS.selfEmploymentFormHelp, payByDate: null, payPence: null }),
        ...filedRecordBlocks(),
      ],
      csvRows: figureRows([...printedHeader, ...boxes, ...workings]),
      ruleRows: rules,
      evidenceIds: [...evidence],
      officialUrl: OFFICIAL_URLS.selfEmploymentFormHelp,
      payByDate: null,
      payPence: null,
      financialYearId: year.id,
      warnings,
      blockers,
      identifiers: ids.mode,
    };
  },
};
