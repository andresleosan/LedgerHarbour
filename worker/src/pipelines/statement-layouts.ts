// Deterministic reading of bank statement pages whose movements sit in a table
// with separate money-out and money-in columns (and usually a balance column),
// or with one column of signed amounts and a balance that proves the signs.
//
// The columns are found from the page's own header row ("Date | Details |
// Paid out | Paid in | Balance", with the usual variants) and from where each
// cell sits horizontally, never from a particular bank's design. Rows are
// grouped into movements: a movement may take several printed rows and ends
// on the row that carries its amount; a date is printed only on the first
// movement of a day and is inherited by the rest. The sign of a movement is
// its column; a balance followed by D, OD or DR (or printed with a minus) is
// overdrawn, CR is in credit. Balance brought forward / carried forward rows
// give the page's opening and closing balance.
//
// Anything the reader does not understand on a page (text in a money column,
// a movement without a date, two amounts in one row, rows left over before a
// new day) makes it give that page up: the caller then reads that page alone
// with the model, and keeps the other pages as read here. A lone mark (one
// character, or punctuation only) with no amount on its row is not a movement
// and is dropped. A page that opens in the middle of a day takes the date of
// the last day on the previous page, when that page was read here; where that
// date was printed is kept, so its evidence is looked for on that page. A
// page without a table heading in a document whose tables were read here
// (terms and conditions, say, even when its prose holds numbers such as
// "8.00am" or "1.25%") is left out when the balances on either side of it tie;
// when they do not, or cannot be told, it is held: never read as a statement
// page, returned without movements and with a warning for the owner to look
// at. Nothing else here decides whether the figures tie; that is checked
// afterwards from what was read.

import type { TextCell, TextRow } from "../types.ts";
import { balanceBreaks, uncheckedSigns } from "./balances.ts";

export interface LayoutLine {
  date: string;
  description: string;
  amount: string;
  balance: string;
}
export interface LayoutPage {
  openingBalance: string;
  closingBalance: string;
  lines: LayoutLine[];
}
/** The account summary printed before the movements; every value signed, as text. */
export interface LayoutSummary {
  page: number;
  opening: string | null;
  closing: string | null;
  /** Total money in and total money out, both without sign. */
  paidIn: string | null;
  paidOut: string | null;
}
export interface StatementLayout {
  /** One entry per page given; null where the page was not understood. */
  pages: (LayoutPage | null)[];
  /**
   * One entry per page given; true for a page with text but no table heading
   * whose neighbours' balances tie without it: it has no movements and is
   * left out of the reading.
   */
  skip: boolean[];
  /**
   * One entry per page given; for a page with text but no table heading that
   * is not skipped: "break" when the balances on either side of it are known
   * and differ, "unknown" when they cannot be told. Such a page is not read
   * as a statement page (it is not a table); null for every other page.
   */
  held: ("break" | "unknown" | null)[];
  /**
   * One entry per page given; the movements of a single column of amounts
   * whose sign no printed balance checks: the owner has to look at them.
   */
  unchecked: number[][];
  /**
   * One entry per page given; for a page read here whose first movements
   * took the date of a day printed on an earlier page: which page (index in
   * the pages given) printed it, and how many movements at the top took it.
   */
  carried: ({ from: number; lines: number } | null)[];
  periodStart: string;
  periodEnd: string;
  accountNumber: string;
  summary: LayoutSummary | null;
  /** Page 1 without its movement table: what the model may still be asked about. */
  headerText: string;
}

type Column = "date" | "details" | "out" | "in" | "amount" | "balance";
interface Header {
  row: number;
  at: Partial<Record<Column, TextCell>>;
}

const norm = (text: string) =>
  text
    .toLowerCase()
    .replace(/\(?(?:£|gbp)\)?/g, " ")
    .replace(/[^a-z ]/g, " ")
    .replace(/\s+/g, " ")
    .trim();

const HEADER_NAMES: Record<Column, RegExp> = {
  date: /^(?:(?:transaction|posting|value|entry) )?date$/,
  details: /^(?:payment )?(?:type and )?(?:details|description|particulars|narrative|transactions?|transaction (?:details|description)|payment details)$/,
  out: /^(?:paid out|money out|payments? out|amount out|debits?|withdrawn|withdrawals?|out)$/,
  in: /^(?:paid in|money in|payments? in|amount in|credits?|deposits?|received|in)$/,
  amount: /^(?:transaction )?amount$/,
  balance: /^(?:running )?balance$/,
};

