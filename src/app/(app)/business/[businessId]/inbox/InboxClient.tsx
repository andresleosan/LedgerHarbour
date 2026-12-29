"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { messages } from "@/i18n/config";
import type { MonthlyView } from "@/modules/experience/monthly";
import type { AutomaticWork, Pending } from "@/modules/experience/pending";
import { datesInOrder, reviewList } from "@/modules/experience/review-list";
import { t } from "@/modules/experience/text";
import { automaticSentence } from "@/modules/experience/ui/automatic-text";
import { DatesError } from "@/modules/experience/ui/DatesError";
import { capitalised, localeHref } from "@/modules/experience/ui/format";
import styles from "@/modules/experience/ui/home.module.css";
import { OverdueRows } from "@/modules/experience/ui/OverdueRows";
import { PendingAlertRow } from "@/modules/experience/ui/PendingAlertRow";
import { UnreadPaperRow } from "@/modules/experience/ui/UnreadPaperRow";
import type { TaxDatesAnswer } from "@/modules/filings/load-tax-dates";
import { BeforeYouJoined, TaxDateRow } from "@/modules/filings/ui/TaxDateRows";
import { formatMonth } from "@/ui/format";
import { Button, ButtonLink, EmptyState, ErrorState, LoadingState, Notice, PageHeader, Row, Rows } from "@/ui/primitives";
import { pendingChanged } from "@/ui/shell/pending-count";
import { useUrlLocale } from "@/ui/useUrlLocale";

import { PendingInvoices } from "../invoices/_components/PendingInvoices";
import { PendingLines } from "../movements/review/PendingLines";

type Data = Pending & { automatic: AutomaticWork };

const ROWS_SHOWN = 8;
/** How often the page asks again while papers are being read. */
const READING_MS = 15_000;

