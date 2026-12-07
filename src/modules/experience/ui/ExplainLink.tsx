import type { SupportedLocale } from "../../../i18n/config";
import { FIGURE_KEYS } from "../explain";
import { localeHref } from "./format";
import { t } from "../text";
import styles from "./experience.module.css";

/**
 * The "how was this worked out?" link to put beside a computed figure on the GST, year-end and payroll screens.
 * `figureKey` is one of `FIGURE_KEYS`; an unknown key renders nothing rather than a dead link.
 */
export function ExplainLink({ businessId, figureKey, locale }: { businessId: string; figureKey: string; locale: SupportedLocale }) {
  if (!FIGURE_KEYS.includes(figureKey)) return null;
  return <a className={styles.explainLink} href={localeHref(`/business/${businessId}/explain/${encodeURIComponent(figureKey)}`, locale)}>{t(locale, "explain.link")}</a>;
}
