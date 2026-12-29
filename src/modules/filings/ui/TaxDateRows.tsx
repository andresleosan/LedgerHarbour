"use client";

import { useRouter } from "next/navigation";
import { useRef, useState, type FormEvent, type ReactNode } from "react";

import { messages, type SupportedLocale } from "@/i18n/config";
import { formatPence, parsePounds } from "@/modules/accounting/money";
import { localeHref } from "@/modules/experience/ui/format";
import { obligationTitle, periodLabel } from "@/modules/experience/ui/period-label";
import { dueText } from "@/ui/due-text";
import { formatDate, formatMoney } from "@/ui/format";
import { labelFrom } from "@/ui/labels/human-label";
import { AmountInput, Badge, Button, ButtonLink, Field, Notice, Row, Rows, TextInput, focusFirstInvalid, useToast } from "@/ui/primitives";
import { pendingChanged } from "@/ui/shell/pending-count";
import { useUrlLocale } from "@/ui/useUrlLocale";

import { BEFORE_REFERENCE, canMark, canUndo, markBefore, markFiled, markNothingToPay, markPaid, NOTHING_TO_PAY, throughSheet, undoMark, type Saved } from "../mark-done";
import { groupByKind, oneStep, paidToo, payOnly, taxDateHref, type TaxDate, type TaxDates } from "../tax-dates";
import styles from "./tax-dates.module.css";

const fill = (text: string, values: Record<string, string | number>) => text.replace(/\{(\w+)\}/g, (whole, key: string) => (key in values ? String(values[key]) : whole));
const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
const MONTH_KEY = /^\d{4}-(0[1-9]|1[0-2])$/;

/** "12 Jan", with the year only when it is not today's. */
function shortDate(day: string, today: string, locale: SupportedLocale): string {
  const full = formatDate(day, locale);
  return day.slice(0, 4) === today.slice(0, 4) ? full.replace(/ \d{4}$/, "") : full;
}

/** What the owner typed into an amount box, as pence. "12." and ".5" are read; anything else that is not money throws. */
export function typedPence(text: string): number {
  return parsePounds(text.trim().replace(/^(-?)\./, "$10.").replace(/\.$/, ""));
}

/** The sentence for a request that failed. What only the owner may do says so. */
export function markErrorText(code: string, locale: SupportedLocale): string {
  const copy = messages[locale].filings;
  if (code === "") return messages[locale].ui.common.offline;
  if (code === "INVALID_TRANSITION" || code === "INVALID_STATE") return copy.dates.askOwner;
  return labelFrom(copy.errors, code, copy.errors.default);
}

/** "Employer return · 11 months": the line of a return that repeats. */
export function groupTitle(kind: string, rows: readonly TaxDate[], locale: SupportedLocale): string {
  const copy = messages[locale].filings.dates;
  return fill(rows.every((row) => MONTH_KEY.test(row.periodKey)) ? copy.months : copy.periods, { name: obligationTitle(kind, "", locale), count: rows.length });
}

/** The state of the sheet behind a date. Nothing when there is none, or when it is over. */
export function SheetBadge({ row, locale }: { row: TaxDate; locale: SupportedLocale }) {
  const copy = messages[locale].filings.status;
  if (!row.sheet?.status || row.left === null) return null;
  return <Badge tone={row.sheet.status === "approved" ? "neutral" : "warning"}>{copy[row.sheet.status]}</Badge>;
}

/** The amount, only when it is known, there is something to pay and the sheet still stands. */
export const taxDateAmount = (row: TaxDate): string | undefined => (row.amountPence !== null && row.amountPence > 0 && row.sheet?.status !== "invalid" ? formatMoney(row.amountPence) : undefined);

