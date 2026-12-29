"use client";

import { messages } from "@/i18n/config";
import { AppStops } from "@/modules/experience/ui/AppStops";
import { PageHeader, Row, Rows } from "@/ui/primitives";
import { useUrlLocale } from "@/ui/useUrlLocale";

const PAGES = [
  { key: "dangerZone", href: "/settings/danger-zone" },
  { key: "workbook", href: "/settings/workbook" },
  { key: "chart", href: "/settings/chart" },
  { key: "currencies", href: "/settings/currencies" },
  { key: "projects", href: "/projects" },
] as const;

/** The settings hardly anyone needs, one row each. */
export default function AdvancedView({ businessId }: { businessId: string }) {
  const { locale, hrefFor } = useUrlLocale();
  const copy = messages[locale].ui.shell.advanced;
  return (
    <div className="lh-page">
      <PageHeader title={copy.title} description={copy.description} />
      <Rows label={copy.title}>
        {PAGES.map(({ key, href }) => <Row key={key} title={copy[key]} detail={copy[`${key}Hint`]} href={hrefFor(`/business/${businessId}${href}`)} />)}
      </Rows>
      <AppStops businessId={businessId} locale={locale} />
    </div>
  );
}
