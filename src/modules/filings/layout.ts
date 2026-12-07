import { formatPence } from "../accounting/money";
import type { PdfBlock } from "../pdf/render";
import type { Rule } from "../rules";
import type { PackFigure } from "./types";

/** Pounds with thousands separators for a sheet: 1234500 pence is "£12,345.00". */
export function moneyText(pence: number): string {
  const plain = formatPence(Math.abs(pence));
  const [whole, fraction] = plain.split(".");
  return `${pence < 0 ? "-" : ""}£${whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",")}.${fraction}`;
}

/** Whole pounds with thousands separators: 12345 is "£12,345". */
export function poundsText(pounds: number): string {
  return `${pounds < 0 ? "-" : ""}£${String(Math.abs(pounds)).replace(/\B(?=(\d{3})+(?!\d))/g, ",")}`;
}

/** What a figure shows on a sheet. */
export function figureText(figure: PackFigure): string {
  if (figure.value === null || figure.value === "") return "-";
  if (figure.kind === "pence") return moneyText(figure.value as number);
  if (figure.kind === "pounds") return poundsText(figure.value as number);
  return String(figure.value);
}

/** What a figure holds in a CSV file: a plain number for money, so a spreadsheet can add it up. */
export function figureCsv(figure: PackFigure): string {
  if (figure.value === null) return "";
  if (figure.kind === "pence") return formatPence(figure.value as number);
  return String(figure.value);
}

export function figureBlock(figures: readonly PackFigure[]): PdfBlock {
  return { type: "keyValues", rows: figures.map((figure) => [figure.label, figureText(figure)]) };
}

/** Header row, then one row per figure. */
export function figureRows(figures: readonly PackFigure[]): string[][] {
  return [["Field", "Value"], ...figures.map((figure) => [figure.label, figureCsv(figure)])];
}

/** The link to the official service, and what to pay and when. */
export function officialBlocks(input: { officialUrl: string | null; payByDate: string | null; payPence: number | null }): PdfBlock[] {
  const blocks: PdfBlock[] = [];
  if (input.officialUrl) blocks.push({ type: "keyValues", rows: [["Official page", input.officialUrl]] });
  if (input.payPence !== null || input.payByDate) {
    const rows: Array<[string, string]> = [];
    if (input.payPence !== null) rows.push(["Amount to pay", moneyText(input.payPence)]);
    if (input.payByDate) rows.push(["Pay by", input.payByDate]);
    blocks.push({ type: "keyValues", rows });
  }
  return blocks;
}

/** The place to write down that the return was filed. */
export function filedRecordBlocks(): PdfBlock[] {
  return [
    { type: "heading", text: "Record that you filed", level: 2 },
    { type: "keyValues", rows: [["Date filed", "____ / ____ / ________"], ["Reference given", "______________________"]] },
  ];
}

/** The rule rows a pack used, each with its source. */
export function ruleTableBlocks(rules: readonly Rule[]): PdfBlock[] {
  if (rules.length === 0) return [];
  return [
    { type: "heading", text: "Rates and limits used", level: 2 },
    { type: "table", columns: ["Rule", "Value", "From", "Read on", "Source"], rows: rules.map((rule) => [rule.name, rule.value, rule.validFrom, rule.readOn, rule.sourceUrl]) },
  ];
}

/** A calendar date as an English sheet shows it: "31 January 2027". */
export function dateText(iso: string): string {
  const [year, month, day] = iso.split("-").map(Number);
  const names = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
  return `${day} ${names[month - 1]} ${year}`;
}
