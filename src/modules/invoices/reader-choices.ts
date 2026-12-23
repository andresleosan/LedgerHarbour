import type { CrossCheck } from "../worker/contract";
import { normalizePrintedField } from "./invoice-parser";
import { OCR_FIELD_NAMES, type OcrFieldName } from "./ocr-provider";

/**
 * The values two readings of one paper did not agree on (`crossCheck` in the reader's contract), as the owner chooses
 * between them: each one normalised the way the stored field is, so a tap saves something valid.
 */

/** One value to choose. `value` is what the field would store ("" = not on the paper), or the printed text when `readable` is false. */
export interface ReaderChoiceOption {
  value: string;
  /** False when the printed text is no valid value of the field: choosing it opens the box to correct it. */
  readable: boolean;
}
export interface ReaderChoice {
  field: string;
  options: ReaderChoiceOption[];
}
type NamedOption = ReaderChoiceOption & { readers: string[] };
type NamedChoice = { field: string; options: NamedOption[] };

export const isInvoiceField = (field: string): field is OcrFieldName => (OCR_FIELD_NAMES as readonly string[]).includes(field);

function optionOf(field: string, printed: string): ReaderChoiceOption {
  const text = printed.trim();
  if (text === "" || !isInvoiceField(field)) return { value: text, readable: true };
  const value = normalizePrintedField(field, text);
  return value === null ? { value: text, readable: false } : { value, readable: true };
}

/** What the owner would see as the same answer: spacing apart. */
const sameKey = (value: string) => value.replace(/\s+/g, " ").trim();

function namedChoices(crossCheck: CrossCheck | null | undefined): NamedChoice[] {
  return (crossCheck?.choices ?? []).flatMap((choice) => {
    const options = new Map<string, NamedOption>();
    for (const { value, readers } of choice.values) {
      const option = optionOf(choice.field, value);
      const names = readers.flatMap((index) => crossCheck!.readers[index] ?? []);
      const same = options.get(sameKey(option.value));
      if (same) same.readers = [...new Set([...same.readers, ...names])];
      else options.set(sameKey(option.value), { ...option, readers: names });
    }
    // The same value written two ways is not a doubt.
    return options.size > 1 ? [{ field: choice.field, options: [...options.values()] }] : [];
  });
}

/** The choices left once every value is normalised, without who read what. */
export function readerChoices(crossCheck: CrossCheck | null | undefined): ReaderChoice[] {
  return namedChoices(crossCheck).map(({ field, options }) => ({ field, options: options.map(({ value, readable }) => ({ value, readable })) }));
}

/** Fields the readers wrote differently but read the same ("01/08/2026" and "1/8/2026"). */
export function agreedFields(crossCheck: CrossCheck | null | undefined): Set<string> {
  const open = new Set(namedChoices(crossCheck).map((choice) => choice.field));
  return new Set((crossCheck?.choices ?? []).map((choice) => choice.field).filter((field) => !open.has(field)));
}

/** Nothing may enter the books by itself while a value is in doubt or one of the readers did not finish the paper. */
export function readersLeftDoubt(crossCheck: CrossCheck | null | undefined): boolean {
  return crossCheck !== undefined && crossCheck !== null && (crossCheck.choices.length > 0 || !crossCheck.complete);
}

/** Whether at least two readers read the whole paper and agreed on every value. */
export function readersAgreed(invoice: { readerCrossCheck?: CrossCheck; readerWarnings?: readonly unknown[] }): boolean {
  const check = invoice.readerCrossCheck;
  return check !== undefined && check !== null && check.readers.length >= 2 && !readersLeftDoubt(check) && !invoice.readerWarnings?.length;
}

/** Whose value was kept: the readers' names, "other" when a person typed another, "not_asked" for what the review does not ask (the lines). */
export type KeptReading = string[] | "other" | "not_asked";
export interface ReadingChoiceAudit {
  stage: "saved" | "approved";
  readers: string[];
  choices: { field: string; kept: KeptReading; confirmed: boolean }[];
}

/** The audit of a save or an approval: the fields that were in doubt and whose reading stayed. Names only, never a value. */
export function readingChoiceAudit(
  crossCheck: CrossCheck | null | undefined,
  stage: ReadingChoiceAudit["stage"],
  saved: Partial<Record<OcrFieldName, string | null>>,
  confidence: Record<string, number>,
  only?: (field: string) => boolean,
): ReadingChoiceAudit | null {
  const choices = namedChoices(crossCheck).filter((choice) => !only || only(choice.field)).map(({ field, options }) => {
    if (!isInvoiceField(field)) return { field, kept: "not_asked" as const, confirmed: false };
    const value = sameKey(optionOf(field, saved[field] ?? "").value);
    return { field, kept: options.find((option) => sameKey(option.value) === value)?.readers ?? ("other" as const), confirmed: (confidence[field] ?? 0) >= 1 };
  });
  return choices.length > 0 ? { stage, readers: [...crossCheck!.readers], choices } : null;
}
