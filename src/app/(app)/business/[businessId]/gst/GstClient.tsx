"use client";

import { usePathname, useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from "react";

import { messages } from "@/i18n/config";
import { withLocale } from "@/i18n/locale";
import { parsePounds } from "@/modules/accounting/money";
import { humanizeServerText } from "@/modules/experience/ui/server-text";
import { prepareSheet } from "@/modules/filings/mark-done";
import type { TaxDate, TaxDates } from "@/modules/filings/tax-dates";
import { BeforeAnswer, markErrorText, MarkDone, taxDateDetail } from "@/modules/filings/ui/TaxDateRows";
import type { GstReturnView } from "@/modules/gst/gst-service";
import type { GstAdjustment } from "@/modules/gst/repository";
import { formatDate, formatDateRange, formatMoney } from "@/ui/format";
import { AmountInput, Badge, Button, ButtonLink, DataTable, ErrorState, Field, focusFirstInvalid, LoadingState, Notice, PageHeader, Row, Rows, Select, TextInput, useConfirm, useSendKey, useToast } from "@/ui/primitives";
import { useUrlLocale } from "@/ui/useUrlLocale";

import { useIsWide } from "../_money/useIsWide";
import compact from "../calendar/compact.module.css";
import { Fold, goToSection } from "../calendar/Fold";
import { useBooksGap } from "../reports/useBooksGap";
import type { ViewerAccess } from "../sales/access-rules";
import { fill, todayIso } from "../sales/money-format";

import { pendingSteps, unsortedText, type GstPending } from "./blockers";
import { FigureLink } from "./FigureLink";
import styles from "./gst.module.css";

type Period = { from: string; to: string };
type FieldErrors = Partial<Record<"from" | "to" | "description" | "amount", string>>;

const BOXES = [1, 2, 3, 4, 5, 6, 7, 8] as const;
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

const plural = (forms: { one: string; other: string }, count: number) => count === 1 ? forms.one : forms.other;

// The period of the same length before (-1) or after (+1) this one, by whole calendar months.
function shiftPeriod(period: Period, direction: -1 | 1): Period {
  const [fromYear, fromMonth] = period.from.split("-").map(Number);
  const [toYear, toMonth] = period.to.split("-").map(Number);
  const months = toYear * 12 + toMonth - (fromYear * 12 + fromMonth) + 1;
  const start = fromYear * 12 + (fromMonth - 1) + direction * months;
  const end = start + months - 1;
  const iso = (index: number, day: number) => `${String(Math.floor(index / 12)).padStart(4, "0")}-${String((index % 12) + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  const lastDay = new Date(Date.UTC(Math.floor(end / 12), (end % 12) + 1, 0)).getUTCDate();
  return { from: iso(start, 1), to: iso(end, lastDay) };
}

const gstReturns = (dates: TaxDates): TaxDate[] => [...dates.overdue, ...dates.next, ...dates.before, ...dates.done].filter((row) => row.kind === "gst_return" && row.periodStart !== null && row.periodEnd !== null);
const periodOf = (row: TaxDate | undefined): Period | undefined => (row?.periodStart && row.periodEnd ? { from: row.periodStart, to: row.periodEnd } : undefined);

/** The return that needs something: the oldest overdue one, then the first that can be sent, then the one in course. Never one from before the business joined. */
function returnToShow(dates: TaxDates | null): Period | undefined {
  if (!dates) return undefined;
  const gst = (rows: TaxDate[]) => rows.filter((row) => row.kind === "gst_return" && periodOf(row));
  return periodOf(gst(dates.overdue)[0]
    ?? gst(dates.next).find((row) => row.readyOn === null)
    ?? gst([...dates.next, ...dates.done]).find((row) => row.periodStart! <= dates.today && dates.today <= row.periodEnd!));
}

/** A sentence with one amount in it, which is a component. */
function around(template: string, amount: ReactNode): ReactNode {
  const [before, after = ""] = template.split("{amount}");
  return <>{before}{amount}{after}</>;
}

export default function GstClient({ businessId, access, dates }: { businessId: string; access: ViewerAccess; /** Null when they could not be read. */ dates: TaxDates | null }) {
  const { locale, searchParams } = useUrlLocale();
  const router = useRouter();
  const pathname = usePathname();
  const toast = useToast();
  const confirm = useConfirm();
  const copy = messages[locale].gst;
  const api = `/api/businesses/${businessId}/gst`;
  const periodHintId = useId();

  // The period in the address is the period on screen: a reload and a shared link keep it.
  const urlFrom = searchParams.get("from");
  const urlTo = searchParams.get("to");
  const urlPeriod: Period | undefined = urlFrom && urlTo && ISO_DAY.test(urlFrom) && ISO_DAY.test(urlTo) ? { from: urlFrom, to: urlTo } : undefined;
  // Chosen once, before anything is asked for: marking a return as sent must not jump to another.
  const [start] = useState(() => returnToShow(dates));
  const wanted = urlPeriod ?? start;
  const wide = useIsWide();

  const [data, setData] = useState<GstReturnView | null>(null);
  const [forbidden, setForbidden] = useState(false);
  const [notFound, setNotFound] = useState(false);
  const [loadError, setLoadError] = useState(false);
  /** The app has no rates for the dates of the address: nothing to try again, only another period to look at. */
  const [noRates, setNoRates] = useState(false);
  const [loading, setLoading] = useState(true);
  // A 403 on a write: the person may still read the page, but the writing controls go away.
  const [writeForbidden, setWriteForbidden] = useState(false);
  const [preparing, setPreparing] = useState(false);
  const [prepareError, setPrepareError] = useState("");
  /** The return a correction is about: a date's id, or "other" to type its period. Null: the latest one. */
  const [which, setWhich] = useState<string | null>(null);
  const [originalFrom, setOriginalFrom] = useState("");
  const [originalTo, setOriginalTo] = useState("");
  const [description, setDescription] = useState("");
  const [amount, setAmount] = useState("");
  const [box, setBox] = useState<"6" | "7">("6");
  const [errors, setErrors] = useState<FieldErrors>({});
  const [formVersion, setFormVersion] = useState(0);
  const [saving, setSaving] = useState(false);
  // A double click, a retry or a retry after a reload sends the same key, so the server records it once.
  const sendKey = useSendKey(`gst-correction:${businessId}`);
  const carryKeys = { 6: useSendKey(`gst-filed-change-6:${businessId}`), 7: useSendKey(`gst-filed-change-7:${businessId}`) };
  const [carrying, setCarrying] = useState(false);
  const [carryError, setCarryError] = useState("");
  const [formError, setFormError] = useState("");
  const [markingId, setMarkingId] = useState("");
  const [markError, setMarkError] = useState("");
  const latest = useRef(0);

  const canEdit = access.canEdit && !writeForbidden;
  // Money with no category is not always a line to sort: the workbook may be the reason.
  const booksGap = useBooksGap(businessId, data?.checks.blockers.some((blocker) => blocker.key === "uncoded_lines") ? data.period : null);
  const stepsOf = (blockers: GstReturnView["checks"]["blockers"]) => pendingSteps(blockers, Boolean(booksGap.gap?.fix));

  const load = async (period?: Period) => {
    const mine = ++latest.current;
    setLoading(true);
    setLoadError(false);
    setNoRates(false);
    try {
      const query = period ? `?from=${encodeURIComponent(period.from)}&to=${encodeURIComponent(period.to)}` : "";
      const response = await fetch(`${api}/returns${query}`);
      // Read to the end even when it is late: an answer nobody reads keeps its connection taken.
      if (mine !== latest.current) { await response.arrayBuffer(); return; }
      if (response.status === 403) { setForbidden(true); return; }
      if (response.status === 404) { setNotFound(true); return; }
      if (response.status === 422) { setNoRates(true); return; }
      if (!response.ok) throw new Error();
      const view = await response.json() as GstReturnView;
      if (mine !== latest.current) return;
      setData(view);
    } catch {
      if (mine === latest.current) setLoadError(true);
    } finally {
      if (mine === latest.current) setLoading(false);
    }
  };

  useEffect(() => { void load(wanted); }, [businessId, wanted?.from, wanted?.to]);

  const date = (iso: string) => formatDate(iso, locale);
  // The arrows are off while a period loads, which takes the keyboard off them: it goes back to the one that was pressed, or to the first button there is: a period with no rates has no arrows.
  const arrow = useRef<HTMLElement | null>(null);
  const page = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (loading || !arrow.current) return;
    if (document.activeElement === null || document.activeElement === document.body) (arrow.current.isConnected && !arrow.current.matches(":disabled") ? arrow.current : page.current?.querySelector<HTMLElement>("button:enabled"))?.focus({ preventScroll: true });
    arrow.current = null;
  }, [loading, data]);
  const goTo = (target: Period, pressed: HTMLElement) => {
    arrow.current = pressed;
    const params = new URLSearchParams(searchParams.toString());
    params.set("from", target.from);
    params.set("to", target.to);
    router.replace(withLocale(pathname, params, locale), { scroll: false });
  };
  // Links to other pages carry the language only, so from and to do not travel with them.
  const pageHref = (path: string) => withLocale(`/business/${businessId}${path}`, "", locale);

  const finishedReturns = dates ? gstReturns(dates).filter((row) => row.periodEnd! < dates.today).sort((a, b) => b.periodEnd!.localeCompare(a.periodEnd!)) : [];
  const chosen = which ?? finishedReturns[0]?.id ?? "other";

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = event.currentTarget;
    const picked = periodOf(finishedReturns.find((row) => row.id === chosen));
    const from = picked?.from ?? originalFrom;
    const to = picked?.to ?? originalTo;
    const check = copy.corrections.form.validation;
    const next: FieldErrors = {};
    if (!from) next.from = check.from;
    if (!to) next.to = check.to;
    else if (from && to < from) next.to = check.order;
    else if (to >= todayIso()) next.to = check.notOver;
    if (description.trim() === "") next.description = check.description;
    let gstEffectPence = 0;
    try {
      gstEffectPence = parsePounds(amount.trim());
    } catch {
      gstEffectPence = 0;
    }
    if (amount.trim() === "" || gstEffectPence === 0) next.amount = copy.corrections.form.invalidAmount;
    setFormError("");
    setErrors(next);
    if (Object.keys(next).length > 0) {
      setTimeout(() => focusFirstInvalid(form), 0);
      return;
    }
    setSaving(true);
    try {
      const body = { originalFrom: from, originalTo: to, description: description.trim(), gstEffectPence, box: Number(box), date: todayIso() };
      const response = await fetch(`${api}/corrections`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ clientKey: sendKey.of(body), ...body }),
      });
      if (response.status === 403) { setWriteForbidden(true); return; }
      if (!response.ok) { setFormError(copy.corrections.form.saveError); return; }
      const saved = await response.json() as GstAdjustment;
      toast.show({ message: saved.route === "current_return" ? copy.corrections.form.savedCarried : copy.corrections.form.savedWaiting });
      sendKey.done();
      setWhich(null);
      setOriginalFrom("");
      setOriginalTo("");
      setDescription("");
      setAmount("");
      setFormVersion((version) => version + 1);
      await load(data?.period);
    } catch {
      setFormError(messages[locale].ui.common.offline);
    } finally {
      setSaving(false);
    }
  };

  /** The proposed correction, as it is: the books have the GST already, so only the return is told. */
  const carry = async ({ period, corrections }: NonNullable<GstReturnView["filedChange"]>) => {
    setCarrying(true);
    setCarryError("");
    try {
      let waiting = false;
      for (const { box: changed, gstEffectPence } of corrections) {
        const body = { originalFrom: period.from, originalTo: period.to, description: copy.filedChange.reason, gstEffectPence, box: changed, date: todayIso(), counterAccount: "gst_control" };
        const response = await fetch(`${api}/corrections`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ clientKey: carryKeys[changed].of(body), ...body }) });
        if (response.status === 403) { setWriteForbidden(true); return; }
        if (!response.ok) { setCarryError(copy.corrections.reportError); return; }
        carryKeys[changed].done();
        waiting ||= (await response.json() as GstAdjustment).route === "revenue_jersey";
      }
      toast.show({ message: waiting ? copy.corrections.form.savedWaiting : copy.corrections.form.savedCarried });
    } catch {
      setCarryError(messages[locale].ui.common.offline);
    } finally {
      await load(data?.period);
      setCarrying(false);
    }
  };

  const markReported = async (id: string) => {
    const reportedOn = todayIso();
    const agreed = await confirm({
      title: fill(copy.corrections.confirmReportedTitle, { date: date(reportedOn) }),
      body: copy.corrections.confirmReported,
      confirmLabel: copy.corrections.markReported,
      cancelLabel: copy.corrections.notYet,
      tone: "default",
    });
    if (!agreed) return;
    setMarkingId(id);
    setMarkError("");
    try {
      const response = await fetch(`${api}/corrections/${encodeURIComponent(id)}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ reportedOn }),
      });
      if (response.status === 403) { setWriteForbidden(true); return; }
      if (!response.ok) { setMarkError(id); return; }
      toast.show({ message: copy.corrections.reportedSaved });
      await load(data?.period);
    } catch {
      setMarkError(id);
    } finally {
      setMarkingId("");
    }
  };

  const chevron = (d: string) => <svg viewBox="0 0 24 24" focusable="false"><path d={d} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /></svg>;

  const renderNav = (current: GstReturnView) => {
    const ended = current.period.to < todayIso();
    return (
      <div className={styles.periodNav}>
        <Button iconOnly aria-label={copy.period.previous} disabled={loading} icon={chevron("M15 6l-6 6 6 6")} onClick={(event) => goTo(shiftPeriod(current.period, -1), event.currentTarget)} />
        <h2 className={styles.range} id="gst-period-title" aria-live="polite">{formatDateRange(current.period.from, current.period.to, locale)}</h2>
        <Button iconOnly aria-label={copy.period.next} aria-describedby={ended ? undefined : "gst-next-hint"} disabled={loading || !ended} icon={chevron("M9 6l6 6-6 6")} onClick={(event) => goTo(shiftPeriod(current.period, 1), event.currentTarget)} />
        {ended ? null : <span className="sr-only" id="gst-next-hint">{copy.period.nextNotEnded}</span>}
      </div>
    );
  };

  const rowOf = (current: GstReturnView) => (dates && current.registered ? gstReturns(dates).find((row) => row.periodStart === current.period.from && row.periodEnd === current.period.to) : undefined);

  const prepare = async (row: TaxDate) => {
    if (preparing) return;
    setPreparing(true);
    setPrepareError("");
    const made = await prepareSheet(businessId, row);
    if (made.ok) { router.push(withLocale(`/business/${businessId}/filings`, `pack=${made.packId}`, locale)); return; }
    setPrepareError(markErrorText(made.code, locale));
    setPreparing(false);
  };

  /** What this return comes to, and where it stands: still open, to be sent, to be paid or done. */
  const renderOwe = (current: GstReturnView) => {
    const { settlement, dueDate, annualDates, checks } = current;
    const row = rowOf(current);
    const pending = stepsOf(checks.blockers).length;
    const ended = current.period.to < todayIso();
    const before = row !== undefined && dates !== null && dates.before.some((one) => one.id === row.id);
    const paying = row?.left === "pay" || row?.left === "askPay";
    const recorded = row !== undefined && (row.left === null || paying || row.paidOn !== null);
    const books = <FigureLink businessId={businessId} figureKey="gst.settlement" pence={settlement.amountPence} locale={locale} context={copy.boxes.short["8"]} />;
    const figure = !current.registered ? around(copy.settlement[settlement.kind], books)
      : row?.left === null || before || (paying && row?.amountPence === null) ? around(copy.status.booksSay, books)
      : paying ? around(copy.status.toPay, formatMoney(row?.amountPence ?? 0))
      : !ended || pending > 0 ? around(copy.soFar[settlement.kind], books)
      : around(copy.settlement[settlement.kind], books);

    const due = annualDates ? `${fill(copy.scheme.returnDue, { date: date(annualDates.returnDue) })} ${fill(copy.scheme.interimDue, { date: date(annualDates.interimPaymentDue) })}`
      : dueDate === null ? copy.period.noDue : fill(copy.period.due, { date: date(dueDate) });
    const late = row !== undefined && dates !== null && dates.overdue.some((one) => one.id === row.id);
    const detail = row && dates ? taxDateDetail(row, dates.today, locale) : null;
    const under = () => {
      if (!current.registered) return null;
      if (before && row && dates) return <><p>{row.left === "file" ? copy.status.before : detail?.text}</p><BeforeAnswer row={row} dates={dates} businessId={businessId} /></>;
      if (recorded && row && dates) return <><p className={late ? "lh-late" : compact.muted}>{detail?.text}</p>{canEdit ? <MarkDone row={row} dates={dates} businessId={businessId} /> : null}</>;
      return (
        <>
          <p className={compact.muted}>{!ended && !annualDates && dueDate ? fill(copy.status.ends, { end: date(current.period.to), due: date(dueDate) }) : due}{late ? ` ${copy.period.late}` : ""}</p>
          {ended && pending > 0 ? <p className={compact.muted}>{fill(plural(copy.status.canChange, pending), { count: pending })}</p> : null}
          {ended && !row ? <p className={compact.muted}>{copy.status.unknown}</p> : null}
        </>
      );
    };
    const sentence: string = copy.sum;
    const [sales, reclaim = ""] = sentence.split("{reclaim}");
    const [first, middle = ""] = sales.split("{sales}");
    const box = (number: 6 | 7) => <FigureLink businessId={businessId} figureKey={`gst.box.${number}`} pence={current.return.boxes[number - 1]} locale={locale} context={fill(copy.corrections.box, { box: number })} />;
    return (
      <div className={styles.oweLine}>
        <p className={row?.left === null ? styles.oweDone : styles.owe}>{figure}</p>
        <p className={`${compact.muted} ${styles.sum}`}>{first}{box(6)}{middle}{box(7)}{reclaim}</p>
        {under()}
        {current.return.unpaidReversalPence > 0 ? <p className={compact.muted}>{fill(copy.settlement.unpaidReversal, { amount: formatMoney(current.return.unpaidReversalPence) })}</p> : null}
      </div>
    );
  };

  const FIX: Partial<Record<GstPending["key"], string>> = {
    uncoded_lines: "/movements/review", tray_not_empty: "/movements/review",
    bank_not_reconciled: "/bank", bank_not_reviewed: "/bank", bank_balances_missing: "/bank",
  };
  const isLines = (step: GstPending) => step.blockers.some((blocker) => blocker.key === "tray_not_empty");

  /** Under the figure only what is left to do, each thing once, and one button. */
  const renderReview = (current: GstReturnView) => {
    const { checks } = current;
    const row = rowOf(current);
    const done = row?.left === null;
    const ended = current.period.to < todayIso();
    const pending = stepsOf(checks.blockers);
    const waiting = current.corrections.some((item) => item.route === "revenue_jersey" && item.reportedOn === null);
    const warnings = [...new Set([...current.return.warnings, ...checks.warnings])];
    const stepTitle = (step: GstPending) => {
      if (!isLines(step)) return copy.review.blockers[step.key];
      const count = step.blockers.map((blocker) => /^\d+/.exec(blocker.detail)?.[0]).find(Boolean);
      return count ? fill(plural(copy.review.lines, Number(count)), { count }) : copy.review.lines.some;
    };
    const ready = ended && pending.length === 0 && !checks.empty && (row?.left ?? "file") === "file";
    const packId = row?.sheet?.status === "invalid" ? null : row?.sheet?.packId ?? null;
    const main = ready ? "primary" : "secondary";
    const button = packId ? <ButtonLink variant={main} href={withLocale(`/business/${businessId}/filings`, `pack=${packId}`, locale)}>{copy.review.open}</ButtonLink>
      : done || !current.registered || !canEdit ? null
      : !row ? <ButtonLink variant={main} href={pageHref("/filings")}>{copy.review.prepare}</ButtonLink>
      : <Button variant={main} busy={preparing} busyLabel={messages[locale].filings.pack.building} onClick={() => void prepare(row)}>{ended && (pending.length === 0 || checks.empty) ? copy.review.prepare : copy.review.soFar}</Button>;
    return (
      <div className={compact.tight}>
        {checks.empty ? <p><Badge tone="neutral">{copy.review.empty}</Badge></p> : ready ? <p><Badge tone="positive">{copy.review.ready}</Badge></p> : null}
        {(!done && pending.length > 0) || waiting ? (
          <Rows>
            {done ? null : pending.map((step) => {
              if (step.key === "uncoded_lines" && !isLines(step)) {
                const { text, note, path } = unsortedText(booksGap, locale);
                return <Row key={step.key} title={text} detail={note} href={path ? pageHref(path) : undefined} />;
              }
              const page = FIX[step.key];
              // The sentence of the uncategorised lines is the row's own text: it has nothing more to say.
              const details = isLines(step) ? [] : step.blockers.map((blocker) => humanizeServerText(locale === "es" ? blocker.es : blocker.detail, locale)).filter(Boolean);
              return <Row key={step.key} title={stepTitle(step)} detail={details.length > 0 ? details.join(" ") : undefined} href={page ? pageHref(page) : undefined} />;
            })}
            {waiting ? <Row title={copy.review.correction} onSelect={() => goToSection("gst-corrections")} /> : null}
          </Rows>
        ) : null}
        {checks.empty && !done ? <p className={compact.muted}>{copy.review.emptyHint}</p> : null}
        {prepareError ? <Notice tone="error">{prepareError}</Notice> : null}
        {button ? <div className="lh-actions">{button}</div> : null}
        {row && dates && canEdit && ended && row.left === "file" && row.paidOn === null && !dates.before.some((one) => one.id === row.id) ? (
          <details className="lh-disclosure">
            <summary>{copy.review.already}</summary>
            <MarkDone row={row} dates={dates} businessId={businessId} />
          </details>
        ) : null}
        {warnings.length > 0 && (
          <details className="lh-disclosure">
            <summary>{fill(copy.review.warningsTitle, { count: warnings.length })}</summary>
            <ul className={styles.warnings}>{warnings.map((warning) => <li key={warning}>{warning}</li>)}</ul>
          </details>
        )}
      </div>
    );
  };

  const renderBoxes = (current: GstReturnView) => {
    const behind = (number: (typeof BOXES)[number]) => {
      if (number === 3) return null;
      if (number === 8) return copy.boxes.derived8;
      const count = current.return.lines[number]?.length ?? 0;
      return count === 0 ? null : fill(plural(copy.boxes.entries, count), { count });
    };
    return (
      <Fold id="gst-boxes" title={copy.boxes.title} open={wide}>
        <p className={compact.muted}>{copy.boxes.intro}</p>
        <div className={`${compact.table} ${compact.pairs}`}>
          <DataTable
            caption={copy.boxes.caption}
            captionHidden
            rows={[...BOXES]}
            rowKey={(number) => String(number)}
            empty={null}
            columns={[
              {
                key: "what", header: copy.boxes.columns.what, primary: true,
                cell: (number) => <span className={styles.box}><span className={number === 8 ? compact.strong : undefined}>{number}. {copy.boxes.labels[String(number) as keyof typeof copy.boxes.labels]}</span>{behind(number) ? <span className={compact.muted}>{behind(number)}</span> : null}</span>,
              },
              {
                key: "amount", header: copy.boxes.columns.amount, align: "end",
                cell: (number) => <span className={number === 8 ? compact.strong : undefined}><FigureLink businessId={businessId} figureKey={`gst.box.${number}`} pence={current.return.boxes[number - 1]} locale={locale} context={fill(copy.corrections.box, { box: number })} /></span>,
              },
            ]}
          />
        </div>
      </Fold>
    );
  };

  const renderCompare = (current: GstReturnView) => {
    const previous = current.checks.previousBoxes;
    if (previous === null) return null;
    const change = (pence: number) => `${pence > 0 ? "+" : ""}${formatMoney(pence)}`;
    const difference = current.return.boxes[7] - previous[7];
    return (
      <Fold id="gst-compare" title={copy.compare.title} side={change(difference)}>
        <div className={`${compact.table} ${compact.plain}`}>
          <DataTable
            compact
            caption={copy.compare.caption}
            captionHidden
            rows={[...BOXES]}
            rowKey={(number) => String(number)}
            empty={null}
            columns={[
              { key: "what", header: copy.compare.columns.box, primary: true, cell: (number) => `${number}. ${copy.boxes.short[String(number) as keyof typeof copy.boxes.short]}` },
              { key: "current", header: copy.compare.columns.current, align: "end", cell: (number) => formatMoney(current.return.boxes[number - 1]) },
              { key: "previous", header: copy.compare.columns.previous, align: "end", cell: (number) => formatMoney(previous[number - 1]) },
              { key: "change", header: copy.compare.columns.change, align: "end", cell: (number) => change(current.return.boxes[number - 1] - previous[number - 1]) },
            ]}
          />
        </div>
      </Fold>
    );
  };

  const renderUnsupported = ({ partialExemption }: GstReturnView) => (partialExemption.passes ? null : (
    <Notice tone="warning" title={copy.scheme.notSupportedTitle} action={partialExemption.offerHandoffPack ? <ButtonLink href={pageHref("/year")}>{copy.scheme.handoffLink}</ButtonLink> : undefined}>
      {partialExemption.notSupportedReason && <p className={styles.noticeText}>{copy.scheme.notSupportedBody}</p>}
      {partialExemption.offerHandoffPack && <p className={styles.noticeText}>{copy.scheme.handoff}</p>}
    </Notice>
  ));

  const renderCorrection = (item: GstAdjustment) => {
    const effect = fill(item.gstEffectPence >= 0 ? copy.corrections.more : copy.corrections.less, { amount: formatMoney(Math.abs(item.gstEffectPence)) });
    const waiting = item.route === "revenue_jersey" && item.reportedOn === null;
    return (
      <li className={styles.correction} key={item.id}>
        <p><strong>{item.description}</strong></p>
        <p className={compact.muted}>{fill(copy.corrections.period, { start: date(item.originalPeriodFrom), end: date(item.originalPeriodTo) })}</p>
        <p>{effect}{item.box !== null && <>, {fill(copy.corrections.box, { box: item.box })}</>}</p>
        <p className={compact.muted}>
          {item.route === "current_return"
            ? (item.carriedPeriodFrom && item.carriedPeriodTo ? fill(copy.corrections.carriedIn, { start: date(item.carriedPeriodFrom), end: date(item.carriedPeriodTo) }) : copy.corrections.carried)
            : item.reportedOn !== null ? fill(copy.corrections.reportedOn, { date: date(item.reportedOn) }) : copy.corrections.waiting}
        </p>
        {markError === item.id && <Notice tone="error">{copy.corrections.reportError}</Notice>}
        {waiting && canEdit && (
          <div className="lh-actions">
            <Button busy={markingId === item.id} busyLabel={copy.corrections.marking} disabled={markingId !== ""} onClick={() => void markReported(item.id)}>{copy.corrections.markReported}</Button>
          </div>
        )}
      </li>
    );
  };

  const renderForm = () => (
    <details className="lh-disclosure">
      <summary><h3 className={compact.subtitle} id="gst-correction-form-title">{copy.corrections.form.title}</h3></summary>
      <form className={styles.form} noValidate aria-labelledby="gst-correction-form-title" onSubmit={(event) => void submit(event)}>
        <fieldset className={styles.fieldset} disabled={saving}>
          {finishedReturns.length > 0 ? (
            <Field label={copy.corrections.form.which}>
              {(control) => (
                <Select {...control} value={chosen} onChange={(event) => { setWhich(event.target.value); setErrors((current) => ({ ...current, from: undefined, to: undefined })); }}>
                  {finishedReturns.map((row) => <option key={row.id} value={row.id}>{formatDateRange(row.periodStart!, row.periodEnd!, locale)}</option>)}
                  <option value="other">{copy.corrections.form.another}</option>
                </Select>
              )}
            </Field>
          ) : null}
          {chosen === "other" ? (
            <>
              <div className={styles.dates}>
                <Field label={copy.corrections.form.originalFrom} error={errors.from}>
                  {(control) => <TextInput {...control} type="date" max={todayIso()} aria-describedby={[control["aria-describedby"], periodHintId].filter(Boolean).join(" ")} value={originalFrom} onChange={(event) => setOriginalFrom(event.target.value)} />}
                </Field>
                <Field label={copy.corrections.form.originalTo} error={errors.to}>
                  {(control) => <TextInput {...control} type="date" max={todayIso()} aria-describedby={[control["aria-describedby"], periodHintId].filter(Boolean).join(" ")} value={originalTo} onChange={(event) => setOriginalTo(event.target.value)} />}
                </Field>
              </div>
              <p className={compact.muted} id={periodHintId}>{copy.corrections.form.periodHint}</p>
            </>
          ) : null}
          <Field label={copy.corrections.form.amount} hint={copy.corrections.form.amountHint} error={errors.amount}>
            {(control) => (
              <>
                <p className={styles.signLegend}>{copy.corrections.form.signLegend}</p>
                <AmountInput
                  {...control}
                  key={formVersion}
                  signed
                  signLabels={{ positive: copy.corrections.form.signMore, negative: copy.corrections.form.signLess }}
                  value={amount}
                  onValueChange={setAmount}
                />
              </>
            )}
          </Field>
          <Field label={copy.corrections.form.box}>
            {(control) => (
              <Select {...control} value={box} onChange={(event) => setBox(event.target.value as "6" | "7")}>
                <option value="6">{copy.corrections.form.box6}</option>
                <option value="7">{copy.corrections.form.box7}</option>
              </Select>
            )}
          </Field>
          <Field label={copy.corrections.form.description} hint={copy.corrections.form.descriptionHint} error={errors.description}>
            {(control) => <TextInput {...control} type="text" maxLength={500} value={description} onChange={(event) => setDescription(event.target.value)} />}
          </Field>
          {formError && <Notice tone="error">{formError}</Notice>}
          <div className="lh-actions">
            <Button variant="primary" type="submit" busy={saving} busyLabel={copy.corrections.form.saving}>{copy.corrections.form.submit}</Button>
          </div>
        </fieldset>
      </form>
    </details>
  );

  const renderCorrections = (current: GstReturnView) => {
    const waiting = current.corrections.filter((item) => item.route === "revenue_jersey" && item.reportedOn === null).length;
    return (
      <Fold
        id="gst-corrections"
        title={copy.corrections.title}
        side={waiting > 0 ? <Badge tone="warning">{copy.corrections.waiting}</Badge> : current.corrections.length > 0 ? current.corrections.length : copy.corrections.none}
      >
        <p className={compact.muted}>{copy.corrections.hint}</p>
        {current.corrections.length > 0 && <ul className={compact.rows}>{current.corrections.map(renderCorrection)}</ul>}
        {canEdit && renderForm()}
      </Fold>
    );
  };

  const renderFiledChange = ({ filedChange }: GstReturnView) => (filedChange && (
    <Notice tone="warning" title={copy.filedChange.title} action={canEdit ? <Button busy={carrying} busyLabel={copy.common.working} onClick={() => void carry(filedChange)}>{copy.filedChange.carry}</Button> : undefined}>
      <p className={styles.noticeText}>{fill(filedChange.gstEffectPence < 0 ? copy.filedChange.less : copy.filedChange.more, { amount: formatMoney(Math.abs(filedChange.gstEffectPence)) })}</p>
      {carryError && <p className={styles.noticeText} role="alert">{carryError}</p>}
    </Notice>
  ));

  const renderWithoutGst = ({ withoutGst }: GstReturnView) => (withoutGst.length === 0 ? null : (
    <Notice tone="warning" title={fill(copy.withoutGst.title, { count: withoutGst.length })}>
      <p className={styles.noticeText}>{copy.withoutGst.body}</p>
      <ul className={styles.warnings}>{withoutGst.slice(0, 5).map((entry) => <li key={entry.entryId}>{date(entry.date)} · {entry.name}</li>)}{withoutGst.length > 5 ? <li>…</li> : null}</ul>
    </Notice>
  ));

  const renderContent = (current: GstReturnView) => {
    const overdue = dates ? dates.overdue.filter((row) => row.kind === "gst_return") : [];
    const oldest = overdue.length > 1 && rowOf(current)?.id === overdue[0].id;
    return (
      <div className="lh-columns" aria-busy={loading}>
        <div className={compact.stack}>
          <section className={`lh-card ${compact.stack}`} aria-labelledby="gst-period-title">
            {oldest ? <p className="lh-late">{fill(copy.status.oldest, { count: overdue.length })}</p> : null}
            {renderNav(current)}
            {renderFiledChange(current)}
            {renderWithoutGst(current)}
            {current.registered
              ? <>{renderOwe(current)}{renderReview(current)}</>
              : <Notice tone="info" title={copy.notRegisteredTitle}>{copy.notRegisteredBody}</Notice>}
          </section>
          {renderUnsupported(current)}
          {writeForbidden && access.canEdit && <Notice tone="info">{copy.readOnly}</Notice>}
          <div className={`lh-card ${compact.folds}`}>
            {current.registered ? null : <Fold id="gst-books" title={copy.showFigures}>{renderOwe(current)}{renderReview(current)}{renderBoxes(current)}</Fold>}
            {renderCompare(current)}
            {renderCorrections(current)}
          </div>
        </div>
        {current.registered ? <div className={`lh-card ${compact.folds}`}>{renderBoxes(current)}</div> : null}
      </div>
    );
  };

  return (
    <div className="lh-page" ref={page}>
      <PageHeader title={copy.title} description={data?.registered === false ? undefined : copy.description} />
      {!access.canEdit && !forbidden && <Notice tone="info">{copy.readOnly}</Notice>}
      {forbidden && <Notice tone="info">{copy.forbidden}</Notice>}
      {notFound && <Notice tone="info">{copy.notFound}</Notice>}
      {loadError && <ErrorState title={copy.loadError} body={copy.loadErrorBody} retry={{ label: copy.retry, onClick: () => void load(data?.period ?? wanted) }} />}
      {noRates && wanted && <Notice tone="info" title={formatDateRange(wanted.from, wanted.to, locale)} action={<Button onClick={(event) => goTo(shiftPeriod(wanted, 1), event.currentTarget)}>{copy.period.next}</Button>}>{copy.noRates}</Notice>}
      {loading && !data && !forbidden && !notFound && !loadError && <LoadingState label={copy.loading} />}
      {!forbidden && !notFound && !loadError && !noRates && data && renderContent(data)}
    </div>
  );
}
