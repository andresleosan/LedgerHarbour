"use client";

import { messages } from "@/i18n/config";
import { PageHeader } from "@/ui/primitives";
import { pendingChanged } from "@/ui/shell/pending-count";
import { useUrlLocale } from "@/ui/useUrlLocale";

import styles from "../../_money/money.module.css";
import { PendingLines } from "./PendingLines";

/** The bank lines waiting for the owner, all of them, and what was placed by itself. */
export function ReviewClient({ businessId }: { businessId: string }) {
  const { locale } = useUrlLocale();
  return (
    <div className={styles.page}>
      <PageHeader title={messages[locale].review.title} />
      <PendingLines businessId={businessId} locale={locale} onChanged={pendingChanged} />
    </div>
  );
}
