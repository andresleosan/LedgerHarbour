import Link from "next/link";
import type { ReactNode } from "react";

import type { SupportedLocale } from "../../../i18n/config";
import { messages } from "../../../i18n/config";
import { formatMoney } from "../../../ui/format";
import { labelFrom } from "../../../ui/labels/human-label";
import { Badge } from "../../../ui/primitives/Badge";
import { ButtonLink } from "../../../ui/primitives/Button";
import { RowChevron } from "../../../ui/RowChevron";
import type { Dashboard } from "../dashboard";
import type { PendingTotals } from "../pending";
import { t } from "../text";
import { automaticSentence } from "./automatic-text";
import { localeHref, longDate } from "./format";
import styles from "./home.module.css";
import { IncompleteRow } from "./IncompleteRow";
import { obligationTitle } from "./period-label";
import { humanizeServerText } from "./server-text";

const fill = (text: string, values: Record<string, string | number>) => text.replace(/\{(\w+)\}/g, (whole, key: string) => (key in values ? String(values[key]) : whole));

/** "2 facturas y recibos · 3 líneas del banco": what the total is made of. */
function breakdown({ unread, invoices, lines, alerts }: PendingTotals, locale: SupportedLocale): ReactNode[] {
  const part = (count: number, one: string, many: string) => (count === 0 ? [] : [t(locale, count === 1 ? one : many, { count })]);
  return [
    ...part(unread, "dashboard.pendingUnreadOne", "dashboard.pendingUnread"),
    ...part(invoices, "dashboard.pendingInvoice", "dashboard.pendingInvoices"),
    ...part(lines, "dashboard.pendingLine", "dashboard.pendingLines"),
    ...part(alerts, "dashboard.pendingAlert", "dashboard.pendingAlerts"),
  ].flatMap((words, index) => [index > 0 ? " · " : "", <span className={styles.part} key={words}>{words}</span>]);
}

/**
 * REP-7: the overview: what waits for the owner, three figures and the next three dates.
 * No hooks, so it renders on the server and in unit tests.
 */