// The same names with their spaces taken out, for headings whose letters come
// out of the PDF spaced apart ("Pay m e nt t y pe and de t ails").
const SQUASHED_NAMES = Object.fromEntries(
  Object.entries(HEADER_NAMES).map(([column, pattern]) => [column, new RegExp(pattern.source.replace(/ /g, ""))]),
) as Record<Column, RegExp>;

function findHeader(rows: TextRow[]): Header | null {
  for (const [row, { cells }] of rows.entries()) {
    const at: Header["at"] = {};
    for (const cell of cells) {
      const name = norm(cell.text);
      const squashed = name.replace(/ /g, "");
      for (const column of Object.keys(HEADER_NAMES) as Column[])
        if (!at[column] && (HEADER_NAMES[column].test(name) || SQUASHED_NAMES[column].test(squashed))) {
          at[column] = cell;
          break;
        }
    }
    if (!at.date || (at.details && at.details.x <= at.date.x)) continue;
    if (at.out && at.in && at.out !== at.in && at.date.x < at.out.x && at.date.x < at.in.x) {
      delete at.amount;
      return { row, at };
    }
    // One column with signs: only beside a balance, which has to prove them (see signsTie).
    if (!at.out && !at.in && at.amount && at.balance && at.date.x < at.amount.x && at.amount.x < at.balance.x) return { row, at };
  }
  return null;
}

// ---------------------------------------------------------------- values

const MONEY =
  /^(\()?([-+\u2212])?\s?(?:£|GBP)?\s?([-+\u2212])?((?:\d{1,3}(?:,\d{3})+|\d+)\.\d{2})(\))?(?:\s*(CR|DR|OD|D|-))?$/i;
const MARKER = /^(?:CR|DR|OD|D|-)$/i;

interface Money {
  /** Digits as printed, without sign or marker, e.g. "1,234.56". */
  digits: string;
  negative: boolean;
  pence: bigint;
}
export function readMoney(text: string, marker = ""): Money | null {
  const m = MONEY.exec(text.trim());
  if (!m || Boolean(m[1]) !== Boolean(m[5]) || (m[2] && m[3])) return null;
  const suffix = (m[6] ?? marker).toUpperCase();
  const sign = m[2] ?? m[3];
  const negative = Boolean(m[1] || (sign && sign !== "+")) || ["DR", "OD", "D", "-"].includes(suffix);
  const pence = BigInt(m[4].replace(/[,.]/g, ""));
  return { digits: m[4], negative, pence: negative ? -pence : pence };
}
const signed = (money: Money) => (money.negative ? "-" : "") + money.digits;

const MONTH =
  "(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)";
const DAY_DATE = new RegExp(
  "^(\\d{1,2}(?:st|nd|rd|th)?[ -]" + MONTH + "\\.?(?:[ -](?:\\d{4}|\\d{2}))?|\\d{1,2}[/.-]\\d{1,2}(?:[/.-](?:\\d{4}|\\d{2}))?)(?=\\s|$)",
  "i",
);
const MONTHS = "jan feb mar apr may jun jul aug sep oct nov dec".split(" ");

/** A printed date as day, month and (maybe) year; null when it is not one. */
function dateParts(text: string) {
  const t = text.trim().toLowerCase();
  let m = /^(\d{1,2})(?:st|nd|rd|th)?[ -]([a-z]+)\.?(?:[ -](\d{4}|\d{2}))?$/.exec(t);
  if (m) {
    const month = MONTHS.indexOf(m[2].slice(0, 3)) + 1;
    if (!month || !new RegExp("^" + MONTH + "$").test(m[2])) return null;
    return { day: +m[1], month, year: m[3] ? year(m[3]) : null };
  }
  m = /^(\d{1,2})[/.-](\d{1,2})(?:[/.-](\d{4}|\d{2}))?$/.exec(t);
  if (m && +m[2] >= 1 && +m[2] <= 12)
    return { day: +m[1], month: +m[2], year: m[3] ? year(m[3]) : null };
  return null;
}
const year = (text: string) => (text.length === 2 ? 2000 + +text : +text);

