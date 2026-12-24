import Link from "next/link";

import type { SupportedLocale } from "../../../i18n/config";
import { RowChevron } from "../../../ui/RowChevron";
import type { ProfitGap } from "../../ledger/profit-gap";
import { t } from "../text";
import { localeHref } from "./format";
import styles from "./home.module.css";

/** Why the profit is known to be short, in one line that leads to where it is put right. */
export function IncompleteRow({ gap, businessId, locale }: { gap: ProfitGap; businessId: string; locale: SupportedLocale }) {
  // Nothing on screen brings the books up to date: told, with nowhere to go.
  if (gap.fix === "books_behind") return <p className={`lh-card ${styles.gapRow}`} data-testid="profit-incomplete">{t(locale, "dashboard.gapBooks")}</p>;
  const linking = gap.fix === "link_headings";
  return (
    <Link className={`lh-card ${styles.gapRow}`} data-testid="profit-incomplete" href={localeHref(`/business/${businessId}${linking ? "/settings/chart" : "/movements/review"}`, locale)}>
      <span>{linking ? t(locale, gap.count === 1 ? "dashboard.gapLinkOne" : "dashboard.gapLink", { count: gap.count ?? 0 }) : t(locale, "dashboard.gapSort")}</span>
      <RowChevron />
    </Link>
  );
}