/** One line about a date. `late` is only the calendar: whether it counts as overdue is for the list it is in. */
export function taxDateDetail(row: TaxDate, today: string, locale: SupportedLocale): { text: string; late: boolean } {
  const copy = messages[locale].filings.dates;
  const day = (value: string) => shortDate(value, today, locale);
  const late = row.left !== null && row.dueDate < today;
  const due = day(row.dueDate);
  if (row.left === null) {
    const parts: string[] = [];
    if (oneStep(row.kind)) {
      const on = row.filedOn ?? row.paidOn;
      if (row.filedReference === BEFORE_REFERENCE) parts.push(copy.doneBefore);
      else if (on) parts.push(fill(copy.doneOn, { date: day(on) }));
    } else {
      if (row.filedOn) parts.push(row.filedReference === BEFORE_REFERENCE ? copy.sentBefore : fill(copy.sentOn, { date: day(row.filedOn) }));
      if (row.paidOn) parts.push(row.paidReference === BEFORE_REFERENCE ? copy.paidBefore : row.paidReference === NOTHING_TO_PAY ? copy.nothingToPay : fill(copy.paidOn, { date: day(row.paidOn) }));
      else if (paidToo(row.kind) && row.amountPence === 0) parts.push(copy.nothingToPay);
    }
    return { text: parts.join(" · "), late: false };
  }
  if (row.filedOn && row.left !== "file") {
    if (row.filedReference === BEFORE_REFERENCE) return { text: copy.sentPaidToo, late };
    return { text: fill(row.left === "askPay" ? copy.sentAsk : copy.sentToPay, { sent: day(row.filedOn), due }), late };
  }
  if (row.paidOn && row.left === "file") {
    return { text: fill(copy.paidToSend, { paid: day(row.paidOn), due }), late };
  }
  return dueText(row.dueDate, today, locale);
}

function Detail({ row, dates, locale }: { row: TaxDate; dates: TaxDates; locale: SupportedLocale }) {
  const { text, late } = taxDateDetail(row, dates.today, locale);
  const red = late && !(dates.joinedOn !== null && row.dueDate < dates.joinedOn);
  return <span className={red ? "lh-late" : undefined}>{text}</span>;
}

/** One date as a line that goes to where it is dealt with. Inside <Rows>. */
export function TaxDateRow({ row, dates, businessId, inGroup }: { row: TaxDate; dates: TaxDates; businessId: string; inGroup?: boolean }) {
  const { locale } = useUrlLocale();
  const title = inGroup ? periodLabel(row.kind, row.periodKey, locale) || obligationTitle(row.kind, row.periodKey, locale) : obligationTitle(row.kind, row.periodKey, locale);
  return <Row testId="tax-date" title={title} detail={<Detail row={row} dates={dates} locale={locale} />} amount={taxDateAmount(row)} href={localeHref(taxDateHref(row, businessId), locale)} />;
}

/** After a mark: the list is read again, and the notice can take it back while that is possible. */
function useMarked(businessId: string, dates: TaxDates, locale: SupportedLocale) {
  const router = useRouter();
  const toast = useToast();
  const copy = messages[locale].filings.dates;
  const refresh = () => { pendingChanged(); router.refresh(); };
  const undo = async (rows: readonly TaxDate[]) => {
    let failed = false;
    for (const row of [...rows].reverse()) if (!(await undoMark(businessId, row)).ok) failed = true;
    toast.show({ message: failed ? copy.undoFailed : copy.undone, tone: failed ? "info" : "success" });
    refresh();
  };
  /** `rows` as they were before they were marked. */
  return (rows: readonly TaxDate[]) => {
    if (rows.length > 0) {
      // Which one, for whoever answers several in a row.
      const name = rows.length === 1 ? obligationTitle(rows[0].kind, rows[0].periodKey, locale) : groupTitle(rows[0].kind, rows, locale);
      toast.show({ message: `${name}. ${copy.saved}`, action: rows.every((row) => canUndo(dates, row)) ? { label: messages[locale].ui.common.undo, run: () => void undo(rows) } : undefined });
    }
    refresh();
  };
}

