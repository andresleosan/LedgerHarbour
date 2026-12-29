"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";

import { messages, type SupportedLocale } from "@/i18n/config";
import { DeadlineGuide } from "@/modules/experience/ui/DeadlineGuide";
import { localeHref } from "@/modules/experience/ui/format";
import home from "@/modules/experience/ui/home.module.css";
import { obligationTitle, periodLabel } from "@/modules/experience/ui/period-label";
import type { TaxDatesAnswer } from "@/modules/filings/load-tax-dates";
import { BEFORE_REFERENCE, NOTHING_TO_PAY, prepareSheet } from "@/modules/filings/mark-done";
import { dueWithin, groupByKind, SOON_DAYS, type TaxDate, type TaxDates } from "@/modules/filings/tax-dates";
import { BeforeYouJoined, groupTitle, markErrorText, MarkDone, SheetBadge, taxDateAmount, taxDateDetail } from "@/modules/filings/ui/TaxDateRows";
import type { WatchWarning } from "@/modules/profile/watch";
import { formatDate, formatMoney } from "@/ui/format";
import { labelFrom } from "@/ui/labels/human-label";
import { Button, ButtonLink, EmptyState, ErrorState, Field, Notice, PageHeader, Row, Rows, Select, TextInput, useToast } from "@/ui/primitives";
import { pendingChanged } from "@/ui/shell/pending-count";
import { useUrlLocale } from "@/ui/useUrlLocale";

import styles from "./compact.module.css";
import { Fold } from "./Fold";

type Draft = { status: string; filedOn: string; paidOn: string; reference: string };

const fill = (text: string, values: Record<string, string | number>) => text.replace(/\{(\w+)\}/g, (match, key: string) => (key in values ? String(values[key]) : match));
const freshDraft = (row: TaxDate, today: string): Draft => ({ status: row.status, filedOn: row.filedOn ?? today, paidOn: row.paidOn ?? today, reference: "" });

/** The sentence for a failed request: from the error code when there is one, never the code itself. */
async function failureText(response: Response, errors: Record<string, string>): Promise<string> {
  const code = (await response.json().catch(() => null) as { error?: { code?: string } } | null)?.error?.code;
  if (code) return labelFrom(errors, code, errors._unknown);
  return response.status === 403 ? errors.INSUFFICIENT_CAPABILITY : errors._unknown;
}

interface OpenedProps { row: TaxDate; dates: TaxDates; businessId: string; locale: SupportedLocale; draft: Draft; onDraft(changes: Partial<Draft>): void; onSaved(): void }

