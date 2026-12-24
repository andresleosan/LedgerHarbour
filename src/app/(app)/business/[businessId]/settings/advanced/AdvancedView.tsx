"use client";

import { messages } from "@/i18n/config";
import { AppStops } from "@/modules/experience/ui/AppStops";
import { PageHeader } from "@/ui/primitives";
import { useUrlLocale } from "@/ui/useUrlLocale";

import { PageRows } from "../_lib/PageRows";
import s from "../_lib/settings.module.css";

const PAGES = [
  { key: "workbook", href: "/settings/workbook" },
  { key: "chart", href: "/settings/chart" },
  { key: "currencies", href: "/settings/currencies" },
  { key: "projects", href: "/projects" },
  { key: "dangerZone", href: "/settings/danger-zone" },
] as const;

/** The settings hardly anyone needs, one row each. */
export default function AdvancedView({ businessId }: { businessId: string }) {
  const { locale, hrefFor } = useUrlLocale();
  const copy = messages[locale].ui.shell.advanced;
  return (
    <div className={s.page}>
      <PageHeader title={copy.title} description={copy.description} />
      <PageRows rows={PAGES.map(({ key, href }) => ({ key, href: hrefFor(`/business/${businessId}${href}`), title: copy[key], hint: copy[`${key}Hint`] }))} />
      <AppStops businessId={businessId} locale={locale} />
    </div>
  );
}
