// Evidence checks: does a value the model copied appear literally on the page?
//
// Normalisation rules (tested in test/evidence.test.ts):
// - Amounts compare as absolute integer pence. Currency symbols (£ $ € ¥), a
//   three-letter code (GBP, NZD…) or NZ$-style prefixes, signs, brackets,
//   trailing CR/DR/minus and thousands separators (comma, apostrophe, plain,
//   non-breaking or thin space) are ignored. The decimal mark is "." by
//   default; a document whose amounts are written the European way
//   ("1.250,00", "263,88 €") is read with "," (see detectDecimalMark). In one
//   mode the other mark is only accepted when it cannot be a thousands
//   separator: "263,88" is read in "." mode, but "1,250" is 1250.00 in "."
//   mode and 1.25 in "," mode, never the same value.
//   On the page a number counts as an amount when it has decimals, thousands
//   separators or a currency marker right before it; bare integers such as
//   page numbers or quantities do not. A number is taken whole, never as part
//   of a longer one: "1.00" is not found in "11.00" nor in "1.005".
// - Dates compare as YYYY-MM-DD. Accepted forms: 2025-12-12, 2025/12/12,
//   12/12/25, 12-12-2025, 12.12.2025 (always day first), 12 Dec 2025,
//   12th December 2025, 12-Dec-25, Dec 12, 2025. Two-digit years are 20YY.
//   Also with the month in French, Spanish or Portuguese ("3 de septiembre de
//   2026"), always with its year. A value may carry the day of the week before
//   it or the time after it ("Friday 4 September 2026", "14/09/2026 17:42").
//   A page date printed without a year (12 Dec, 12/12) matches any value with
//   that day and month; a full printed date never matches another year.
// - Identifiers (invoice, GST and account numbers) compare in upper case
//   without spaces or dashes, against one to six consecutive words of a
//   single printed row. A word keeps its inner punctuation, so "001" is not
//   found inside "INV/2025/001"; only a short "No." style prefix is dropped.

const MONTHS: Record<string, number> = {
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6,
  jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12,
};
const MONTH =
  "(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)(?![a-z])";
/** The months of the other languages of the island's suppliers. Only with a year: "3 out" is not a date in English. */
const OTHER_MONTHS: [RegExp, number][] = [
  [/^(?:jan|ene)/, 1], [/^f[eé][vb]/, 2], [/^mar/, 3], [/^a[vb]r/, 4], [/^ma[iy]/, 5], [/^ju(?:in|n)/, 6],
  [/^ju(?:il|l)/, 7], [/^a(?:go|o[uû])/, 8], [/^set|^sep/, 9], [/^o(?:ct|ut)/, 10], [/^nov/, 11], [/^d[eéi][cz]/, 12],
];
const OTHER_MONTH =
  "(janvier|janv|janeiro|enero|ene|f[eé]vrier|f[eé]vr|febrero|fevereiro|fev|mars|marzo|mar[cç]o|avril|avr|abril|abr|mai|mayo|maio|juin|junio|junho|juillet|juil|julio|julho|ao[uû]t|agosto|ago|septembre|septiembre|setiembre|setembro|set|octobre|octubre|outubro|out|novembre|noviembre|novembro|d[eé]cembre|diciembre|dezembro|d[eé]c|dic|dez)(?![a-zà-ÿ])";
const ORD = "(?:st|nd|rd|th)?";
const YEAR_END = "(?!\\d|[.,]\\d)";
const DASHES = /[-\u2010-\u2015\u2212]/g;
const CURRENCY_BEFORE = /(?:[£$€¥]|\b(?:GBP|NZD|AUD|USD|EUR|CAD|JEP|GGP))\s?$/;
const THIN_SPACES = /[\u00a0\u2009\u202f]/g;

