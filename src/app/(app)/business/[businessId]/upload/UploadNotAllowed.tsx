"use client";

import { messages } from "@/i18n/config";
import { Notice, PageHeader } from "@/ui/primitives";
import { useUrlLocale } from "@/ui/useUrlLocale";

import styles from "../_money/money.module.css";

/** The upload page of someone who may only look at the business. A layout is not told the language of the address, so it is read here. */
export function UploadNotAllowed() {
  const { locale } = useUrlLocale();
  return (
    <div className={`${styles.page} ${styles.narrow}`}>
      <PageHeader title={messages[locale].documents.title} />
      <Notice tone="info">{messages[locale].capture.upload.onlyLooks}</Notice>
    </div>
  );
}
