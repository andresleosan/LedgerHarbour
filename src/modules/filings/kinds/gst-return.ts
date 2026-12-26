import { gstChecks } from "../../gst/checks";
import { entriesWithoutGst } from "../../gst/missing-gst";
import { annualAccountingDates, gstPeriodContaining, gstReturnDueDate } from "../../gst/periods";
import { computeGstReturn, settlementOf } from "../../gst/return";
import { ruleAt } from "../../rules";
import type { BuildContext, PackBuilder } from "../builder";
import { dateText, figureBlock, figureRows, filedRecordBlocks, moneyText, officialBlocks } from "../layout";
import { type PackBlocker, FILING_ERROR_CODES, FilingError, type BuiltPack, type PackFigure } from "../types";
import { periodRange, readIdentifierText } from "./common";
import { OFFICIAL_URLS } from "./official-urls";

/** The eight boxes in the order and wording of the online form (GST-4). */
export const GST_BOX_LABELS = [
  "Box 1: Sales and other outputs, net, including zero-rated and excluding exempt",
  "Box 2: Zero-rated sales and supplies to international services entities",
  "Box 3: Box 1 less box 2",
  "Box 4: Purchases and expenses from Jersey suppliers, net",
  "Box 5: Imports and services bought from outside Jersey",
  "Box 6: GST on sales",
  "Box 7: GST you can reclaim on boxes 4 and 5, import GST paid, and bad debt relief",
  "Box 8: GST to pay, or to be refunded",
] as const;

/** GST-6: the sheet laid out like the online form, with the header values, the eight figures, and what to pay and when. */
export const gstReturnBuilder: PackBuilder = {
  async build(context: BuildContext): Promise<BuiltPack> {
    const { businessId, periodKey, deps } = context;
    const period = periodRange(periodKey);
    const profile = await deps.gst.profiles.profileAt(businessId, period.to);
    if (!profile.gst.registered) throw new FilingError(FILING_ERROR_CODES.INVALID_REQUEST, { reason: "not_registered_for_gst" });
    const annual = profile.gst.scheme === "annual";
    const registration = annual ? null : gstPeriodContaining(period.to, profile.gst.frequency);
    if (registration && (registration.from !== period.from || registration.to !== period.to)) throw new FilingError(FILING_ERROR_CODES.INVALID_REQUEST, { reason: "period_does_not_match_frequency" });

    const result = await computeGstReturn(businessId, period, deps.gst);
    const checks = await gstChecks(businessId, period, { ...deps.gst, closeChecks: await deps.yearEnd.closeChecks() });
    const settlement = settlementOf(result.boxes);
    const withoutGst = await entriesWithoutGst(businessId, deps.gst, period);
    const dueDate = annual ? (await annualAccountingDates(period)).returnDue : await gstReturnDueDate(period.to);

    const ids = await readIdentifierText(context);
    const blockers = checks.blockers.map((blocker): PackBlocker => ({ en: blocker.detail, es: blocker.es }));
    if (ids.missing("gstNumber")) blockers.push({ en: "The GST registration number is not recorded yet; add it to your business details.", es: "Falta el número de registro de GST: añádelo en los datos del negocio." });
    if (ids.missing("tin")) blockers.push({ en: "The Tax Identification Number is not recorded yet; add it to your business details.", es: "Falta el número de identificación fiscal (TIN): añádelo en los datos del negocio." });

    const header: PackFigure[] = [
      { key: "gst_number", label: "GST registration number", kind: "text", value: ids.stored("gstNumber") },
      { key: "tin", label: "Tax Identification Number (TIN)", kind: "text", value: ids.stored("tin") },
      { key: "period_from", label: "Period from", kind: "text", value: period.from },
      { key: "period_to", label: "Period to", kind: "text", value: period.to },
    ];
    const boxes: PackFigure[] = result.boxes.map((pence, index) => ({ key: `box${index + 1}`, label: GST_BOX_LABELS[index], kind: "pence", value: pence }));
    const figures = [...header, ...boxes];

    const payPence = settlement.kind === "payable" ? settlement.amountPence : null;
    const outcome = settlement.kind === "payable" ? `Pay ${moneyText(settlement.amountPence)} by ${dateText(dueDate)}.`
      : settlement.kind === "refundable" ? `Revenue Jersey owes you ${moneyText(settlement.amountPence)}.` : "Nothing to pay and nothing to be refunded.";

    // On the sheet the header shows the identifiers as the actor may see them; the stored figures hold the masked form.
    const printed = (key: string) => (key === "gst_number" ? ids.printed("gstNumber") : key === "tin" ? ids.printed("tin") : null);
    const printedFigures = figures.map((figure) => ({ ...figure, value: printed(figure.key) ?? figure.value }));
    const rules = [await ruleAt("gst.return_due", period.to), await ruleAt("gst.standard_rate", period.to)];

    return {
      title: `GST return ${period.from} to ${period.to}`,
      figures,
      blocks: [
        { type: "heading", text: "Type these figures into the online GST return", level: 1 },
        { type: "keyValues", rows: [["Form", OFFICIAL_URLS.gstReturn], ["Return due", dateText(dueDate)]] },
        { type: "heading", text: "Header", level: 2 },
        figureBlock(printedFigures.slice(0, header.length)),
        { type: "heading", text: "Figures, in the order of the form", level: 2 },
        figureBlock(printedFigures.slice(header.length)),
        { type: "paragraph", text: outcome },
        { type: "heading", text: "Declaration", level: 2 },
        { type: "paragraph", text: "On the form you declare that the return is correct and complete. Check each figure against your records before you do." },
        ...officialBlocks({ officialUrl: OFFICIAL_URLS.gstReturn, payByDate: payPence === null ? null : dueDate, payPence }),
        ...filedRecordBlocks(),
      ],
      csvRows: figureRows(printedFigures),
      ruleRows: rules,
      evidenceIds: [...new Set(Object.values(result.lines).flat())],
      officialUrl: OFFICIAL_URLS.gstReturn,
      payByDate: payPence === null ? null : dueDate,
      payPence,
      financialYearId: null,
      warnings: [...new Set([...result.warnings, ...checks.warnings,
        ...(withoutGst.length > 0 ? [`${withoutGst.length} entries of this period were made before you said the business was registered, so they have no GST. Check them before you file.`] : [])])],
      blockers,
      identifiers: ids.mode,
    };
  },
};
