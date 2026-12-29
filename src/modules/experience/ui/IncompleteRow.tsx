import Link from "next/link";

import type { SupportedLocale } from "../../../i18n/config";
import { RowChevron } from "../../../ui/RowChevron";
import type { ProfitGap } from "../../ledger/profit-gap";
import { localeHref } from "./format";
import { incompleteText } from "./incomplete-text";
import styles from "./incomplete.module.css";

/** Why the figures beside it are known to be short, in one line that leads to where it is put right. */
export function IncompleteRow({ gap, businessId, locale }: { gap: ProfitGap | null; businessId: string; locale: SupportedLocale }) {
  const { text, note, path } = incompleteText(gap, locale);
  const words = <span className={styles.text}><span>{text}</span>{note ? <span className={styles.note}>{note}</span> : null}</span>;
  if (!path) return <div className={styles.row} data-testid="profit-incomplete">{words}</div>;
  return <Link className={styles.row} data-testid="profit-incomplete" href={localeHref(`/business/${businessId}${path}`, locale)}>{words}<RowChevron /></Link>;
}
