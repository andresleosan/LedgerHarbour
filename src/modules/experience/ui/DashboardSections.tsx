import type { SupportedLocale } from "../../../i18n/config";
import { messages } from "../../../i18n/config";
import type { Dashboard } from "../dashboard";
import { t } from "../text";
import { localeHref, longDate, pounds } from "./format";
import styles from "./experience.module.css";

const kindName = (locale: SupportedLocale, kind: string) => (messages[locale].profile.kinds as Record<string, string>)[kind] ?? kind.replace(/_/g, " ");

/** REP-7: money in the bank, profit so far, the next three deadlines, what needs attention, and the estimate to set aside. */
export function DashboardSections({ dashboard, businessId, locale }: { dashboard: Dashboard; businessId: string; locale: SupportedLocale }) {
  const { setAside } = dashboard;
  const included = setAside.assumptions.filter((assumption) => !assumption.excluded);
  const excluded = setAside.assumptions.filter((assumption) => assumption.excluded);
  const assumptionList = (items: typeof included) => items.map((assumption) => (
    <li key={assumption.key}>{t(locale, `dashboard.assumptions.${assumption.key}`, assumption.params)}{assumption.sourceUrl && <> <a className={styles.link} href={assumption.sourceUrl} target="_blank" rel="noopener noreferrer">{t(locale, "common.source")}</a></>}</li>
  ));
  return (
    <div className={styles.page}>
      <div className={styles.metrics}>
        <div className={styles.metric} data-testid="bank-balance"><strong>{pounds(dashboard.bankBalancePence)}</strong><span>{t(locale, "dashboard.bank")}</span><small>{t(locale, "dashboard.bankHint")}</small></div>
        <div className={styles.metric} data-testid="profit"><strong>{pounds(dashboard.profit.pence)}</strong><span>{t(locale, "dashboard.profit")}</span><small>{t(locale, "dashboard.profitRange", { from: longDate(dashboard.profit.from, locale), to: longDate(dashboard.profit.to, locale) })}</small></div>
      </div>

      <section className={styles.card} aria-labelledby="attention-title" data-testid="attention">
        <h2 id="attention-title">{t(locale, "dashboard.attention")}</h2>
        {dashboard.attention.total === 0 ? <p className={styles.muted}>{t(locale, "dashboard.attentionNone")}</p> : <>
          <p className={styles.muted}>{t(locale, "dashboard.attentionCount", { count: dashboard.attention.total })}</p>
          <ul className={styles.list}>{dashboard.attention.top.map((item) => <li className={styles.item} key={item.id}><p className={styles.title}>{item.title}</p></li>)}</ul>
        </>}
        <div className={styles.answers}>
          <a className={`${styles.button} ${styles.buttonPrimary}`} href={localeHref(`/business/${businessId}/inbox`, locale)}>{t(locale, "dashboard.seeInbox")}</a>
          <a className={styles.button} href={localeHref(`/business/${businessId}/monthly`, locale)}>{t(locale, "dashboard.monthly")}</a>
        </div>
      </section>

      <section className={styles.card} aria-labelledby="next-title" data-testid="next-obligations">
        <h2 id="next-title">{t(locale, "dashboard.next")}</h2>
        {dashboard.nextObligations.length === 0 ? <p className={styles.muted}>{t(locale, "dashboard.noDeadlines")}</p> : (
          <ul className={styles.list}>{dashboard.nextObligations.map((obligation) => <li className={styles.item} key={`${obligation.kind}:${obligation.periodKey}`}><p className={styles.title}>{kindName(locale, obligation.kind)}</p><p className={styles.muted}>{t(locale, "dashboard.due", { date: longDate(obligation.dueDate, locale) })}</p></li>)}</ul>)}
      </section>

      <section className={styles.card} aria-labelledby="set-aside-title" data-testid="set-aside">
        <h2 id="set-aside-title">{t(locale, "dashboard.setAside")}<span className={styles.estimate}>{t(locale, "common.estimate")}</span></h2>
        <p className={styles.muted}>{t(locale, "dashboard.setAsideIntro")}</p>
        <p className={styles.sentence}><span data-testid="set-aside-total">{pounds(setAside.totalPence)}</span></p>
        {setAside.parts.length === 0 ? <p className={styles.muted}>{t(locale, "dashboard.nothingToSet")}</p> : (
          <ul className={styles.list}>{setAside.parts.map((part) => <li className={styles.item} key={part.key}><div className={styles.itemHead}><p className={styles.title}>{t(locale, `dashboard.parts.${part.key}`)}</p><span>{pounds(part.pence)}</span></div></li>)}</ul>)}
        <h3>{t(locale, "dashboard.assumptionsTitle")}</h3>
        <ul data-testid="assumptions">{assumptionList(included)}</ul>
        <h3>{t(locale, "dashboard.excludedTitle")}</h3>
        <ul>{assumptionList(excluded)}</ul>
      </section>
    </div>
  );
}
