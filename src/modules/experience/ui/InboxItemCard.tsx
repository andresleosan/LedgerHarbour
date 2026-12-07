import type { SupportedLocale } from "../../../i18n/config";
import type { InboxItem } from "../../registry/contract";
import { MOST_URGENT } from "../inbox";
import { longDate, localeHref } from "./format";
import { t } from "../text";
import styles from "./experience.module.css";

/** EXP-1: what is asked, why, and what happens if it is skipped. */
export function InboxItemCard({ item, locale }: { item: InboxItem; locale: SupportedLocale }) {
  const top = item.urgency === MOST_URGENT;
  return (
    <li className={`${styles.item} ${top ? styles.itemTop : ""}`} data-testid="inbox-item" data-item={item.id}>
      <div className={styles.itemHead}>
        <p className={styles.title}>{item.title}</p>
        <span className={`${styles.badge} ${top ? styles.badgeTop : ""}`}>{t(locale, `inbox.urgency.${item.urgency}`)}{item.dueDate ? ` · ${t(locale, "inbox.due", { date: longDate(item.dueDate, locale) })}` : ""}</span>
      </div>
      <dl className={styles.facts}>
        <div><dt>{t(locale, "inbox.why")}</dt><dd>{item.why}</dd></div>
        <div><dt>{t(locale, "inbox.ifSkipped")}</dt><dd>{item.ifSkipped}</dd></div>
      </dl>
      <div><a className={styles.button} href={localeHref(item.href, locale)}>{t(locale, "inbox.open")}</a></div>
    </li>
  );
}
