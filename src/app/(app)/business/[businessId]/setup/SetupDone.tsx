"use client";

import { useEffect, useRef } from "react";

import { messages } from "@/i18n/config";
import { datesInOrder } from "@/modules/experience/review-list";
import { DatesError } from "@/modules/experience/ui/DatesError";
import { localeHref } from "@/modules/experience/ui/format";
import { OverdueRows } from "@/modules/experience/ui/OverdueRows";
import type { TaxDatesAnswer } from "@/modules/filings/load-tax-dates";
import { groupByKind } from "@/modules/filings/tax-dates";
import { BeforeYouJoined, TaxDateRow } from "@/modules/filings/ui/TaxDateRows";
import { ButtonLink, fillText, Notice, Rows } from "@/ui/primitives";
import { ICONS } from "@/ui/primitives/Notice";
import { useUrlLocale } from "@/ui/useUrlLocale";

import flow from "../invoices/[invoiceId]/capture.module.css";
import own from "./setup.module.css";

const DATES_SHOWN = 3;

/** The answers are saved: what is late, what may already be done, and the next date of each thing to send or pay. */
export function SetupDone({ businessId, answer, hasAccounts }: { businessId: string; answer: TaxDatesAnswer; hasAccounts: boolean }) {
  const { locale } = useUrlLocale();
  const copy = messages[locale].setup;
  const filings = messages[locale].filings.dates;
  const to = (path: string) => localeHref(`/business/${businessId}${path}`, locale);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => { heading.current?.focus(); window.scrollTo?.({ top: 0 }); }, []);

  const dates = answer.state === "ready" ? answer.dates : null;
  // The first of each kind, soonest first: not twelve monthly rows.
  const next = dates ? groupByKind(dates.next).map((group) => group.rows[0]).slice(0, DATES_SHOWN) : [];
  const late = dates ? fillText(filings.overdue, { count: dates.overdue.length }) : "";
  return (
    <div className="lh-page" data-testid="setup-done">
      <div className={flow.done}>
        <svg className={flow.doneIcon} viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d={ICONS.success} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /></svg>
        <h1 className={flow.doneTitle} ref={heading} tabIndex={-1}>{datesInOrder(dates) ? copy.done.title : copy.done.savedTitle}</h1>
        <p className={flow.line}>{copy.done.saved}</p>
      </div>
      {dates && dates.setup.dates !== "known" ? <Notice tone={dates.setup.dates === "unsupported" ? "warning" : "info"} title={copy.unknownDates[dates.setup.dates].title}>{copy.unknownDates[dates.setup.dates].body}</Notice> : null}
      {dates === null ? <DatesError locale={locale} /> : (
        <>
          {dates.overdue.length > 0 ? (
            <section className={own.section} aria-labelledby="setup-overdue">
              <h2 className={`${own.sectionTitle} lh-late`} id="setup-overdue">{late}</h2>
              <OverdueRows rows={dates.overdue} dates={dates} businessId={businessId} locale={locale} label={late} />
            </section>
          ) : null}
          <BeforeYouJoined dates={dates} businessId={businessId} />
          {next.length > 0 ? (
            <section className={`lh-card ${own.section}`} aria-labelledby="setup-dates">
              <h2 className={own.sectionTitle} id="setup-dates">{copy.done.datesTitle}</h2>
              <Rows labelledBy="setup-dates">{next.map((row) => <TaxDateRow key={row.id} row={row} dates={dates} businessId={businessId} />)}</Rows>
              <div><ButtonLink variant="quiet" href={to("/calendar")}>{copy.done.calendar}</ButtonLink></div>
            </section>
          ) : dates.setup.dates === "known" ? <p className={flow.line}>{copy.done.noDates}</p> : null}
        </>
      )}
      <div className={flow.doneActions}>
        {hasAccounts ? null : <ButtonLink variant="primary" href={to("/movements/import")}>{copy.done.statement}</ButtonLink>}
        <ButtonLink variant={hasAccounts ? "primary" : "secondary"} href={to("")}>{copy.done.home}</ButtonLink>
        <ButtonLink variant="quiet" href={to("/profile")}>{copy.done.profile}</ButtonLink>
      </div>
    </div>
  );
}