/** "I've sent it" or "I've paid it": the button, and in its place the date and the reference. */
export function MarkDone({ row, dates, businessId, onSaved }: { row: TaxDate; dates: TaxDates; businessId: string; onSaved?(): void }) {
  const { locale } = useUrlLocale();
  const copy = messages[locale].filings.dates;
  const errors = messages[locale].filings.errors;
  const marked = useMarked(businessId, dates, locale);
  const [asking, setAsking] = useState(false);
  const [day, setDay] = useState(dates.today);
  const [reference, setReference] = useState("");
  const [amount, setAmount] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const saving = useRef(false);
  const [error, setError] = useState("");
  const [problems, setProblems] = useState<{ date?: string; amount?: string }>({});
  if (row.left === null || !dates.canEdit) return null;
  if (!canMark(dates, row)) return <p className={styles.muted}>{copy.askOwner}</p>;

  const name = obligationTitle(row.kind, row.periodKey, locale);
  const paying = row.left !== "file";
  const label = paying ? copy.iPaid : oneStep(row.kind) ? copy.itsDone : copy.iSent;
  const asksAmount = paying && throughSheet(row);
  const amountText = amount ?? (row.amountPence ? formatPence(row.amountPence) : "");

  const run = async (save: () => Promise<Saved>) => {
    if (saving.current) return;
    saving.current = true;
    setBusy(true);
    setError("");
    const saved = await save();
    saving.current = false;
    setBusy(false);
    if (!saved.ok) { setError(markErrorText(saved.code, locale)); return; }
    setAsking(false);
    setReference("");
    setAmount(null);
    setDay(dates.today);
    marked([row]);
    onSaved?.();
  };
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = event.currentTarget;
    const found: { date?: string; amount?: string } = {};
    let amountPence: number | undefined;
    if (!day || day > dates.today) found.date = errors.date;
    if (asksAmount && amountText.trim()) {
      try { amountPence = typedPence(amountText); if (amountPence < 0) throw new RangeError("negative"); } catch { found.amount = errors.amount; }
    }
    setProblems(found);
    if (found.date || found.amount) { requestAnimationFrame(() => focusFirstInvalid(form)); return; }
    void run(() => (paying ? markPaid(businessId, row, day, reference, amountPence) : markFiled(businessId, row, day, reference)));
  };

  const failure = error ? <Notice tone="error">{error}</Notice> : null;
  if (!asking) {
    return (
      <>
        {row.left === "askPay" ? <p className={styles.text}>{copy.askPay}</p> : null}
        {failure}
        <div className="lh-actions">
          <Button variant="secondary" disabled={busy} onClick={() => { setError(""); setAsking(true); }}>{label}<span className="sr-only">: {name}</span></Button>
          {row.left === "askPay" ? <Button variant="secondary" busy={busy} busyLabel={copy.saving} onClick={() => void run(() => markNothingToPay(businessId, row, dates.today))}>{copy.nothingToPay}<span className="sr-only">: {name}</span></Button> : null}
        </div>
      </>
    );
  }
  return (
    <form className="lh-form lh-measure" noValidate onSubmit={submit} aria-label={`${label}: ${name}`}>
      <Field label={paying ? copy.paidDate : oneStep(row.kind) ? copy.doneDate : copy.sentDate} error={problems.date}>{(control) => <TextInput {...control} type="date" max={dates.today} autoFocus value={day} onChange={(event) => setDay(event.target.value)} />}</Field>
      {asksAmount ? <Field label={copy.amount} error={problems.amount}>{(control) => <AmountInput {...control} value={amountText} onValueChange={setAmount} />}</Field> : null}
      <Field label={copy.reference} optional>{(control) => <TextInput {...control} maxLength={200} value={reference} onChange={(event) => setReference(event.target.value)} />}</Field>
      {failure}
      <div className="lh-actions">
        <Button type="submit" variant="primary" busy={busy} busyLabel={copy.saving}>{copy.save}</Button>
        <Button variant="quiet" disabled={busy} onClick={() => { setAsking(false); setError(""); setProblems({}); }}>{copy.cancel}</Button>
      </div>
    </form>
  );
}

/** What "yes" says about a row: only what was still to be done. */
function yesOf(row: TaxDate): "Sent" | "Paid" | "SentPaid" | "Done" {
  if (row.left !== "file" || payOnly(row.kind)) return "Paid";
  if (oneStep(row.kind)) return "Done";
  return paidToo(row.kind) && row.status !== "paid" ? "SentPaid" : "Sent";
}

