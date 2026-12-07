import type { SupportedLocale } from "../../../i18n/config";
import { messages } from "../../../i18n/config";
import { labelFrom } from "../../../ui/labels/human-label";
import { Badge } from "../../../ui/primitives/Badge";
import { ButtonLink } from "../../../ui/primitives/Button";
import type { InboxItem } from "../../registry/contract";
import { MOST_URGENT } from "../inbox";
import { t } from "../text";
import { localeHref, longDate } from "./format";
import styles from "./home.module.css";
import { humanizeServerText } from "./server-text";

/** EXP-1: what is asked, why, and what happens if it is skipped. */
export function InboxItemCard({ item, locale }: { item: InboxItem; locale: SupportedLocale }) {
  const top = item.urgency === MOST_URGENT;
  const urgency = messages[locale].experience.inbox.urgency as Record<string, string>;
  const title = humanizeServerText(item.title, locale);
  const tone = top ? "negative" : item.urgency === 2 ? "warning" : "neutral";
  return (
    <li className={`lh-card ${top ? styles.urgentCard : ""}`} data-testid="inbox-item" data-item={item.id}>
      <div className={styles.stack}>
        <div className={styles.itemHead}>
          <h3 className={styles.itemTitle}>{title}</h3>
          <Badge tone={tone}>{labelFrom(urgency, String(item.urgency), urgency["1"])}{item.dueDate ? ` · ${t(locale, "inbox.due", { date: longDate(item.dueDate, locale) })}` : ""}</Badge>
        </div>
        <p className={styles.text}><span className={styles.strong}>{t(locale, "inbox.why")}</span> {humanizeServerText(item.why, locale)}</p>
        <p className={styles.text}><span className={styles.strong}>{t(locale, "inbox.ifSkipped")}</span> {humanizeServerText(item.ifSkipped, locale)}</p>
        <div className="lh-row-actions"><ButtonLink href={localeHref(item.href, locale)}>{t(locale, "inbox.open")}<span className="sr-only">: {title}</span></ButtonLink></div>
      </div>
    </li>
  );
}
