"use client";

import { useRef, useState, type ReactNode, type RefObject } from "react";

import { messages, type SupportedLocale } from "@/i18n/config";
import { localeHref } from "@/modules/experience/ui/format";
import { obligationTitle, periodLabel } from "@/modules/experience/ui/period-label";
import { humanizeServerText } from "@/modules/experience/ui/server-text";
import { BEFORE_REFERENCE } from "@/modules/filings/mark-done";
import type { PackView } from "@/modules/filings/pack";
import type { TaxDate, TaxDates } from "@/modules/filings/tax-dates";
import type { PackFigure } from "@/modules/filings/types";
import { MarkDone, taxDateAmount, taxDateDetail } from "@/modules/filings/ui/TaxDateRows";
import { formatDate, formatMoney } from "@/ui/format";
import { labelFrom } from "@/ui/labels/human-label";
import { Button, ButtonLink, ConfirmDialog, DataTable, Notice, Row, Rows } from "@/ui/primitives";
import { ReadOnlyFields } from "@/ui/shell/ReadOnlyFields";

import compact from "../calendar/compact.module.css";
import { unsortedText } from "../gst/blockers";
import { useBooksGap } from "../reports/useBooksGap";

import styles from "./filings.module.css";
import { formsOfSheet, InputRows, type InputsStore } from "./Inputs";
import { allDates, blockersOf } from "./rows";

export type Year = { id: string; startDate: string; endDate: string };

const fill = (text: string, values: Record<string, string | number>) => text.replace(/\{(\w+)\}/g, (match, key: string) => (key in values ? String(values[key]) : match));
const HIDDEN_FIGURES = new Set(["year_snapshot", "identifiers", "warnings", "blockers", "blockers_es"]);
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

/** The financial year whose details the sheet reads, as its builder picks it. */
function yearOf(kind: string, periodKey: string, row: TaxDate | undefined, years: readonly Year[]): Year | undefined {
  const calendarYear = periodKey.slice(0, 4);
  const holds = (day: string) => years.find((year) => year.startDate <= day && day <= year.endDate);
  if (kind === "annual_confirmation") {
    const opens = row?.periodStart ?? `${calendarYear}-01-01`;
    return [...years].sort((a, b) => b.endDate.localeCompare(a.endDate)).find((year) => year.endDate < opens);
  }
  if (kind === "manpower_return") return row ? holds(row.periodEnd ?? row.dueDate) : undefined;
  if (kind === "benefits_in_kind" || kind === "sole_trader_payments") return holds(`${calendarYear}-12-31`);
  return years.find((year) => year.endDate.startsWith(`${calendarYear}-`));
}

export interface SheetProps {
  view: PackView;
  dates: TaxDates;
  businessId: string;
  api: string;
  locale: SupportedLocale;
  years: readonly Year[];
  yearsReady: boolean;
  store: InputsStore;
  /** "prepare" or "approve" while that is under way. */
  busy: "" | "prepare" | "approve";
  error: string;
  headingRef: RefObject<HTMLHeadingElement | null>;
  onPrepare(): void;
  /** True once it is approved. */
  onApprove(): Promise<boolean>;
  onMarked(): void;
  onOpenVersion(packId: string): void;
  onNext(row: TaxDate): void;
}

