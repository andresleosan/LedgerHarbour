import type { StatementReadingOutput } from "../contract.ts";
import { UnreadableDocumentError } from "../types.ts";
import {
  amountInEvidence,
  dateInEvidence,
  detectDecimalMark,
  pageEvidence,
  parseAmount,
  parseDate,
  parseMonthDay,
  sameValue,
  type DecimalMark,
} from "./evidence.ts";

export type StatementPart = Omit<StatementReadingOutput, "warnings">;
/** `line` is the index in the page's lines; null means the page itself. */
export interface PageIssue {
  line: number | null;
  code: "not_in_document" | "balance_mismatch";
}
export interface PageCheck {
  issues: PageIssue[];
  /** True when the rows were taken from the PDF text instead of the model. */
  fromText: boolean;
}

const pounds = /^[+-]?(?:\d+|\d{1,3}(?:,\d{3})+)\.\d{2}$/;

// Prefer the literal PDF columns only for layouts we can identify unambiguously.
function takeKnownLayout(part: StatementPart, rows: string[]) {
  const page = part.pages[0];
  const header = rows.findIndex((r) =>
    /^date\s+description\s+amount\s+balance$/i.test(r),
  );
  const start = rows
    .find((r) => /^opening balance\s+(?:GBP\s+)?[+\d-]/i.test(r))
    ?.split(/\s+/)
    .at(-1);
  const end = rows.findIndex((r) =>
    /^closing balance\s+(?:GBP\s+)?[+\d-]/i.test(r),
  );
  if (header < 0 || !start || end <= header || !pounds.test(start)) return false;
  const closing = rows[end].trim().split(/\s+/).at(-1)!;
  const lines = rows.slice(header + 1, end).map((r) => r.trim().split(/\s{2,}/));
  if (
    !pounds.test(closing) ||
    !lines.length ||
    !lines.every(
      (c) =>
        c.length === 4 &&
        /^\d{1,2}\/\d{1,2}\/\d{4}$/.test(c[0]) &&
        pounds.test(c[2]) &&
        pounds.test(c[3]),
    )
  )
    return false;
  page.lines = lines.map(([date, description, amount, balance]) => ({
    date,
    description,
    amount,
    balance,
  }));
  part.openingBalance = page.openingBalance = start;
  part.closingBalance = page.closingBalance = closing;
  return true;
}

function amountOrNull(value: string, mark: DecimalMark = ".") {
  return value.trim() ? parseAmount(value, mark) : null;
}

/**
 * Running balance in integer pence. Returns where it stops tying: the line
 * whose printed balance differs, or null for the page's closing balance.
 * After a break the printed balance is taken as the new start, so each break
 * is reported once. Newest-first pages that tie in that order are accepted,
 * unless their dates go up, or nothing but that order says so: two equal
 * payments out also tie backwards, as payments in.
 */
export function balanceBreaks(
  page: StatementPart["pages"][number],
  lineBalances = true,
  mark: DecimalMark = ".",
): (number | null)[] {
  const amounts = page.lines.map((l) => amountOrNull(l.amount, mark));
  const balances = page.lines.map((l) =>
    lineBalances ? amountOrNull(l.balance, mark) : null,
  );
  const opening = amountOrNull(page.openingBalance, mark);
  const closing = amountOrNull(page.closingBalance, mark);
  const breaks: (number | null)[] = [];
  let running = opening;
  amounts.forEach((amount, i) => {
    const printed = balances[i];
    const expected = running !== null && amount !== null ? running + amount : null;
    if (expected !== null && printed !== null && expected !== printed)
      breaks.push(i);
    running = printed ?? expected;
  });
  if (closing !== null && running !== null && running !== closing)
    breaks.push(null);
  if (!breaks.length || [...balances, ...amounts].some((v) => v === null) || amounts.length < 2)
    return breaks;
  const n = amounts.length;
  const [first, last] = [page.lines[0].date, page.lines[n - 1].date].map((date) => parseDate(date) ?? parseMonthDay(date));
  const newestFirst = first && last && first.length === last.length && first !== last ? first > last : opening !== null || closing !== null;
  const reversed =
    newestFirst &&
    amounts.every(
      (amount, i) => i === n - 1 || balances[i + 1]! + amount! === balances[i],
    ) &&
    (opening === null || balances[n - 1]! - amounts[n - 1]! === opening) &&
    (closing === null || balances[0] === closing);
  return reversed ? [] : breaks;
}

