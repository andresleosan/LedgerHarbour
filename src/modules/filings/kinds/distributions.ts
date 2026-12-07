import { formatPence, sumPence } from "../../accounting/money";
import type { BuildContext, PackBuilder } from "../builder";
import { figureBlock, figureRows, moneyText } from "../layout";
import { FILING_ERROR_CODES, FilingError, type BuiltPack, type PackFigure } from "../types";
import { periodRange } from "./common";

/** FIL-6, decision D11: the app records a distribution and says a voucher is needed; it works out no tax on it. */
export const VOUCHER_NOTICE = "A voucher is required for each distribution. This app records distributions and does not work out any tax on them.";

const YEAR_KEY = /^\d{4}$/;

/** FIL-6: the record of the distributions made in a calendar year, one line each, with the total. */
export const distributionsBuilder: PackBuilder = {
  async build(context: BuildContext): Promise<BuiltPack> {
    const { businessId, periodKey, deps } = context;
    if (!YEAR_KEY.test(periodKey)) throw new FilingError(FILING_ERROR_CODES.INVALID_REQUEST, { periodKey });
    const range = periodRange(periodKey);
    const rows = await deps.repository.listDistributions(businessId, { from: range.from, to: range.to });
    const total = sumPence(rows.map((row) => row.amountPence));

    const figures: PackFigure[] = [{ key: "period_from", label: "From", kind: "text", value: range.from }, { key: "period_to", label: "To", kind: "text", value: range.to }];
    rows.forEach((row, index) => {
      const n = index + 1;
      figures.push(
        { key: `distribution_${n}`, label: `${row.date}: ${row.shareholderName}`, kind: "pence", value: row.amountPence },
        { key: `distribution_${n}_voucher`, label: `Voucher document for distribution ${n}`, kind: "text", value: row.voucherDocumentId ? "yes" : "no" },
      );
    });
    figures.push(
      { key: "distribution_count", label: "Number of distributions", kind: "number", value: rows.length },
      { key: "total", label: "Total distributed", kind: "pence", value: total },
      { key: "voucher_notice", label: "Voucher", kind: "text", value: VOUCHER_NOTICE },
    );

    const withoutVoucher = rows.filter((row) => !row.voucherDocumentId).length;
    const table = rows.length === 0
      ? [{ type: "paragraph" as const, text: `No distributions are recorded for ${periodKey}.` }]
      : [{
        type: "table" as const,
        columns: ["Date", "Shareholder", "Amount", "Voucher document"],
        rows: [
          ...rows.map((row) => [row.date, row.shareholderName, moneyText(row.amountPence), row.voucherDocumentId ? "yes" : "no"]),
          ["Total", "", moneyText(total), ""],
        ],
        alignRight: [2],
      }];

    return {
      title: `Distributions ${periodKey}`,
      figures,
      blocks: [
        { type: "heading", text: `Distributions made in ${periodKey}`, level: 1 },
        { type: "paragraph", text: VOUCHER_NOTICE },
        ...table,
        figureBlock([figures.find((figure) => figure.key === "total")!]),
      ],
      csvRows: [
        ["Date", "Shareholder", "Amount", "Voucher document", "Notes"],
        ...rows.map((row) => [row.date, row.shareholderName, formatPence(row.amountPence), row.voucherDocumentId ? "yes" : "no", row.notes ?? ""]),
        ["Total", "", formatPence(total), "", ""],
        ...figureRows(figures.filter((figure) => figure.key === "voucher_notice")),
      ],
      ruleRows: [],
      evidenceIds: [...new Set(rows.flatMap((row) => [row.id, ...(row.voucherDocumentId ? [row.voucherDocumentId] : [])]))],
      officialUrl: null,
      payByDate: null,
      payPence: null,
      financialYearId: null,
      warnings: withoutVoucher > 0 ? [`${withoutVoucher} distribution${withoutVoucher === 1 ? " has" : "s have"} no voucher document attached yet.`] : [],
      blockers: [],
      identifiers: "none",
    };
  },
};
