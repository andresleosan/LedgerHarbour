"use client";

import { messages } from "@/i18n/config";
import { PageHeader } from "@/ui/primitives";
import { SETTINGS_PAGES } from "@/ui/shell/nav-model";
import { useUrlLocale } from "@/ui/useUrlLocale";

import { PageRows } from "./_lib/PageRows";
import s from "./_lib/settings.module.css";

/** What Settings opens on the phone: the same pages the computer shows as tabs, one row each. */
export default function SettingsList({ businessId }: { businessId: string }) {
  const { locale, hrefFor } = useUrlLocale();
  const copy = messages[locale].ui.shell;
  return (
    <div className={s.page}>
      <PageHeader title={copy.sections.settings} />
      <PageRows rows={SETTINGS_PAGES.map(({ key, href }) => ({ key, href: hrefFor(`/business/${businessId}${href}`), title: key === "profile" ? copy.tabs.profile : copy.nav[key], hint: copy.settingsHints[key] }))} />
    </div>
  );
}
