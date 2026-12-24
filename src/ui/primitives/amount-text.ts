const MINUS = /^[\s]*[-−–‒]/;

/** A minus as a bank writes it: "-£12.50", "£-12.50", "12.50-" or "(12.50)". */
const NEGATIVE = [MINUS, /^[^\d]*[-−–‒][^\d]*\d/, /\d\s*[-−–‒]\s*$/, /^[^\d]*\(.*\d.*\)\s*$/];

/** Splits text in the form `parsePounds` accepts ("", "12.50", "-250.00") into its sign and its magnitude. */
export function splitAmount(value: string): { negative: boolean; magnitude: string } {
  const trimmed = value.trim();
  const negative = MINUS.test(trimmed);
  return { negative, magnitude: negative ? trimmed.replace(MINUS, "").trim() : trimmed };
}

function isZero(magnitude: string): boolean {
  return !/[1-9]/.test(magnitude);
}

/** The text `parsePounds` accepts. A zero magnitude never carries a minus (`parsePounds` reads "-0" as 0). */
export function joinAmount(negative: boolean, magnitude: string): string {
  return negative && !isZero(magnitude) ? `-${magnitude}` : magnitude;
}

/** Several groups of three digits after the first mark: "1,234", "1.234.567". Never decimals, because pounds have two at most. */
const grouped = (text: string, mark: "," | ".") => text.split(mark).slice(1).every((group) => group.length === 3);
/** One mark for both things: "1.234.50" is 1234.50. */
const endsInDecimals = (text: string, mark: "," | ".") => new RegExp(`^\\d{1,3}(\\${mark}\\d{3})+\\${mark}\\d{1,2}$`).test(text);

/** Digits with a point for the decimals. The mark that is not the decimal one only separates thousands. */
function withPoint(text: string, dotThousands: boolean): string {
  const drop = (mark: "," | ".") => text.replaceAll(mark, "");
  const comma = text.lastIndexOf(",");
  const dot = text.lastIndexOf(".");
  if (comma >= 0 && dot >= 0) return comma > dot ? drop(".").replace(",", ".") : drop(",");
  const last = Math.max(comma, dot);
  if (endsInDecimals(text, ",") || endsInDecimals(text, ".")) return `${text.slice(0, last).replace(/[.,]/g, "")}.${text.slice(last + 1)}`;
  // Nothing in thousands begins with a zero: "0,125" is part of a pound.
  if (comma >= 0) return !text.startsWith("0") && (text.indexOf(",") !== comma || /,\d{3,}$/.test(text)) ? drop(",") : text.replace(",", ".");
  if (dot >= 0 && (text.indexOf(".") !== dot ? grouped(text, ".") : dotThousands && /^[1-9]\d{0,2}\.\d{3}$/.test(text))) return drop(".");
  return text;
}

/**
 * Turns what was typed or pasted into digits and at most one decimal point. More than two decimals are kept as they are,
 * never cut: "12.345" may be twelve pounds or twelve thousand, `parsePounds` refuses it and the box asks (`tooManyDecimals`).
 * A minus (hyphen or the true minus sign, before or after the digits, or the amount in brackets) is reported, not kept.
 * With both marks, the last one is the decimal mark: "1,234.56" and "1.234,56" are the same amount. With commas only, one
 * or two digits after a single comma make it the decimal mark ("45,50" is 45.50) and three or more make it a thousands separator. A lone point is always the decimal
 * mark, except with `dotThousands` (someone who writes in Spanish), where "1.234" is one thousand two hundred and thirty-four.
 */
export function cleanMagnitude(raw: string, { dotThousands = false }: { dotThousands?: boolean } = {}): { magnitude: string; sawMinus: boolean } {
  const sawMinus = NEGATIVE.some((form) => form.test(raw));
  let text = withPoint(raw.replace(/[^\d.,]/g, ""), dotThousands);
  const point = text.indexOf(".");
  if (point >= 0) text = `${text.slice(0, point + 1)}${text.slice(point + 1).replace(/[.,]/g, "")}`;
  return { magnitude: text, sawMinus };
}

/** Three figures or more after the point: no amount of pounds, so nobody guesses which one it is. */
export const tooManyDecimals = (magnitude: string): boolean => /\.\d{3,}$/.test(magnitude);

/**
 * What the box shows while someone types: their digits and their own marks, nothing cut, because the reading of "1.234,56"
 * needs the whole amount. The box shows how it was read when they leave it.
 */
export const typedMagnitude = (raw: string): string => raw.replace(/[^\d.,]/g, "");
