"use client";

import { useEffect, useState } from "react";

import { messages } from "@/i18n/config";
import { t } from "@/modules/experience/text";
import { Badge, PageHeader, Row, Rows } from "@/ui/primitives";
import { SETTINGS_PAGES } from "@/ui/shell/nav-model";
import { useUrlLocale } from "@/ui/useUrlLocale";

/** What Settings opens on the phone: the same pages the computer shows as tabs, one row each. */
export default function SettingsList({ businessId, canManagePeople }: { businessId: string; canManagePeople: boolean }) {
  const { locale, hrefFor } = useUrlLocale();
  const copy = messages[locale].ui.shell;
  const [waiting, setWaiting] = useState(0);

  // People waiting to be let in. If it cannot be read, the row says nothing.
  useEffect(() => {
    if (!canManagePeople) return;
    void fetch(`/api/businesses/${businessId}/join-requests`)
      .then(async (response) => { const requests = response.ok ? await response.json() as unknown : null; if (Array.isArray(requests)) setWaiting(requests.length); })
      .catch(() => undefined);
  }, [businessId, canManagePeople]);

  return (
    <div className="lh-page">
      <PageHeader title={copy.sections.settings} />
      <Rows label={copy.sections.settings}>
        {SETTINGS_PAGES.map(({ key, href }) => (
          <Row
            key={key}
            title={key === "profile" ? copy.tabs.profile : copy.nav[key]}
            detail={copy.settingsHints[key]}
            badge={key === "members" && waiting > 0 ? <Badge tone="warning">{t(locale, "members.people.requestsWaiting", { count: waiting })}</Badge> : undefined}
            href={hrefFor(`/business/${businessId}${href}`)}
          />
        ))}
      </Rows>
    </div>
  );
}
