/**
 * A random year from a seed: real operations through the route handlers, with invented data, against a small independent model of what
 * the books must say. After every step the invariants are checked. Nothing here asks the application for an expected value.
 */
import { ledgerDepsFrom } from "../../src/modules/ledger/ledger-deps";
import { ledgerGaps } from "../../src/modules/ledger/ledger-posting";
import { openBooks, type OpenBooks } from "./books";
import { createWorld, pinDate, type AcceptanceMode, type World } from "./harness";
import { approvePurchase, csvOf, enterPurchase, issueCredit, issueSale, openItems, reviewPurchase, trialBalance, type OpenItem, type StatementLine } from "./s2-flows";

export interface Lab { w: World; books: OpenBooks; bankKey: string; cashKey: string }

/** A sole trader's empty 2026 year, seen from December. `gst` registers it from July, on the invoice scheme. */
export async function lab(mode: AcceptanceMode, gst: boolean): Promise<Lab> {
  pinDate("2026-12-20T10:00:00Z");
  const w = await createWorld(mode, "random-year");
  const books = await openBooks(w, gst ? "S2" : "S1");
  if (gst) await w.ok("PUT", `${w.base}/profile`, { identifiers: { gstNumber: "R-GST-1", tin: "R-TIN-1" } });
  // Wages and what goes to the authorities have rules of their own, as in any business that paid them before it had pay runs: they must not file the cost of a run again.
  for (const text of Object.values(SAID)) await w.ok("POST", `${w.base}/bank/rules`, { descriptionContains: text, headingId: books.headings["Staff costs"] });
  // Loads the registry through a bank route first: under the session and persistence mocks, PostgreSQL's open items need it (see s2-book.test.ts).
  await w.ok("GET", `${w.base}/bank/open-items`);
  return { w, books, bankKey: `bank:${books.bankAccountId}`, cashKey: `bank:${books.cashAccountId}` };
}

/** Whether a line of that day may be the pay of a run paid on the other: from the first day of its month to a year after. */
const nearRun = (runDate: string, date: string) => date >= `${runDate.slice(0, 7)}-01` && Date.parse(date) - Date.parse(runDate) <= 365 * 86_400_000;

/** The GST inside a gross amount at 5%. */
const tax = (grossPence: number) => Math.round((grossPence * 5) / 105);

interface EntryView { id: string; sourceKind: string; sourceId: string; reversesEntryId: string | null; lines: Array<{ account: string; debitPence: number; creditPence: number }> }
const journal = (l: Lab) => l.w.ok<EntryView[]>("GET", `${l.w.base}/ledger/journal`);

/** Closing balance of every account that is not nil. */
async function tb(l: Lab): Promise<Record<string, number>> {
  return Object.fromEntries((await trialBalance(l.w, "2026-01-01", "2027-12-31")).map((row) => [row.account.key, row.closingPence]).filter(([, pence]) => pence !== 0));
}

interface MovementView { id: string; narrative: string; amount: string }
const listed = (l: Lab) => l.w.ok<MovementView[]>("GET", `${l.w.base}/movements?yearId=${l.books.yearId}`);

function importCsv(l: Lab, start: string, end: string, lines: StatementLine[], openingPence: number) {
  const closingPence = openingPence + lines.reduce((sum, line) => sum + line.amountPence, 0);
  return l.w.call<{ imported?: number }>("POST", `${l.w.base}/statement-imports`, { accountId: l.books.bankAccountId, csv: csvOf(lines), period: { start, end, openingPence, closingPence } });
}