/** "Yes, sent and paid" for one date from before the business joined, on a page of its own. */
export function BeforeAnswer({ row, dates, businessId }: { row: TaxDate; dates: TaxDates; businessId: string }) {
  const { locale } = useUrlLocale();
  const copy = messages[locale].filings.dates;
  const marked = useMarked(businessId, dates, locale);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  if (!dates.canApprove) return <p className={styles.muted}>{copy.ownerOnly}</p>;
  const save = async () => {
    setBusy(true);
    setError("");
    const saved = await markBefore(businessId, row, dates.today);
    setBusy(false);
    if (!saved.ok) setError(markErrorText(saved.code, locale));
    marked(saved.ok ? [row] : []);
  };
  return (
    <>
      {error ? <Notice tone="error">{error}</Notice> : null}
      <div className="lh-actions"><Button variant="secondary" busy={busy} busyLabel={copy.saving} onClick={() => void save()}>{copy[`yes${yesOf(row)}` as const]}</Button></div>
    </>
  );
}

type BeforeProps = { dates: TaxDates; businessId: string; /** In Returns: opens or prepares the sheet of a row. */ onPrepare?(row: TaxDate): void; preparing?: string };

/** One kind of return from before the business joined: "yes" for all of it, and each period on its own. */
function BeforeGroup({ kind, rows, dates, businessId, onPrepare, preparing }: BeforeProps & { kind: string; rows: TaxDate[] }) {
  const { locale } = useUrlLocale();
  const all = messages[locale].filings;
  const copy = all.dates;
  const marked = useMarked(businessId, dates, locale);
  const saving = useRef(false);
  /** The id of the row being saved, or "all". */
  const [busy, setBusy] = useState("");
  const [step, setStep] = useState(0);
  const [total, setTotal] = useState(0);
  const [error, setError] = useState<{ at: string; text: string } | null>(null);

  const mark = async (list: TaxDate[], at: string) => {
    if (saving.current) return;
    saving.current = true;
    setBusy(at);
    setError(null);
    setTotal(list.length);
    const saved: TaxDate[] = [];
    let failed: string | null = null;
    for (const row of list) {
      setStep(saved.length + 1);
      const answer = await markBefore(businessId, row, dates.today);
      if (!answer.ok) { failed = answer.code; break; }
      saved.push(row);
    }
    saving.current = false;
    setBusy("");
    if (failed !== null) {
      const why = markErrorText(failed, locale);
      setError({ at, text: list.length > 1 ? `${fill(copy.savedSome, { n: saved.length, total: list.length })} ${why}` : why });
    }
    marked(saved);
    if (failed === null) {
      // The button goes with its row: the keyboard stays on the block, or on the page when the block goes too.
      const heading = document.getElementById(saved.length < dates.before.length ? "before-title" : "") ?? document.querySelector<HTMLElement>("main h1");
      if (heading) { heading.tabIndex = -1; heading.focus({ preventScroll: true }); }
    }
  };

  const yes = (row: TaxDate) => copy[`yes${yesOf(row)}` as const];
  const name = (row: TaxDate) => obligationTitle(row.kind, row.periodKey, locale);
  const detail = (row: TaxDate) => (row.left !== "file" && row.filedOn ? copy.sentPaidToo : fill(copy.wasDue, { date: shortDate(row.dueDate, dates.today, locale) }));
  const buttons = (row: TaxDate) => {
    const prepare = onPrepare && row.sheet && (dates.canEdit || row.sheet.packId) ? (
      <Button variant="quiet" busy={preparing === row.id} busyLabel={all.pack.building} disabled={busy !== "" || Boolean(preparing)} aria-label={`${row.sheet.packId ? all.rows.open : all.rows.prepare}: ${name(row)}`} onClick={() => onPrepare(row)}>{row.sheet.packId ? all.rows.open : all.rows.prepare}</Button>
    ) : null;
    const said = dates.canApprove ? (
      <Button variant="secondary" busy={busy === row.id} busyLabel={copy.saving} disabled={busy !== ""} aria-label={`${yes(row)}: ${name(row)}`} onClick={() => void mark([row], row.id)}>{yes(row)}</Button>
    ) : null;
    return prepare || said ? <div className="lh-actions">{said}{prepare}</div> : null;
  };
  const problem = (at: string) => (error?.at === at ? <Notice tone="error">{error.text}</Notice> : null);
  const below = (at: string, content: ReactNode) => { const said = problem(at); return content || said ? <>{content}{said}</> : undefined; };

  if (rows.length === 1) {
    const [row] = rows;
    return <Row testId="tax-date-before" title={name(row)} detail={detail(row)} below={<>{buttons(row)}{problem(row.id) ?? problem("all")}</>} />;
  }
  // The word that is true of every row: when some only lack the payment, "sent and paid" still is.
  const words = new Set(rows.map(yesOf));
  const word = words.size === 1 ? yesOf(rows[0]) : "SentPaid";
  const [first, last] = [rows[0], rows[rows.length - 1]];
  return (
    <Row
      testId="tax-date-before"
      title={groupTitle(kind, rows, locale)}
      detail={capital(fill(copy.span, { from: periodLabel(first.kind, first.periodKey, locale), to: periodLabel(last.kind, last.periodKey, locale) }))}
      below={(
        <>
          {dates.canApprove ? (
            <div className="lh-actions">
              <Button variant="secondary" busy={busy === "all"} busyLabel={fill(copy.savingOf, { n: step, total })} disabled={busy !== ""} onClick={() => void mark(rows, "all")}>{fill(copy[`yesAll${word}` as const], { count: rows.length })}<span className="sr-only">: {obligationTitle(kind, "", locale)}</span></Button>
            </div>
          ) : null}
          {problem("all")}
          <details className={`lh-disclosure ${styles.each}`}>
            <summary><span>{copy.oneByOne}<span className="sr-only">: {obligationTitle(kind, "", locale)}</span></span></summary>
            <Rows label={obligationTitle(kind, "", locale)}>
              {rows.map((row) => <Row key={row.id} title={periodLabel(row.kind, row.periodKey, locale) || name(row)} detail={detail(row)} below={below(row.id, buttons(row))} />)}
            </Rows>
          </details>
        </>
      )}
    />
  );
}

