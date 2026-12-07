import Link from "next/link";

import type { SupportedLocale } from "../../../i18n/config";
import { FIGURE_KEYS } from "../explain";
import { localeHref } from "./format";
import styles from "./home.module.css";
import { t } from "../text";

/**
 * The "how was this worked out?" link to put beside a computed figure on the GST, year-end and payroll screens.
 * `figureKey` is one of `FIGURE_KEYS`; an unknown key renders nothing rather than a dead link. The link is a 44 px
 * target, and `context` (for example "Box 6") is read by screen readers so a column of identical links tells them apart.
 */
export function ExplainLink({ businessId, figureKey, locale, context }: { businessId: string; figureKey: string; locale: SupportedLocale; context?: string }) {
  if (!FIGURE_KEYS.includes(figureKey)) return null;
  return (
    <Link className={styles.explainLink} href={localeHref(`/business/${businessId}/explain/${encodeURIComponent(figureKey)}`, locale)}>
      {t(locale, "explain.link")}
      {context ? <span className="sr-only">: {context}</span> : null}
    </Link>
  );
}
