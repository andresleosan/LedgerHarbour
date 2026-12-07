const MINUS = /^[\s]*[-−–‒]/;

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

/**
 * Turns what was typed or pasted into digits and at most one decimal point (two decimals at most).
 * A leading minus (hyphen or the true minus sign) is reported, not kept. Commas are thousands separators
 * when the text has a point or when three digits follow the last comma; one or two digits after a single
 * comma make it the decimal mark ("45,50" is 45.50).
 */
export function cleanMagnitude(raw: string): { magnitude: string; sawMinus: boolean } {
  const sawMinus = MINUS.test(raw);
  let text = raw.replace(/[\s £]/g, "").replace(/[-−–‒]/g, "");
  if (text.includes(".")) {
    text = text.replace(/,/g, "");
  } else if (/,\d{3}$/.test(text) || (text.match(/,/g)?.length ?? 0) > 1) {
    text = text.replace(/,/g, "");
  } else {
    text = text.replace(",", ".");
  }
  text = text.replace(/[^\d.]/g, "");
  const point = text.indexOf(".");
  if (point >= 0) text = `${text.slice(0, point + 1)}${text.slice(point + 1).replace(/\./g, "").slice(0, 2)}`;
  return { magnitude: text, sawMinus };
}