type DateParts = { y: number | null; m: number; d: number };
const DATE_PATTERNS: { source: string; build(m: RegExpExecArray): DateParts }[] =
  [
    {
      source: "(?<!\\d)(\\d{4})[-/.](\\d{1,2})[-/.](\\d{1,2})(?!\\d)",
      build: (m) => ({ y: +m[1], m: +m[2], d: +m[3] }),
    },
    {
      source: "(?<![\\d.])(\\d{1,2})[-/.](\\d{1,2})[-/.](\\d{4}|\\d{2})" + YEAR_END,
      build: (m) => ({ y: year(m[3]), m: +m[2], d: +m[1] }),
    },
    {
      source:
        "(?<![\\da-z])(\\d{1,2})" + ORD + "[\\s\\-/.]*" + MONTH + "\\.?,?[\\s\\-/.]*['’]?(\\d{4}|\\d{2})" + YEAR_END,
      build: (m) => ({ y: year(m[3]), m: month(m[2]), d: +m[1] }),
    },
    {
      source:
        "(?<![\\da-z])(\\d{1,2})(?:er|º|°)?[\\s\\-/.]*(?:de\\s+)?" + OTHER_MONTH + "\\.?,?[\\s\\-/.]*(?:del?\\s+)?(\\d{4})" + YEAR_END,
      build: (m) => ({ y: +m[3], m: OTHER_MONTHS.find(([name]) => name.test(m[2].toLowerCase()))![1], d: +m[1] }),
    },
    {
      source: "(?<![a-z])" + MONTH + "\\.?\\s*(\\d{1,2})" + ORD + ",?\\s*(\\d{4})(?!\\d)",
      build: (m) => ({ y: +m[3], m: month(m[1]), d: +m[2] }),
    },
  ];
// Printed without a year: only ever used on the page side.
const YEARLESS_PATTERNS: { source: string; build(m: RegExpExecArray): DateParts }[] =
  [
    {
      source:
        "(?<![\\da-z])(\\d{1,2})" + ORD + "[\\s\\-]*" + MONTH +
        "(?!\\.?,?[\\s\\-/.]*(?:\\d{4}|\\d{2})" + YEAR_END + ")",
      build: (m) => ({ y: null, m: month(m[2]), d: +m[1] }),
    },
    {
      source: "(?<![\\d/.])(\\d{1,2})/(\\d{1,2})(?![\\d/])",
      build: (m) => ({ y: null, m: +m[2], d: +m[1] }),
    },
  ];
function year(text: string) {
  return text.length === 2 ? 2000 + +text : +text;
}
function month(text: string) {
  return MONTHS[text.slice(0, 3).toLowerCase()];
}
function iso(parts: DateParts): string | null {
  const { y, m, d } = parts;
  if (!(m >= 1 && m <= 12 && d >= 1)) return null;
  const days = new Date(Date.UTC(y ?? 2024, m, 0)).getUTCDate();
  if (d > days) return null;
  const md = String(m).padStart(2, "0") + "-" + String(d).padStart(2, "0");
  return y === null ? md : String(y).padStart(4, "0") + "-" + md;
}
function scan(
  text: string,
  patterns: typeof DATE_PATTERNS,
  into: Set<string>,
) {
  for (const p of patterns)
    for (const m of text.matchAll(new RegExp(p.source, "gi"))) {
      const value = iso(p.build(m));
      if (value) into.add(value);
    }
}

const WEEKDAY =
  /^(?:(?:mon|tues?|wed(?:nes)?|thu(?:rs)?|fri|sat(?:ur)?|sun)(?:day)?|lun(?:di|es)?|mar(?:di|tes)|mercredi|mi[eé]rcoles|jeudi|jueves|vendredi|viernes|samedi|s[aá]bado|dimanche|domingo|(?:segunda|ter[cç]a|quarta|quinta|sexta)(?:-feira)?)\.?,?\s+(?=\d)/i;
const TIME = /(?:,?\s+(?:at\s+|a las\s+|à\s+)?|T)\d{1,2}[:h.]\d{2}(?:[:.]\d{2}(?:\.\d+)?)?\s*(?:[ap]\.?m\.?|hrs?|h|Z)?$/i;
/** A date written in any accepted form as YYYY-MM-DD, or null. */
export function parseDate(value: string): string | null {
  const text = value.trim().replace(WEEKDAY, "").replace(TIME, "");
  for (const p of DATE_PATTERNS) {
    const m = new RegExp("^(?:" + p.source + ")\\.?$", "i").exec(text);
    if (m) return iso(p.build(m));
  }
  return null;
}
/** The same for one without its year, as MM-DD. */
export function parseMonthDay(value: string): string | null {
  const text = value.trim();
  for (const p of YEARLESS_PATTERNS) {
    const m = new RegExp("^(?:" + p.source + ")\\.?$", "i").exec(text);
    if (m) return iso(p.build(m));
  }
  return null;
}