/** One sheet: what comes out of it, the three steps to be done with it, and its figures. */
export function Sheet({ view, dates, businessId, api, locale, years, yearsReady, store, busy, error, headingRef, onPrepare, onApprove, onMarked, onOpenVersion, onNext }: SheetProps) {
  const copy = messages[locale].filings;
  const words = copy.pack;
  const { pack, obligation, versions } = view;
  const [confirming, setConfirming] = useState(false);
  const [openForm, setOpenForm] = useState<string | null>(null);
  const [entered, setEntered] = useState(false);
  const fixRef = useRef<HTMLDivElement>(null);
  const needsRef = useRef<HTMLElement>(null);

  const all = allDates(dates);
  /** The dates it prepares: one, or the three tax payments of a year. */
  const listed = all.filter((row) => row.sheet?.kind === pack.kind && row.sheet.periodKey === pack.periodKey).sort((a, b) => a.dueDate.localeCompare(b.dueDate));
  // Just approved, the list still says "draft" until it is read again: "I've sent it" would then miss the sheet.
  const rows = pack.status === "approved" ? listed.map((row) => (row.sheet && row.sheet.status === "draft" && row.sheet.packId === pack.id ? { ...row, sheet: { ...row.sheet, status: "approved" as const } } : row)) : listed;
  const payments = pack.kind === "sole_trader_payments";
  const row = payments ? undefined : rows[0];
  const newest = versions[versions.length - 1];
  const replaced = newest !== undefined && newest.id !== pack.id ? newest : null;
  const title = row ? obligationTitle(row.kind, row.periodKey, locale) : [labelFrom(copy.kinds, pack.kind, copy.rows.unknownKind), periodLabel(pack.kind, pack.periodKey, locale)].filter(Boolean).join(", ");
  const { canEdit, canApprove } = dates;
  const invalid = pack.status === "invalid";
  const finished = rows.length > 0 && rows.every((one) => one.left === null);
  /** The sheet changed after the owner said it was done: approving it would take that back. */
  const newer = !replaced && pack.status === "draft" && row !== undefined && (row.filedOn !== null || row.paidOn !== null) ? row : null;

  const said = (key: string) => pack.figures.find((figure) => figure.key === key)?.value;
  const english = String(said("blockers") ?? "");
  // A sheet prepared before December 2026 has them in English only.
  const blockers = blockersOf(english, String((locale === "es" ? said("blockers_es") : null) ?? english));
  const linesWait = blockers.some((blocker) => blocker.page === "/movements/review");
  const booksGap = useBooksGap(businessId, blockers.some((blocker) => blocker.unsorted) && row?.periodStart && row.periodEnd ? { from: row.periodStart, to: row.periodEnd } : null);
  const warnings = String(said("warnings") ?? "");
  const identifiers = said("identifiers");
  // The employer's return is read in the owner's language; its files keep the words of the official form.
  const own = (pack.kind === "employer_return" ? copy.employerReturn : {}) as Record<string, string>;
  const labelOf = (key: string, label: string) => labelFrom(own, key, label);
  const shown = (figure: PackFigure) => {
    if (figure.value === null || figure.value === "") return "-";
    if (figure.kind === "pence") return formatMoney(figure.value as number);
    if (figure.kind === "pounds") return formatMoney((figure.value as number) * 100).replace(/\.00$/, "");
    if (ISO_DAY.test(String(figure.value))) return formatDate(String(figure.value), locale);
    return String(figure.value);
  };
  const cell = (value: unknown) => (value === undefined || value === null ? "-" : String(value));
  const visibleFigures = pack.figures.filter((figure) => !HIDDEN_FIGURES.has(figure.key));
  const changes = view.changes.filter((change) => !HIDDEN_FIGURES.has(change.key));
  const file = (format: string) => `${api}/packs/${pack.id}/download?format=${format}`;

  const forms = formsOfSheet(pack.kind);
  const year = yearOf(pack.kind, pack.periodKey, row, years);
  const needs = canEdit && !replaced && pack.status !== "approved" && year && forms.length > 0 ? { year, forms } : null;
  const goToForm = () => {
    setOpenForm(forms[0].key);
    needsRef.current?.scrollIntoView({ block: "start" });
    needsRef.current?.focus({ preventScroll: true });
  };

  const approve = () => {
    if (blockers.length > 0) { fixRef.current?.scrollIntoView({ block: "center" }); fixRef.current?.focus({ preventScroll: true }); return; }
    setConfirming(true);
  };

  const result = () => {
    if (invalid || replaced) return null;
    if (finished) return <p className={styles.result}>{words.allDone}</p>;
    const amount = row ? row.amountPence : payments ? null : pack.payPence;
    const due = row?.dueDate ?? pack.payByDate;
    if (amount === null || !due) return null;
    if (row?.readyOn) return amount > 0 ? <p className={styles.result}>{fill(words.soFar, { amount: formatMoney(amount) })}</p> : null;
    if (amount <= 0) return <p className={styles.result}>{copy.dates.nothingToPay}</p>;
    return row?.paidOn ? null : <p className={styles.result}>{fill(words.payBig, { amount: formatMoney(amount), date: formatDate(due, locale) })}</p>;
  };

  const step = (number: number, name: string, state: "done" | "now" | "later", body: ReactNode) => (
    <li className={styles.step} data-state={state} aria-current={state === "now" ? "step" : undefined}>
      <span className={styles.mark} aria-hidden="true">{state === "done" ? "✓" : number}</span>
      <h3>{name}{state === "later" ? null : <span className="sr-only">. {state === "done" ? words.stepDone : words.stepNow}</span>}</h3>
      {body ? <div className={styles.stepBody}>{body}</div> : null}
    </li>
  );

  const fixes = blockers.length > 0 ? (
    <div ref={fixRef} tabIndex={-1}>
      <p className={compact.strong}>{words.fixFirst}</p>
      <Rows label={words.fixFirst}>
        {blockers.map((blocker, index) => {
          // The lines that wait for a category have a row of their own.
          if (blocker.unsorted && linesWait && !booksGap.gap?.fix) return null;
          const { text, note, path } = blocker.unsorted ? unsortedText(booksGap, locale) : { text: blocker.text, note: undefined, path: blocker.page };
          return (
            <Row
              key={index}
              title={text}
              detail={note}
              href={path ? localeHref(`/business/${businessId}${path}`, locale) : undefined}
              onSelect={blocker.form && needs ? goToForm : undefined}
            />
          );
        })}
      </Rows>
      {/* What they ask for is kept by financial year: without one there is nowhere to write it. */}
      {canEdit && yearsReady && !year && forms.length > 0 && blockers.some((blocker) => blocker.form)
        ? <p className={compact.muted}>{copy.noYearTitle}. <ButtonLink variant="quiet" href={localeHref(`/business/${businessId}/settings/accounts`, locale)}>{copy.noYearLink}</ButtonLink></p> : null}
    </div>
  ) : null;

  const pdf = <ButtonLink variant="secondary" href={file("pdf")}>{words.downloadPdf}</ButtonLink>;
  const shownNote = identifiers === "shown" ? <p className={compact.muted}>{words.identifiersShown}</p> : null;

  const steps = () => {
    const approved = pack.status === "approved";
    const check = approved ? null : (
      <>
        {fixes}
        {identifiers === "masked" ? <p className={compact.muted}>{words.identifiersMasked}</p> : null}
        {canApprove ? <div className="lh-actions"><Button variant={blockers.length === 0 && !row?.readyOn ? "primary" : "secondary"} disabled={busy !== ""} onClick={approve}>{words.right}</Button></div>
          : canEdit ? <p className={compact.muted}>{words.askOwner}</p> : null}
      </>
    );
    const send = approved ? (
      <>
        {payments ? null : <p className={compact.muted}>{words.sendHint}</p>}
        <div className="lh-actions">
          {pack.officialUrl ? <ButtonLink variant={finished ? "secondary" : "primary"} href={pack.officialUrl} external>{words.official}</ButtonLink> : null}
          {pdf}
        </div>
        {shownNote}
      </>
    ) : null;
    const sent = row !== undefined && row.left !== "file" && row.filedOn !== null;
    const tell = !approved ? null : payments ? (
      <>
      <Rows label={words.step3}>
        {rows.map((one) => {
          const { text, late } = taxDateDetail(one, dates.today, locale);
          return <Row key={one.id} title={obligationTitle(one.kind, one.periodKey, locale)} detail={<span className={late ? "lh-late" : undefined}>{text}</span>} amount={taxDateAmount(one)} below={one.left && canEdit ? <MarkDone row={one} dates={dates} businessId={businessId} onSaved={onMarked} /> : undefined} />;
        })}
      </Rows>
      {send}
      </>
    ) : row ? (
      <>
        {row.filedOn || row.paidOn ? <p className={compact.muted}>{taxDateDetail(row, dates.today, locale).text}</p> : null}
        <MarkDone row={row} dates={dates} businessId={businessId} onSaved={onMarked} />
      </>
    ) : obligation ? <p className={compact.muted}>{fill(messages[locale].ui.due.on, { date: formatDate(obligation.dueDate, locale) })}</p> : null;
    const last = payments || row || obligation;
    return (
      <ol className={styles.steps}>
        {step(1, words.step1, approved ? "done" : "now", check)}
        {/* Payments have no form to send: their page and file go with the list of them. */}
        {payments ? null : step(2, words.step2, !approved ? "later" : sent || finished ? "done" : "now", send)}
        {last ? step(payments ? 2 : 3, words.step3, !approved ? "later" : finished ? "done" : "now", tell) : null}
      </ol>
    );
  };

  const next = finished ? all.find((one) => one.left !== null && one.sheet !== null && one.kind === rows[0].kind && one.dueDate > rows[0].dueDate) ?? [...dates.overdue, ...dates.next].find((one) => one.id !== rows[0].id) : undefined;
  const detail = newer ? taxDateDetail(newer, dates.today, locale).text : "";
  const newerText = newer && (newer.filedOn
    ? newer.filedReference === BEFORE_REFERENCE ? words.newerBefore : fill(words.newer, { date: formatDate(newer.filedOn, locale) })
    : newer.paidReference === BEFORE_REFERENCE ? words.newerBefore : fill(words.newerPaid, { date: formatDate(newer.paidOn ?? dates.today, locale) }));
  const again = canEdit && !replaced ? <Button variant={invalid ? "primary" : "secondary"} busy={busy === "prepare"} busyLabel={words.building} disabled={busy !== ""} onClick={onPrepare}>{words.rebuild}</Button> : null;

  return (
    <section className={`lh-columns lh-columns-lead ${styles.sheet}`} id="pack" aria-labelledby="filings-pack-title" data-testid="filing-pack">
      <div className={`lh-card ${compact.stack}`}>
        <h2 className={compact.title} id="filings-pack-title" tabIndex={-1} ref={headingRef}>{title}</h2>
        {result()}
        {pack.status === "draft" && !replaced && row?.readyOn && row.periodEnd ? <p className={compact.muted}>{fill(words.notOver, { date: formatDate(row.periodEnd, locale) })}</p> : null}
        {replaced ? <Notice tone="info" action={<Button onClick={() => onOpenVersion(replaced.id)}>{copy.rows.open}</Button>}>{words.replaced}</Notice>
          : invalid ? <><Notice tone="warning">{words.invalidNote}</Notice>{again ? <div className="lh-actions">{again}</div> : null}</>
          : newer ? (
            <>
              <Notice tone="info">{newerText}</Notice>
              {newer.left ? <><p className={compact.muted}>{detail}</p><MarkDone row={newer} dates={dates} businessId={businessId} onSaved={onMarked} /></> : null}
              {fixes}
            </>
          ) : steps()}
        {!confirming && error ? <Notice tone="error">{error}</Notice> : null}
        {next ? <div className="lh-actions"><Button variant="secondary" disabled={busy !== ""} onClick={() => onNext(next)}>{fill(words.nextUp, { title: obligationTitle(next.kind, next.periodKey, locale) })}</Button></div> : null}
      </div>

      <div className={`lh-card ${compact.stack}`}>
        {warnings ? <Notice tone="warning" title={words.warnings}>{warnings.startsWith("No pay run was posted for this month.") ? labelOf("noPayRun", warnings) : warnings}</Notice> : null}
        <div className={`${compact.table} ${compact.pairs}`}><DataTable
          caption={words.figures}
          rows={visibleFigures}
          rowKey={(figure) => figure.key}
          empty={null}
          columns={[
            { key: "figure", header: words.figure, primary: true, cell: (figure) => labelOf(figure.key, figure.label) },
            { key: "value", header: words.value, align: "end", hideLabelInCard: true, cell: (figure) => own[figure.key] ? humanizeServerText(shown(figure), locale) : shown(figure) },
          ]}
        /></div>
        {needs ? (
          <section className={compact.tight} id="needs" aria-labelledby="needs-title" tabIndex={-1} ref={needsRef}>
            <h3 className={compact.subtitle} id="needs-title">{words.needs}</h3>
            <ReadOnlyFields hide><InputRows api={api} locale={locale} store={store} yearId={needs.year.id} forms={needs.forms} openKey={openForm} onOpen={setOpenForm} onSaved={() => { setOpenForm(null); setEntered(true); }} /></ReadOnlyFields>
            {entered ? <div className="lh-actions"><Button variant="primary" busy={busy === "prepare"} busyLabel={words.building} disabled={busy !== ""} onClick={() => { setEntered(false); onPrepare(); }}>{words.update}</Button></div> : null}
          </section>
        ) : null}
        <details className="lh-disclosure">
          <summary>{words.more}</summary>
          <div className={styles.more}>
            <p className={compact.muted}>{fill(words.version, { version: pack.version })}. {labelFrom(copy.status, pack.status, copy.rows.unknownStatus)}.{pack.status === "approved" ? ` ${words.approvedNote}` : ""}</p>
            <div className="lh-actions">
              {pack.status !== "approved" || replaced ? pdf : null}
              <ButtonLink variant="secondary" href={file("csv")}>{words.downloadCsv}</ButtonLink>
              {pack.status !== "approved" && pack.officialUrl ? <ButtonLink variant="quiet" href={pack.officialUrl} external>{words.official}</ButtonLink> : null}
              {invalid ? null : again}
              {newer && canApprove ? <Button variant="secondary" disabled={busy !== ""} onClick={approve}>{words.approveVersion}</Button> : null}
            </div>
            {pack.status !== "approved" || replaced ? shownNote : null}
            {changes.length > 0 ? (
              <>
                <h3 className={compact.subtitle}>{words.changes}</h3>
                <ul className={styles.list}>
                  {changes.map((change) => <li key={change.key}>{fill(words.changeRow, { label: change.label, before: cell(change.before), after: cell(change.after) })}</li>)}
                </ul>
              </>
            ) : null}
            {versions.length > 1 ? (
              <>
                <h3 className={compact.subtitle}>{words.versions}</h3>
                <ul className={styles.list}>
                  {versions.map((entry) => <li key={entry.id}>{fill(words.versionRow, { version: entry.version, status: labelFrom(copy.status, entry.status, copy.rows.unknownStatus) })}</li>)}
                </ul>
              </>
            ) : null}
          </div>
        </details>
      </div>

      <ConfirmDialog
        open={confirming}
        tone="default"
        title={fill(words.confirmTitle, { version: pack.version, title })}
        body={newer ? `${words.confirmBody} ${words.newerConfirm}` : words.confirmBody}
        confirmLabel={words.confirm}
        cancelLabel={words.cancel}
        busy={busy === "approve"}
        error={confirming ? error || null : null}
        onConfirm={() => void onApprove().then((done) => { if (done) setConfirming(false); })}
        onCancel={() => setConfirming(false)}
      />
    </section>
  );
}
