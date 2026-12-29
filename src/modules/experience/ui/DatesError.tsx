"use client";

import { useRouter } from "next/navigation";

import type { SupportedLocale } from "../../../i18n/config";
import { Button } from "../../../ui/primitives/Button";
import { Notice } from "../../../ui/primitives/Notice";
import { t } from "../text";

/** The tax dates could not be read: said, so their absence is not taken for good news. */
export function DatesError({ locale }: { locale: SupportedLocale }) {
  const router = useRouter();
  return <Notice tone="warning" action={<Button variant="quiet" onClick={() => router.refresh()}>{t(locale, "common.retry")}</Button>}>{t(locale, "dashboard.datesFailed")}</Notice>;
}
