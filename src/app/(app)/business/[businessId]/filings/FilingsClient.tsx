"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";

import { messages } from "@/i18n/config";
import { localeHref } from "@/modules/experience/ui/format";
import { obligationTitle, periodLabel } from "@/modules/experience/ui/period-label";
import { inputFormsFor } from "@/modules/filings/input-forms";
import type { TaxDatesAnswer } from "@/modules/filings/load-tax-dates";
import { prepareSheet } from "@/modules/filings/mark-done";
import type { PackView } from "@/modules/filings/pack";
import { dueWithin, groupByKind, SOON_DAYS, taxDateHref, type TaxDate, type TaxDates } from "@/modules/filings/tax-dates";
import { BeforeYouJoined, groupTitle, markErrorText, MarkDone, SheetBadge, taxDateAmount, taxDateDetail } from "@/modules/filings/ui/TaxDateRows";
import { dueText } from "@/ui/due-text";
import { formatDate, formatDateRange } from "@/ui/format";
import { Badge, Button, ButtonLink, EmptyState, ErrorState, Field, LoadingState, Notice, PageHeader, Row, Rows, Select, useToast } from "@/ui/primitives";
import { pendingChanged } from "@/ui/shell/pending-count";
import { ReadOnlyFields } from "@/ui/shell/ReadOnlyFields";
import { useUrlLocale } from "@/ui/useUrlLocale";

import compact from "../calendar/compact.module.css";
import { Fold } from "../calendar/Fold";

import { Distributions } from "./Distributions";
import styles from "./filings.module.css";
import { InputRows, useInputs } from "./Inputs";
import { rowTestId } from "./rows";
import { Sheet, type Year } from "./Sheet";

const fill = (text: string, values: Record<string, string | number>) => text.replace(/\{(\w+)\}/g, (match, key: string) => (key in values ? String(values[key]) : match));

/** The page: why there is nothing to show, or the returns. */
export default function FilingsClient({ businessId, answer }: { businessId: string; answer: TaxDatesAnswer }) {
  const { locale } = useUrlLocale();
  const router = useRouter();
  const copy = messages[locale].filings;
  return (
    <div className="lh-page">
      <PageHeader title={copy.title} description={copy.description} />
      {answer.state === "forbidden" ? (
        <EmptyState title={copy.forbiddenTitle} body={copy.forbidden} action={<ButtonLink variant="primary" href={localeHref(`/business/${businessId}`, locale)}>{copy.backHome}</ButtonLink>} />
      ) : answer.state === "failed" ? (
        <ErrorState title={copy.loadErrorTitle} body={copy.loadError} retry={{ label: copy.retry, onClick: () => router.refresh() }} />
      ) : <Returns businessId={businessId} dates={answer.dates} />}
    </div>
  );
}

