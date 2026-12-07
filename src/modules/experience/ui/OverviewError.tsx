"use client";

import { useRouter } from "next/navigation";

import type { SupportedLocale } from "../../../i18n/config";
import { ErrorState } from "../../../ui/primitives/States";
import { t } from "../text";

/** The overview could not be worked out: say so, and let the owner try again without leaving the page. */
export function OverviewError({ locale }: { locale: SupportedLocale }) {
  const router = useRouter();
  return <ErrorState title={t(locale, "common.loadErrorTitle")} body={t(locale, "common.loadErrorBody")} retry={{ label: t(locale, "common.retry"), onClick: () => router.refresh() }} />;
}