/**
 * The movements whose sign no printed balance checks, on a page that ties: those before the first balance known, and those
 * after the last one. `before` is the balance the page before it closed with, for a page that prints none at the top.
 */
export function uncheckedSigns(page: StatementPart["pages"][number], before = "", mark: DecimalMark = "."): number[] {
  const value = (text: string) => amountOrNull(text, mark);
  const [opening, closing] = [value(page.openingBalance), value(page.closingBalance)];
  const walk = (order: number[]) => {
    let known = opening ?? null;
    let waiting: number[] = [];
    const unchecked: number[] = [];
    const reach = (balance: bigint) => {
      const sum = waiting.reduce((total, i) => total + (value(page.lines[i].amount) ?? 0n), 0n);
      const from = known ?? value(before);
      if (from === null || from + sum !== balance) unchecked.push(...waiting);
      known = balance;
      waiting = [];
    };
    for (const i of order) {
      waiting.push(i);
      const balance = value(page.lines[i].balance);
      if (balance !== null) reach(balance);
    }
    if (closing !== null) reach(closing);
    return [...unchecked, ...waiting].sort((a, b) => a - b);
  };
  const order = page.lines.map((_, i) => i);
  const forward = walk(order);
  // Newest first, each balance is the one after its movement all the same.
  const backward = balanceBreaks(page, true, mark).length ? forward : walk(order.reverse());
  return backward.length < forward.length ? backward : forward;
}

/**
 * A text layer often loses which column an amount sat in ("Paid out" or "Paid
 * in"), so the model guesses its sign (measured: every movement of a page came
 * back negative). The printed balances say which it is. With a balance on
 * every row, signs are changed only when the whole page then ties exactly:
 * from the opening balance, through every printed row balance, to the closing
 * balance. Without row balances, one sign is changed only when it is the only
 * one that makes the opening and closing balances tie. Digits are never
 * changed. Returns how many signs were changed; 0 leaves the page untouched.
 */
export function repairSignsFromBalances(
  page: StatementPart["pages"][number],
  mark: DecimalMark = ".",
): number {
  const opening = amountOrNull(page.openingBalance, mark);
  const closing = amountOrNull(page.closingBalance, mark);
  if (opening === null || !page.lines.length) return 0;
  const amounts = page.lines.map((l) => amountOrNull(l.amount, mark));
  if (amounts.some((a) => a === null)) return 0;
  // Pages without row balances: only the closing balance can say. One sign
  // is changed, and only when exactly one row's sign explains the difference.
  if (page.lines.every((l) => !l.balance.trim())) {
    if (closing === null) return 0;
    const gap = closing - amounts.reduce((sum, a) => sum! + a!, opening)!;
    if (gap === 0n) return 0;
    const fits = amounts.flatMap((a, i) => (-2n * a! === gap ? [i] : []));
    if (fits.length !== 1) return 0;
    page.lines[fits[0]].amount = flipSign(page.lines[fits[0]].amount);
    return 1;
  }
  const signed: string[] = [];
  let running = opening;
  for (const line of page.lines) {
    const amount = amountOrNull(line.amount, mark);
    const balance = amountOrNull(line.balance, mark);
    if (amount === null || balance === null) return 0;
    if (running + amount === balance) signed.push(line.amount);
    else if (running - amount === balance) signed.push(flipSign(line.amount));
    else return 0;
    running = balance;
  }
  if (closing !== null && running !== closing) return 0;
  let changed = 0;
  page.lines.forEach((line, i) => {
    if (signed[i] !== line.amount) changed++;
    line.amount = signed[i];
  });
  return changed;
}

