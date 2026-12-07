import type { SupportedLocale } from "../../../i18n/config";
import { ButtonLink } from "../../../ui/primitives/Button";
import { Notice } from "../../../ui/primitives/Notice";
import { PageHeader } from "../../../ui/primitives/PageHeader";
import { t } from "../text";
import styles from "./home.module.css";

export type NotOpenReason = "pending" | "rejected" | "paused";

/** A business the user belongs to but cannot open yet: say why, instead of sending them away without a word. */
export function BusinessNotOpen({ name, reason, locale }: { name: string; reason: NotOpenReason; locale: SupportedLocale }) {
  return (
    <div className={styles.page}>
      <PageHeader title={t(locale, `dashboard.notOpen.${reason}Title`, { name })} />
      <Notice tone={reason === "rejected" ? "warning" : "info"}>{t(locale, `dashboard.notOpen.${reason}Body`)}</Notice>
      <div><ButtonLink variant="primary" href={`/portfolio?locale=${locale}`}>{t(locale, "dashboard.notOpen.toPortfolio")}</ButtonLink></div>
    </div>
  );
}
