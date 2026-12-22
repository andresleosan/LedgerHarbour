import Link from "next/link";

import type { SupportedLocale } from "../../../i18n/config";
import { messages } from "../../../i18n/config";
import { formatMoney } from "../../../ui/format";
import { labelFrom } from "../../../ui/labels/human-label";
import { Badge } from "../../../ui/primitives/Badge";
import { ButtonLink } from "../../../ui/primitives/Button";
import { Notice } from "../../../ui/primitives/Notice";
import type { Dashboard } from "../dashboard";
import { t } from "../text";
import { localeHref, longDate } from "./format";
import styles from "./home.module.css";
import { obligationTitle } from "./period-label";
import { inboxItemText } from "./server-text";

const fill = (text: string, values: Record<string, string | number>) => text.replace(/\{(\w+)\}/g, (whole, key: string) => (key in values ? String(values[key]) : whole));

/**
 * REP-7: the cards of the overview, as the children of the page grid: what needs you, the next deadlines,
 * the bank and the profit, and the estimate to set aside. No hooks, so it renders on the server and in unit tests.
 */
export function DashboardSections({ dashboard, businessId, locale, canSetUp = false }: { dashboard: Dashboard; businessId: string; locale: SupportedLocale; /** The viewer can answer the setup questions. */ canSetUp?: boolean }) {
  const { setAside, attention } = dashboard;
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
  const loss = dashboard.profit.pence < 0;
  const setup = messages[locale].setup.home;
  const noDates = !dashboard.setup.done ? (canSetUp ? setup.first : setup.waiting) : dashboard.setup.dates === "known" ? t(locale, "dashboard.noDeadlines") : messages[locale].setup.unknownDates[dashboard.setup.dates].body;

  return (
    <>
      {!dashboard.setup.done && canSetUp ? (
        <section className="lh-card" aria-labelledby="setup-title" data-testid="setup-card">
          <div className={styles.stack}>
            <h2 className={styles.cardTitle} id="setup-title">{setup.title}</h2>
            <p className={styles.text}>{setup.body}</p>
            <div><ButtonLink variant="primary" href={localeHref(`${base}/setup`, locale)}>{setup.start}</ButtonLink></div>
          </div>
        </section>
      ) : null}
      <div className={styles.pair}>
        <section className="lh-card" aria-labelledby="attention-title" data-testid="attention">
          <div className={styles.stack}>
            <h2 className={styles.cardTitle} id="attention-title">{t(locale, "dashboard.attention")}</h2>
            {attention.unavailableSources > 0 && (
              <Notice tone="warning">{t(locale, attention.total === 0 ? "dashboard.attentionUnknown" : "dashboard.attentionPartial")}</Notice>
            )}
            {attention.total === 0 && attention.unavailableSources === 0 && <p className={styles.text}>{t(locale, "dashboard.attentionNone")}</p>}
            {attention.total > 0 && (
              <>
                <p className={styles.muted}>{t(locale, "dashboard.attentionCount", { count: attention.total })}</p>
                <ul className={styles.rows}>
                  {attention.top.map((item) => (
                    <li className={styles.row} key={item.id}>
                      <Link className={styles.rowLink} href={localeHref(item.href, locale)}>
                        <span>{inboxItemText(item, locale).title}</span>
                        <span className={styles.chevron} aria-hidden="true" />
                      </Link>
                    </li>
                  ))}
                </ul>
              </>
            )}
            <div className="lh-actions">
              <ButtonLink variant={dashboard.setup.done ? "primary" : "secondary"} href={localeHref(`${base}/inbox`, locale)}>{t(locale, "dashboard.seeInbox")}</ButtonLink>
              <ButtonLink href={localeHref(`${base}/monthly`, locale)}>{t(locale, "dashboard.monthly")}</ButtonLink>
            </div>
          </div>
        </section>

        <section className="lh-card" aria-labelledby="next-title" data-testid="next-obligations">
          <div className={styles.stack}>
            <h2 className={styles.cardTitle} id="next-title">{t(locale, "dashboard.next")}</h2>
            {dashboard.nextObligations.length === 0 ? <p className={styles.text}>{noDates}</p> : (
              <ul className={styles.rows}>
                {dashboard.nextObligations.map((obligation) => (
                  <li className={styles.rowStack} key={`${obligation.kind}:${obligation.periodKey}`}>
                    <span className={styles.strong}>{obligationTitle(obligation.kind, obligation.periodKey, locale)}</span>
                    <span className={styles.muted}>{t(locale, "dashboard.due", { date: longDate(obligation.dueDate, locale) })}</span>
                  </li>
                ))}
              </ul>
            )}
            <div><ButtonLink variant="quiet" href={localeHref(`${base}/calendar`, locale)}>{t(locale, "dashboard.seeCalendar")}</ButtonLink></div>
          </div>
        </section>
      </div>

      <div className={styles.figures}>
        <div className={`lh-card ${styles.figureCard}`} data-testid="bank-balance">
          <p className={`${styles.figure} ${styles.money}`}>{formatMoney(dashboard.bankBalancePence)}</p>
          <p className={styles.figureLabel}>{t(locale, "dashboard.bank")}</p>
          <p className={styles.muted}>{t(locale, "dashboard.bankHint")}</p>
          <div><ButtonLink variant="quiet" href={localeHref(`${base}/bank`, locale)}>{t(locale, "dashboard.openBank")}</ButtonLink></div>
        </div>
        <div className={`lh-card ${styles.figureCard}`} data-testid="profit">
          <p className={`${styles.figure} ${styles.money}`}>{formatMoney(Math.abs(dashboard.profit.pence))}</p>
          <p className={styles.figureLabel}>{t(locale, loss ? "dashboard.loss" : "dashboard.profit")}</p>
          <p className={styles.muted}>{t(locale, "dashboard.profitRange", { from: longDate(dashboard.profit.from, locale), to: longDate(dashboard.profit.to, locale) })}</p>
          <div><ButtonLink variant="quiet" href={localeHref(`${base}/reports`, locale)}>{t(locale, "dashboard.openReports")}</ButtonLink></div>
        </div>
      </div>

      {/* What to set aside depends on the kind of business: no figure before the owner has said it. */}
      {dashboard.setup.done ? <section className="lh-card" aria-labelledby="set-aside-title" data-testid="set-aside">
        <div className={styles.stack}>
          <div className={styles.cardTitleRow}>
            <h2 className={styles.cardTitle} id="set-aside-title">{t(locale, "dashboard.setAside")}</h2>
            <Badge tone="warning">{t(locale, "common.estimate")}</Badge>
          </div>
          <p className={styles.muted}>{t(locale, "dashboard.setAsideIntro")}</p>
          <p className={styles.total}><span data-testid="set-aside-total">{formatMoney(setAside.totalPence)}</span></p>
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
          <div>
            <details className="lh-disclosure">
              <summary>{t(locale, "dashboard.assumptionsTitle")}</summary>
              <div className={styles.disclosureBody}><ul data-testid="assumptions">{assumptionList(included)}</ul></div>
            </details>
            <details className="lh-disclosure">
              <summary>{t(locale, "dashboard.excludedTitle")}</summary>
              <div className={styles.disclosureBody}><ul>{assumptionList(excluded)}</ul></div>
            </details>
          </div>
        </div>
      </section> : null}
    </>
  );
}
