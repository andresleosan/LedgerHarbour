"use client";

import Link from "next/link";
import { use, useEffect, useId, useState } from "react";

import { messages, type SupportedLocale } from "@/i18n/config";
import { groupPeriods } from "@/modules/experience/ui/calendar-groups";
import { DeadlineGuide } from "@/modules/experience/ui/DeadlineGuide";
import { localeHref } from "@/modules/experience/ui/format";
import { obligationTitle } from "@/modules/experience/ui/period-label";
import home from "@/modules/experience/ui/home.module.css";
import type { ObligationPeriodView, SetupState } from "@/modules/profile/service";
import type { WatchWarning } from "@/modules/profile/watch";
import { formatDate, formatMoney } from "@/ui/format";
import { labelFrom } from "@/ui/labels/human-label";
import { Badge, Button, ButtonLink, EmptyState, ErrorState, Field, LoadingState, Notice, PageHeader, Select, TextInput, useToast } from "@/ui/primitives";
import { useCanEdit } from "@/ui/shell/viewer-context";
import { useUrlLocale } from "@/ui/useUrlLocale";

import styles from "./compact.module.css";
import { Fold } from "./Fold";
import { relativeDay } from "./relative";

type Data = { today: string; periods: ObligationPeriodView[]; warnings: WatchWarning[]; setup?: Pick<SetupState, "done" | "dates"> };
type Draft = { status: string; filedOn: string; paidOn: string; reference: string };
type Copy = (typeof messages)[SupportedLocale]["profile"];

const fill = (text: string, values: Record<string, string | number>) => text.replace(/\{(\w+)\}/g, (match, key: string) => (key in values ? String(values[key]) : match));

/** The sentence for a failed request: from the error code when there is one, never the code itself. */
async function failureText(response: Response | null, errors: Record<string, string>): Promise<string> {
  if (!response) return errors._unknown;
  const code = (await response.json().catch(() => null) as { error?: { code?: string } } | null)?.error?.code;
  if (code) return labelFrom(errors, code, errors._unknown);
  return response.status === 403 ? errors.INSUFFICIENT_CAPABILITY : errors._unknown;
}

const statusTone = (status: string) => (status === "approved" || status === "ready_to_review" ? "warning" : "neutral");

type RowProps = {
  period: ObligationPeriodView;
  today: string;
  locale: SupportedLocale;
  copy: Copy;
  draft: Draft;
  opened: boolean;
  saving: boolean;
  error: string | null;
  overdue: boolean;
  onDraft: (changes: Partial<Draft>) => void;
  onToggle: (open: boolean) => void;
  /** Missing for who only reads: the row then has no form. */
  onSave?: () => void;
};

/** One deadline in one row: what, when and its state. Opened, it holds the guide and the form that changes the state. */
function PeriodRow({ period, today, locale, copy, draft, opened, saving, error, overdue, onDraft, onToggle, onSave }: RowProps) {
  const titleId = useId();
  const title = obligationTitle(period.kind, period.periodKey, locale);
  const statusLabels = copy.status as Record<string, string>;
  const dated = draft.status === "filed" || draft.status === "paid";
  const finished = period.status === "filed" || period.status === "paid";
  const reference = (value: string | null) => (value ? `, ${fill(copy.calendar.reference, { value })}` : "");
  return (
    <li>
      <details className={styles.entry} open={opened} onToggle={(event) => onToggle(event.currentTarget.open)}>
        <summary>
          <h3 className={styles.name} id={titleId}>{title}</h3>
          <span className={styles.when}>
            {formatDate(period.dueDate, locale)}{finished ? null : <> · <span className={overdue ? styles.late : undefined}>{relativeDay(period.dueDate, today, locale)}</span></>}
          </span>
          {/* Nothing started is how every date begins: only what has moved says so. */}
          {period.status === "not_started" ? null : <span className={styles.status}><Badge tone={statusTone(period.status)}>{labelFrom(statusLabels, period.status, copy.calendar.statusUnknown)}</Badge></span>}
        </summary>
        {opened ? (
          <div className={styles.entryBody}>
            <dl className={styles.facts}>
              <div><dt>{copy.calendar.where}</dt><dd>{labelFrom(copy.authority as Record<string, string>, period.authority, copy.calendar.authorityUnknown)}</dd></div>
              {period.feePence !== null && <div><dt>{copy.calendar.fee}</dt><dd>{formatMoney(period.feePence)}</dd></div>}
              {period.filedOn && <div><dt>{copy.calendar.filedDate}</dt><dd>{formatDate(period.filedOn, locale)}{reference(period.filedReference)}</dd></div>}
              {period.paidOn && <div><dt>{copy.calendar.paidDate}</dt><dd>{formatDate(period.paidOn, locale)}{reference(period.paidReference)}</dd></div>}
            </dl>
            {period.kind === "annual_confirmation" && period.periodStart && period.periodEnd && (
              <p className={styles.muted}>{fill(copy.calendar.window, { start: formatDate(period.periodStart, locale), end: formatDate(period.periodEnd, locale) })}</p>
            )}
            <DeadlineGuide kind={period.kind} title={title} locale={locale} />
            {onSave ? <form className={styles.stack} onSubmit={(event) => { event.preventDefault(); onSave(); }}>
              <div className={styles.bar}>
                <Field label={copy.calendar.update}>
                  {(control) => (
                    <Select {...control} aria-describedby={[control["aria-describedby"], titleId].filter(Boolean).join(" ")} value={draft.status} onChange={(event) => onDraft({ status: event.target.value })}>
                      {Object.keys(statusLabels).map((status) => <option key={status} value={status}>{statusLabels[status]}</option>)}
                    </Select>
                  )}
                </Field>
                {dated && (
                  <Field label={draft.status === "filed" ? copy.calendar.filedDate : copy.calendar.paidDate}>
                    {(control) => (
                      <TextInput {...control} type="date" required value={draft.status === "filed" ? draft.filedOn : draft.paidOn} onChange={(event) => onDraft(draft.status === "filed" ? { filedOn: event.target.value } : { paidOn: event.target.value })} />
                    )}
                  </Field>
                )}
                {dated && (
                  <Field label={copy.calendar.referenceLabel} optional>
                    {(control) => <TextInput {...control} maxLength={200} value={draft.reference} onChange={(event) => onDraft({ reference: event.target.value })} />}
                  </Field>
                )}
                <Button type="submit" variant="secondary" busy={saving} busyLabel={copy.calendar.saving} disabled={!dated && draft.status === period.status}>
                  {copy.calendar.save}<span className="sr-only">: {title}</span>
                </Button>
              </div>
              {error && <Notice tone="error" title={copy.calendar.saveErrorTitle}>{error}</Notice>}
            </form> : null}
          </div>
        ) : null}
      </details>
    </li>
  );
}