/**
 * A date as YYYY-MM-DD, as the app expects it. A date printed without a year
 * ("3 August", "03/08") takes the year of `near` (a full date, YYYY-MM-DD, the
 * end of the statement period), or the year before when it would otherwise
 * fall after `near`. Null when it cannot be told.
 */
export function isoDate(value: string, near: string | null = null): string | null {
  const full = parseDate(value);
  if (full) return full;
  const md = parseMonthDay(value);
  if (!md || !near || !/^\d{4}-\d{2}-\d{2}$/.test(near)) return null;
  const year = +near.slice(0, 4);
  // 29 February takes the nearest leap year at or before `near`'s year.
  for (let y = year; y >= year - 8; y--) {
    const candidate = String(y).padStart(4, "0") + "-" + md;
    if (candidate > near) continue;
    const date = new Date(candidate + "T00:00:00Z");
    if (!Number.isNaN(date.getTime()) && date.toISOString().startsWith(candidate)) return candidate;
  }
  return null;
}

export type DecimalMark = "." | ",";
const GROUPED: Record<DecimalMark, RegExp> = {
  ".": /^(?:\d{1,3}(?:,\d{3})+|\d{1,3}(?: \d{3})+|\d{1,3}(?:'\d{3})+|\d+)(?:\.\d+)?$/,
  ",": /^(?:\d{1,3}(?:\.\d{3})+|\d{1,3}(?: \d{3})+|\d{1,3}(?:'\d{3})+|\d+)(?:,\d+)?$/,
};
// The other mark, only where it cannot be a thousands separator ("263,88", "12.5").
const OTHER: Record<DecimalMark, RegExp> = {
  ".": /^\d+,\d{1,2}$/,
  ",": /^\d+\.\d{1,2}$/,
};
const DECIMALS: Record<DecimalMark, RegExp> = {
  ".": /(?<![\d.,'])(?:\d{1,3}(?:[, ']\d{3})+|\d+)\.\d{2}(?!\d|[.,]\d)/g,
  ",": /(?<![\d.,'])(?:\d{1,3}(?:[. ']\d{3})+|\d+),\d{2}(?!\d|[.,]\d)/g,
};

/**
 * The decimal mark a document uses: "," when more of its two-decimal amounts
 * are written "1.250,00" / "263,88" than "1,250.00" / "263.88"; "." otherwise.
 * Give it the page texts and, for pages without text, the values read from them.
 */
export function detectDecimalMark(...texts: (string | null | undefined)[]): DecimalMark {
  const text = texts.filter((t): t is string => !!t).join("\n").replace(THIN_SPACES, " ");
  const count = (mark: DecimalMark) => [...text.matchAll(DECIMALS[mark])].length;
  return count(",") > count(".") ? "," : ".";
}

/** An amount as signed integer pence, or null when it is not an amount. */
export function parseAmount(value: string, mark: DecimalMark = "."): bigint | null {
  let v = value.replace(THIN_SPACES, " ").trim();
  if (!v) return null;
  let negative = false;
  if (/^\(.*\)$/.test(v)) {
    negative = true;
    v = v.slice(1, -1).trim();
  }
  for (;;) {
    const before = v;
    const suffix = /\s*(CR|DR|-|[A-Z]{3}|[£$€¥])$/i.exec(v);
    if (suffix && /\d/.test(v.slice(0, suffix.index).slice(-1))) {
      if (/^(DR|-)$/i.test(suffix[1])) negative = !negative;
      v = v.slice(0, suffix.index).trim();
    }
    const prefix = /^(?:[£$€¥]|[A-Z]{2}\$|[A-Z]{3}(?![A-Z])|[+\-\u2212\u2013])\s*/i.exec(v);
    if (prefix) {
      if (/^[-\u2212\u2013]/.test(prefix[0])) negative = !negative;
      v = v.slice(prefix[0].length);
    }
    if (v === before) break;
  }
  let decimal: DecimalMark = mark;
  if (!GROUPED[mark].test(v)) {
    if (!OTHER[mark].test(v)) return null;
    decimal = mark === "." ? "," : ".";
  }
  const thousands = decimal === "." ? /[, ']/g : /[. ']/g;
  const [whole, fraction = ""] = v.replace(thousands, "").split(decimal);
  if (/[^0]/.test(fraction.slice(2))) return null;
  const pence = BigInt(whole) * 100n + BigInt(fraction.slice(0, 2).padEnd(2, "0"));
  return negative ? -pence : pence;
}

/** An amount as a plain signed decimal with two places ("-1250.00"), or null. */
export function canonicalAmount(value: string, mark: DecimalMark = "."): string | null {
  const pence = parseAmount(value, mark);
  if (pence === null) return null;
  const abs = pence < 0n ? -pence : pence;
  const text = String(abs).padStart(3, "0");
  return (pence < 0n ? "-" : "") + text.slice(0, -2) + "." + text.slice(-2);
}

/** Upper case, without spaces, dashes or a leading "#". */
export function normaliseIdentifier(value: string): string {
  return value
    .replace(THIN_SPACES, " ")
    .replace(/\s+/g, "")
    .replace(DASHES, "")
    .replace(/^#/, "")
    .toUpperCase();
}

export interface PageEvidence {
  /** Absolute pence of every amount printed. */
  amounts: Set<bigint>;
  /** YYYY-MM-DD of every full date printed. */
  dates: Set<string>;
  /** MM-DD of every date printed without a year. */
  monthDays: Set<string>;
  /** Normalised words of each printed row. */
  rows: string[][];
  /** How the amounts on the page, and the values checked against it, are written. */
  mark: DecimalMark;
}

const PAGE_NUMBER: Record<DecimalMark, RegExp> = {
  ".": /(?<![\d.,'])(\d{1,3}(?:,\d{3})+|\d{1,3}(?:'\d{3})+|\d+)(?:\.(\d{1,2}))?(?!\d|[.,']\d)/g,
  ",": /(?<![\d.,'])(\d{1,3}(?:\.\d{3})+|\d{1,3}(?:'\d{3})+|\d+)(?:,(\d{1,2}))?(?!\d|[.,']\d)/g,
};
const SPACED: Record<DecimalMark, RegExp> = {
  ".": /(?<![\d.,'])\d{1,3}(?: \d{3})+\.\d{2}(?!\d|[.,']\d)/g,
  ",": /(?<![\d.,'])\d{1,3}(?: \d{3})+,\d{2}(?!\d|[.,']\d)/g,
};

/** Absolute pence of every amount printed, in reading order, repeated as often as printed. */
export function amountsInOrder(text: string, mark: DecimalMark = detectDecimalMark(text)): bigint[] {
  const clean = text.replace(THIN_SPACES, " ");
  const amounts: bigint[] = [];
  for (const m of clean.matchAll(PAGE_NUMBER[mark])) {
    const separated = (mark === "." ? /[,']/ : /[.']/).test(m[1]);
    const currency = CURRENCY_BEFORE.test(
      clean.slice(Math.max(0, m.index - 5), m.index),
    );
    if (m[2] === undefined && !separated && !currency) continue;
    const pence = parseAmount(m[0], mark);
    if (pence !== null) amounts.push(pence < 0n ? -pence : pence);
  }
  return amounts;
}

/** `mark` defaults to what the page itself uses; pass the document's when known. */
export function pageEvidence(text: string, mark: DecimalMark = detectDecimalMark(text)): PageEvidence {
  const clean = text.replace(THIN_SPACES, " ");
  const amounts = new Set<bigint>(amountsInOrder(clean, mark));
  // "1 250.00": also keep the joined value; the separate pieces stay too.
  for (const m of clean.matchAll(SPACED[mark])) {
    const pence = parseAmount(m[0], mark);
    if (pence !== null) amounts.add(pence);
  }
  const dates = new Set<string>();
  const monthDays = new Set<string>();
  scan(clean, DATE_PATTERNS, dates);
  scan(clean, YEARLESS_PATTERNS, monthDays);
  const rows: string[][] = [];
  for (const row of clean.split("\n")) {
    const words = row
      .split(/[\s:]+/)
      .map((word) =>
        normaliseIdentifier(word.replace(/^[([{"'#,;]+|[)\]}"',;.]+$/g, "")),
      )
      .filter(Boolean);
    rows.push(words);
    // "No.123" also counts as "123", in a row of its own so the two never join.
    const bare = words.map((w) => /^[A-Z]{1,4}\.(.+)$/.exec(w)?.[1] ?? w);
    if (bare.some((w, i) => w !== words[i])) rows.push(bare);
  }
  return { amounts, dates, monthDays, rows, mark };
}

/** Joins the evidence of several pages. */
export function mergeEvidence(pages: PageEvidence[]): PageEvidence {
  return {
    amounts: new Set(pages.flatMap((p) => [...p.amounts])),
    dates: new Set(pages.flatMap((p) => [...p.dates])),
    monthDays: new Set(pages.flatMap((p) => [...p.monthDays])),
    rows: pages.flatMap((p) => p.rows),
    mark: pages[0]?.mark ?? ".",
  };
}

export function identifierInEvidence(ev: PageEvidence, value: string) {
  const target = normaliseIdentifier(value);
  if (!target) return true;
  for (const row of ev.rows)
    for (let i = 0; i < row.length; i++) {
      let joined = "";
      for (let j = i; j < Math.min(row.length, i + 6); j++) {
        joined += row[j];
        if (joined === target) return true;
        if (joined.length >= target.length) break;
      }
    }
  return false;
}

export function amountInEvidence(ev: PageEvidence, value: string) {
  const pence = parseAmount(value, ev.mark);
  if (pence === null) return identifierInEvidence(ev, value);
  return ev.amounts.has(pence < 0n ? -pence : pence);
}

export function dateInEvidence(ev: PageEvidence, value: string) {
  const full = parseDate(value);
  if (full) return ev.dates.has(full) || ev.monthDays.has(full.slice(5));
  const md = parseMonthDay(value);
  if (md)
    return ev.monthDays.has(md) || [...ev.dates].some((d) => d.endsWith(md));
  return identifierInEvidence(ev, value);
}

export type ValueKind = "amount" | "date" | "identifier" | "text" | "number";

export function inEvidence(ev: PageEvidence, kind: ValueKind, value: string) {
  if (kind === "amount") return amountInEvidence(ev, value);
  if (kind === "date") return dateInEvidence(ev, value);
  return identifierInEvidence(ev, value);
}

function blank(value: unknown) {
  return value === null || value === undefined || String(value).trim() === "";
}

/** Whether two readings of one field agree once normalised. */
export function sameValue(kind: ValueKind, a: unknown, b: unknown, mark: DecimalMark = ".") {
  if (blank(a) || blank(b)) return blank(a) && blank(b);
  const x = String(a);
  const y = String(b);
  if (kind === "amount") {
    const p = parseAmount(x, mark);
    const q = parseAmount(y, mark);
    if (p !== null && q !== null) return p === q;
  }
  if (kind === "date") {
    const p = parseDate(x) ?? parseMonthDay(x);
    const q = parseDate(y) ?? parseMonthDay(y);
    if (p !== null && q !== null) return p === q;
  }
  if (kind === "number") return Number(x) === Number(y);
  if (kind === "text")
    return (
      x.replace(/\s+/g, " ").trim().toLowerCase() ===
      y.replace(/\s+/g, " ").trim().toLowerCase()
    );
  return normaliseIdentifier(x) === normaliseIdentifier(y);
}

// ---------------------------------------------------------------- currency

// Codes in capitals only, and no bare "euro": "Euro cylinder" or "CAD drawings" are things people sell in pounds.
const FOREIGN_CODE_KNOWN =
  /(?<![A-Za-z])(?:USD|EUR|AUD|NZD|CHF|JPY|CNY|SEK|NOK|DKK|PLN|AED|ZAR|SGD|HKD|INR)(?![A-Za-z])|(?<![A-Za-z])(?:CAD|TRY) ?\d|\d ?(?:CAD|TRY)(?![A-Za-z])|\b(?:[Tt]otal|TOTAL|[Cc]urrency|CURRENCY)[ :(]*CAD\b/;
// "S77.00" is how a reader of images writes a "$" it did not make out.
const FOREIGN_SIGN = /[€¥$]|(?<![A-Za-z0-9])S\d[\d,]*\.\d{2}(?!\d)|\b(?:us |american |australian |canadian )?dollars?\b|\beuros\b|\d ?euro\b/i;
const STERLING = /£|\bGBP\b|\bJEP\b|\bGGP\b|sterling|\bpounds?\b/i;

/** Every code there is (Jersey, Guernsey and Man print their own pounds). */
const CODES = new Set([...Intl.supportedValuesOf("currency"), "JEP", "GGP", "IMP"]);
/** The other codes are also words ("ALL", "TOP"): in a text they only count stuck to an amount. */
const OTHER_CODE = (() => {
  const codes = [...CODES].filter((code) => !["GBP", "JEP", "GGP", "IMP"].includes(code)).join("|");
  return new RegExp(`(?<![A-Za-z])(?:${codes}) ?\\d[\\d.,' ]*[.,]\\d{2}(?!\\d)|\\d[.,]\\d{2} ?(?:${codes})(?![A-Za-z])`);
})();
const FOREIGN_CODE = { test: (printed: string) => FOREIGN_CODE_KNOWN.test(printed) || OTHER_CODE.test(printed) };
/** Dollars with their country: "US$", "R$". */
const DOLLARS: Record<string, string> = { US: "USD", A: "AUD", AU: "AUD", NZ: "NZD", C: "CAD", CA: "CAD", S: "SGD", HK: "HKD", R: "BRL", MX: "MXN" };
/** What some countries print instead of a code. */
const LOCAL_NAME = /(?<![\p{L}])(?:kr|k\u010d|z\u0142|ft|lei|fr|rs|rm)(?![\p{L}])\.?/iu;
/** Another field copied in its place, or a way of saying there is none. */
const NO_CURRENCY = /\b(?:total|gst|vat|iva|tax|net|amount|invoice|date|due|no|not|none|null|unknown)\b|n\/a/i;
/**
 * What a reader answered as the currency, as its code: "£", "£138.80" and "Pounds" are GBP. A "$" alone stays "$" (it may
 * be of several countries), and what is not known here goes as it was read: the app stops anything that is not pounds, and
 * takes nothing at all for pounds. Null when it names none: a bare amount, or another field copied in its place.
 */
export function currencyCode(value: string | null | undefined): string | null {
  const text = value?.trim() ?? "";
  const code = /(?<![A-Za-z])[A-Za-z]{3}(?![A-Za-z])/g;
  const words = [...text.matchAll(code)].map(([word]) => word);
  const named = new Set(words.filter((word) => word === word.toUpperCase() || text.length === 3).map((word) => word.toUpperCase()).filter((word) => CODES.has(word)));
  if (named.size === 1) return [...named][0];
  if (named.size > 1) return text.slice(0, 40);
  if (/£|\bpounds?\b|\bsterling\b/i.test(text)) return "GBP";
  if (/€|\beuros?\b/i.test(text)) return "EUR";
  if (text.includes("$")) return DOLLARS[/(?<![A-Za-z])([A-Za-z]{1,2}) ?\$/.exec(text)?.[1].toUpperCase() ?? ""] ?? "$";
  const sign = /\p{Sc}/u.exec(text)?.[0] ?? LOCAL_NAME.exec(text)?.[0];
  if (sign) return sign;
  return /\p{L}/u.test(text) && !/\d/.test(text) && !NO_CURRENCY.test(text) ? text.slice(0, 40) : null;
}
/** How the app understands a printed date: day first with figures, or YYYY-MM-DD. */
const APP_DATE = /^(?:\d{4}-\d{2}-\d{2}|(\d{1,2})([/.-])\d{1,2}\2(?:\d{2}|\d{4}))$/;
/** A date as the app takes it: as printed when it understands that, else as YYYY-MM-DD ("5 Sep 2026" reached it as no date at all). Null when nobody can tell. */
export function dateForTheApp(value: string): string | null {
  const day = parseDate(value);
  return day && (APP_DATE.test(value.trim()) ? value.trim() : day);
}

/** Whether two answers name the same currency; a "$" is any of the dollars. */
export function sameCurrency(a: string, b: string): boolean {
  const [x, y] = [currencyCode(a), currencyCode(b)];
  if (x === null || y === null) return normaliseIdentifier(a) === normaliseIdentifier(b);
  const dollars = (code: string) => code === "$" || /^(?:USD|AUD|NZD|CAD|SGD|HKD)$/.test(code);
  return x === y || ((x === "$" || y === "$") && dollars(x) && dollars(y));
}

/**
 * Whether the paper was read as sterling although its own printed text shows another currency. The second model says
 * nothing of the currency and a "$" read as "£" passes every sum, so this alone keeps the invoice from counting as proven.
 */
export function currencyDenied(reference: string | null | undefined, printed: string): boolean {
  return !!reference && STERLING.test(reference) && foreignPrinted(printed);
}
/** Whether a text prints a currency that is not pounds. */
export const foreignPrinted = (printed: string) => FOREIGN_CODE.test(printed) || FOREIGN_SIGN.test(printed);