// ---------------------------------------------------------------- one page

const OPENING = /\b(?:brought forward|balance forward|opening balance|start(?:ing)? balance|previous balance|balance at start)\b/;
const CLOSING = /\b(?:carried forward|closing balance|end(?:ing)? balance|balance at end|new balance)\b/;

interface Placed {
  cell: TextCell;
  money: Money | null;
}

/** Text waiting for an amount that is only a stray mark: at most one letter or digit. */
const strayMark = (pending: string[]) => pending.join("").replace(/[^a-z0-9]/gi, "").length <= 1;

/**
 * Reads the movement table of one page; null when the page is not understood.
 * `carriedDate` is the last day of the previous page, for movements printed
 * before this page's first date; without it such a movement is not understood.
 */
export function readLayoutPage(rows: TextRow[], carriedDate = ""): LayoutPage | null {
  return readPage(rows, carriedDate)?.page ?? null;
}

interface PageRead {
  page: LayoutPage;
  lastDate: string;
  /** Movements at the top that took `carriedDate`, before the page's first printed date. */
  inherited: number;
  /** Whether the page prints a date of its own. */
  printed: boolean;
  /** Its amounts are in one column, where only their sign tells money in from money out. */
  signs: boolean;
}

function readPage(rows: TextRow[], carriedDate: string): PageRead | null {
  const header = findHeader(rows);
  if (!header) return null;
  const { at } = header;
  const money = (["out", "in", "amount", "balance"] as const).filter((c) => at[c]);
  const moneyStart = Math.min(...money.map((c) => at[c]!.x));
  const detailsStart = at.details?.x ?? at.date!.right + 2;
  const page: LayoutPage = { openingBalance: "", closingBalance: "", lines: [] };
  let date = carriedDate;
  let printed = false;
  let inherited = 0;
  let pending: string[] = [];
  const done = (): PageRead | null => {
    withOpening(page, rows.slice(0, header.row));
    return at.amount && !signsTie(page) ? null : { page, lastDate: date, inherited, printed, signs: !!at.amount };
  };
  const columnOf = (cell: TextCell) => {
    // An amount belongs to the money column it overlaps most, or else the nearest.
    let best: (typeof money)[number] = money[0];
    let score = -Infinity;
    for (const c of money) {
      const h = at[c]!;
      const overlap = Math.min(cell.right, h.right) - Math.max(cell.x, h.x);
      const s = overlap > 0 ? overlap : -Math.abs((cell.x + cell.right) / 2 - (h.x + h.right) / 2);
      if (s > score) [best, score] = [c, s];
    }
    return best;
  };
  for (const row of rows.slice(header.row + 1)) {
    const text: string[] = [];
    const amounts: { column: (typeof money)[number]; money: Money }[] = [];
    let rowDate = "";
    const placed: Placed[] = row.cells.map((cell) => ({ cell, money: null }));
    for (const [i, p] of placed.entries()) {
      const { cell } = p;
      const inMoney = cell.right > moneyStart - 1 && cell.x > detailsStart;
      if (inMoney && MARKER.test(cell.text.trim())) {
        const before = amounts.at(-1);
        const attached = before && placed[i - 1]?.money === before.money;
        // A lone dash is an empty column; a lone D or CR belongs to nothing.
        if (!attached && cell.text.trim() === "-") continue;
        if (!attached) return null;
        const again = readMoney(placed[i - 1].cell.text, cell.text);
        if (!again) return null;
        before.money = placed[i - 1].money = again;
        continue;
      }
      const value = inMoney ? readMoney(cell.text) : null;
      if (value) {
        p.money = value;
        amounts.push({ column: columnOf(cell), money: value });
        continue;
      }
      if (cell.x >= moneyStart - 1) {
        // Only punctuation may stand alone in a money column.
        if (/[a-z0-9]/i.test(cell.text)) return null;
        continue;
      }
      if (cell.x < detailsStart - 1 && !rowDate && !text.length) {
        const found = DAY_DATE.exec(cell.text.trim());
        if (found && dateParts(found[1])) {
          rowDate = found[1];
          const rest = cell.text.trim().slice(found[0].length).trim();
          if (rest) text.push(rest);
          continue;
        }
      }
      text.push(cell.text.trim());
    }
    const words = norm(text.join(" "));
    if (rowDate) {
      // A new day: whatever was waiting for an amount was not a movement. A
      // stray mark is dropped; anything longer is not understood.
      if (pending.length && !strayMark(pending)) return null;
      pending = [];
      date = rowDate;
      printed = true;
    }
    const flows = amounts.filter((a) => a.column !== "balance");
    const balances = amounts.filter((a) => a.column === "balance");
    if (OPENING.test(words) || CLOSING.test(words)) {
      // The balance is in its own column, or else the last amount on the row.
      const value = (balances.at(-1) ?? amounts.at(-1))?.money;
      if (pending.length && strayMark(pending)) pending = [];
      if (!value || pending.length || amounts.length > 1) return null;
      if (CLOSING.test(words)) {
        page.closingBalance = signed(value);
        return done();
      }
      if (page.lines.length || page.openingBalance) return null;
      page.openingBalance = signed(value);
      continue;
    }
    pending.push(...text);
    if (flows.length > 1 || balances.length > 1) return null;
    if (flows.length) {
      if (!date) return null;
      if (!printed) inherited++;
      const flow = flows[0];
      const digits = flow.money.digits;
      page.lines.push({
        date,
        description: pending.join(" ").replace(/\s+/g, " ").trim(),
        amount: flow.column === "amount" ? signed(flow.money) : (flow.column === "out" ? "-" : "") + digits,
        balance: balances.length ? signed(balances[0].money) : "",
      });
      pending = [];
    } else if (balances.length) {
      const last = page.lines.at(-1);
      if (!last || last.balance || pending.length) return null;
      last.balance = signed(balances[0].money);
    }
  }
  // No closing row: rows after the last amount (a footer) are not movements.
  return page.lines.length || page.openingBalance ? done() : null;
}

