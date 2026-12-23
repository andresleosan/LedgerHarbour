import Link from "next/link";

import type { SupportedLocale } from "@/i18n/config";
import { FIGURE_KEYS } from "@/modules/experience/explain";
import { t } from "@/modules/experience/text";
import { localeHref } from "@/modules/experience/ui/format";
import { formatMoney } from "@/ui/format";

import styles from "../calendar/compact.module.css";

/** An amount that opens how it was worked out. A screen reader hears the amount, then what the link does and for which figure. */
export function FigureLink({ businessId, figureKey, pence, locale, context }: { businessId: string; figureKey: string; pence: number; locale: SupportedLocale; context?: string }) {
  if (!FIGURE_KEYS.includes(figureKey)) return <>{formatMoney(pence)}</>;
  return (
    <Link className={styles.amountLink} href={localeHref(`/business/${businessId}/explain/${encodeURIComponent(figureKey)}`, locale)}>
      {formatMoney(pence)}<span className="sr-only">. {t(locale, "explain.link")}{context ? `: ${context}` : ""}</span>
    </Link>
  );
}
