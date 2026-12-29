import Link from "next/link";

import type { SupportedLocale } from "../../../i18n/config";
import { messages } from "../../../i18n/config";
import { formatMoney } from "../../../ui/format";
import { labelFrom } from "../../../ui/labels/human-label";
import { Badge } from "../../../ui/primitives/Badge";
import { ButtonLink } from "../../../ui/primitives/Button";
import { Row, Rows } from "../../../ui/primitives/Row";
import { ICONS } from "../../../ui/primitives/Notice";
import type { TaxDatesAnswer } from "../../filings/load-tax-dates";
import { BeforeLine, TaxDateRow } from "../../filings/ui/TaxDateRows";
import type { Dashboard } from "../dashboard";
import { datesInOrder, reviewList } from "../review-list";
import { t } from "../text";
import { automaticSentence } from "./automatic-text";
import { DatesError } from "./DatesError";
import { localeHref, longDate } from "./format";
import styles from "./home.module.css";
import { IncompleteRow } from "./IncompleteRow";
import { obligationTitle } from "./period-label";

const fill = (text: string, values: Record<string, string | number>) => text.replace(/\{(\w+)\}/g, (whole, key: string) => (key in values ? String(values[key]) : whole));

/** How many overdue dates the first card names, and how many are listed as next. */
const LATE_SHOWN = 2;
const NEXT_SHOWN = 3;

/** "2 facturas", "3 líneas del banco": what there is to review, without what is overdue. */
function breakdown(counts: { unread: number; invoices: number; lines: number; notices: number; requests: number }, locale: SupportedLocale): string[] {
  const part = (count: number, one: string, many: string) => (count === 0 ? [] : [t(locale, count === 1 ? one : many, { count })]);
  return [
    ...part(counts.unread, "dashboard.pendingUnreadOne", "dashboard.pendingUnread"),
    ...part(counts.invoices, "dashboard.pendingInvoice", "dashboard.pendingInvoices"),
    ...part(counts.lines, "dashboard.pendingLine", "dashboard.pendingLines"),
    ...part(counts.notices, "dashboard.pendingAlert", "dashboard.pendingAlerts"),
    ...part(counts.requests, "dashboard.accessPartOne", "dashboard.accessPart"),
  ];
}

export interface DashboardSectionsProps {
  dashboard: Dashboard;
  dates: TaxDatesAnswer;
  businessId: string;
  locale: SupportedLocale;
  /** People waiting to be let in, for whoever decides it. */
  requests?: number;
  /** No paper and no account yet: three zeros would not be figures. */
  empty?: boolean;
  /** The viewer can answer the setup questions. */
  canSetUp?: boolean;
  /** Whoever only reads the books sees what waits, and is not asked to do it. */
  canEdit?: boolean;
  /** What a new business has not brought yet, for whoever can bring it. */
  missing?: { paper: boolean; account: boolean };
}

/**
 * REP-7: the overview: what waits for the owner, the next dates and three figures.
 * No hooks, so it renders on the server and in unit tests.
 */