/** The last day in the date column of a table; "" when there is no table, or it prints none. */
function lastDatePrinted(rows: TextRow[]): string {
  const header = findHeader(rows);
  if (!header) return "";
  const details = header.at.details?.x ?? header.at.date!.right + 2;
  let last = "";
  for (const { cells } of rows.slice(header.row + 1)) {
    if (CLOSING.test(norm(cells.map((c) => c.text).join(" ")))) break;
    const day = cells[0] && cells[0].x < details - 1 ? DAY_DATE.exec(cells[0].text.trim())?.[1] : undefined;
    if (day && dateParts(day)) last = day;
  }
  return last;
}

/**
 * In a single column of amounts the sign is all there is to tell money in from money out, and some banks print none: the
 * page is only understood when its balances tie (see `unchecked` for the movements that no balance reaches).
 */
function signsTie(page: LayoutPage) {
  return page.lines.length > (page.openingBalance ? 0 : 1) && page.lines.some((line) => line.balance) && !balanceBreaks({ page: 1, ...page }).length;
}

/** Some layouts print the opening balance above the column headings. */
function withOpening(page: LayoutPage, above: TextRow[]) {
  if (page.openingBalance) return page;
  for (const row of above) {
    const cells = row.cells.map((c) => c.text.trim());
    let marker = "";
    if (cells.length > 1 && MARKER.test(cells.at(-1)!)) marker = cells.pop()!;
    const value = cells.length > 1 ? readMoney(cells.at(-1)!, marker) : null;
    const label = norm(cells.slice(0, -1).join(" "));
    if (value && OPENING.test(label) && !cells.slice(0, -1).some((c) => readMoney(c))) {
      page.openingBalance = signed(value);
      break;
    }
  }
  return page;
}

// ---------------------------------------------------------------- document

const DATE_TOKEN =
  "\\d{1,2}(?:st|nd|rd|th)?\\s+[a-z]{3,9}\\.?(?:\\s+\\d{4}|\\s+\\d{2}(?!\\d))?|\\d{1,2}[/.-]\\d{1,2}[/.-](?:\\d{4}|\\d{2})";
const PERIOD = new RegExp("(" + DATE_TOKEN + ")\\s+(?:to|until|-|\u2013)\\s+(" + DATE_TOKEN + ")", "i");