export function rng(seed: number) {
  let state = seed >>> 0;
  const next = () => { state = (state + 0x6d2b79f5) >>> 0; let t = state; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const int = (from: number, to: number) => from + Math.floor(next() * (to - from + 1));
  return { next, int, pick: <T>(list: readonly T[]): T => list[int(0, list.length - 1)], chance: (p: number) => next() < p };
}
export type Rng = ReturnType<typeof rng>;

interface Purchase { id: string; kind: "invoice" | "credit_note"; gross: number; gst: number; date: string; state: "approved" | "void" | "review"; approvedAt: string; /** The line its last approval joined it to. */ joined?: string; /** The line that paid all of it when it was taken back to review. */ left?: string; /** The bank had paid it when it left the books, and not by one line alone. */ byLines?: boolean; payment: "unpaid" | "paid" | "private"; paidPence: number; paidOn: string | null }
interface Sale { id: string; gross: number; net: number; gst: number; date: string; credited: number; creditedGst: number; void: boolean }
interface Taking { id: string; gross: number; gst: number; void: boolean; movementId: string | null; method: string }
interface Payout { id: string; payout: number; fees: number; refunds: number; gst: number; void: boolean }
interface Moved { id: string; pence: number; from: "bank" | "cash"; live: boolean }
interface Pay { id: string; period: string; gross: number; net: number; itis: number; contributions: number; state: "draft" | "posted" | "void" }
interface Line { id: string; narrative: string; pence: number; date: string; account: "bank" | "cash"; state: "waiting" | "category" | "owner" | "allocated" | "deleted" | "loan"; loan?: { id: string; capital: number }; gst: number; items: Array<{ source: string; id: string; pence: number }>; statement: boolean; /** The GST of the category it had when a paper joined it: it goes back to that one. */ filed?: number; /** What its items leave of it has a category, with this GST in `gst`. */ rest?: boolean }

/** What a pay run leaves to be paid, as the bank calls it. */
const SAID: Record<string, string> = { net_pay: "WAGES", itis_payment: "REVENUE JERSEY ITIS", contributions_payment: "SOCIAL SECURITY JSY" };

export class Machine {
  readonly log: string[] = [];
  private n = 0;
  private purchases: Purchase[] = [];
  private sales: Sale[] = [];
  private lines: Line[] = [];
  private takings: Taking[] = [];
  private payouts: Payout[] = [];
  private transfers: Moved[] = [];
  private pays: Pay[] = [];
  private loans: Array<{ id: string; principal: number }> = [];
  private employee: string | null = null;
  private locked = new Set<string>();
  private balance = 0; // what the bank's own statement says
  private month = 1;
  private registered: boolean;

  constructor(private readonly l: Lab, private readonly r: Rng, gst: boolean) { this.registered = gst; }

  private day(month = this.r.int(1, 12)): string { return `2026-${String(month).padStart(2, "0")}-${String(this.r.int(1, 28)).padStart(2, "0")}`; }
  private isLocked(date: string) { return this.locked.has(date.slice(0, 7)); }
  private gstOf(gross: number, date: string) { return this.registered && date >= "2026-07-01" ? tax(gross) : 0; }
  private id() { this.n += 1; return `R${this.n}`; }
  private async call(method: "GET" | "POST" | "PATCH" | "PUT" | "DELETE", path: string, body?: unknown) { return this.l.w.call<Record<string, unknown>>(method, path, body); }
  private get base() { return this.l.w.base; }

  private allocatedTo(source: string, id: string) { return this.lines.flatMap((line) => line.items).filter((item) => item.source === source && item.id === id).reduce((sum, item) => sum + item.pence, 0); }

  // ------------------------------------------------------------ operations: each answers what it did, or null when there was nothing to do

  private ops: Array<[number, string, () => Promise<string | null>]> = [
    [10, "purchase", async () => {
      const key = this.id(); const date = this.day(); const gross = this.r.int(100, 24_000);
      const gst = this.gstOf(gross, date);
      const credit = this.r.chance(0.15);
      const { invoiceId } = await enterPurchase(this.l.w, this.l.books, { key: `${key}-${Date.now()}`, supplier: this.r.pick(["Pier Supplies", "Quay Foods", "Reef Print"]), invoiceNumber: key, date, codings: [{ heading: this.r.pick(["Stock bought", "Phone", "Premises"]), grossPence: gross, treatment: "standard" }] }, gst);
      if (credit) await this.l.w.ok("PATCH", `/api/invoices/${invoiceId}/review`, { kind: "credit_note" });
      const how = this.r.pick(["unpaid", "unpaid", "paid", "private"] as const);
      const paidOn = this.r.chance(0.7) ? this.laterThan(date) : this.day();
      const payment = how === "unpaid" ? { status: "unpaid" } : how === "private" ? { status: "paid_privately" } : { status: "paid", accountId: this.l.books.bankAccountId, paidOn, amountDebited: (gross / 100).toFixed(2) };
      const answer = how === "unpaid" ? await approvePurchase(this.l.w, invoiceId) : await this.call("PATCH", `/api/invoices/${invoiceId}/review`, { action: "approve", payment });
      if (answer.status >= 300) return `refused ${answer.status}`;
      if (this.isLocked(date)) return "FAIL: approved with a date in a closed month";
      this.purchases.push({ id: invoiceId, kind: credit ? "credit_note" : "invoice", gross, gst, date, state: "approved", approvedAt: String((answer.body as { updatedAt?: string }).updatedAt), payment: how, paidPence: how === "paid" ? gross : 0, paidOn: how === "paid" ? paidOn : null });
      return `${credit ? "credit note" : "invoice"} ${gross} on ${date} ${how}${how === "paid" ? ` on ${paidOn}` : ""}`;
    }],
    [5, "paper of a bank line", async () => {
      const lines = this.lines.filter((line) => line.account === "bank" && line.pence <= -100 && (line.state === "waiting" || line.state === "category") && !this.isLocked(line.date));
      if (lines.length === 0) return null;
      const line = this.r.pick(lines); const key = this.id(); const gross = -line.pence; const gst = this.gstOf(gross, line.date);
      const { invoiceId } = await enterPurchase(this.l.w, this.l.books, { key: `${key}-${Date.now()}`, supplier: "Pier Supplies", invoiceNumber: key, date: line.date, codings: [{ heading: this.r.pick(["Stock bought", "Phone"]), grossPence: gross, treatment: "standard" }] }, gst);
      // Said to be paid from the bank, or unpaid and then answered with its line: either way it is that payment and no other.
      const filed = line.state === "category" && this.r.chance(0.5);
      const answer = await this.sayingIts(line, (extra) => this.call("PATCH", `/api/invoices/${invoiceId}/review`, { action: "approve", payment: filed ? { status: "unpaid", bankLine: line.id } : { status: "paid", accountId: this.l.books.bankAccountId, paidOn: line.date, amountDebited: (gross / 100).toFixed(2), ...extra } }));
      if (answer.status >= 300) return `refused ${answer.status}`;
      this.purchases.push({ id: invoiceId, kind: "invoice", gross, gst, date: line.date, state: "approved", approvedAt: String(answer.body.updatedAt), joined: line.id, payment: "unpaid", paidPence: 0, paidOn: null });
      const was = line.state; this.join(line, invoiceId, gross);
      return `${gross} on ${line.date}, ${was}${filed ? ", said unpaid" : ""}`;
    }],
    [4, "repay", async () => {
      const live = this.purchases.filter((p) => p.state === "approved");
      if (live.length === 0) return null;
      const p = this.r.pick(live); const how = this.r.pick(["unpaid", "paid", "private"] as const);
      const paidOn = this.r.chance(0.7) ? this.laterThan(p.date) : this.day();
      // The payment it wrote itself, saved again, is still that one.
      const same = p.payment === "paid" && p.paidOn === paidOn;
      const line = how === "paid" && !same && this.allocatedTo("purchase_invoice", p.id) === 0 ? this.paymentLine(p.kind, p.gross, paidOn) : undefined;
      const typed = this.lines.some((one) => !one.statement && one.items.some((item) => item.id === p.id));
      const payment = how === "unpaid" ? { status: "unpaid" } : how === "private" ? { status: "paid_privately" } : { status: "paid", accountId: this.l.books.bankAccountId, paidOn, amountDebited: (p.gross / 100).toFixed(2) };
      const pay = (extra: object) => this.call("PATCH", `/api/invoices/${p.id}/payment`, { ...payment, ...extra });
      let answer = await this.sayingIts(line, pay);
      // Typed by hand it cannot wait: it would count beside the invoice, so it is asked about before it is let go.
      if (how === "unpaid" && typed) { if (answer.status < 300) return "FAIL: a typed payment let go in silence"; answer = await pay({ bankLine: "none" }); }
      if (answer.status >= 300) return `refused ${answer.status}`;
      // Taken off it, a line waits again, even one that had a category: its cost would count beside the invoice's.
      if (how === "unpaid") this.setFree(p.id, true);
      else if (this.allocatedTo("purchase_invoice", p.id) > 0) return "FAIL: paid again what a bank line had paid";
      if (line) {
        Object.assign(p, { payment: "unpaid", paidPence: 0, paidOn: null });
        this.join(line, p.id, p.gross); return `${p.gross} of ${p.date} is its line of ${line.date}`;
      }
      p.payment = how; p.paidPence = how === "paid" ? p.gross : 0; p.paidOn = how === "paid" ? paidOn : null;
      return `${p.gross} of ${p.date} now ${how}${how === "paid" ? ` on ${paidOn}` : ""}`;
    }],
    [3, "void purchase", async () => {
      const live = this.purchases.filter((p) => p.state === "approved");
      if (live.length === 0) return null;
      const p = this.r.pick(live); const answer = await this.call("POST", `/api/invoices/${p.id}/void`, {});
      if (answer.status >= 300) return `refused ${answer.status}`;
      this.leave(p); this.setFree(p.id, true);
      p.state = "void"; p.paidPence = 0; p.payment = "unpaid";
      if (!p.byLines) return `${p.gross} of ${p.date}`;
      await this.check();
      return (await this.correct(p, false)) >= 300 ? "FAIL: a voided one could not be reviewed again" : await this.takenBack(p) ?? `${p.gross} of ${p.date}, which several lines paid, and reviewed again`;
    }],
    [4, "approval undone", async () => {
      const live = this.purchases.filter((p) => p.state === "approved"); if (live.length === 0) return null;
      const p = this.r.pick(live); const matched = this.allocatedTo("purchase_invoice", p.id) > 0; const { joined } = p;
      const answer = await this.call("POST", `/api/invoices/${p.id}/undo-approval`, { approvedAt: p.approvedAt });
      if (answer.status >= 300) return joined && !this.isLocked(p.date) && !this.isLocked(this.lines.find((line) => line.id === joined)!.date) ? `FAIL: ${answer.text.slice(0, 200)}` : `refused ${answer.status}`;
      if (matched && !joined) return "FAIL: undone with a bank line on it";
      this.backInReview(p); return `${p.gross} of ${p.date}${joined ? ", its bank line as it was" : ""}`;
    }],
    [4, "correct", async () => {
      const mine = this.purchases.filter((p) => p.state !== "review"); if (mine.length === 0) return null;
      const p = this.r.pick(mine); const matched = this.allocatedTo("purchase_invoice", p.id) > 0; const releaseBank = this.r.chance(0.6);
      if (await this.correct(p, releaseBank) >= 300) return p.joined && !this.isLocked(p.date) && !this.isLocked(this.lines.find((line) => line.id === p.joined)!.date) ? "FAIL: refused for the line its own approval joined" : "refused";
      if (matched && !p.joined && !releaseBank && p.state === "approved") return "FAIL: corrected with a bank line on it";
      return await this.takenBack(p) ?? `${p.gross} of ${p.date}${matched ? ", its bank line let go" : ""}`;
    }],
    [5, "approved again", async () => {
      const waiting = this.purchases.filter((p) => p.state === "review"); if (waiting.length === 0) return null;
      const p = this.r.pick(waiting); const gross = this.r.chance(0.5) ? this.r.int(100, 24_000) : p.gross; const gst = this.gstOf(gross, p.date);
      const reviewed = await reviewPurchase(this.l.w, this.l.books, p.id, { key: p.id, supplier: "Quay Foods", invoiceNumber: this.id(), date: p.date, codings: [{ heading: this.r.pick(["Stock bought", "Phone"]), grossPence: gross, treatment: "standard" }] }, gst);
      if (reviewed.status >= 300) return `FAIL: ${reviewed.status} ${reviewed.text.slice(0, 200)}`;
      // What several bank lines paid is not paid again: they wait, and it is approved as it is proposed.
      const early = this.r.chance(0.5); const paid = !p.byLines && this.r.chance(0.5); const paidOn = this.r.chance(0.4) ? p.date : early ? this.day(Number(p.date.slice(5, 7))) : this.laterThan(p.date);
      const payment = paid ? { status: "paid", accountId: this.l.books.bankAccountId, paidOn, amountDebited: (gross / 100).toFixed(2) } : { status: "unpaid" };
      const approveWith = (extra: object) => this.call("PATCH", `/api/invoices/${p.id}/review`, { action: "approve", payment: { ...payment, ...extra } });
      let answer = await approveWith({});
      // The bank's own line is its payment, on whatever day near it.
      let line = paid ? this.paymentLine(p.kind, gross, paidOn) : undefined;
      // The one that had paid it no longer fits: it is asked about, never left beside a second payment.
      const left = line ? undefined : this.lines.find((one) => one.id === p.left && (one.state === "category" || (paid && one.state === "waiting")));
      const asked = (answer.body as { lines?: Array<{ id: string }> }).lines;
      // It names another supplier: it is its payment only when somebody says so.
      if (line && asked?.some((one) => one.id === line!.id)) {
        const its = this.r.chance(0.8);
        answer = await approveWith({ bankLine: its ? line.id : "none" });
        if (!its) line = undefined;
      }
      if (left && !this.isLocked(p.date) && !(paid && this.isLocked(paidOn)) && !asked) return `FAIL: ${answer.status}, its line of ${left.date} was not asked about`;
      if (left && asked?.some((one) => one.id === left.id)) {
        const same = -left.pence === gross && this.r.chance(0.7);
        answer = await approveWith({ bankLine: same ? left.id : "none" });
        if (same) line = left;
      }
      // Several that paid it together before, filed since: they are something else now.
      if (asked && !line && !left) answer = await approveWith({ bankLine: "none" });
      if (answer.status >= 300) return `refused ${answer.status}`;
      if (this.isLocked(p.date)) return "FAIL: approved with a date in a closed month";
      if (line) {
        Object.assign(p, { gross, gst, state: "approved", approvedAt: String(answer.body.updatedAt), joined: line.id, payment: "unpaid", paidPence: 0, paidOn: null });
        this.join(line, p.id, gross); return `${gross} of ${p.date}, joined to its line of ${line.date}`;
      }
      Object.assign(p, { gross, gst, state: "approved", approvedAt: String(answer.body.updatedAt), payment: paid ? "paid" : "unpaid", paidPence: paid ? gross : 0, paidOn: paid ? paidOn : null });
      if (!paid || paidOn >= p.date) return `${gross} of ${p.date} ${paid ? `paid on ${paidOn}` : "unpaid"}`;
      // Paid before its date: the books must follow it in, and here and now out again.
      await this.check();
      const back = this.r.chance(0.5) ? (await this.call("POST", `/api/invoices/${p.id}/undo-approval`, { approvedAt: p.approvedAt })).status : await this.correct(p, false);
      if (back >= 300) return `FAIL: ${back} taking back ${gross} of ${p.date} paid on ${paidOn}`;
      this.backInReview(p); return `${gross} of ${p.date} paid before, on ${paidOn}, and taken back`;
    }],
    [7, "sale", async () => {
      const key = this.id(); const date = this.day(); const net = this.r.int(100, 90_000);
      if (this.isLocked(date)) { const refused = await this.call("POST", `${this.base}/sales/invoices`, { customerName: "Blue Cafe", issueDate: date, lines: [{ description: "x", netPence: net, gstTreatment: "standard" }] }); return `refused ${refused.status}`; }
      const sale = await issueSale(this.l.w, { key, customer: this.r.pick(["Blue Cafe", "Gull Boats"]), date, lines: [{ description: "work", netPence: net, treatment: "standard" }] });
      this.sales.push({ id: sale.id, gross: sale.grossPence, net, gst: sale.gstPence, date, credited: 0, creditedGst: 0, void: false });
      return `${sale.grossPence} on ${date}`;
    }],
    [2, "credit sale", async () => {
      const live = this.sales.filter((s) => !s.void && s.gross - s.credited - this.allocatedTo("sales_invoice", s.id) > 0);
      if (live.length === 0) return null;
      const s = this.r.pick(live); const left = s.gross - s.credited - this.allocatedTo("sales_invoice", s.id);
      const pence = this.r.chance(0.3) ? left : this.r.int(1, left); const date = this.laterThan(s.date);
      if (this.isLocked(date)) return null;
      const note = await issueCredit(this.l.w, s.id, { date, grossPence: pence });
      s.credited += pence; s.creditedGst += note.gstPence;
      return `${pence} of ${s.gross} on ${date}`;
    }],
    [2, "void sale", async () => {
      const live = this.sales.filter((s) => !s.void); if (live.length === 0) return null;
      const s = this.r.pick(live); const answer = await this.call("POST", `${this.base}/sales/invoices/${s.id}/void`, {});
      if (answer.status >= 300) return `refused ${answer.status}`;
      s.void = true; return `${s.gross}`;
    }],
    [6, "statement", async () => {
      if (this.month > 12) return null;
      const month = this.month; this.month += 1;
      if (this.locked.has(`2026-${String(month).padStart(2, "0")}`)) return null;
      const items = (await openItems(this.l.w)).filter((item) => item.source !== "loan");
      const rows: Array<{ date: string; narrative: string; amountPence: number }> = [];
      // Every amount is different, so a line can only be taken for the payment it is.
      const amounts = new Set(this.lines.filter((line) => line.state !== "deleted").map((line) => Math.abs(line.pence)).concat(this.purchases.map((p) => p.gross)));
      const add = (amountPence: number, text: string | ((date: string) => string)) => { if (amounts.has(Math.abs(amountPence))) return; amounts.add(Math.abs(amountPence)); const date = this.day(month); rows.push({ date, narrative: `${typeof text === "string" ? text : text(date)} ${this.id()}`, amountPence }); };
      const halves: Array<{ narrative: string; itemId: string }> = [];
      for (const item of items) if (this.r.chance(0.4)) {
        const full = item.outstandingPence;
        if (item.source === "purchase_invoice" && Math.abs(full) > 1_000 && this.r.chance(0.25)) {
          const first = Math.sign(full) * this.r.int(100, Math.abs(full) - 100);
          for (const pence of [first, full - first]) { const at = rows.length; add(pence, "PART"); if (rows.length > at) halves.push({ narrative: rows[at].narrative, itemId: item.id }); }
          continue;
        }
        const part = this.r.chance(0.25) && Math.abs(full) > 2 ? Math.sign(full) * this.r.int(1, Math.abs(full) - 1) : full; const pay = Math.round(part + (this.r.chance(0.1) ? Math.sign(full) * 50 : 0)); amounts.delete(Math.abs(pay)); add(pay, (date) => (nearRun(item.date, date) ? SAID[item.source] : undefined) ?? "PAY");
      }
      for (let index = this.r.int(0, 4); index > 0; index -= 1) add(this.r.chance(0.7) ? -this.r.int(100, 9_000) : this.r.int(100, 9_000), "MISC");
      rows.sort((left, right) => left.date.localeCompare(right.date));
      const from = `2026-${String(month).padStart(2, "0")}-01`; const to = new Date(Date.UTC(2026, month, 0)).toISOString().slice(0, 10);
      const answer = await importCsv(this.l, from, to, rows, this.balance);
      if (answer.status >= 300) return `refused ${answer.status} ${answer.text.slice(0, 150)}`;
      this.balance += rows.reduce((sum, row) => sum + row.amountPence, 0);
      if (answer.body.imported !== rows.length) return `FAIL: ${rows.length} lines, ${String(answer.body.imported)} imported: ${answer.text.slice(0, 300)}`;
      const saved = await listed(this.l);
      for (const row of rows) this.lines.push({ id: saved.find((movement) => movement.narrative === row.narrative)!.id, narrative: row.narrative, pence: row.amountPence, date: row.date, account: "bank", state: "waiting", gst: 0, items: [], statement: true });
      if (this.r.chance(0.5)) { const again = await importCsv(this.l, from, to, rows, this.balance - rows.reduce((sum, row) => sum + row.amountPence, 0)); if (again.body.imported !== 0 && rows.length > 0) return `FAIL: the same file again imported ${String(again.body.imported)}`; }
      for (const { narrative, itemId } of halves) {
        const line = this.lines.find((one) => one.narrative === narrative)!; const pence = Math.abs(line.pence);
        const matched = await this.call("POST", `${this.base}/bank/allocations`, { movementId: line.id, parts: [{ source: "purchase_invoice", itemId, amountPence: pence }] });
        if (matched.status >= 300) return `FAIL: ${matched.status} matching a part of an invoice`;
        line.state = "allocated"; line.items = [{ source: "purchase_invoice", id: itemId, pence }];
      }
      return `month ${month}: ${rows.map((row) => row.amountPence).join(" ")}${halves.length > 0 ? `, ${halves.length} of them parts of an invoice` : ""}`;
    }],
    [12, "allocate", async () => {
      const waiting = this.lines.filter((line) => line.state === "waiting"); if (waiting.length === 0) return null;
      const line = this.r.pick(waiting);
      const items = (await openItems(this.l.w)).filter((item) => item.source !== "loan" && Math.sign(item.outstandingPence) === Math.sign(line.pence));
      if (items.length === 0) return null;
      const chosen: OpenItem[] = items.filter((item) => item.outstandingPence === line.pence).slice(0, 1);
      if (chosen.length === 0) chosen.push(this.r.pick(items));
      if (this.r.chance(0.2)) { const other = this.r.pick(items); if (!chosen.includes(other)) chosen.push(other); }
      let left = Math.abs(line.pence); const parts = [];
      for (const item of chosen) { const pence = Math.min(left, Math.abs(item.outstandingPence)); if (pence > 0) parts.push({ source: item.source, itemId: item.id, amountPence: pence }); left -= pence; }
      const answer = await this.call("POST", `${this.base}/bank/allocations`, { movementId: line.id, parts });
      if (answer.status >= 300) return `refused ${answer.status}`;
      line.state = "allocated"; line.items = parts.map((part) => ({ source: part.source, id: part.itemId, pence: part.amountPence }));
      return `${line.pence} to ${parts.map((part) => `${part.source} ${part.amountPence}`).join(" + ")}`;
    }],
    [6, "payroll as proposed", async () => {
      const { proposals } = await this.l.w.ok<{ proposals: Record<string, { choice: { kind: string; source?: string; itemId?: string } }> }>("GET", `${this.base}/review?limit=200`);
      const owed = (await openItems(this.l.w)).filter((item) => item.source in SAID);
      for (const [source, text] of Object.entries(SAID)) for (const line of this.lines) if (line.state === "waiting" && line.narrative.startsWith(text) && owed.some((item) => item.source === source && nearRun(item.date, line.date)) && proposals[line.id]?.choice.source !== source) return `FAIL: ${line.narrative} of ${line.date} is not proposed as ${source}`;
      const proposed = this.lines.filter((line) => (proposals[line.id]?.choice.source ?? "") in SAID); if (proposed.length === 0) return null;
      const line = this.r.pick(proposed); const { choice } = proposals[line.id]; const item = owed.find((one) => one.source === choice.source && one.id === choice.itemId);
      if (!item) return "FAIL: proposed as the pay of a run that is owed nothing";
      const answer = await this.call("POST", `${this.base}/review/${line.id}`, { choice, proposal: "accepted" });
      if (answer.status >= 300) return `refused ${answer.status}`;
      const pence = Math.min(Math.abs(line.pence) - line.items.reduce((sum, part) => sum + part.pence, 0), Math.abs(item.outstandingPence));
      const part = line.items.find((one) => one.source === item.source && one.id === item.id);
      if (part) part.pence += pence; else line.items.push({ source: item.source, id: item.id, pence });
      line.state = "allocated"; return `${line.pence} pays ${pence} of ${item.source}`;
    }],
    [3, "take allocation back", async () => {
      const done = this.lines.filter((line) => line.state === "allocated" && line.statement); if (done.length === 0) return null;
      const line = this.r.pick(done); const answer = await this.call("POST", `${this.base}/bank/allocations`, { movementId: line.id, parts: line.items.map((item) => ({ source: item.source, itemId: item.id, amountPence: 0 })) });
      if (answer.status >= 300) return `refused ${answer.status}`;
      this.letGo(line); return `${line.pence}`;
    }],
    [8, "category", async () => {
      const waiting = this.lines.filter((line) => line.state === "waiting"); if (waiting.length === 0) return null;
      const line = this.r.pick(waiting); const heading = this.r.pick(line.pence < 0 ? ["Stock bought", "Phone", "Premises"] : ["Sales", "Sundry income"]);
      const answer = await this.call("POST", `${this.base}/review/${line.id}`, { choice: { kind: "category", headingId: this.l.books.headings[heading] }, ruleText: null, keepRule: false });
      if (answer.status >= 300) return `refused ${answer.status}`;
      line.state = "category"; line.gst = this.gstOf(Math.abs(line.pence), line.date) * Math.sign(line.pence); return `${line.pence} as ${heading}`;
    }],
    [3, "category to the rest", async () => {
      const left = (line: Line) => Math.abs(line.pence) - line.items.reduce((sum, item) => sum + item.pence, 0);
      const mine = this.lines.filter((line) => line.statement && line.state === "allocated" && !line.rest && left(line) > 0); if (mine.length === 0) return null;
      const line = this.r.pick(mine); const heading = line.pence < 0 ? "Phone" : "Sundry income";
      const answer = await this.call("POST", `${this.base}/review/${line.id}`, { choice: { kind: "category", headingId: this.l.books.headings[heading] }, ruleText: null, keepRule: false });
      if (answer.status >= 300) return `refused ${answer.status}`;
      line.rest = true; line.gst = this.gstOf(left(line), line.date) * Math.sign(line.pence); return `${left(line)} of ${line.pence} as ${heading}`;
    }],
    [2, "category taken off", async () => {
      const done = this.lines.filter((line) => line.state === "category" && line.statement); if (done.length === 0) return null;
      const line = this.r.pick(done); const answer = await this.call("PATCH", `${this.base}/statement-imports/tray/${line.id}`, { headingId: null });
      if (answer.status >= 300) return `refused ${answer.status}`;
      line.state = "waiting"; line.gst = 0; return `${line.pence}`;
    }],
    [3, "owner money", async () => {
      const waiting = this.lines.filter((line) => line.state === "waiting"); if (waiting.length === 0) return null;
      const line = this.r.pick(waiting); const answer = await this.call("POST", `${this.base}/review/${line.id}`, { choice: { kind: line.pence < 0 ? "owner_out" : "owner_in" }, ruleText: null, keepRule: false });
      if (answer.status >= 300) return `refused ${answer.status}`;
      line.state = "owner"; return `${line.pence}`;
    }],
    [2, "delete line", async () => {
      const live = this.lines.filter((line) => line.state !== "deleted"); if (live.length === 0) return null;
      const line = this.r.pick(live); const answer = await this.call("DELETE", line.statement ? `${this.base}/statement-imports/tray/${line.id}` : `${this.base}/movements/${line.id}`);
      if (answer.status >= 300) return `refused ${answer.status}`;
      this.letGo(line); line.state = "deleted"; line.gst = 0; line.loan = undefined; return `${line.pence} (${line.statement ? "statement" : "typed"})`;
    }],
    [4, "typed movement", async () => {
      const date = this.day(); const pence = this.r.chance(0.7) ? -this.r.int(100, 9_000) : this.r.int(100, 9_000); const account = this.r.pick(["cash", "bank"] as const); const narrative = `TYPED ${this.id()}`;
      const answer = await this.call("POST", `${this.base}/movements`, { accountId: account === "bank" ? this.l.books.bankAccountId : this.l.books.cashAccountId, date, narrative, headingId: this.l.books.headings[pence < 0 ? "Phone" : "Sales"], amount: (pence / 100).toFixed(2) });
      if (answer.status >= 300) return `refused ${answer.status}`;
      this.lines.push({ id: String(answer.body.id), narrative, pence, date, account, state: "category", gst: this.gstOf(Math.abs(pence), date) * Math.sign(pence), items: [], statement: false });
      return `${pence} on ${date}, ${account}`;
    }],
    [3, "typed movement changed", async () => {
      const mine = this.lines.filter((line) => !line.statement && (line.state === "category" || line.state === "allocated")); if (mine.length === 0) return null;
      const line = this.r.pick(mine); const date = this.day(); const pence = Math.sign(line.pence) * this.r.int(100, 9_000);
      const answer = await this.call("PATCH", `${this.base}/movements/${line.id}`, { date, amount: (pence / 100).toFixed(2) });
      if (answer.status >= 300) return `refused ${answer.status}`;
      if (line.state === "allocated") return `FAIL: ${line.pence} became ${pence}, and it is the payment of something`;
      line.date = date; line.pence = pence; line.gst = this.gstOf(Math.abs(pence), date) * Math.sign(pence); return `now ${pence} on ${date}`;
    }],
    [3, "takings", async () => {
      const date = this.day(); const method = this.r.pick(["cash", "cash", "card", "transfer"] as const); const grossPence = this.r.int(100, 30_000);
      const body = { date, cashAccountId: this.l.books.cashAccountId, headingId: this.l.books.headings.Sales, clientKey: `random-taking-${this.id()}`, rows: [{ method, grossPence }] };
      const answer = await this.l.w.call<Array<{ id: string; gstPence: number; movementId: string | null }>>("POST", `${this.base}/sales/takings`, body);
      if (answer.status >= 300) return `refused ${answer.status}`;
      const [saved] = answer.body;
      this.takings.push({ id: saved.id, gross: grossPence, gst: this.gstOf(grossPence, date), void: false, movementId: saved.movementId, method });
      if (saved.movementId) this.lines.push({ id: saved.movementId, narrative: "Cash takings", pence: grossPence, date, account: "cash", state: "allocated", gst: 0, items: [{ source: "takings", id: saved.id, pence: grossPence }], statement: false });
      await this.call("POST", `${this.base}/sales/takings`, body);
      return `${method} ${grossPence} on ${date}, sent twice`;
    }],
    [2, "void takings", async () => {
      const live = this.takings.filter((t) => !t.void && this.allocatedTo("takings", t.id) === 0); if (live.length === 0) return null;
      const t = this.r.pick(live); const answer = await this.call("POST", `${this.base}/sales/takings/${t.id}/void`, {});
      if (answer.status >= 300) return `refused ${answer.status}`;
      t.void = true; return `${t.method} ${t.gross}`;
    }],
    [2, "card payout", async () => {
      const date = this.day(); const grossPence = this.r.int(2_000, 30_000); const feesPence = this.r.int(0, 300); const refundsPence = this.r.chance(0.3) ? this.r.int(1, 500) : 0;
      const body = { date, provider: "CardCo", grossPence, feesPence, refundsPence, clientKey: `random-payout-${this.id()}` };
      const answer = await this.call("POST", `${this.base}/sales/settlements`, body);
      if (answer.status >= 300) return `refused ${answer.status}`;
      await this.call("POST", `${this.base}/sales/settlements`, body);
      this.payouts.push({ id: String(answer.body.id), payout: grossPence - feesPence - refundsPence, fees: feesPence, refunds: refundsPence, gst: this.gstOf(refundsPence, date), void: false });
      return `${grossPence} fees ${feesPence} refunds ${refundsPence} on ${date}, sent twice`;
    }],
    [1, "void payout", async () => {
      const live = this.payouts.filter((s) => !s.void); if (live.length === 0) return null;
      const s = this.r.pick(live); const answer = await this.call("POST", `${this.base}/sales/settlements/${s.id}/void`, {});
      if (answer.status >= 300) return `refused ${answer.status}`;
      s.void = true; return `${s.payout}`;
    }],
    [2, "transfer", async () => {
      const from = this.r.pick(["bank", "cash"] as const); const pence = this.r.int(100, 9_000); const date = this.day();
      const ids = { bank: this.l.books.bankAccountId, cash: this.l.books.cashAccountId };
      const answer = await this.call("POST", `${this.base}/transfers`, { fromAccountId: ids[from], toAccountId: ids[from === "bank" ? "cash" : "bank"], date, amount: (pence / 100).toFixed(2), headingId: this.l.books.headings["Owner drawings"] });
      if (answer.status >= 300) return `refused ${answer.status}`;
      this.transfers.push({ id: String(answer.body.transferGroupId ?? answer.body.id), pence, from, live: true }); return `${pence} from ${from} on ${date}`;
    }],
    [1, "transfer deleted", async () => {
      const live = this.transfers.filter((t) => t.live); if (live.length === 0) return null;
      const t = this.r.pick(live); const answer = await this.call("DELETE", `${this.base}/transfers/${t.id}`);
      if (answer.status >= 300) return `refused ${answer.status}`;
      t.live = false; return `${t.pence}`;
    }],
    [2, "loan repayment", async () => {
      if (this.loans.length === 0 || this.r.chance(0.1)) { const principal = this.r.int(5_000, 60_000); const loan = await this.l.w.ok<{ id: string }>("POST", `${this.base}/bank/loans`, { lender: `Lender ${this.id()}`, principalPence: principal, drawnOn: "2026-01-02" }); this.loans.push({ id: loan.id, principal }); return `new loan of ${principal}`; }
      const waiting = this.lines.filter((line) => line.state === "waiting" && line.pence < 0); if (waiting.length === 0) return null;
      const line = this.r.pick(waiting); const loan = this.r.pick(this.loans); const interest = this.r.int(0, Math.abs(line.pence));
      const answer = await this.call("POST", `${this.base}/review/${line.id}`, { choice: { kind: "loan", loanId: loan.id, interestPence: interest } });
      const repaid = this.lines.filter((other) => other.loan?.id === loan.id).reduce((sum, other) => sum + other.loan!.capital, 0);
      if (answer.status >= 300) return `refused ${answer.status}`;
      if (repaid + Math.abs(line.pence) - interest > loan.principal) return `FAIL: more capital repaid than borrowed`;
      line.state = "loan"; line.loan = { id: loan.id, capital: Math.abs(line.pence) - interest }; return `${line.pence}, interest ${interest}`;
    }],
    [8, "pay run", async () => {
      if (!this.employee) this.employee = (await this.l.w.ok<{ id: string }>("POST", `${this.base}/payroll/employees`, { fullName: "Alex Invented", payBasis: "salary", monthlySalary: "1900.00" })).id;
      const drafts = this.pays.filter((p) => p.state !== "void");
      if (drafts.length > 0 && this.r.chance(0.5)) {
        const p = this.r.pick(drafts); const paid = this.allocatedTo("net_pay", p.id) + this.allocatedTo("itis_payment", p.period) + this.allocatedTo("contributions_payment", p.period);
        const act = p.state === "draft" ? "post" : "void"; if (act === "void" && paid > 0) return null;
        const answer = await this.call("POST", `${this.base}/payroll/runs/${p.id}/${act}`, {});
        if (answer.status >= 300) return `refused ${answer.status}`;
        p.state = act === "post" ? "posted" : "void"; return `${act} ${p.period}`;
      }
      const month = this.r.int(1, 12); const period = `2026-${String(month).padStart(2, "0")}`; if (this.pays.some((p) => p.period === period && p.state !== "void")) return null;
      const run = await this.l.w.ok<{ id: string; grossPence: number; netPence: number; itisPence: number; primaryPence: number; secondaryPence: number }>("POST", `${this.base}/payroll/runs`, { period, runDate: this.day(month), lines: [{ employeeId: this.employee }] });
      this.pays.push({ id: run.id, period, gross: run.grossPence, net: run.netPence, itis: run.itisPence, contributions: run.primaryPence + run.secondaryPence, state: "draft" }); return `draft ${period}`;
    }],
    [2, "lock a month", async () => {
      const month = this.r.int(1, 11); const text = `2026-${String(month).padStart(2, "0")}`; const to = new Date(Date.UTC(2026, month, 0)).toISOString().slice(0, 10);
      if (this.locked.has(text)) { const open = await this.call("POST", `${this.base}/ledger/locks/unlock`, { from: `${text}-01`, to, reason: "a correction" }); if (open.status < 300) this.locked.delete(text); return `${text} open again ${open.status}`; }
      if (this.locked.size >= 3) return null;
      const answer = await this.call("POST", `${this.base}/ledger/locks`, { from: `${text}-01`, to, kind: "month", reason: "month closed" });
      if (answer.status >= 300) return `refused ${answer.status}`;
      this.locked.add(text); return text;
    }],
  ];

  private async correct(p: Purchase, releaseBank: boolean): Promise<number> {
    const { body } = await this.call("GET", `/api/invoices/${p.id}`);
    return (await this.call("POST", `/api/invoices/${p.id}/correct`, { seen: body.updatedAt, ...(releaseBank ? { releaseBank: true } : {}) })).status;
  }

  /** Out of the books, with nothing of the bank on it. */
  private backInReview(p: Purchase): void {
    // Voided before, it let go of its line then.
    if (p.state !== "void") this.leave(p);
    Object.assign(p, { state: "review", joined: undefined, payment: "unpaid", paidPence: 0, paidOn: null });
    this.setFree(p.id);
  }

  /** How the bank had paid it, when it leaves the books. */
  private leave(p: Purchase): void {
    p.left = this.payingAll(p);
    const lines = this.lines.filter((one) => one.items.some((item) => item.id === p.id));
    p.byLines = lines.length > 1 || (lines.length === 1 && (Math.abs(lines[0].pence) !== p.gross || this.allocatedTo("purchase_invoice", p.id) !== p.gross));
  }

  /** Corrected: back in review, and proposed as it was paid. The bank's own lines are no payment to write again. */
  private async takenBack(p: Purchase): Promise<string | null> {
    this.backInReview(p);
    const { body } = await this.call("GET", `/api/invoices/${p.id}`);
    return p.byLines && (body.correctedFrom as { paymentStatus?: string } | undefined)?.paymentStatus !== "unpaid" ? "FAIL: proposed as paid once more, beside the lines that paid it" : null;
  }

  /** The one line that by itself paid all of it. */
  private payingAll(p: Purchase): string | undefined {
    const [line, ...more] = this.lines.filter((one) => one.items.some((item) => item.id === p.id));
    return p.kind === "invoice" && line && more.length === 0 && line.items.length === 1 && line.items[0].pence === p.gross && -line.pence === p.gross ? line.id : undefined;
  }

  /** Asked whether the bank's line is the payment, because it names another supplier, the owner says that it is. */
  private async sayingIts(line: Line | undefined, send: (extra: object) => ReturnType<Machine["call"]>): ReturnType<Machine["call"]> {
    const answer = await send({});
    return line && (answer.body as { lines?: Array<{ id: string }> }).lines?.some((one) => one.id === line.id) ? send({ bankLine: line.id }) : answer;
  }

  /** The bank's own line of a payment said from the bank, on whatever day near it. */
  private paymentLine(kind: Purchase["kind"], gross: number, paidOn: string): Line | undefined {
    return this.lines.find((one) => one.account === "bank" && one.pence === (kind === "credit_note" ? gross : -gross) && (one.state === "waiting" || one.state === "category") && Math.abs(Date.parse(one.date) - Date.parse(paidOn)) <= 5 * 86_400_000);
  }

  /** The bank lines that paid it are as they were before, for what they paid of it; `asked`, they all wait for an answer. */
  private setFree(id: string, asked = false): void {
    for (const line of this.lines) {
      if (!line.items.some((item) => item.id === id)) continue;
      line.items = line.items.filter((item) => item.id !== id);
      if (asked && line.statement) delete line.filed;
      if (line.rest) { line.rest = undefined; line.gst = 0; }
      if (line.items.length === 0) this.letGo(line);
    }
  }

  /** An approval found the line in the books already: it is that payment, and keeps its category for when it is let go. */
  private join(line: Line, invoiceId: string, pence: number): void {
    if (line.state === "category") line.filed = line.gst;
    line.state = "allocated"; line.gst = 0; line.items = [{ source: "purchase_invoice", id: invoiceId, pence }];
  }

  /** Paying nothing: waiting again, or in the category it had. */
  private letGo(line: Line): void {
    for (const p of this.purchases) if (p.joined === line.id) p.joined = undefined;
    line.items = []; line.rest = undefined; line.state = line.filed === undefined ? "waiting" : "category"; line.gst = line.filed ?? 0; delete line.filed;
  }

  private laterThan(date: string): string {
    const day = Number(date.slice(8)); const month = Number(date.slice(5, 7)); const to = this.r.int(month, 12);
    return `2026-${String(to).padStart(2, "0")}-${String(to === month ? this.r.int(day, 28) : this.r.int(1, 28)).padStart(2, "0")}`;
  }

  async step(): Promise<void> {
    for (;;) {
      let at = this.r.int(1, this.ops.reduce((sum, [weight]) => sum + weight, 0));
      const [, name, run] = this.ops.find(([weight]) => (at -= weight) <= 0)!;
      const before = await tb(this.l);
      const done = await run();
      if (done === null) continue;
      this.log.push(`${name}: ${done}`);
      if (done.startsWith("FAIL")) throw new Error(done);
      if (done.startsWith("refused")) {
        const after = await tb(this.l);
        if (JSON.stringify(before) !== JSON.stringify(after)) throw new Error(`a refused request changed the books: ${JSON.stringify(before)} -> ${JSON.stringify(after)}`);
      }
      await this.check();
      return;
    }
  }

  // ------------------------------------------------------------ what must hold after every step

  async check(): Promise<void> {
    const books = await tb(this.l);
    const entries = await journal(this.l);
    const problems: string[] = [];
    const same = (what: string, found: number, expected: number) => { if (found !== expected) problems.push(`${what}: the books say ${found}, it should be ${expected}`); };
    for (const entry of entries) if (entry.lines.reduce((sum, line) => sum + line.debitPence - line.creditPence, 0) !== 0) problems.push(`entry ${entry.id} does not balance`);
    same("sum of every account", Object.values(books).reduce((sum, pence) => sum + pence, 0), 0);

    const live = this.lines.filter((line) => line.state !== "deleted");
    const approved = this.purchases.filter((p) => p.state === "approved");
    const signed = (p: Purchase) => (p.kind === "credit_note" ? -1 : 1);
    const moved = (account: string) => this.transfers.filter((t) => t.live).reduce((sum, t) => sum + (t.from === account ? -t.pence : t.pence), 0);
    const bank = moved("bank") + live.filter((line) => line.account === "bank").reduce((sum, line) => sum + line.pence, 0) - approved.reduce((sum, p) => sum + signed(p) * p.paidPence, 0);
    same("bank", books[this.l.bankKey] ?? 0, bank);
    same("cash", books[this.l.cashKey] ?? 0, moved("cash") + live.filter((line) => line.account === "cash").reduce((sum, line) => sum + line.pence, 0));
    const owed = (p: Purchase) => (p.payment === "unpaid" ? p.gross - this.allocatedTo("purchase_invoice", p.id) : 0);
    same("owed to suppliers", books.trade_creditors ?? 0, -approved.reduce((sum, p) => sum + signed(p) * owed(p), 0));
    const openSales = this.sales.filter((s) => !s.void);
    same("owed by customers", books.trade_debtors ?? 0, openSales.reduce((sum, s) => sum + s.gross - s.credited - this.allocatedTo("sales_invoice", s.id), 0));
    const loose = live.reduce((sum, line) => sum + (line.state === "waiting" ? line.pence : line.state === "allocated" && !line.rest ? line.pence - Math.sign(line.pence) * line.items.reduce((total, item) => total + item.pence, 0) : 0), 0);
    same("not yet sorted", books.suspense ?? 0, -loose);
    const owner = live.filter((line) => line.state === "owner").reduce((sum, line) => sum + line.pence, 0) + approved.filter((p) => p.payment === "private").reduce((sum, p) => sum + signed(p) * p.gross, 0);
    same("owner", (books.owner_capital ?? 0) + (books.owner_drawings ?? 0), -owner);
    const takings = this.takings.filter((t) => !t.void); const payouts = this.payouts.filter((s) => !s.void);
    same("card clearing", books.card_clearing ?? 0, takings.reduce((sum, t) => sum + t.gross - this.allocatedTo("takings", t.id), 0) - payouts.reduce((sum, s) => sum + s.fees + s.refunds + this.allocatedTo("settlement", s.id), 0));
    same("loans", books.loans ?? 0, live.reduce((sum, line) => sum + (line.loan?.capital ?? 0), 0));
    const posted = this.pays.filter((p) => p.state === "posted");
    same("wages", books["expense.wages"] ?? 0, posted.reduce((sum, p) => sum + p.gross, 0));
    same("pay owed", books.wages_payable ?? 0, -posted.reduce((sum, p) => sum + p.net, 0) + posted.reduce((sum, p) => sum + this.allocatedTo("net_pay", p.id), 0));
    const paidFor = (source: string) => this.lines.flatMap((line) => line.items).filter((item) => item.source === source).reduce((sum, item) => sum + item.pence, 0);
    same("income tax owed", books.itis_payable ?? 0, -posted.reduce((sum, p) => sum + p.itis, 0) + paidFor("itis_payment"));
    same("contributions owed", books.social_security_payable ?? 0, -posted.reduce((sum, p) => sum + p.contributions, 0) + paidFor("contributions_payment"));
    if (this.registered) {
      const output = takings.reduce((sum, t) => sum + t.gst, 0) - payouts.reduce((sum, s) => sum + s.gst, 0) + openSales.reduce((sum, s) => sum + s.gst - s.creditedGst, 0) + live.reduce((sum, line) => sum + (line.gst > 0 ? line.gst : 0), 0);
      const input = approved.reduce((sum, p) => sum + signed(p) * p.gst, 0) - live.reduce((sum, line) => sum + (line.gst < 0 ? line.gst : 0), 0);
      same("GST account", books.gst_control ?? 0, input - output);
    }

    // The open items the app lists are the same figures, one by one.
    const items = new Map((await openItems(this.l.w)).map((item) => [`${item.source} ${item.id}`, item.outstandingPence]));
    for (const p of approved) same(`open item of the invoice of ${p.date}`, items.get(`purchase_invoice ${p.id}`) ?? 0, -signed(p) * owed(p));
    for (const s of openSales) same(`open item of the sale of ${s.date}`, items.get(`sales_invoice ${s.id}`) ?? 0, s.gross - s.credited - this.allocatedTo("sales_invoice", s.id));

    // Every source has its entry once and only once: what is left after reversals is nothing or one entry.
    const standing = new Map<string, number>();
    for (const entry of entries) standing.set(`${entry.sourceKind} ${entry.sourceId}`, (standing.get(`${entry.sourceKind} ${entry.sourceId}`) ?? 0) + (entry.reversesEntryId ? -1 : 1));
    for (const [source, count] of standing) if (count !== 0 && count !== 1) problems.push(`${source} stands ${count} times in the books`);
    for (const p of this.purchases) same(`entries of the invoice of ${p.date}`, standing.get(`purchase_invoice ${p.id}`) ?? 0, p.state === "approved" ? 1 : 0);

    // Nothing is missing from the books, or Home would enter it.
    const gaps = await ledgerGaps(ledgerDepsFrom(this.l.w.persistence), this.l.w.businessId);
    if (gaps.movements.length + gaps.invoices.length > 0) problems.push(`missing from the books: ${JSON.stringify(gaps)}`);

    // The money screens say the same as the ledger.
    const summary = await this.l.w.ok<{ byAccount: Array<{ accountId: string; closingPence: number }> }>("GET", `${this.base}/financial-years/${this.l.books.yearId}/summary`);
    same("bank on the money screens", summary.byAccount.find((row) => row.accountId === this.l.books.bankAccountId)?.closingPence ?? 0, bank);
    const failures = await this.l.w.domainEventFailures(); if (failures > 0) problems.push(`${failures} domain events failed`);
    if (problems.length > 0) throw new Error(problems.join("\n"));
  }

  /** Slower, once at the end: the reports, the GST quarters and the movements list against the same figures. */
  async checkReports(): Promise<void> {
    const problems: string[] = [];
    const books = await tb(this.l);
    const range = "from=2026-01-01&to=2026-12-31";
    const profit = -Object.entries(books).filter(([key]) => /^(income|cos|expense)\./.test(key)).reduce((sum, [, pence]) => sum + pence, 0);
    const pl = (await this.l.w.ok<{ report: Record<string, unknown> }>("GET", `${this.base}/reports/profit-and-loss?${range}`)).report;
    const netProfit = findPence(pl, ["netProfit", "profit", "result"]);
    if (netProfit !== null && netProfit !== profit) problems.push(`profit: the report says ${netProfit}, the ledger ${profit}`);
    if (netProfit === null) problems.push(`no profit figure found in ${Object.keys(pl).join(",")}`);
    if (this.registered) {
      const quarters = [["2026-07-01", "2026-09-30"], ["2026-10-01", "2026-12-31"]]; let due = 0;
      for (const [from, to] of quarters) due += (await this.l.w.ok<{ return: { boxes: number[] } }>("GET", `${this.base}/gst/returns?from=${from}&to=${to}`)).return.boxes[7];
      if (due !== -(books.gst_control ?? 0)) problems.push(`GST: the quarters add up to ${due}, the GST account to ${-(books.gst_control ?? 0)}`);
    }
    const total = (await listed(this.l)).reduce((sum, m) => sum + Math.round(Number(m.amount) * 100), 0);
    if (total !== (books[this.l.bankKey] ?? 0) + (books[this.l.cashKey] ?? 0)) problems.push(`movements add up to ${total}, bank and cash to ${(books[this.l.bankKey] ?? 0) + (books[this.l.cashKey] ?? 0)}`);
    if (problems.length > 0) throw new Error(problems.join("\n"));
  }
}

function findPence(report: Record<string, unknown>, names: string[]): number | null {
  for (const name of names) {
    const value = report[name] as { pence?: number; current?: { pence?: number } } | number | undefined;
    if (typeof value === "number") return value;
    if (typeof value?.current?.pence === "number") return value.current.pence;
    if (typeof value?.pence === "number") return value.pence;
  }
  const sections = report.sections as Array<{ key: string; current?: { pence: number } }> | undefined;
  const section = sections?.find((candidate) => /profit/i.test(candidate.key));
  return section?.current?.pence ?? null;
}