export default function CalendarPage({ params }: { params: Promise<{ businessId: string }> }) {
  const { businessId } = use(params);
  const { locale } = useUrlLocale();
  const canEdit = useCanEdit();
  const toast = useToast();
  const copy = messages[locale].profile;
  const common = messages[locale].experience.common;
  const setup = messages[locale].setup.calendar;
  const errors = copy.errors as Record<string, string>;
  const api = `/api/businesses/${businessId}/obligations`;
  const dashboard = localeHref(`/business/${businessId}`, locale);
  const profile = localeHref(`/business/${businessId}/profile`, locale);
  const filings = localeHref(`/business/${businessId}/filings`, locale);
  const [data, setData] = useState<Data | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "forbidden" | "error">("loading");
  const [reloading, setReloading] = useState(false);
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [opened, setOpened] = useState<Record<string, boolean>>({});
  const [saving, setSaving] = useState<Record<string, boolean>>({});
  const [rowErrors, setRowErrors] = useState<Record<string, string>>({});
  const [reminding, setReminding] = useState(false);
  const [remindError, setRemindError] = useState<string | null>(null);

  /** `quiet` is a reload after a save: the list stays on screen and a failure is ignored. */
  const load = async (quiet = false) => {
    if (quiet) setReloading(true);
    try {
      const response = await fetch(api);
      if (response.status === 403 || response.status === 404) { if (!quiet) setState("forbidden"); return; }
      if (!response.ok) throw new Error();
      setData(await response.json() as Data);
      setState("ready");
    } catch {
      if (!quiet) setState("error");
    } finally {
      if (quiet) setReloading(false);
    }
  };
  useEffect(() => { void load(); }, [businessId]);

  const draftOf = (period: ObligationPeriodView, today: string): Draft => drafts[period.id] ?? { status: period.status, filedOn: period.filedOn ?? today, paidOn: period.paidOn ?? today, reference: "" };
  const setDraft = (period: ObligationPeriodView, today: string, changes: Partial<Draft>) => setDrafts((current) => ({ ...current, [period.id]: { ...draftOf(period, today), ...changes } }));

  const save = async (period: ObligationPeriodView, today: string) => {
    if (saving[period.id]) return;
    const draft = draftOf(period, today);
    const body: Record<string, unknown> = { kind: period.kind, periodKey: period.periodKey, status: draft.status };
    if (draft.status === "filed") { body.filedOn = draft.filedOn; if (draft.reference) body.filedReference = draft.reference; }
    if (draft.status === "paid") { body.paidOn = draft.paidOn; if (draft.reference) body.paidReference = draft.reference; }
    setSaving((current) => ({ ...current, [period.id]: true }));
    setRowErrors((current) => { const next = { ...current }; delete next[period.id]; return next; });
    try {
      const response = await fetch(api, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
      if (response.ok) {
        const title = obligationTitle(period.kind, period.periodKey, locale);
        toast.show({ message: fill(copy.calendar.savedAs, { title, status: labelFrom(copy.status as Record<string, string>, draft.status, copy.calendar.statusUnknown) }) });
        setDrafts((current) => { const next = { ...current }; delete next[period.id]; return next; });
        setOpened((current) => ({ ...current, [period.id]: false }));
        await load(true);
      } else {
        const text = await failureText(response, errors);
        setRowErrors((current) => ({ ...current, [period.id]: text }));
      }
    } catch {
      setRowErrors((current) => ({ ...current, [period.id]: errors._unknown }));
    } finally {
      setSaving((current) => ({ ...current, [period.id]: false }));
    }
  };

  const remind = async () => {
    if (reminding) return;
    setReminding(true);
    setRemindError(null);
    try {
      const response = await fetch(`${api}/reminders`, { method: "POST" });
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

  const watchText = copy.watch as unknown as Record<string, Record<string, string>>;
  const actionLabels = copy.watch.actions as Record<string, string>;
  const groups = data ? groupPeriods(data.periods, data.today) : null;
  const unknownDates = data?.setup?.done && data.setup.dates !== "known" ? messages[locale].setup.unknownDates[data.setup.dates] : null;

  const rows = (list: ObligationPeriodView[], today: string) => (
    <ul className={styles.rows}>
      {list.map((period) => {
        const finished = period.status === "filed" || period.status === "paid";
        return (
          <PeriodRow
            key={period.id}
            period={period}
            today={today}
            locale={locale}
            copy={copy}
            draft={draftOf(period, today)}
            opened={opened[period.id] ?? false}
            saving={saving[period.id] ?? false}
            error={rowErrors[period.id] ?? null}
            overdue={!finished && period.dueDate < today}
            onDraft={(changes) => setDraft(period, today, changes)}
            onToggle={(open) => setOpened((current) => (current[period.id] === open ? current : { ...current, [period.id]: open }))}
            onSave={canEdit ? () => void save(period, today) : undefined}
          />
        );
      })}
    </ul>
  );

  return (
    <div className={styles.page}>
      <PageHeader title={copy.calendar.title} />
      {state === "loading" && <LoadingState label={copy.calendar.loading} />}
      {state === "error" && <ErrorState title={common.loadErrorTitle} body={common.loadErrorBody} retry={{ label: common.retry, onClick: () => { setState("loading"); void load(); } }} />}
      {state === "forbidden" && <EmptyState title={common.forbiddenTitle} body={common.forbiddenBody} action={<ButtonLink href={dashboard}>{common.toHome}</ButtonLink>} />}
      {state === "ready" && data && groups && (
        <div className={`${styles.stack} ${reloading ? styles.busy : ""}`} aria-busy={reloading}>
          {data.setup?.done === false ? (
            <Notice tone="warning" title={setup.title} action={<ButtonLink variant="primary" href={localeHref(`/business/${businessId}/setup`, locale)}>{setup.action}</ButtonLink>}>{setup.body}</Notice>
          ) : null}
          {data.warnings.map((warning, index) => {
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
                          {action === "export_handoff_pack" && <> <Link href={filings}>{copy.watch.openFilings}</Link></>}
                        </li>
                      ))}
                    </ul>
                  </>
                )}
              </Notice>
            );
          })}
          {unknownDates ? <Notice tone="info" title={unknownDates.title}>{unknownDates.body}</Notice> : null}
          {data.periods.length === 0 && !unknownDates && (
            <EmptyState title={copy.calendar.emptyTitle} body={copy.calendar.emptyBody} action={<ButtonLink href={profile}>{copy.calendar.profileLink}</ButtonLink>} />
          )}
          {(["overdue", "soon"] as const).map((id) => groups[id].length > 0 && (
            <section key={id} className={`lh-card ${styles.tight}`} aria-labelledby={`calendar-group-${id}`}>
              <h2 className={styles.title} id={`calendar-group-${id}`}>{fill(copy.calendar.groups[id], { count: groups[id].length })}</h2>
              {id === "overdue" ? <p className={styles.muted}>{copy.calendar.lateHint}</p> : null}
              {rows(groups[id], data.today)}
            </section>
          ))}
          {groups.later.length + groups.done.length > 0 ? (
            <div className={`lh-card ${styles.folds}`}>
              {(["later", "done"] as const).map((id) => groups[id].length > 0 && (
                <Fold key={id} id={`calendar-${id}`} title={fill(copy.calendar.groups[id], { count: groups[id].length })} open={id === "later" && groups.overdue.length === 0 && groups.soon.length === 0 ? true : undefined}>
                  {rows(groups[id], data.today)}
                </Fold>
              ))}
            </div>
          ) : null}
          <div className={styles.tight}>
            {remindError && <Notice tone="error">{remindError}</Notice>}
            {canEdit ? <div className="lh-actions">
              <Button variant="secondary" busy={reminding} busyLabel={copy.calendar.reminding} aria-describedby="calendar-remind-hint" onClick={() => void remind()}>{copy.calendar.remind}</Button>
              <ButtonLink href={profile} variant="quiet">{copy.calendar.profileLink}</ButtonLink>
            </div> : null}
            {canEdit ? <p className={styles.muted} id="calendar-remind-hint">{copy.calendar.remindHint}</p> : null}
            <p className={styles.muted}>{copy.calendar.official}</p>
          </div>
        </div>
      )}
    </div>
  );
}