/** "3 August to 2 September 2026": a start printed without its year takes the end's. */
export function findPeriod(rows: TextRow[]): { start: string; end: string } | null {
  for (const row of rows) {
    const m = PERIOD.exec(row.cells.map((c) => c.text).join(" "));
    if (!m) continue;
    const start = dateParts(m[1]);
    const end = dateParts(m[2]);
    if (!start || !end || end.year === null) continue;
    let startText = m[1].trim();
    if (start.year === null)
      startText += " " + (start.month > end.month ? end.year - 1 : end.year);
    return { start: startText, end: m[2].trim() };
  }
  return null;
}

const SUMMARY: [keyof Omit<LayoutSummary, "page">, RegExp][] = [
  ["opening", OPENING],
  ["closing", CLOSING],
  ["paidIn", /\b(?:(?:payments?|money|paid|total) in|total credits?|credits|deposits)\b/],
  ["paidOut", /\b(?:(?:payments?|money|paid|total) out|total debits?|debits|withdrawals)\b/],
];

/**
 * Labelled amounts before the movement table: opening, money in, money out,
 * closing. Labels are recognised by their words; when they are not, four
 * amounts on consecutive rows are taken in that order only if they add up
 * (opening + in - out = closing).
 */
function findSummary(rows: TextRow[], page: number): LayoutSummary | null {
  const summary: LayoutSummary = { page, opening: null, closing: null, paidIn: null, paidOut: null };
  const found: { row: number; value: Money }[] = [];
  for (const [index, row] of rows.entries()) {
    const cells = row.cells.map((c) => c.text.trim());
    let marker = "";
    if (cells.length > 1 && MARKER.test(cells.at(-1)!)) marker = cells.pop()!;
    const value = cells.length > 1 ? readMoney(cells.at(-1)!, marker) : null;
    if (!value || cells.slice(0, -1).some((c) => readMoney(c))) continue;
    found.push({ row: index, value });
    const label = norm(cells.slice(0, -1).join(" "));
    const named = SUMMARY.find(([, pattern]) => pattern.test(label));
    if (named && summary[named[0]] === null) summary[named[0]] = signed(named[0].startsWith("paid") ? { ...value, negative: false } : value);
  }
  if (!(summary.opening && summary.closing && summary.paidIn && summary.paidOut))
    for (let i = 0; i + 3 < found.length; i++) {
      const [a, b, c, d] = found.slice(i, i + 4);
      if (d.row - a.row !== 3) continue;
      const abs = (v: bigint) => (v < 0n ? -v : v);
      if (a.value.pence + abs(b.value.pence) - abs(c.value.pence) !== d.value.pence) continue;
      return {
        page,
        opening: signed(a.value),
        paidIn: b.value.digits,
        paidOut: c.value.digits,
        closing: signed(d.value),
      };
    }
  return summary.opening || summary.closing || summary.paidIn || summary.paidOut
    ? summary
    : null;
}

/** An account number printed beside a sort code, or after "account number". */
function findAccount(rows: TextRow[]) {
  for (const row of rows) {
    const cells = row.cells.map((c) => c.text.trim());
    const sort = cells.findIndex((c) => /^\d{2}-\d{2}-\d{2}$/.test(c));
    if (sort >= 0 && /^\d{6,10}$/.test(cells[sort + 1] ?? "")) return cells[sort + 1];
    const label = cells.findIndex((c) => /\baccount (?:no|number)\b/i.test(c));
    if (label >= 0) {
      const value = cells.slice(label + 1).find((c) => /^\d{6,12}$/.test(c));
      if (value) return value;
    }
  }
  return "";
}

// A short row naming a date column and a money column, in any layout: the
// heading of a table this reader may not know ("Date Description Amount Balance").
const ANY_HEADING =
  /\bdate\b.*\b(?:balance|amount|paid (?:out|in)|money (?:out|in)|debits?|credits?|withdrawals?|deposits?)\b/;
const anyHeading = (row: TextRow) => {
  const words = norm(row.cells.map((c) => c.text).join(" "));
  return words.split(" ").length <= 10 && ANY_HEADING.test(words);
};