/** What fell due before the business joined: a question, never red and never in the number of overdue ones. */
export function BeforeYouJoined({ dates, businessId, onPrepare, preparing }: BeforeProps) {
  const { locale } = useUrlLocale();
  const copy = messages[locale].filings.dates;
  if (dates.before.length === 0) return null;
  return (
    <section className={`lh-card ${styles.card}`} id="before" aria-labelledby="before-title">
      <div className={styles.head}>
        <h2 className={styles.title} id="before-title" tabIndex={-1}>{fill(copy.beforeTitle, { count: dates.before.length })}</h2>
        <p className={styles.muted}>{copy.beforeAsk}</p>
        {dates.canApprove ? null : <p className={styles.muted}>{copy.ownerOnly}</p>}
      </div>
      <Rows labelledBy="before-title">
        {groupByKind(dates.before).map((group) => <BeforeGroup key={group.kind} kind={group.kind} rows={group.rows} dates={dates} businessId={businessId} onPrepare={onPrepare} preparing={preparing} />)}
      </Rows>
      {onPrepare ? null : <p className={styles.muted}>{copy.notSent} <ButtonLink variant="quiet" href={localeHref(`/business/${businessId}/filings#before`, locale)}>{copy.openReturns}</ButtonLink></p>}
    </section>
  );
}

/** The same question as one line, for a page that only points to it. Inside <Rows>. */
export function BeforeLine({ dates, businessId }: { dates: TaxDates; businessId: string }) {
  const { locale } = useUrlLocale();
  const copy = messages[locale].filings.dates;
  if (dates.before.length === 0) return null;
  return <Row title={fill(copy.beforeTitle, { count: dates.before.length })} detail={copy.beforeLine} href={localeHref(`/business/${businessId}/calendar`, locale) + "#before"} />;
}