export function DashboardSections({ dashboard, businessId, locale, canSetUp = false, canEdit = true, missing }: { dashboard: Dashboard; businessId: string; locale: SupportedLocale; /** The viewer can answer the setup questions. */ canSetUp?: boolean; /** Whoever only reads the books sees what waits, and is not asked to do it. */ canEdit?: boolean; /** What a new business has not brought yet, for whoever can bring it. */ missing?: { paper: boolean; account: boolean } }) {
  const { setAside, pending } = dashboard;
  const copy = messages[locale].experience.dashboard;
  const base = `/business/${businessId}`;
  const included = setAside.assumptions.filter((assumption) => !assumption.excluded);
  const excluded = setAside.assumptions.filter((assumption) => assumption.excluded);
  const assumptionList = (items: typeof included) => items.flatMap((assumption) => {
    const text = (copy.assumptions as Record<string, string>)[assumption.key];
    if (text === undefined) return [];
    return [(
      <li key={assumption.key}>
        {fill(text, assumption.params)}
        {assumption.sourceUrl && <div><ButtonLink href={assumption.sourceUrl} variant="quiet" external>{t(locale, "common.source")}</ButtonLink></div>}
      </li>
    )];
  });
  const { incomplete } = dashboard.profit;
  const loss = dashboard.profit.pence < 0;
  const setup = messages[locale].setup.home;
  const noDates = !dashboard.setup.done ? (canSetUp ? setup.first : setup.waiting) : dashboard.setup.dates === "known" ? t(locale, "dashboard.noDeadlines") : messages[locale].setup.unknownDates[dashboard.setup.dates].body;
  const asksSetup = !dashboard.setup.done && canSetUp;
  const { total } = pending.totals;
  const partial = pending.unavailableSources > 0;
  const title = total > 0 && !canEdit ? t(locale, total === 1 ? "dashboard.waitingOne" : "dashboard.waiting", { count: total }) : total === 1 ? t(locale, "dashboard.pendingOne") : total > 1 ? t(locale, "dashboard.pending", { count: total }) : t(locale, partial ? "dashboard.unknownTitle" : "dashboard.allDone");
  const automatic = automaticSentence(dashboard.automatic, locale);
  const steps = [
    ...(missing?.paper ? [{ key: "paper", href: "/upload" }] as const : []),
    ...(missing?.account ? [{ key: "account", href: "/movements/import" }] as const : []),
  ];
  // Nothing brought yet: the way to start instead of "all done" and three zeros.
  const starting = steps.length === 2 && total === 0 && !partial && pending.reading === 0;

  return (
    <>
      {asksSetup ? (
        <section className={`lh-card ${styles.hero}`} aria-labelledby="setup-title" data-testid="setup-card">
          <div className={styles.tight}>
            <h2 className={styles.heroTitle} id="setup-title">{setup.title}</h2>
            <p className={styles.text}>{setup.body}</p>
          </div>
          <ButtonLink variant="primary" href={localeHref(`${base}/setup`, locale)}>{setup.start}</ButtonLink>
        </section>
      ) : null}
      {/* Until the business is set up, the card above is the one thing to review. */}
      {starting || (asksSetup && total <= 1 && !partial) ? null : (
        <div className={styles.tight}>
          <section className={`lh-card ${styles.hero}`} aria-labelledby="attention-title" data-testid="attention">
            <div className={styles.tight}>
              <h2 className={styles.heroTitle} id="attention-title">{title}</h2>
              {total > 0 ? <p className={styles.text}>{breakdown(pending.totals, locale)}</p> : null}
              {pending.reading > 0 ? <p className={styles.muted} data-testid="reading-now">{t(locale, pending.reading === 1 ? "inbox.readingOne" : "inbox.reading", { count: pending.reading })}</p> : null}
              {partial ? <p className={styles.muted}>{t(locale, total > 0 ? "dashboard.attentionPartial" : "dashboard.attentionUnknown")}</p> : total === 0 ? <p className={styles.muted}>{t(locale, "dashboard.allDoneBody")}</p> : null}
            </div>
            {total > 0 || partial ? <ButtonLink variant={asksSetup || !canEdit ? "secondary" : "primary"} href={localeHref(`${base}/inbox`, locale)}>{t(locale, canEdit ? "dashboard.review" : "dashboard.see")}</ButtonLink> : null}
          </section>
          {automatic ? (
            <p className={styles.automaticLine} data-testid="automatic">
              <span>{automatic}</span> <Link className={styles.inlineLink} href={localeHref(`${base}/activity`, locale)}>{t(locale, "auto.see")}</Link>
            </p>
          ) : null}
        </div>
      )}

      {steps.length > 0 ? (
        <section className={`lh-card ${starting ? styles.hero : styles.compactCard}`} aria-labelledby="start-title" data-testid="first-steps">
          <h2 className={starting ? styles.heroTitle : styles.cardTitle} id="start-title">{t(locale, starting ? "dashboard.start" : "dashboard.startLeft")}</h2>
          <ul className={styles.rows}>
            {steps.map(({ key, href }) => (
              <li className={styles.taskRowLink} key={key}>
                <Link className={styles.taskLink} href={localeHref(`${base}${href}`, locale)}>
                  <span className={styles.taskText}>
                    <span className={styles.taskTitle}>{t(locale, key === "paper" ? "dashboard.startPaper" : "dashboard.startAccount")}</span>
                    <span className={styles.taskMeta}>{t(locale, key === "paper" ? "dashboard.startPaperWhy" : "dashboard.startAccountWhy")}</span>
                  </span>
                  <RowChevron />
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {starting ? null : <section className={styles.tight} aria-label={t(locale, "dashboard.figuresTitle")}>
        <div className={styles.figures}>
          <Link className={`lh-card ${styles.figureCard}`} data-testid="bank-balance" href={localeHref(`${base}/bank`, locale)}>
            <span className={styles.figureLabel}>{t(locale, "dashboard.bank")}</span>{" "}
            <strong className={styles.figure}>{formatMoney(dashboard.bankBalancePence)}</strong>
          </Link>
          <Link className={`lh-card ${styles.figureCard}`} data-testid="profit" href={localeHref(`${base}/reports`, locale)}>
            <span className={styles.figureLabel}>{t(locale, loss ? "dashboard.loss" : "dashboard.profit")}{incomplete ? <> <Badge tone="warning">{t(locale, "dashboard.incomplete")}</Badge></> : null}</span>{" "}
            <strong className={styles.figure}>{formatMoney(Math.abs(dashboard.profit.pence))}</strong>
            {dashboard.profit.monthPence === null ? null : <>{" "}<span className={styles.figureNote} data-testid="profit-month">{t(locale, "dashboard.thisMonth", { amount: formatMoney(dashboard.profit.monthPence) })}</span></>}
          </Link>
          {/* What to set aside depends on the kind of business: no figure before the owner has said it. */}
          {dashboard.setup.done ? (
            <Link className={`lh-card ${styles.figureCard}`} data-testid="set-aside" href={localeHref(`${base}/calendar`, locale)}>
              <span className={styles.figureLabel}>{t(locale, "dashboard.setAside")} <Badge tone="warning">{t(locale, "common.estimate")}</Badge></span>{" "}
              <strong className={styles.figure} data-testid="set-aside-total">{formatMoney(setAside.totalPence)}</strong>
            </Link>
          ) : null}
        </div>
        {incomplete ? <IncompleteRow gap={incomplete} businessId={businessId} locale={locale} /> : null}
        <details className={styles.explain} data-testid="figures-explained">
          <summary>{t(locale, "dashboard.figuresHow")}</summary>
          <div className={`lh-card ${styles.stack}`}>
            <p className={styles.text}><strong>{t(locale, "dashboard.bank")}.</strong> {t(locale, "dashboard.bankHint")}</p>
            <p className={styles.text}><strong>{t(locale, loss ? "dashboard.loss" : "dashboard.profit")}.</strong> {t(locale, "dashboard.profitRange", { from: longDate(dashboard.profit.from, locale), to: longDate(dashboard.profit.to, locale) })}.{incomplete ? ` ${humanizeServerText(locale === "es" ? incomplete.es : incomplete.detail, locale)}` : null}</p>
            {dashboard.setup.done ? (
              <>
                <h3 className={styles.stepTitle}>{t(locale, "dashboard.setAside")}</h3>
                {setAside.parts.length === 0 ? <p className={styles.text}>{t(locale, "dashboard.nothingToSet")}</p> : (
                  <ul className={styles.rows}>
                    {setAside.parts.map((part) => (
                      <li className={styles.amountRow} key={part.key}>
                        <span>{labelFrom(copy.parts as Record<string, string>, part.key, copy.partUnknown)}</span>
                        <span className={styles.amount}>{formatMoney(part.pence)}</span>
                      </li>
                    ))}
                  </ul>
                )}
                <h4 className={styles.smallTitle}>{t(locale, "dashboard.assumptionsTitle")}</h4>
                <ul className={styles.notes} data-testid="assumptions">{assumptionList(included)}</ul>
                <h4 className={styles.smallTitle}>{t(locale, "dashboard.excludedTitle")}</h4>
                <ul className={styles.notes}>{assumptionList(excluded)}</ul>
              </>
            ) : null}
          </div>
        </details>
      </section>}

      <section className={`lh-card ${styles.compactCard}`} aria-labelledby="next-title" data-testid="next-obligations">
        <div className={styles.cardHead}>
          <h2 className={styles.cardTitle} id="next-title">{t(locale, "dashboard.next")}</h2>
          <Link className={styles.inlineLink} href={localeHref(`${base}/calendar`, locale)}>{t(locale, "dashboard.seeCalendar")}</Link>
        </div>
        {dashboard.nextObligations.length === 0 ? <p className={styles.text}>{noDates}</p> : (
          <ul className={styles.rows}>
            {dashboard.nextObligations.map((obligation) => (
              <li className={styles.dateRow} key={`${obligation.kind}:${obligation.periodKey}`}>
                <span>{obligationTitle(obligation.kind, obligation.periodKey, locale)}</span>
                <time className={styles.when} dateTime={obligation.dueDate}>{longDate(obligation.dueDate, locale)}</time>
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  );
}