/** A page with text but no movement table heading of any kind. */
function withoutTable(rows: TextRow[] | null | undefined) {
  return Boolean(
    rows?.some((r) => r.cells.some((c) => c.text.trim())) && !findHeader(rows!) && !rows!.some(anyHeading),
  );
}

/**
 * Pages without a table heading, in a document whose tables were read here.
 * Each one is left out when the balance before it (the previous page's
 * carried forward, or the summary's opening balance) equals the balance
 * after it (the next page's brought forward, or the summary's closing
 * balance), both read here, whatever numbers its prose holds. Otherwise it
 * is held: "break" when both balances are known and differ, "unknown" when
 * one of them is not.
 */
function pagesWithoutTable(
  pages: { rows?: TextRow[] | null }[],
  read: (LayoutPage | null)[],
  summary: LayoutSummary | null,
): { skip: boolean[]; held: StatementLayout["held"] } {
  const candidate = pages.map((p, i) => !read[i] && withoutTable(p.rows));
  const pence = (text: string | null | undefined) => (text?.trim() ? (readMoney(text)?.pence ?? null) : null);
  const ties = candidate.map((is, i) => {
    if (!is) return null;
    let before = i - 1;
    while (before >= 0 && candidate[before]) before--;
    let after = i + 1;
    while (after < pages.length && candidate[after]) after++;
    const from = before >= 0 ? (read[before] ? pence(read[before]!.closingBalance) : null) : pence(summary?.opening);
    const to = after < pages.length ? (read[after] ? pence(read[after]!.openingBalance) : null) : pence(summary?.closing);
    return from === null || to === null ? ("unknown" as const) : from === to ? ("ties" as const) : ("break" as const);
  });
  return {
    skip: ties.map((t) => t === "ties"),
    held: ties.map((t) => (t === "break" || t === "unknown" ? t : null)),
  };
}

/**
 * Reads every page it can. Null when no page has a recognised table: the
 * document is then read by the model as before.
 */
export function readStatementLayout(
  pages: { page: number; rows?: TextRow[] | null }[],
): StatementLayout | null {
  // A day may run on from one page to the next, when the previous page was read.
  // Where the carried day was printed: the page whose evidence holds its date.
  let carried = "";
  let printedOn = -1;
  let closed = "";
  const unchecked: StatementLayout["unchecked"] = [];
  const carriedFrom: StatementLayout["carried"] = [];
  const read = pages.map((p, i) => {
    const found = p.rows ? readPage(p.rows, carried) : null;
    carriedFrom.push(found?.inherited && printedOn >= 0 ? { from: printedOn, lines: found.inherited } : null);
    // A page left to the model still says in which day it ends.
    const lastDate = found ? found.lastDate : lastDatePrinted(p.rows ?? []);
    if (found ? found.printed : lastDate) printedOn = i;
    else if (!found) printedOn = -1;
    carried = lastDate;
    unchecked.push(found?.signs ? uncheckedSigns({ page: 1, ...found.page }, closed) : []);
    closed = found ? found.page.closingBalance || found.page.lines.at(-1)?.balance || "" : "";
    return found?.page ?? null;
  });
  if (!read.some(Boolean)) return null;
  // Rows before the first table on the first page that has one.
  const first = read.findIndex(Boolean);
  const firstRows = pages[first].rows!;
  const headerRow = findHeader(firstRows)!.row;
  const before = firstRows.slice(0, headerRow);
  const page1 = pages[0].rows ?? [];
  const period = findPeriod(page1) ?? findPeriod(firstRows);
  const tableEnd = firstRows.findIndex(
    (r, i) => i > headerRow && CLOSING.test(norm(r.cells.map((c) => c.text).join(" "))),
  );
  const outside =
    first === 0
      ? [...before, ...(tableEnd >= 0 ? firstRows.slice(tableEnd + 1) : [])]
      : page1;
  const summary = findSummary(before, pages[first].page);
  return {
    pages: read,
    ...pagesWithoutTable(pages, read, summary),
    unchecked,
    carried: carriedFrom,
    periodStart: period?.start ?? "",
    periodEnd: period?.end ?? "",
    accountNumber: findAccount(page1) || findAccount(firstRows),
    summary,
    headerText: outside
      .map((r) => r.cells.map((c) => c.text).join("   "))
      .join("\n")
      .slice(0, 3000),
  };
}