/** What a date says once it is open: what it is, "I've sent it", its sheet, and the rest folded. */
function Opened({ row, dates, businessId, locale, draft, onDraft, onSaved }: OpenedProps) {
  const router = useRouter();
  const toast = useToast();
  const copy = messages[locale].profile;
  const filings = messages[locale].filings;
  const errors = copy.errors as Record<string, string>;
  const statusLabels = copy.status as Record<string, string>;
  const title = obligationTitle(row.kind, row.periodKey, locale);
  const what = (messages[locale].setup.guide.kinds as Record<string, { what: string } | undefined>)[row.kind]?.what;
  const [preparing, setPreparing] = useState(false);
  const [prepareError, setPrepareError] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const dated = draft.status === "filed" || draft.status === "paid";
  const references = [row.filedReference, row.paidReference].filter((value): value is string => Boolean(value) && value !== BEFORE_REFERENCE && value !== NOTHING_TO_PAY);

  const prepare = async () => {
    if (preparing) return;
    setPreparing(true);
    setPrepareError("");
    const made = await prepareSheet(businessId, row);
    if (made.ok) router.push(localeHref(`/business/${businessId}/filings?pack=${made.packId}`, locale));
    else { setPrepareError(markErrorText(made.code, locale)); setPreparing(false); }
  };

  const save = async () => {
    if (saving) return;
    if (!dated && draft.status === row.status) { setError(copy.calendar.chooseFirst); return; }
    const body: Record<string, unknown> = { kind: row.kind, periodKey: row.periodKey, status: draft.status };
    const reference = draft.reference.trim();
    // Left empty, the reference on record stays; one that was undone does not come back.
    if (draft.status === "filed") { body.filedOn = draft.filedOn; body.filedReference = reference || row.filedReference; }
    if (draft.status === "paid") { body.paidOn = draft.paidOn; body.paidReference = reference || row.paidReference; }
    setSaving(true);
    setError("");
    try {
      const response = await fetch(`/api/businesses/${businessId}/obligations`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
      if (!response.ok) { setError(await failureText(response, errors)); return; }
      toast.show({ message: fill(copy.calendar.savedAs, { title, status: labelFrom(statusLabels, draft.status, copy.calendar.statusUnknown) }) });
      pendingChanged();
      router.refresh();
      onSaved();
    } catch {
      setError(messages[locale].ui.common.offline);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className={styles.stack}>
      {what ? <p>{what}</p> : null}
      <dl className={styles.facts}>
        <div><dt>{copy.calendar.where}</dt><dd>{labelFrom(copy.authority as Record<string, string>, row.authority, copy.calendar.authorityUnknown)}</dd></div>
        {row.feePence !== null ? <div><dt>{copy.calendar.fee}</dt><dd>{formatMoney(row.feePence)}</dd></div> : null}
        {references.length > 0 ? <div><dt>{copy.calendar.referenceLabel}</dt><dd>{references.join(", ")}</dd></div> : null}
      </dl>
      {row.kind === "annual_confirmation" && row.periodStart && row.periodEnd ? (
        <p className={styles.muted}>{fill(copy.calendar.window, { start: formatDate(row.periodStart, locale), end: formatDate(row.periodEnd, locale) })}</p>
      ) : null}
      <MarkDone row={row} dates={dates} businessId={businessId} />
      {prepareError ? <Notice tone="error">{prepareError}</Notice> : null}
      {row.sheet?.packId ? (
        <div className="lh-actions"><ButtonLink variant="secondary" href={localeHref(`/business/${businessId}/filings?pack=${row.sheet.packId}`, locale)}>{copy.calendar.openSheet}<span className="sr-only">: {title}</span></ButtonLink></div>
      ) : row.sheet && dates.canEdit && row.left === "file" ? (
        <div className="lh-actions"><Button variant={row.readyOn ? "quiet" : "secondary"} busy={preparing} busyLabel={filings.pack.building} onClick={() => void prepare()}>{row.readyOn ? filings.rows.soFar : copy.calendar.prepareSheet}<span className="sr-only">: {title}</span></Button></div>
      ) : null}
      <div>
        <DeadlineGuide kind={row.kind} title={title} locale={locale} intro={false} />
        {dates.canEdit ? (
          <details className="lh-disclosure">
            <summary><span>{copy.calendar.another}<span className="sr-only">: {title}</span></span></summary>
            <form className={styles.stack} noValidate onSubmit={(event) => { event.preventDefault(); if (event.currentTarget.reportValidity()) void save(); }}>
              <div className={styles.bar}>
                <Field label={copy.calendar.update}>
                  {(control) => (
                    <Select {...control} value={draft.status} onChange={(event) => { setError(""); onDraft({ status: event.target.value }); }}>
                      {Object.keys(statusLabels).map((status) => <option key={status} value={status}>{statusLabels[status]}</option>)}
                    </Select>
                  )}
                </Field>
                {dated ? (
                  <Field label={draft.status === "filed" ? copy.calendar.filedDate : copy.calendar.paidDate}>
                    {(control) => <TextInput {...control} type="date" required value={draft.status === "filed" ? draft.filedOn : draft.paidOn} onChange={(event) => onDraft(draft.status === "filed" ? { filedOn: event.target.value } : { paidOn: event.target.value })} />}
                  </Field>
                ) : null}
                {dated ? (
                  <Field label={copy.calendar.referenceLabel} optional>
                    {(control) => <TextInput {...control} maxLength={200} value={draft.reference} onChange={(event) => onDraft({ reference: event.target.value })} />}
                  </Field>
                ) : null}
                <Button type="submit" variant="secondary" busy={saving} busyLabel={copy.calendar.saving}>{copy.calendar.save}<span className="sr-only">: {title}</span></Button>
              </div>
              {error ? <Notice tone="error" title={copy.calendar.saveErrorTitle}>{error}</Notice> : null}
            </form>
          </details>
        ) : null}
      </div>
    </div>
  );
}

export default function CalendarClient({ businessId, answer, warnings }: { businessId: string; answer: TaxDatesAnswer; warnings: WatchWarning[] }) {
  const { locale } = useUrlLocale();
  const router = useRouter();
  const copy = messages[locale].profile;
  const common = messages[locale].experience.common;
  return (
    <div className="lh-page">
      <PageHeader title={copy.calendar.title} />
      {answer.state === "failed" ? <ErrorState title={common.loadErrorTitle} body={common.loadErrorBody} retry={{ label: common.retry, onClick: () => router.refresh() }} />
        : answer.state === "forbidden" ? <EmptyState title={common.forbiddenTitle} body={common.forbiddenBody} action={<ButtonLink href={localeHref(`/business/${businessId}`, locale)}>{common.toHome}</ButtonLink>} />
        : <Dates businessId={businessId} dates={answer.dates} warnings={warnings} />}
    </div>
  );
}

function Dates({ businessId, dates, warnings }: { businessId: string; dates: TaxDates; warnings: WatchWarning[] }) {
  const { locale, searchParams } = useUrlLocale();
  const toast = useToast();
  const copy = messages[locale].profile;
  const words = messages[locale].filings.dates;
  const rowWords = messages[locale].filings.rows;
  const setup = messages[locale].setup;
  const errors = copy.errors as Record<string, string>;
  const profile = localeHref(`/business/${businessId}/profile`, locale);
  /** Rows, groups and folds that are open, by id. */
  const [opened, setOpened] = useState<Record<string, boolean>>({});
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [reminding, setReminding] = useState(false);
  const [remindError, setRemindError] = useState<string | null>(null);

  const soon = dueWithin(dates, SOON_DAYS);
  const later = dates.next.slice(soon.length);
  const toggle = (id: string) => (open: boolean) => setOpened((current) => (Boolean(current[id]) === open ? current : { ...current, [id]: open }));

  // A link to one date opens it, with the fold and the group it is in.
  const asked = searchParams.get("open");
  const toShow = useRef<string | null>(null);
  useEffect(() => {
    if (!asked) return;
    toShow.current = asked;
    const kind = asked.split(":")[0];
    const inside = later.some((row) => row.id === asked) ? "later" : dates.done.some((row) => row.id === asked) ? "done" : null;
    setOpened((current) => ({ ...current, [asked]: true, ...(inside ? { [inside]: true, [`${inside}:${kind}`]: true } : {}) }));
    // Only when the address asks for another one: reading the dates again must not move the page.
  }, [asked]);
  // Once what holds it is open, it comes into view.
  useEffect(() => {
    const id = toShow.current;
    if (!id || !opened[id]) return;
    toShow.current = null;
    (document.getElementById(`date-${id}`) ?? (dates.before.some((row) => row.id === id) ? document.getElementById("before") : null))?.scrollIntoView({ block: "center" });
  }, [opened, dates.before]);

  const remind = async () => {
    if (reminding) return;
    setReminding(true);
    setRemindError(null);
    try {
      const response = await fetch(`/api/businesses/${businessId}/obligations/reminders`, { method: "POST" });
      if (response.ok) {
        const count = ((await response.json()) as { reminded: number }).reminded;
        toast.show({ message: count === 0 ? copy.calendar.remindedNone : count === 1 ? copy.calendar.remindedOne : fill(copy.calendar.reminded, { count }) });
      } else {
        setRemindError(response.status === 403 ? errors.INSUFFICIENT_CAPABILITY : copy.calendar.remindError);
      }
    } catch {
      setRemindError(copy.calendar.remindError);
    } finally {
      setReminding(false);
    }
  };

  const renderRow = (row: TaxDate, inGroup = false) => {
    const { text, late } = taxDateDetail(row, dates.today, locale);
    const draft = drafts[row.id] ?? freshDraft(row, dates.today);
    return (
      <Row
        key={row.id}
        id={`date-${row.id}`}
        title={(inGroup && periodLabel(row.kind, row.periodKey, locale)) || obligationTitle(row.kind, row.periodKey, locale)}
        detail={<span className={late ? "lh-late" : undefined}>{text}</span>}
        amount={taxDateAmount(row) ?? (row.feePence !== null && row.left !== null ? formatMoney(row.feePence) : undefined)}
        badge={row.sheet?.status && row.left !== null ? <SheetBadge row={row} locale={locale} /> : undefined}
        open={opened[row.id] ?? false}
        onToggle={toggle(row.id)}
      >
        <Opened
          row={row}
          dates={dates}
          businessId={businessId}
          locale={locale}
          draft={draft}
          onDraft={(changes) => setDrafts((current) => ({ ...current, [row.id]: { ...draft, ...changes } }))}
          onSaved={() => { setDrafts((current) => { const rest = { ...current }; delete rest[row.id]; return rest; }); toggle(row.id)(false); }}
        />
      </Row>
    );
  };

  /** A return that repeats is one line that opens its periods. */
  const renderGroups = (list: TaxDate[], id: "later" | "done") => (
    <Rows>
      {groupByKind(list).map(({ kind, rows }) => {
        if (rows.length === 1) return renderRow(rows[0]);
        const title = groupTitle(kind, rows, locale);
        const detail = id === "later"
          ? fill(copy.calendar.nextOf, { date: formatDate(rows[0].dueDate, locale) })
          : fill(words.span, { from: periodLabel(kind, rows[0].periodKey, locale), to: periodLabel(kind, rows[rows.length - 1].periodKey, locale) });
        return <Row key={kind} title={title} detail={detail} open={opened[`${id}:${kind}`] ?? false} onToggle={toggle(`${id}:${kind}`)}><Rows label={title}>{rows.map((row) => renderRow(row, true))}</Rows></Row>;
      })}
    </Rows>
  );

  const watchText = copy.watch as unknown as Record<string, Record<string, string>>;
  const actionLabels = copy.watch.actions as Record<string, string>;
  const unknownDates = dates.setup.done && dates.setup.dates !== "known" ? setup.unknownDates[dates.setup.dates] : null;
  const nothing = dates.overdue.length + dates.next.length + dates.before.length + dates.done.length === 0;
  const quiet = !nothing && dates.setup.done && !unknownDates && dates.overdue.length === 0 && soon.length === 0;
  const nextOne = later[0] ? fill(rowWords.nextOne, { title: obligationTitle(later[0].kind, later[0].periodKey, locale), date: formatDate(later[0].dueDate, locale) }) : copy.calendar.emptyBody;

  return (
    <>
      {dates.setup.done ? null : (
        <Notice tone="warning" title={setup.calendar.title} action={<ButtonLink variant="primary" href={localeHref(`/business/${businessId}/setup`, locale)}>{setup.calendar.action}</ButtonLink>}>{setup.calendar.body}</Notice>
      )}
      {warnings.map((warning, index) => {
        const texts = watchText[warning.kind];
        const actions = warning.actions.filter((action) => Object.prototype.hasOwnProperty.call(actionLabels, action));
        return (
          <Notice key={`${warning.kind}-${warning.scheme ?? ""}-${index}`} tone="warning" title={texts?.[warning.level] ?? texts?.reached}>
            <p className={home.text}>{copy.watch.current}: {formatMoney(warning.currentPence)}. {copy.watch.limit}: {formatMoney(warning.limitPence)}.</p>
            {actions.length > 0 && (
              <>
                <p className={`${home.text} ${home.strong}`}>{copy.watch.whatYouCanDo}</p>
                <ul className={styles.warningList}>
                  {actions.map((action) => (
                    <li key={action}>
                      {actionLabels[action]}
                      {action === "export_handoff_pack" && <> <Link href={localeHref(`/business/${businessId}/year`, locale)}>{copy.watch.openYear}</Link></>}
                    </li>
                  ))}
                </ul>
              </>
            )}
          </Notice>
        );
      })}
      {unknownDates ? <Notice tone="info" title={unknownDates.title}>{unknownDates.body}</Notice> : null}
      {nothing && !unknownDates ? <EmptyState title={copy.calendar.emptyTitle} body={copy.calendar.emptyBody} action={<ButtonLink href={profile}>{copy.calendar.profileLink}</ButtonLink>} /> : null}
      {dates.overdue.length > 0 ? (
        <section className={`lh-card ${styles.tight}`} aria-labelledby="calendar-group-overdue">
          <h2 className={styles.title} id="calendar-group-overdue">{fill(words.overdue, { count: dates.overdue.length })}</h2>
          <p className={styles.muted}>{words.lateHint}</p>
          <Rows labelledBy="calendar-group-overdue">{dates.overdue.map((row) => renderRow(row))}</Rows>
        </section>
      ) : null}
      {soon.length > 0 ? (
        <section className={`lh-card ${styles.tight}`} aria-labelledby="calendar-group-soon">
          <h2 className={styles.title} id="calendar-group-soon">{fill(words.soon, { count: soon.length })}</h2>
          <Rows labelledBy="calendar-group-soon">{soon.map((row) => renderRow(row))}</Rows>
        </section>
      ) : null}
      {!quiet ? null : dates.before.length === 0
        ? <EmptyState tone="done" title={rowWords.nothingSoon} body={nextOne} />
        : <p className={`lh-card ${styles.muted}`}>{rowWords.nothingSoon}. {later[0] ? nextOne : null}</p>}
      <BeforeYouJoined dates={dates} businessId={businessId} />
      {later.length + dates.done.length > 0 || dates.canEdit ? (
        <div className={`lh-card ${styles.folds}`}>
          {later.length > 0 ? <Fold id="calendar-later" title={fill(words.later, { count: later.length })} open={opened.later ?? false} onToggle={toggle("later")}>{renderGroups(later, "later")}</Fold> : null}
          {dates.done.length > 0 ? <Fold id="calendar-done" title={fill(words.done, { count: dates.done.length })} open={opened.done ?? false} onToggle={toggle("done")}>{renderGroups(dates.done, "done")}</Fold> : null}
          {dates.canEdit ? (
            <Fold id="calendar-more" title={copy.calendar.more}>
              <p className={styles.muted} id="calendar-remind-hint">{copy.calendar.remindHint}</p>
              {remindError ? <Notice tone="error">{remindError}</Notice> : null}
              <div className="lh-actions">
                <Button variant="secondary" busy={reminding} busyLabel={copy.calendar.reminding} aria-describedby="calendar-remind-hint" onClick={() => void remind()}>{copy.calendar.remind}</Button>
                <ButtonLink href={profile} variant="quiet">{copy.calendar.profileLink}</ButtonLink>
              </div>
            </Fold>
          ) : null}
        </div>
      ) : null}
      <p className={styles.muted}>{copy.calendar.official}</p>
    </>
  );
}