function flipSign(value: string) {
  const v = value.trim();
  if (v.startsWith("-")) return v.slice(1).trim();
  if (v.startsWith("+")) return "-" + v.slice(1).trim();
  return "-" + v;
}

/**
 * Checks one page read by the model. Rows of a recognised text layout replace
 * the model's rows. Values that are not amounts, or that are missing from the
 * page text, give `not_in_document`; a running balance that stops tying gives
 * `balance_mismatch`. Nothing here rejects the document. `carried` names the
 * first lines whose date was printed on an earlier page (a day that runs on
 * from it) and that page's text: their date is looked for there.
 */
export function checkStatementPage(
  part: StatementPart,
  text: string | null,
  options: {
    lineBalances?: boolean;
    mark?: DecimalMark;
    carried?: { lines: number; text: string | null } | null;
  } = {},
): PageCheck {
  const page = part.pages[0];
  const fromText = text !== null && takeKnownLayout(part, text.split("\n"));
  // Rows taken from a recognised layout are always written in pounds and pence.
  const mark = fromText ? "." : (options.mark ?? ".");
  const evidence = text !== null && !fromText ? pageEvidence(text, mark) : null;
  const carried = options.carried;
  const carriedEvidence =
    evidence && carried?.text != null ? pageEvidence(carried.text, mark) : null;
  const issues: PageIssue[] = [];
  const flag = (line: number | null, code: PageIssue["code"]) => {
    if (!issues.some((i) => i.line === line && i.code === code))
      issues.push({ line, code });
  };
  const money = (value: string, required = false) =>
    value.trim()
      ? parseAmount(value, mark) !== null &&
        (!evidence || amountInEvidence(evidence, value))
      : !required;
  for (const value of [
    part.openingBalance,
    part.closingBalance,
    page.openingBalance,
    page.closingBalance,
  ])
    if (!money(value)) flag(null, "not_in_document");
  page.lines.forEach((line, i) => {
    if (
      !money(line.amount, true) ||
      !money(line.balance) ||
      (evidence &&
        line.date.trim() &&
        !dateInEvidence(evidence, line.date) &&
        !(carriedEvidence && i < carried!.lines && dateInEvidence(carriedEvidence, line.date)))
    )
      flag(i, "not_in_document");
  });
  // Rows taken from the text always carry their balances, so those always count.
  for (const line of balanceBreaks(page, fromText || (options.lineBalances ?? true), mark))
    flag(line, "balance_mismatch");
  return { issues, fromText };
}

/** The strict form: any finding, without per-line balances, rejects the page. */
export function verifyStatementPage(part: StatementPart, text: string | null) {
  if (checkStatementPage(part, text, { lineBalances: false }).issues.length)
    throw new UnreadableDocumentError();
}

const BALANCE_ROW =
  /^(?:(?:opening|closing|start(?:ing)?|end(?:ing)?|previous|new) balance|(?:balance )?(?:brought|carried) forward|balance (?:[bc]\/f|at (?:start|end)(?: of (?:page|day|period))?))$/i;
/**
 * The dated "Opening balance" and "Closing balance" rows of a page are not movements, but the model copies them from a
 * photo as if they were, with no amount, and a good statement then never ties (measured, 2 of 2). Only a row with that
 * text, no amount and exactly the page's own opening or closing balance is left out: nothing is lost with it.
 */
export function withoutBalanceRows(part: StatementPart): StatementPart {
  const page = part.pages[0];
  if (!page) return part;
  const mark = detectDecimalMark(page.openingBalance, page.closingBalance, ...page.lines.map((l) => l.balance));
  const known = [page.openingBalance, page.closingBalance, part.openingBalance, part.closingBalance].filter((v) => v.trim());
  const lines = page.lines.filter(
    (l) => l.amount.trim() || !BALANCE_ROW.test(l.description.trim().replace(/\s+/g, " ")) || !known.some((v) => sameValue("amount", v, l.balance, mark)),
  );
  return lines.length === page.lines.length ? part : { ...part, pages: [{ ...page, lines }] };
}