/** EXP-1 and EXP-2: «Por revisar», the one list of everything that waits for the owner, the papers nobody could read first. */
export function InboxClient({ businessId, answer, requests }: { businessId: string; answer: TaxDatesAnswer; /** People waiting to be let in, for whoever decides it. */ requests: number }) {
  const { locale } = useUrlLocale();
  const [data, setData] = useState<Data | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "forbidden" | "error">("loading");
  // A list that was shown stays until the visit ends: it tells the result of its last approval and holds the focus.
  const [shown, setShown] = useState({ invoices: false, lines: false });
  // Papers read while the list was already on screen: the owner brings them in, so the list never moves under a finger.
  const [arrived, setArrived] = useState(false);
  const [listKey, setListKey] = useState(0);
  const reading = useRef(0);
  const latest = useRef(0);
  // Both lists are asked for along with the count, not after it. Only the lists drawn with that first answer may use them.
  const ahead = useRef<{ invoices: Promise<Response>; lines: Promise<Response> } | undefined>(undefined);

  const load = useCallback(async () => {
    const mine = ++latest.current;
    try {
      const response = await fetch(`/api/businesses/${businessId}/inbox?view=pending&locale=${locale}`);
      // Read to the end even when it is late: an answer nobody reads keeps its connection taken.
      if (mine !== latest.current) { await response.arrayBuffer(); return; }
      if (response.status === 403 || response.status === 404) { setState("forbidden"); return; }
      if (!response.ok) throw new Error();
      const loaded = await response.json() as Data;
      if (mine !== latest.current) return;
      if (loaded.reading < reading.current) { setArrived(true); pendingChanged(); }
      reading.current = loaded.reading;
      setData(loaded);
      setShown((before) => ({ invoices: before.invoices || loaded.totals.invoices > 0, lines: before.lines || loaded.totals.lines > 0 }));
      setState("ready");
    } catch {
      if (mine !== latest.current) return;
      // Asked again by itself with the list on screen: one lost answer must not take the list away in the middle of an approval.
      setData((current) => current && { ...current });
      setState((current) => (current === "ready" ? "ready" : "error"));
    }
  }, [businessId, locale]);
  useEffect(() => {
    const ask = (path: string) => {
      // Read whole on arrival: a list with nothing in it is never drawn, and an answer nobody reads keeps its connection taken.
      const answer = fetch(`/api/businesses/${businessId}/${path}`, { cache: "no-store" }).then(async (response) => new Response(await response.arrayBuffer(), { status: response.status }));
      answer.catch(() => undefined);
      return answer;
    };
    ahead.current = { invoices: ask("invoices/pending"), lines: ask(`review?limit=${ROWS_SHOWN}`) };
  }, [businessId]);
  // `answer` is new after a tax date is marked: some notices go with it.
  useEffect(() => { void load(); }, [load, answer]);
  useEffect(() => { if (state !== "loading") ahead.current = undefined; }, [state]);
  useEffect(() => {
    if (!data || data.reading === 0) return undefined;
    const timer = setTimeout(() => void load(), READING_MS);
    return () => clearTimeout(timer);
  }, [data, load]);

  const changed = () => { pendingChanged(); void load(); };
  const totals = data?.totals;
  const dates = answer.state === "ready" ? answer.dates : null;
  const list = data ? reviewList(data, dates) : null;
  const overdue = dates?.setup.done && state !== "forbidden" ? dates.overdue : [];
  const nothing = state === "ready" && data !== null && data.totals.total === 0 && data.unavailableSources === 0
    && dates !== null && dates.overdue.length === 0 && dates.before.length === 0 && list?.soon.length === 0 && requests === 0;
  const automatic = data ? automaticSentence(data.automatic, locale) : "";
  const notices = list ? list.notices.length + list.soon.length : 0;
  const copy = messages[locale].filings.dates;

  // Nothing waits: whether that is good news depends on how the last month was left.
  const [month, setMonth] = useState<MonthlyView | null>(null);
  useEffect(() => {
    if (!nothing) return undefined;
    let live = true;
    fetch(`/api/businesses/${businessId}/monthly`)
      .then((response) => (response.ok ? response.json() : null))
      .then((view: MonthlyView | null) => { if (live) setMonth(view); })
      .catch(() => undefined);
    return () => { live = false; };
  }, [businessId, nothing]);
  const left = month?.steps.filter((step) => step.status === "open").length ?? 0;
  const hasBank = month?.steps.some((step) => step.key === "bank_covered" && step.status !== "not_applicable") ?? false;
  const finished = month !== null && left === 0 && hasBank && datesInOrder(dates);

  // «#before» was not on the page yet when the address was opened.
  useEffect(() => {
    if (state === "ready" && window.location.hash === "#before") document.getElementById("before")?.scrollIntoView();
  }, [state]);

  return (
    <div className={`lh-page ${styles.pending}`}>
      <PageHeader title={state === "ready" && totals && totals.total > 0 && list?.sameAsMenu ? t(locale, "inbox.titleCount", { count: totals.total }) : t(locale, "inbox.title")} />
      {dates && overdue.length > 0 && (
        <section className={styles.tight} aria-labelledby="pending-overdue">
          <h2 className={`${styles.sectionTitle} lh-late`} id="pending-overdue">{copy.overdue.replace("{count}", String(overdue.length))}</h2>
          <p className={styles.muted}>{copy.lateHint}</p>
          <OverdueRows rows={overdue} dates={dates} businessId={businessId} locale={locale} label={copy.overdue.replace("{count}", String(overdue.length))} />
        </section>
      )}
      {state === "loading" && <LoadingState label={t(locale, "inbox.loading")} />}
      {state === "error" && <ErrorState title={t(locale, "common.loadErrorTitle")} body={t(locale, "common.loadErrorBody")} retry={{ label: t(locale, "common.retry"), onClick: () => { setState("loading"); void load(); } }} />}
      {state === "forbidden" && <EmptyState title={t(locale, "common.forbiddenTitle")} body={t(locale, "common.forbiddenBody")} action={<ButtonLink variant="primary" href={localeHref(`/business/${businessId}`, locale)}>{t(locale, "common.toHome")}</ButtonLink>} />}
      {state === "ready" && data && totals && list && (
        <>
          {data.unavailableSources > 0 && <Notice tone="warning">{t(locale, data.unavailableSources === 1 ? "inbox.unavailable" : "inbox.unavailableMany", { count: data.unavailableSources })}</Notice>}
          {answer.state === "failed" && <DatesError locale={locale} />}
          {data.reading > 0 || (arrived && shown.invoices) ? (
            <div className={styles.readingLine} role="status">
              {data.reading > 0 ? <span>{t(locale, data.reading === 1 ? "inbox.readingOne" : "inbox.reading", { count: data.reading })}</span> : null}
              {arrived && shown.invoices ? <><span>{t(locale, "inbox.arrived")}</span><Button variant="quiet" onClick={() => { setArrived(false); setListKey((value) => value + 1); }}>{t(locale, "inbox.showArrived")}</Button></> : null}
            </div>
          ) : null}
          {totals.unread > 0 && (
            <section className={styles.tight} aria-labelledby="pending-unread">
              <h2 className={styles.sectionTitle} id="pending-unread">{t(locale, "inbox.unread", { count: totals.unread })}</h2>
              <ul className={`lh-card ${styles.taskList}`}>{data.unreadPapers.slice(0, ROWS_SHOWN).map((paper) => <UnreadPaperRow key={paper.documentId} paper={paper} businessId={businessId} locale={locale} canEdit={data.canEdit} onChanged={changed} />)}</ul>
              {totals.unread > ROWS_SHOWN ? <div><ButtonLink variant="quiet" href={localeHref(`/business/${businessId}/documents`, locale)}>{t(locale, "inbox.seeUnread", { count: totals.unread })}</ButtonLink></div> : null}
            </section>
          )}
          {shown.invoices && (
            <section className={styles.tight} aria-labelledby={totals.invoices > 0 ? "pending-invoices" : undefined}>
              {totals.invoices > 0 && <h2 className={styles.sectionTitle} id="pending-invoices">{t(locale, "inbox.invoices", { count: totals.invoices })}</h2>}
              <PendingInvoices key={listKey} businessId={businessId} locale={locale} limit={ROWS_SHOWN} onChanged={changed} ahead={ahead.current?.invoices} />
            </section>
          )}
          {shown.lines && (
            <section className={styles.tight} aria-labelledby={totals.lines > 0 ? "pending-lines" : undefined}>
              {totals.lines > 0 && <h2 className={styles.sectionTitle} id="pending-lines">{t(locale, "inbox.lines", { count: totals.lines })}</h2>}
              <PendingLines businessId={businessId} locale={locale} limit={ROWS_SHOWN} onChanged={changed} ahead={ahead.current?.lines} />
            </section>
          )}
          {notices > 0 && (
            <section className={styles.tight} aria-labelledby="pending-alerts">
              <h2 className={styles.sectionTitle} id="pending-alerts">{t(locale, "inbox.alerts", { count: notices })}</h2>
              <Rows labelledBy="pending-alerts">
                {list.notices.map((alert) => <PendingAlertRow key={alert.id} alert={alert} locale={locale} joinedOn={dates?.joinedOn} />)}
                {dates && list.soon.map((row) => <TaxDateRow key={row.id} row={row} dates={dates} businessId={businessId} />)}
              </Rows>
            </section>
          )}
          {requests > 0 && (
            <Rows label={t(locale, requests === 1 ? "inbox.accessOne" : "inbox.access", { count: requests })}>
              <Row testId="access-requests" title={t(locale, requests === 1 ? "inbox.accessOne" : "inbox.access", { count: requests })} detail={t(locale, "inbox.accessHint")} href={localeHref(`/business/${businessId}/members`, locale)} />
            </Rows>
          )}
          {dates?.setup.done && <BeforeYouJoined dates={dates} businessId={businessId} />}
          {nothing && (
            <div role="status">
              <EmptyState tone={finished ? "done" : undefined} title={t(locale, finished ? "inbox.doneTitle" : "inbox.emptyTitle")} body={automatic || t(locale, finished ? "inbox.doneBody" : "inbox.emptyBody")}
                action={month && left > 0 && hasBank ? <ButtonLink href={localeHref(`/business/${businessId}/monthly`, locale)}>{capitalised(t(locale, left === 1 ? "inbox.monthLeftOne" : "inbox.monthLeft", { month: formatMonth(month.month, locale), count: left }))}</ButtonLink>
                  : automatic ? <ButtonLink href={localeHref(`/business/${businessId}/activity`, locale)}>{t(locale, "auto.see")}</ButtonLink> : undefined} />
            </div>
          )}
        </>
      )}
    </div>
  );
}
