import { formatPence } from "../../accounting/money";
import { CONTROL } from "../../ledger/standard-chart";
import { annualConfirmationWindow } from "../../profile/obligations";
import { ruleAt } from "../../rules";
import type { BuildContext, PackBuilder } from "../builder";
import { readFilingInput } from "../inputs";
import { dateText, filedRecordBlocks, moneyText, officialBlocks } from "../layout";
import { type PackBlocker, FILING_ERROR_CODES, FilingError, type BuiltPack, type PackFigure } from "../types";
import { OFFICIAL_URLS } from "./official-urls";

/** The owner input key, stored on the latest financial year that ends before the window opens. */
export const ANNUAL_CONFIRMATION_INPUT = "annual_confirmation";

/** What the registry will ask the nominated person to confirm, as the owner last reviewed it. */
export interface AnnualConfirmationInput {
  registeredOffice: string;
  directors: string[];
  secretary: string;
  beneficialOwners: string[];
  members: string[];
  /** ISO date. */
  lastReviewedOn: string;
}

const YEAR = /^\d{4}$/;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

const text = (value: unknown): string => (typeof value === "string" ? value.trim() : "");
const names = (value: unknown): string[] => (Array.isArray(value) ? value.map(text).filter((entry) => entry !== "") : []);
const listText = (entries: string[]): string => (entries.length > 0 ? entries.join("; ") : "-");

/**
 * FIL-10: the January checklist of what myRegistry will ask the nominated person to confirm: registered office, directors
 * and secretary, beneficial owners and controllers, members and share capital, with the fee and the deadline of the
 * confirmation. Nothing is filed or sent from here.
 */
export const annualConfirmationBuilder: PackBuilder = {
  async build(context: BuildContext): Promise<BuiltPack> {
    const { businessId, periodKey, deps } = context;
    if (!YEAR.test(periodKey)) throw new FilingError(FILING_ERROR_CODES.INVALID_REQUEST, { periodKey });
    const calendarYear = Number(periodKey);
    const confirmation = await annualConfirmationWindow(calendarYear);
    const rules = [await ruleAt("company.annual_confirmation_window", `${periodKey}-01-01`), await ruleAt("company.annual_confirmation_fee", `${periodKey}-01-01`)];

    // The books the checklist rests on are the latest year that ended before the window opened.
    const years = (await deps.money.listYears(businessId)).filter((year) => year.endDate < confirmation.opens);
    const year = years.length > 0 ? years[years.length - 1] : null;
    const blockers: PackBlocker[] = [];
    const warnings: string[] = [];
    if (!year) blockers.push({ en: `No financial year ended before ${dateText(confirmation.opens)}, so there is nothing to confirm yet.`, es: `Ningún año contable terminó antes del ${confirmation.opens}, así que todavía no hay nada que confirmar.` });

    const input = year ? await readFilingInput<AnnualConfirmationInput>(deps, businessId, year.id, ANNUAL_CONFIRMATION_INPUT) : null;
    if (year && input === null) blockers.push({ en: "The details to confirm have not been entered. Enter the registered office, directors, secretary, beneficial owners and members.", es: "Faltan los datos que se confirman: domicilio social, administradores, secretario, beneficiarios finales y socios." });
    const office = text(input?.registeredOffice);
    const directors = names(input?.directors);
    const secretary = text(input?.secretary);
    const owners = names(input?.beneficialOwners);
    const members = names(input?.members);
    const reviewed = text(input?.lastReviewedOn);
    if (input !== null) {
      if (!office) blockers.push({ en: "The registered office is empty.", es: "Falta el domicilio social." });
      if (directors.length === 0) blockers.push({ en: "No director is listed.", es: "No hay ningún administrador." });
      if (!secretary) blockers.push({ en: "The secretary is empty.", es: "Falta el secretario." });
      if (owners.length === 0) blockers.push({ en: "No beneficial owner or controller is listed.", es: "No hay ningún beneficiario final ni persona con control." });
      if (members.length === 0) blockers.push({ en: "No member is listed.", es: "No hay ningún socio." });
      if (!ISO_DATE.test(reviewed)) blockers.push({ en: "The date you last reviewed these details is missing.", es: "Falta la fecha en que revisaste estos datos por última vez." });
    }

    // Credit balance of the share capital account at the end of that year, as positive pence.
    let shareCapital: number | null = null;
    if (year) {
      const balances = await deps.ledger.ledger.balances(businessId, { to: year.endDate });
      shareCapital = -(balances.get(CONTROL.shareCapital) ?? 0);
      if (shareCapital === 0) warnings.push("The books hold no share capital. Check it before you confirm.");
    }

    const figures: PackFigure[] = [
      { key: "year", label: "Calendar year", kind: "text", value: periodKey },
      { key: "window_opens", label: "Window opens", kind: "text", value: confirmation.opens },
      { key: "deadline", label: "Deadline", kind: "text", value: confirmation.closes },
      { key: "fee", label: "Fee", kind: "pence", value: confirmation.feePence },
      { key: "books_to", label: "Books read to", kind: "text", value: year?.endDate ?? null },
      { key: "registered_office", label: "Registered office", kind: "text", value: office },
      { key: "directors", label: "Directors", kind: "text", value: directors.join("; ") },
      { key: "secretary", label: "Secretary", kind: "text", value: secretary },
      { key: "beneficial_owners", label: "Beneficial owners and controllers", kind: "text", value: owners.join("; ") },
      { key: "members", label: "Members", kind: "text", value: members.join("; ") },
      { key: "share_capital", label: "Share capital", kind: "pence", value: shareCapital },
      { key: "last_reviewed_on", label: "Details last reviewed on", kind: "text", value: reviewed },
    ];

    const checklist: Array<[string, string]> = [
      ["Registered office", office || "-"],
      ["Directors", listText(directors)],
      ["Secretary", secretary || "-"],
      ["Beneficial owners and controllers", listText(owners)],
      ["Members", listText(members)],
      ["Share capital", shareCapital === null ? "-" : moneyText(shareCapital)],
    ];

    return {
      title: `Annual confirmation ${periodKey}`,
      figures,
      blocks: [
        { type: "heading", text: `Annual confirmation checklist: ${periodKey}`, level: 1 },
        { type: "paragraph", text: "The registry will ask the nominated person to confirm the details below. They come from what you entered and from your books; check each one against your own records before you confirm." },
        { type: "keyValues", rows: [["Window opens", dateText(confirmation.opens)], ["Deadline", dateText(confirmation.closes)], ["Fee", moneyText(confirmation.feePence)], ["Details last reviewed on", reviewed ? dateText(reviewed) : "-"]] },
        { type: "heading", text: "To confirm", level: 2 },
        { type: "keyValues", rows: checklist },
        ...officialBlocks({ officialUrl: OFFICIAL_URLS.annualConfirmation, payByDate: confirmation.closes, payPence: confirmation.feePence }),
        ...filedRecordBlocks(),
      ],
      csvRows: [["Item", "Value"], ...checklist, ["Fee", formatPence(confirmation.feePence)], ["Deadline", confirmation.closes]],
      ruleRows: rules,
      evidenceIds: [],
      officialUrl: OFFICIAL_URLS.annualConfirmation,
      payByDate: confirmation.closes,
      payPence: confirmation.feePence,
      financialYearId: year?.id ?? null,
      warnings,
      blockers,
      identifiers: "none",
    };
  },
};
