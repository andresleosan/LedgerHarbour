"use client";

import { use, useCallback, useEffect, useRef, useState } from "react";

import type { Stop } from "@/modules/experience/boundaries";
import type { AutomaticWork, Pending } from "@/modules/experience/pending";
import { t } from "@/modules/experience/text";
import { automaticSentence } from "@/modules/experience/ui/automatic-text";
import { localeHref } from "@/modules/experience/ui/format";
import styles from "@/modules/experience/ui/home.module.css";
import { PendingAlertRow } from "@/modules/experience/ui/PendingAlertRow";
import { ButtonLink, EmptyState, ErrorState, LoadingState, Notice, PageHeader } from "@/ui/primitives";
import { pendingChanged } from "@/ui/shell/pending-count";
import { useUrlLocale } from "@/ui/useUrlLocale";

import { PendingInvoices } from "../invoices/_components/PendingInvoices";
import { PendingLines } from "../movements/review/PendingLines";

type Data = Pending & { automatic: AutomaticWork; stops: Stop[] };

const ROWS_SHOWN = 5;

/** EXP-1, EXP-2 and EXP-6: «Por revisar», the one list of everything that waits for the owner, and where the app stops. */
export default function InboxPage({ params }: { params: Promise<{ businessId: string }> }) {
  const { businessId } = use(params);
  const { locale } = useUrlLocale();
  const [data, setData] = useState<Data | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "forbidden" | "error">("loading");
  // A list that was shown stays until the visit ends: it tells the result of its last approval and holds the focus.
  const [shown, setShown] = useState({ invoices: false, lines: false });
  const latest = useRef(0);

  const load = useCallback(async () => {
    const mine = ++latest.current;
    try {
      const response = await fetch(`/api/businesses/${businessId}/inbox?view=pending&locale=${locale}`);
      if (mine !== latest.current) return;
      if (response.status === 403 || response.status === 404) { setState("forbidden"); return; }
      if (!response.ok) throw new Error();
      const loaded = await response.json() as Data;
      if (mine !== latest.current) return;
      setData(loaded);
      setShown((before) => ({ invoices: before.invoices || loaded.totals.invoices > 0, lines: before.lines || loaded.totals.lines > 0 }));
      setState("ready");
    } catch { if (mine === latest.current) setState("error"); }
  }, [businessId, locale]);
  useEffect(() => { void load(); }, [load]);

  const changed = () => { pendingChanged(); void load(); };
  const totals = data?.totals;
  const nothing = data !== null && data.totals.total === 0 && data.unavailableSources === 0;
  const automatic = data ? automaticSentence(data.automatic, locale) : "";

  return (
    <div className={styles.page}>
      <PageHeader title={state === "ready" && totals && totals.total > 0 ? t(locale, "inbox.titleCount", { count: totals.total }) : t(locale, "inbox.title")} />
      {state === "loading" && <LoadingState label={t(locale, "inbox.loading")} />}
      {state === "error" && <ErrorState title={t(locale, "common.loadErrorTitle")} body={t(locale, "common.loadErrorBody")} retry={{ label: t(locale, "common.retry"), onClick: () => { setState("loading"); void load(); } }} />}
      {state === "forbidden" && <EmptyState title={t(locale, "common.forbiddenTitle")} body={t(locale, "common.forbiddenBody")} action={<ButtonLink variant="primary" href={localeHref(`/business/${businessId}`, locale)}>{t(locale, "common.toHome")}</ButtonLink>} />}
      {state === "ready" && data && totals && (
        <>
          {data.unavailableSources > 0 && <Notice tone="warning">{t(locale, data.unavailableSources === 1 ? "inbox.unavailable" : "inbox.unavailableMany", { count: data.unavailableSources })}</Notice>}
          {shown.invoices && (
            <section className={styles.tight} aria-labelledby={totals.invoices > 0 ? "pending-invoices" : undefined}>
              {totals.invoices > 0 && <h2 className={styles.sectionTitle} id="pending-invoices">{t(locale, "inbox.invoices", { count: totals.invoices })}</h2>}
              <PendingInvoices businessId={businessId} locale={locale} limit={ROWS_SHOWN} onChanged={changed} />
            </section>
          )}
          {shown.lines && (
            <section className={styles.tight} aria-labelledby={totals.lines > 0 ? "pending-lines" : undefined}>
              {totals.lines > 0 && <h2 className={styles.sectionTitle} id="pending-lines">{t(locale, "inbox.lines", { count: totals.lines })}</h2>}
              <PendingLines businessId={businessId} locale={locale} limit={ROWS_SHOWN} onChanged={changed} />
            </section>
          )}
          {totals.alerts > 0 && (
            <section className={styles.tight} aria-labelledby="pending-alerts">
              <h2 className={styles.sectionTitle} id="pending-alerts">{t(locale, "inbox.alerts", { count: totals.alerts })}</h2>
              <ul className={`lh-card ${styles.taskList}`}>{data.alerts.map((alert) => <PendingAlertRow key={alert.id} alert={alert} locale={locale} />)}</ul>
            </section>
          )}
          {nothing && <div role="status"><EmptyState title={t(locale, "inbox.emptyTitle")} body={automatic || t(locale, "inbox.emptyBody")} action={automatic ? <ButtonLink href={localeHref(`/business/${businessId}/activity`, locale)}>{t(locale, "auto.see")}</ButtonLink> : undefined} /></div>}
          {data.stops.length > 0 && (
            <details className="lh-disclosure" data-testid="app-stops">
              <summary>{t(locale, "stops.title")}</summary>
              <div className={styles.stack}>
                <p className={styles.muted}>{t(locale, "stops.intro")}</p>
                <ul className={styles.stopGrid}>
                  {data.stops.map((stop) => (
                    <li className={styles.tight} key={stop.topic}>
                      <h3 className={styles.taskTitle}>{stop.title}</h3>
                      <p className={styles.text}>{stop.body}</p>
                      <div className={styles.stopLinks}>
                        <ButtonLink external href={stop.guidanceUrl}>{t(locale, "stops.official")}</ButtonLink>
                        {stop.handoffHref.startsWith("/api/")
                          ? <ButtonLink href={stop.handoffHref} download>{t(locale, "stops.handoffDownload")}</ButtonLink>
                          : <ButtonLink href={localeHref(stop.handoffHref, locale)}>{t(locale, "stops.handoff")}</ButtonLink>}
                      </div>
                    </li>
                  ))}
                </ul>
                <p className={styles.muted}>{t(locale, "stops.note")}</p>
              </div>
            </details>
          )}
        </>
      )}
    </div>
  );
}
