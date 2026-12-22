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
import { useUrlLocale } from "@/ui/useUrlLocale";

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

const statusTone = (status: string) => (status === "filed" || status === "paid" ? "positive" : status === "approved" || status === "ready_to_review" ? "warning" : "neutral");

type RowProps = {
  period: ObligationPeriodView;
  locale: SupportedLocale;
  copy: Copy;
  draft: Draft;
  opened: boolean;
  saving: boolean;
  error: string | null;
  overdue: boolean;
  onDraft: (changes: Partial<Draft>) => void;
  onToggle: (open: boolean) => void;
  onSave: () => void;
};

function PeriodRow({ period, locale, copy, draft, opened, saving, error, overdue, onDraft, onToggle, onSave }: RowProps) {
  const titleId = useId();
  const title = obligationTitle(period.kind, period.periodKey, locale);
  const statusLabels = copy.status as Record<string, string>;
  const differs = draft.status !== period.status;
  const dated = draft.status === "filed" || draft.status === "paid";
  const reference = (value: string | null) => (value ? `, ${fill(copy.calendar.reference, { value })}` : "");
  return (
    <li className={`lh-card ${overdue ? home.overdueCard : ""}`}>
      <div className={home.stack}>
        <div className={home.rowHead}>
          <h3 className={home.rowTitle} id={titleId}>{title}</h3>
          <Badge tone={statusTone(period.status)}>{labelFrom(statusLabels, period.status, copy.calendar.statusUnknown)}</Badge>
        </div>
        <p className={home.dueLine}>
          <span>{copy.calendar.due} {formatDate(period.dueDate, locale)}</span>
          {overdue && <Badge tone="negative">{copy.calendar.overdue}</Badge>}
        </p>
        <dl className={home.facts}>
          <div><dt>{copy.calendar.where}</dt><dd>{labelFrom(copy.authority as Record<string, string>, period.authority, copy.calendar.authorityUnknown)}</dd></div>
          {period.feePence !== null && <div><dt>{copy.calendar.fee}</dt><dd>{formatMoney(period.feePence)}</dd></div>}
          {period.filedOn && <div><dt>{copy.calendar.filedDate}</dt><dd>{formatDate(period.filedOn, locale)}{reference(period.filedReference)}</dd></div>}
          {period.paidOn && <div><dt>{copy.calendar.paidDate}</dt><dd>{formatDate(period.paidOn, locale)}{reference(period.paidReference)}</dd></div>}
        </dl>
        {period.kind === "annual_confirmation" && period.periodStart && period.periodEnd && (
          <p className={home.muted}>{fill(copy.calendar.window, { start: formatDate(period.periodStart, locale), end: formatDate(period.periodEnd, locale) })}</p>
        )}
        <DeadlineGuide kind={period.kind} title={title} locale={locale} />
        <details className="lh-disclosure" open={opened || differs} onToggle={(event) => onToggle(event.currentTarget.open)}>
          <summary>{copy.calendar.update}</summary>
          <div className={home.disclosureBody}>
            <form className={home.stack} onSubmit={(event) => { event.preventDefault(); onSave(); }}>
              <div className={home.inlineForm}>
                <Field label={copy.calendar.setStatus}>
                  {(control) => (
                    <Select {...control} aria-describedby={[control["aria-describedby"], titleId].filter(Boolean).join(" ")} value={draft.status} onChange={(event) => onDraft({ status: event.target.value })}>
                      {Object.keys(statusLabels).map((status) => <option key={status} value={status}>{statusLabels[status]}</option>)}
                    </Select>
                  )}
                </Field>
                {dated && (
                  <Field label={draft.status === "filed" ? copy.calendar.filedDate : copy.calendar.paidDate} hint={copy.calendar.todayHint}>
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
              </div>
              {error && <Notice tone="error" title={copy.calendar.saveErrorTitle}>{error}</Notice>}
              <div className="lh-actions">
                <Button type="submit" variant="secondary" busy={saving} busyLabel={copy.calendar.saving}>
                  {copy.calendar.save}<span className="sr-only">: {title}</span>
                </Button>
              </div>
            </form>
          </div>
        </details>
      </div>
    </li>
  );
}

export default function CalendarPage({ params }: { params: Promise<{ businessId: string }> }) {
  const { businessId } = use(params);
  const { locale } = useUrlLocale();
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
    <ul className={home.list}>
      {list.map((period) => {
        const finished = period.status === "filed" || period.status === "paid";
        return (
          <PeriodRow
            key={period.id}
            period={period}
            locale={locale}
            copy={copy}
            draft={draftOf(period, today)}
            opened={opened[period.id] ?? false}
            saving={saving[period.id] ?? false}
            error={rowErrors[period.id] ?? null}
            overdue={!finished && period.dueDate < today}
            onDraft={(changes) => setDraft(period, today, changes)}
            onToggle={(open) => setOpened((current) => (current[period.id] === open ? current : { ...current, [period.id]: open }))}
            onSave={() => void save(period, today)}
          />
        );
      })}
    </ul>
  );

  return (
    <div className={home.page}>
      <PageHeader title={copy.calendar.title} description={copy.calendar.intro} />
      {state === "loading" && <LoadingState label={copy.calendar.loading} />}
      {state === "error" && <ErrorState title={common.loadErrorTitle} body={common.loadErrorBody} retry={{ label: common.retry, onClick: () => { setState("loading"); void load(); } }} />}
      {state === "forbidden" && <EmptyState title={common.forbiddenTitle} body={common.forbiddenBody} action={<ButtonLink href={dashboard}>{common.toHome}</ButtonLink>} />}
      {state === "ready" && data && groups && (
        <div className={`${home.page} ${home.busy}`} aria-busy={reloading}>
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
                    <ul className={home.warningList}>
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
          <div className={`lh-card ${home.toolbar}`}>
            <div className={home.tight}>
              {remindError && <Notice tone="error">{remindError}</Notice>}
              <div className="lh-actions">
                <Button variant="secondary" busy={reminding} busyLabel={copy.calendar.reminding} onClick={() => void remind()}>{copy.calendar.remind}</Button>
              </div>
              <p className={home.muted}>{copy.calendar.remindHint}</p>
            </div>
            <div className={home.toolbarActions}>
              <ButtonLink href={profile} variant="quiet">{copy.calendar.profileLink}</ButtonLink>
            </div>
          </div>
          {unknownDates ? <Notice tone="info" title={unknownDates.title}>{unknownDates.body}</Notice> : null}
          {data.periods.length === 0 && !unknownDates && (
            <EmptyState title={copy.calendar.emptyTitle} body={copy.calendar.emptyBody} action={<ButtonLink href={profile}>{copy.calendar.profileLink}</ButtonLink>} />
          )}
          {(["overdue", "soon"] as const).map((id) => groups[id].length > 0 && (
            <section key={id} aria-labelledby={`calendar-group-${id}`}>
              <h2 className={home.groupTitle} id={`calendar-group-${id}`}>{fill(copy.calendar.groups[id], { count: groups[id].length })}</h2>
              {rows(groups[id], data.today)}
            </section>
          ))}
          {(["later", "done"] as const).map((id) => groups[id].length > 0 && (
            <details key={id} className="lh-disclosure" open={id === "later" && groups.overdue.length === 0 && groups.soon.length === 0 ? true : undefined}>
              <summary>{fill(copy.calendar.groups[id], { count: groups[id].length })}</summary>
              <div className={home.disclosureBody}>{rows(groups[id], data.today)}</div>
            </details>
          ))}
          <p className={home.muted}>{copy.calendar.official}</p>
        </div>
      )}
    </div>
  );
}