function Returns({ businessId, dates }: { businessId: string; dates: TaxDates }) {
  const { locale, searchParams } = useUrlLocale();
  const router = useRouter();
  const toast = useToast();
  const copy = messages[locale].filings;
  const words = copy.dates;
  const setup = messages[locale].setup;
  const api = `/api/businesses/${businessId}/filings`;
  const { today } = dates;

  const [years, setYears] = useState<Year[]>([]);
  const [yearsState, setYearsState] = useState<"loading" | "ready" | "failed">("loading");
  const [yearId, setYearId] = useState("");
  const [inputsOpen, setInputsOpen] = useState(false);
  const [openForm, setOpenForm] = useState<string | null>(null);
  const store = useInputs(api);

  // The sheet in the address is the sheet on screen.
  const wanted = searchParams.get("pack");
  const [view, setView] = useState<PackView | null>(null);
  const [opening, setOpening] = useState(wanted !== null);
  const [openError, setOpenError] = useState("");
  const shownId = useRef<string | null>(null);
  /** The id of the row being prepared, "prepare" from inside the sheet, or "approve". */
  const [busy, setBusy] = useState("");
  const [rowErrors, setRowErrors] = useState<Record<string, string>>({});
  const [packError, setPackError] = useState("");
  const focusOn = useRef<"sheet" | "list" | null>(null);
  const sheetHeading = useRef<HTMLHeadingElement>(null);
  const listHeading = useRef<HTMLHeadingElement>(null);

  /** The list is the entry before this one in the history: the sheet was opened from it. */
  const fromList = useRef(false);
  // With `null` as its state, Next keeps the address in step with what `useSearchParams` gives. An address that is
  // already right is left alone: writing it again would throw away a `router.refresh()` that is still on its way.
  const writePackParam = useCallback((packId: string | null) => {
    const url = new URL(window.location.href);
    const current = url.searchParams.get("pack");
    if (current === packId) return;
    if (packId) url.searchParams.set("pack", packId); else url.searchParams.delete("pack");
    const address = `${url.pathname}${url.search}${packId ? "" : url.hash}`;
    // From the list to a sheet is a step the phone's own "back" can undo; from a sheet to another is not.
    if (packId && current === null) { fromList.current = true; window.history.pushState(null, "", address); } else window.history.replaceState(null, "", address);
  }, []);

  const open = useCallback(async (packId: string, focus = true) => {
    try {
      const response = await fetch(`${api}/packs/${packId}`);
      if (!response.ok) return false;
      const next = await response.json() as PackView;
      if (focus) focusOn.current = "sheet";
      shownId.current = packId;
      setView(next);
      setPackError("");
      setOpenError("");
      writePackParam(packId);
      return true;
    } catch { return false; }
  }, [api, writePackParam]);

  const openFailed = copy.rows.openError;
  useEffect(() => {
    if (wanted === shownId.current) return;
    if (wanted === null) {
      // Back on the list, however the sheet was left. It is read again: leaving can cancel the reading a mark had asked for.
      shownId.current = null;
      fromList.current = false;
      focusOn.current = "list";
      setView(null);
      setPackError("");
      router.refresh();
      return;
    }
    setOpening(true);
    void open(wanted).then((opened) => { if (!opened) setOpenError(openFailed); setOpening(false); });
  }, [wanted, open, openFailed, router]);

  // What was just opened comes into view and takes the focus; back on the list, the list does.
  useEffect(() => {
    if (!focusOn.current || opening) return;
    const target = focusOn.current === "sheet" ? sheetHeading.current : listHeading.current;
    if (!target) return;
    focusOn.current = null;
    target.scrollIntoView({ block: "center" });
    target.focus({ preventScroll: true });
  }, [view, opening]);

  const loadYears = useCallback(async () => {
    setYearsState("loading");
    try {
      const response = await fetch(`/api/businesses/${businessId}/financial-years`);
      if (!response.ok) throw new Error("years");
      const list = (await response.json() as Year[]).sort((a, b) => b.startDate.localeCompare(a.startDate));
      setYears(list);
      // The last one that is over; without one, the year in course.
      setYearId((current) => current || (list.find((year) => year.endDate < today) ?? list.find((year) => year.startDate <= today) ?? list[0])?.id || "");
      setYearsState("ready");
    } catch { setYearsState("failed"); }
  }, [businessId, today]);
  useEffect(() => { void loadYears(); }, [loadYears]);

  const refresh = () => { pendingChanged(); router.refresh(); };

  // The address closes the sheet, in the effect above.
  const closePack = () => { if (fromList.current) window.history.back(); else writePackParam(null); };

  /** Opens the sheet of a date, making it first when there is none. A date with no sheet is dealt with in Dates. */
  const openOrPrepare = async (row: TaxDate) => {
    if (busy) return;
    if (!row.sheet) { router.push(localeHref(taxDateHref(row, businessId), locale)); return; }
    setBusy(row.id);
    const failed = (text: string) => { setRowErrors((current) => ({ ...current, [row.id]: text })); if (view) setPackError(text); };
    setRowErrors((current) => ({ ...current, [row.id]: "" }));
    if (row.sheet.packId) {
      if (!(await open(row.sheet.packId))) failed(copy.rows.openError);
    } else {
      const made = await prepareSheet(businessId, row);
      if (!made.ok) failed(made.code === "INVALID_STATE" ? copy.errors.INVALID_STATE : markErrorText(made.code, locale));
      else {
        if (await open(made.packId)) toast.show({ message: copy.pack.prepared }); else failed(copy.rows.openError);
        refresh();
      }
    }
    setBusy("");
  };

  const post = async (path: string, body: unknown): Promise<{ ok: true; packId: string | null } | { ok: false; text: string }> => {
    try {
      const response = await fetch(`${api}${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
      const json = await response.json().catch(() => null) as { pack?: { id: string }; error?: { code?: string } } | null;
      if (response.ok) return { ok: true, packId: json?.pack?.id ?? null };
      const code = json?.error?.code ?? "default";
      return { ok: false, text: code === "INVALID_STATE" ? copy.errors.INVALID_STATE : markErrorText(code, locale) };
    } catch { return { ok: false, text: messages[locale].ui.common.offline }; }
  };

  const prepareAgain = async (current: PackView) => {
    if (busy) return;
    setBusy("prepare");
    setPackError("");
    const made = await post("/packs", { kind: current.pack.kind, periodKey: current.pack.periodKey });
    if (!made.ok) setPackError(made.text);
    else {
      if (made.packId && await open(made.packId)) toast.show({ message: copy.pack.prepared }); else setPackError(copy.rows.openError);
      refresh();
    }
    setBusy("");
  };

  const approve = async (packId: string): Promise<boolean> => {
    if (busy) return false;
    setBusy("approve");
    setPackError("");
    const done = await post(`/packs/${packId}/approve`, {});
    if (done.ok) {
      toast.show({ message: copy.pack.approved });
      await open(packId, false);
      refresh();
    } else setPackError(done.text);
    setBusy("");
    return done.ok;
  };

  const detailOf = (row: TaxDate) => {
    // An approved sheet no longer waits for the period to end.
    if (row.readyOn && row.left === "file" && !row.paidOn && row.sheet?.status !== "approved") return `${fill(copy.rows.readyFrom, { date: row.readyOn.slice(0, 4) === row.dueDate.slice(0, 4) ? formatDate(row.readyOn, locale).replace(/ \d{4}$/, "") : formatDate(row.readyOn, locale) })} · ${dueText(row.dueDate, today, locale).text}`;
    const { text, late } = taxDateDetail(row, today, locale);
    return late ? <span className="lh-late">{text}</span> : text;
  };

  const prepareButton = (row: TaxDate) => {
    const label = row.readyOn ? copy.rows.soFar : copy.rows.prepare;
    return <Button variant={row.readyOn ? "quiet" : "secondary"} busy={busy === row.id} busyLabel={copy.pack.building} disabled={busy !== "" && busy !== row.id} aria-label={busy === row.id ? undefined : `${label}: ${obligationTitle(row.kind, row.periodKey, locale)}`} onClick={() => void openOrPrepare(row)}>{label}</Button>;
  };
  /** A sheet is still to be made, and there is something left to do with it. */
  const canPrepare = (row: TaxDate) => dates.canEdit && row.left === "file" && row.sheet !== null && row.sheet.packId === null;

  /** One date. `inGroup` leaves out the name, which the line above already says. */
  const renderRow = (row: TaxDate, inGroup = false) => {
    const opens = Boolean(row.sheet?.packId);
    // A period that is not over yet has nothing to press for: the whole line opens how it is going.
    const looks = !opens && canPrepare(row) && row.readyOn !== null;
    const name = (inGroup && periodLabel(row.kind, row.periodKey, locale)) || obligationTitle(row.kind, row.periodKey, locale);
    return (
      <Row
        key={row.id}
        testId={rowTestId(row)}
        title={looks ? <>{name}<span className="sr-only">: {copy.rows.soFar}</span></> : name}
        detail={detailOf(row)}
        amount={taxDateAmount(row)}
        badge={looks && busy === row.id ? <Badge tone="neutral">{copy.pack.building}</Badge> : opens && row.left !== null ? <SheetBadge row={row} locale={locale} /> : undefined}
        onSelect={opens || looks ? () => void openOrPrepare(row) : undefined}
        action={canPrepare(row) && !looks ? prepareButton(row) : undefined}
        below={rowErrors[row.id] ? <Notice tone="error">{rowErrors[row.id]}</Notice> : undefined}
      >
        {!opens && !canPrepare(row) && row.left !== null && dates.canEdit ? <MarkDone row={row} dates={dates} businessId={businessId} /> : undefined}
      </Row>
    );
  };

  /** A return that repeats is one line: its oldest one, and the others under it. */
  const renderGroup = (list: TaxDate[], kind: "overdue" | "later" | "done") => (
    <Rows>
      {groupByKind(list).map((group) => {
        if (group.rows.length === 1) return renderRow(group.rows[0]);
        const [oldest, ...others] = group.rows;
        const title = groupTitle(group.kind, group.rows, locale);
        const day = formatDate(oldest.dueDate, locale);
        const period = (row: TaxDate) => periodLabel(row.kind, row.periodKey, locale);
        const detail = kind === "overdue" ? <span className="lh-late">{fill(words.oldest, { date: day })}</span>
          : kind === "later" ? fill(messages[locale].profile.calendar.nextOf, { date: day })
          : fill(words.span, { from: period(oldest), to: period(group.rows[group.rows.length - 1]) });
        if (kind === "done" || !canPrepare(oldest)) {
          return <Row key={group.kind} testId={`filing-group-${group.kind}`} title={title} detail={detail}><Rows label={title}>{group.rows.map((row) => renderRow(row, true))}</Rows></Row>;
        }
        return (
          <Row
            key={group.kind}
            testId={`filing-group-${group.kind}`}
            title={title}
            detail={detail}
            action={prepareButton(oldest)}
            below={(
              <>
                {rowErrors[oldest.id] ? <Notice tone="error">{rowErrors[oldest.id]}</Notice> : null}
                <details className="lh-disclosure">
                  <summary>{fill(others.length === 1 ? copy.rows.other : copy.rows.others, { count: others.length })}</summary>
                  <Rows label={title}>{others.map((row) => renderRow(row, true))}</Rows>
                </details>
              </>
            )}
          />
        );
      })}
    </Rows>
  );

  const renderInputs = () => {
    if (yearsState === "loading") return <LoadingState label={copy.loadingRows} rows={2} />;
    if (yearsState === "failed") return <Notice tone="error" action={<Button variant="secondary" onClick={() => void loadYears()}>{copy.retry}</Button>}>{copy.yearsError}</Notice>;
    if (years.length === 0) {
      return <EmptyState title={copy.noYearTitle} body={copy.noYearBody} action={<ButtonLink variant="primary" href={localeHref(`/business/${businessId}/settings/accounts`, locale)}>{copy.noYearLink}</ButtonLink>} />;
    }
    return (
      <ReadOnlyFields hide>
        <div className={styles.fields}>
          <Field label={copy.inputs.year}>
            {(control) => (
              <Select {...control} value={yearId} onChange={(event) => { setYearId(event.target.value); setOpenForm(null); }}>
                {years.map((year) => <option key={year.id} value={year.id}>{formatDateRange(year.startDate, year.endDate, locale)}</option>)}
              </Select>
            )}
          </Field>
        </div>
        <InputRows api={api} locale={locale} store={store} yearId={yearId} forms={inputFormsFor(dates.setup.legalForms)} openKey={openForm} onOpen={setOpenForm} onSaved={() => setOpenForm(null)} />
      </ReadOnlyFields>
    );
  };

  if (opening && !view) return <LoadingState label={copy.loadingRows} />;
  if (view) {
    return (
      <>
        <div><Button variant="quiet" onClick={closePack}><span aria-hidden="true">← </span>{copy.pack.back}</Button></div>
        <Sheet
          key={view.pack.id}
          view={view}
          dates={dates}
          businessId={businessId}
          api={api}
          locale={locale}
          years={years}
          yearsReady={yearsState === "ready"}
          store={store}
          busy={busy === "" || busy === "approve" ? busy : "prepare"}
          error={packError}
          headingRef={sheetHeading}
          onPrepare={() => void prepareAgain(view)}
          onApprove={() => approve(view.pack.id)}
          onMarked={() => void open(view.pack.id, false)}
          onOpenVersion={(packId) => void open(packId)}
          onNext={(row) => void openOrPrepare(row)}
        />
      </>
    );
  }

  const soon = dueWithin(dates, SOON_DAYS);
  const later = dates.next.slice(soon.length);
  const known = dates.setup.dates === "known";
  const unknownDates = dates.setup.done && dates.setup.dates !== "known" ? setup.unknownDates[dates.setup.dates] : null;
  const quiet = dates.setup.done && known && dates.overdue.length === 0 && soon.length === 0;
  const nextOne = later[0] ? fill(copy.rows.nextOne, { title: obligationTitle(later[0].kind, later[0].periodKey, locale), date: formatDate(later[0].dueDate, locale) }) : messages[locale].profile.calendar.emptyBody;
  // Only a company pays its shareholders.
  const hasShareholders = dates.setup.legalForms.length === 0 || dates.setup.legalForms.includes("company");
  return (
    <>
      <h2 className="sr-only" id="filings-rows-title" tabIndex={-1} ref={listHeading}>{copy.rows.title}</h2>
      {openError ? <Notice tone="error">{openError}</Notice> : null}
      {dates.setup.done ? null : (
        <Notice tone="warning" title={setup.calendar.title} action={<ButtonLink variant="primary" href={localeHref(`/business/${businessId}/setup`, locale)}>{setup.calendar.action}</ButtonLink>}>{setup.calendar.body}</Notice>
      )}
      {unknownDates ? <Notice tone="info" title={unknownDates.title}>{unknownDates.body}</Notice> : null}
      {dates.overdue.length > 0 ? (
        <section className={`lh-card ${compact.tight}`} aria-labelledby="filings-overdue-title">
          <h2 className={compact.title} id="filings-overdue-title">{fill(words.overdue, { count: dates.overdue.length })}</h2>
          <p className={compact.muted}>{words.lateHint}</p>
          {renderGroup(dates.overdue, "overdue")}
        </section>
      ) : null}
      {soon.length > 0 ? (
        <section className={`lh-card ${compact.tight}`} aria-labelledby="filings-soon-title">
          <h2 className={compact.title} id="filings-soon-title">{fill(words.soon, { count: soon.length })}</h2>
          <Rows labelledBy="filings-soon-title">{soon.map((row) => renderRow(row))}</Rows>
        </section>
      ) : null}
      {!quiet ? null : dates.before.length === 0
        ? <EmptyState tone="done" title={copy.rows.nothingSoon} body={nextOne} />
        : <p className={`lh-card ${styles.quiet}`}>{copy.rows.nothingSoon}. {later[0] ? nextOne : null}</p>}
      <BeforeYouJoined dates={dates} businessId={businessId} onPrepare={(row) => void openOrPrepare(row)} preparing={busy} />
      <div className={`lh-card ${compact.folds}`}>
        {later.length > 0 ? <Fold id="filings-later" title={fill(words.later, { count: later.length })}>{renderGroup(later, "later")}</Fold> : null}
        {dates.done.length > 0 ? <Fold id="filings-done" title={fill(words.done, { count: dates.done.length })}>{renderGroup(dates.done, "done")}</Fold> : null}
        <Fold id="inputs" title={copy.inputs.title} open={inputsOpen} onToggle={setInputsOpen}>
          <p className={compact.muted}>{copy.inputs.intro}</p>
          {inputsOpen ? renderInputs() : null}
        </Fold>
        {hasShareholders ? <Fold id="distributions" title={copy.distributions.title}><ReadOnlyFields><Distributions api={api} locale={locale} /></ReadOnlyFields></Fold> : null}
      </div>
    </>
  );
}