export function DashboardSections({ dashboard, dates: answer, businessId, locale, requests = 0, empty = false, canSetUp = false, canEdit = true, missing }: DashboardSectionsProps) {
  const { setAside, pending, profit } = dashboard;
  const { incomplete } = profit;
  const copy = messages[locale].experience.dashboard;
  const setup = messages[locale].setup.home;
  const base = `/business/${businessId}`;
  const to = (path: string) => localeHref(`${base}${path}`, locale);
  const setUp = dashboard.setup.done;
  const asksSetup = !setUp && canSetUp;

  const dates = answer.state === "ready" ? answer.dates : null;
  const datesFailed = setUp && dates === null;
  const list = reviewList(pending, dates);
  const late = dates?.setup.done ? dates.overdue : [];
  const partial = pending.unavailableSources > 0;
  const { total } = pending.totals;
  const steps = [
    ...(missing?.paper ? [{ key: "paper", href: "/upload" }] as const : []),
    ...(missing?.account ? [{ key: "account", href: "/movements/import" }] as const : []),
  ];

  // The first that applies: nothing is called done while something is late, short, unknown or still to be asked.
  const now = late.length > 0 ? "late"
    : list.rest > 0 || requests > 0 ? "review"
    : partial || datesFailed ? "unknown"
    : dates?.setup.done && dates.before.length > 0 && dates.canApprove ? "before"
    : incomplete || empty || steps.length > 0 || !datesInOrder(dates) ? "quiet"
    : "done";
  const counted = list.sameAsMenu && requests === 0;
  const title = {
    late: t(locale, late.length === 1 ? "dashboard.overdueOne" : "dashboard.overdue", { count: late.length }),
    review: !counted ? t(locale, canEdit ? "dashboard.pendingSome" : "dashboard.waitingSome")
      : t(locale, canEdit ? (total === 1 ? "dashboard.pendingOne" : "dashboard.pending") : (total === 1 ? "dashboard.waitingOne" : "dashboard.waiting"), { count: total }),
    unknown: t(locale, "dashboard.unknownTitle"),
    before: t(locale, "dashboard.beforeTitle"),
    quiet: t(locale, "inbox.emptyTitle"),
    done: t(locale, "dashboard.allDone"),
  }[now];
  const parts = breakdown({ ...pending.totals, notices: list.notices.length + list.soon.length, requests }, locale);
  const next = dates?.setup.done ? dates.next[0] : undefined;
  const nextIs = next ? t(locale, "dashboard.nextIs", { what: obligationTitle(next.kind, next.periodKey, locale), date: longDate(next.dueDate, locale) }) : null;
  const automatic = automaticSentence(dashboard.automatic, locale);

  // Nothing brought yet and nothing waiting: the way to start is the one card.
  const starting = steps.length === 2 && !partial && pending.reading === 0;
  // Until the business is set up, the setup card is the one thing to review.
  const attention = !(starting && now === "quiet") && !(asksSetup && total <= 1 && !partial);

  const loss = profit.pence < 0;
  const profitName = t(locale, incomplete ? "incomplete.result" : loss ? "dashboard.loss" : "dashboard.profit");
  const noFigures = empty && profit.pence === 0 && dashboard.bankBalancePence === 0 && (!setUp || setAside.totalPence === 0);
  const noIncomeTax = setAside.assumptions.some((assumption) => assumption.key === "income_tax_not_included");
  const amounts = setAside.parts.filter((part) => part.pence !== 0);
  const noDates = !setUp ? (canSetUp ? setup.first : setup.waiting) : dashboard.setup.dates === "known" ? t(locale, "dashboard.noDeadlines") : messages[locale].setup.unknownDates[dashboard.setup.dates].body;

  return (
    <>
      {asksSetup ? (
        <section className={`lh-card ${styles.hero}`} aria-labelledby="setup-title" data-testid="setup-card">
          <div className={styles.tight}>
            <h2 className={styles.heroTitle} id="setup-title">{setup.title}</h2>
            <p className={styles.text}>{setup.body}</p>
          </div>
          <ButtonLink variant="primary" href={to("/setup")}>{setup.start}</ButtonLink>
        </section>
      ) : null}

      <div className={`lh-columns ${styles.homeColumns}`}>
        {attention || steps.length > 0 ? (
          <div className={styles.stack}>
            {attention ? (
              <div className={styles.tight}>
                <section className={`lh-card ${styles.hero}${now === "late" ? ` ${styles.single}` : ""}`} aria-labelledby="attention-title" data-testid="attention">
                  <div className={styles.tight}>
                    <h2 className={`${styles.heroTitle}${now === "late" ? " lh-late" : now === "done" ? " lh-state-title" : ""}`} id="attention-title">
                      {now === "done" ? <svg className="lh-state-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d={ICONS.success} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /></svg> : null}
                      {title}
                    </h2>
                    {now === "late" && dates ? (
                      <>
                        <Rows labelledBy="attention-title">{late.slice(0, LATE_SHOWN).map((row) => <TaxDateRow key={row.id} row={row} dates={dates} businessId={businessId} />)}</Rows>
                        {late.length > LATE_SHOWN ? <div><Link className={styles.inlineLink} href={to("/inbox")}>{t(locale, "dashboard.overdueMore", { count: late.length - LATE_SHOWN })}</Link></div> : null}
                        {parts.length > 0 ? <p className={styles.text}>{t(locale, "dashboard.alsoReview", { what: parts.join(" · ") })}</p> : null}
                      </>
                    ) : null}
                    {now === "review" ? <p className={styles.text}>{parts.flatMap((words, index) => [index > 0 ? " · " : "", <span className={styles.part} key={words}>{words}</span>])}</p> : null}
                    {now === "before" ? <p className={styles.text}>{t(locale, "dashboard.beforeBody")}</p> : null}
                    {(now === "quiet" || now === "done") && nextIs ? <p className={styles.muted}>{nextIs}</p> : now === "done" ? <p className={styles.muted}>{t(locale, "dashboard.allDoneBody")}</p> : null}
                    {pending.reading > 0 ? <p className={styles.muted} data-testid="reading-now">{t(locale, pending.reading === 1 ? "inbox.readingOne" : "inbox.reading", { count: pending.reading })}</p> : null}
                    {partial ? <p className={styles.muted}>{t(locale, now === "unknown" ? "dashboard.attentionUnknown" : "dashboard.attentionPartial")}</p> : null}
                    {/* The card of the dates has the way to try again. */}
                    {now === "unknown" && datesFailed ? <p className={styles.muted}>{t(locale, "dashboard.datesFailed")}</p> : null}
                  </div>
                  {now === "before" ? <div><ButtonLink variant="primary" href={`${to("/inbox")}#before`}>{t(locale, "dashboard.beforeAction")}</ButtonLink></div>
                    : now === "late" || now === "review" || now === "unknown" ? <div><ButtonLink variant={asksSetup || !canEdit ? "secondary" : "primary"} href={to("/inbox")}>{t(locale, canEdit ? "dashboard.review" : "dashboard.see")}</ButtonLink></div> : null}
                </section>
                {automatic ? (
                  <p className={styles.automaticLine} data-testid="automatic">
                    <span>{automatic}</span> <Link className={styles.inlineLink} href={to("/activity")}>{t(locale, "auto.see")}</Link>
                  </p>
                ) : null}
              </div>
            ) : null}
            {steps.length > 0 ? (
              <section className={`lh-card ${attention ? styles.compactCard : `${styles.hero} ${styles.single}`}`} aria-labelledby="start-title" data-testid="first-steps">
                <h2 className={attention ? styles.cardTitle : styles.heroTitle} id="start-title">{t(locale, steps.length === 2 ? "dashboard.start" : "dashboard.startLeft")}</h2>
                <Rows labelledBy="start-title">
                  {steps.map(({ key, href }) => (
                    <Row key={key} title={t(locale, key === "paper" ? "dashboard.startPaper" : "dashboard.startAccount")} detail={t(locale, key === "paper" ? "dashboard.startPaperWhy" : "dashboard.startAccountWhy")} href={to(href)} />
                  ))}
                </Rows>
              </section>
            ) : null}
          </div>
        ) : null}

        <aside className={`lh-card ${styles.compactCard}`} aria-labelledby="next-title" data-testid="next-obligations">
          <div className={styles.cardHead}>
            <h2 className={styles.cardTitle} id="next-title">{t(locale, "dashboard.next")}</h2>
            <Link className={styles.inlineLink} href={to("/calendar")}>{t(locale, "dashboard.seeCalendar")}</Link>
          </div>
          {!setUp ? <p className={styles.text}>{noDates}</p> : dates === null ? <DatesError locale={locale} /> : (
            <>
              {dates.next.length === 0 ? <p className={styles.text}>{noDates}</p> : null}
              {dates.next.length > 0 || (dates.before.length > 0 && now !== "before") ? (
                <Rows labelledBy="next-title">
                  {dates.next.slice(0, NEXT_SHOWN).map((row) => <TaxDateRow key={row.id} row={row} dates={dates} businessId={businessId} />)}
                  {now === "before" ? null : <BeforeLine dates={dates} businessId={businessId} />}
                </Rows>
              ) : null}
            </>
          )}
        </aside>

        {noFigures ? null : (
          <section className={styles.tight} aria-label={t(locale, "dashboard.figuresTitle")}>
            <Rows label={t(locale, "dashboard.figuresTitle")}>
              {dashboard.hasBank
                ? <Row testId="bank-balance" title={t(locale, "dashboard.bank")} amount={<strong className={styles.figure}>{formatMoney(dashboard.bankBalancePence)}</strong>} href={to("/bank")} />
                : <Row testId="bank-balance" title={t(locale, "dashboard.bank")} detail={t(locale, "dashboard.noBank")} href={to(canEdit ? "/movements/import" : "/bank")} />}
              {/* What to set aside depends on the kind of business: no figure before the owner has said it. */}
              {setUp ? (
                <Row testId="set-aside" title={t(locale, "dashboard.setAside")} badge={<Badge tone="warning">{t(locale, "common.estimate")}</Badge>} detail={noIncomeTax ? t(locale, "dashboard.noIncomeTax") : undefined}
                  amount={<strong className={styles.figure} data-testid="set-aside-total">{formatMoney(setAside.totalPence)}</strong>} href={to("/calendar")} />
              ) : null}
              {incomplete ? (
                <Row testId="profit" title={profitName} badge={<Badge tone="warning">{t(locale, "dashboard.incomplete")}</Badge>}
                  amount={<strong className={`${styles.figure} ${styles.figureShort}`}>{profit.pence === 0 ? t(locale, "dashboard.notKnown") : formatMoney(profit.pence)}</strong>} href={to("/reports")}
                  below={<IncompleteRow gap={incomplete} businessId={businessId} locale={locale} />} />
              ) : (
                <Row testId="profit" title={profitName} amount={<strong className={styles.figure}>{formatMoney(Math.abs(profit.pence))}</strong>} href={to("/reports")}
                  detail={profit.monthPence === null ? undefined : <span data-testid="profit-month">{t(locale, profit.monthPence < 0 ? "dashboard.thisMonthLoss" : "dashboard.thisMonthProfit", { amount: formatMoney(Math.abs(profit.monthPence)) })}</span>} />
              )}
            </Rows>
            <details className={styles.explain} data-testid="figures-explained">
              <summary>{t(locale, "dashboard.figuresHow")}</summary>
              <div className={`lh-card ${styles.stack}`}>
                <p className={styles.text}><strong>{t(locale, "dashboard.bank")}.</strong> {t(locale, "dashboard.bankHint")}</p>
                <p className={styles.text}><strong>{profitName}.</strong> {t(locale, "dashboard.profitRange", { from: longDate(profit.from, locale), to: longDate(profit.to, locale) })}.</p>
                {setUp ? (
                  <>
                    <h3 className={styles.stepTitle}>{t(locale, "dashboard.setAside")}</h3>
                    {amounts.length === 0 ? <p className={styles.text}>{t(locale, "dashboard.nothingToSet")}</p> : (
                      <ul className={styles.rows}>
                        {amounts.map((part) => (
                          <li className={styles.amountRow} key={part.key}>
                            <span>{labelFrom(copy.parts as Record<string, string>, part.key, copy.partUnknown)}</span>
                            <span className={styles.amount}>{formatMoney(part.pence)}</span>
                          </li>
                        ))}
                      </ul>
                    )}
                    <h4 className={styles.smallTitle}>{t(locale, "dashboard.assumptionsTitle")}</h4>
                    <ul className={styles.notes} data-testid="assumptions">
                      {setAside.assumptions.flatMap((assumption) => {
                        const text = (copy.assumptions as Record<string, string>)[assumption.key];
                        return text === undefined ? [] : [(
                          <li key={assumption.key}>
                            {fill(text, assumption.params)}
                            {assumption.sourceUrl ? <>{" "}<a className={styles.inlineLink} href={assumption.sourceUrl} target="_blank" rel="noopener noreferrer">{t(locale, "common.source")}<span className="sr-only"> {messages[locale].ui.common.newTab}</span></a></> : null}
                          </li>
                        )];
                      })}
                    </ul>
                  </>
                ) : null}
              </div>
            </details>
          </section>
        )}
      </div>
    </>
  );
}
