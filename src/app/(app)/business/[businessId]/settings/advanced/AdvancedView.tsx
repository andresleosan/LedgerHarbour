"use client";

import Link from "next/link";

import { messages } from "@/i18n/config";
import { AppStops } from "@/modules/experience/ui/AppStops";
import { PageHeader } from "@/ui/primitives";
import { useUrlLocale } from "@/ui/useUrlLocale";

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
      <ul className={`lh-card ${s.pageList}`}>
        {PAGES.map(({ key, href }) => (
          <li key={key}>
            <Link className={s.pageLink} href={hrefFor(`/business/${businessId}${href}`)}>
              <span className={s.rowMain}>
                <span className={s.rowTitle}>{copy[key]}</span>
                <span className={s.rowMeta}>{copy[`${key}Hint`]}</span>
              </span>
              <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M9 6l6 6-6 6" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /></svg>
            </Link>
          </li>
        ))}
      </ul>
      <AppStops businessId={businessId} locale={locale} />
    </div>
  );
}
