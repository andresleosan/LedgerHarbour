import { profitAndLoss } from "../../reports";
import type { BuildContext, PackBuilder } from "../builder";
import { readFilingInput, yearEndingIn } from "../inputs";
import { figureBlock, figureRows, moneyText } from "../layout";
import { type PackBlocker, FILING_ERROR_CODES, FilingError, type BuiltPack, type PackFigure } from "../types";
import { OFFICIAL_URLS } from "./official-urls";

/** Owner input `partners`: each partner's share in hundredths of a percent (5000 is 50.00%); the shares must add up to 10000. */
export interface PartnersInput {
  partners: Array<{ name: string; shareBasisPoints: number }>;
}

/** Splits a profit by share to the penny: each partner gets their rounded-down part and the leftover pence go to the largest remainders. */
export function splitProfit(profitPence: number, shares: readonly number[]): number[] {
  const total = shares.reduce((sum, share) => sum + share, 0);
  const sign = profitPence < 0 ? -1 : 1;
  const amount = Math.abs(profitPence);
  const parts = shares.map((share) => Math.floor((amount * share) / total));
  const remainders = shares.map((share, index) => ({ index, rest: (amount * share) % total }));
  let left = amount - parts.reduce((sum, part) => sum + part, 0);
  for (const { index } of remainders.sort((a, b) => b.rest - a.rest || a.index - b.index)) {
    if (left === 0) break;
    parts[index] += 1;
    left -= 1;
  }
  return parts.map((part) => sign * part);
}

/**
 * FIL-12. A worksheet of the partnership's profit shared between the partners. The notification form has not been seen, so
 * the figures are listed by name, not by box.
 */
export const partnershipBuilder: PackBuilder = {
  async build(context: BuildContext): Promise<BuiltPack> {
    const { businessId, periodKey, deps } = context;
    if (!/^\d{4}$/.test(periodKey)) throw new FilingError(FILING_ERROR_CODES.INVALID_REQUEST, { periodKey });
    const year = await yearEndingIn(deps, businessId, periodKey);
    if (!year) throw new FilingError(FILING_ERROR_CODES.INVALID_REQUEST, { reason: "no_financial_year" });
    const report = await profitAndLoss(businessId, { from: year.startDate, to: year.endDate }, { comparative: false, monthly: false }, deps.reports);
    const profit = report.netProfit.current.pence;
    const input = await readFilingInput<PartnersInput>(deps, businessId, year.id, "partners");
    const partners = input?.partners ?? [];
    const blockers: PackBlocker[] = [];
    const sharesTotal = partners.reduce((sum, partner) => sum + (Number.isSafeInteger(partner.shareBasisPoints) ? partner.shareBasisPoints : 0), 0);
    if (partners.length === 0) blockers.push({ en: "Enter the partners and their profit shares.", es: "Anota los socios y qué parte del beneficio le toca a cada uno." });
    else if (sharesTotal !== 10_000) blockers.push({ en: "The partners' shares must add up to 100%.", es: "Las partes de los socios tienen que sumar el 100 %." });
    const amounts = blockers.length === 0 ? splitProfit(profit, partners.map((partner) => partner.shareBasisPoints)) : partners.map(() => null);
    const figures: PackFigure[] = [
      { key: "partnership_profit", label: "Profit of the partnership for the year", kind: "pence", value: profit },
      ...partners.flatMap((partner, index): PackFigure[] => [
        { key: `partner${index + 1}_name`, label: `Partner ${index + 1}`, kind: "text", value: partner.name },
        { key: `partner${index + 1}_share`, label: `Partner ${index + 1}: share of profit (%)`, kind: "text", value: `${(partner.shareBasisPoints / 100).toFixed(2)}` },
        { key: `partner${index + 1}_profit`, label: `Partner ${index + 1}: profit share`, kind: "pence", value: amounts[index] },
      ]),
    ];
    return {
      title: `Partnership profit shares ${year.startDate} to ${year.endDate}`,
      figures,
      blocks: [
        { type: "heading", text: "Partnership worksheet", level: 1 },
        { type: "paragraph", text: `Profit for the year ${moneyText(profit)}, shared as agreed between the partners. Each partner reports their own share on their own return.` },
        figureBlock(figures),
      ],
      csvRows: figureRows(figures),
      ruleRows: [],
      evidenceIds: [],
      officialUrl: OFFICIAL_URLS.selfEmployed,
      payByDate: null,
      payPence: null,
      financialYearId: year.id,
      warnings: ["The partnership notification form has not been seen yet, so the figures are listed by name."],
      blockers,
      identifiers: "none",
    };
  },
};
