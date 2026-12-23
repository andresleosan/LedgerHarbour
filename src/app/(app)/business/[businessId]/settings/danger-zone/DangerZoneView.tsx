"use client";

import { t } from "@/modules/experience/text";
import { Badge, ButtonLink, Notice, PageHeader } from "@/ui/primitives";
import { useUrlLocale } from "@/ui/useUrlLocale";

import type { PageAccess } from "../_lib/page-access";
import s from "../_lib/settings.module.css";

/**
 * Only the LedgerHarbour team can pause or reactivate a business, so this page states the truth and offers
 * what the owner can do alone. It makes no request.
 */
export default function DangerZoneView({ businessId, access }: { businessId: string; access: PageAccess | null }) {
  const { locale, hrefFor } = useUrlLocale();
  const description = access ? t(locale, "members.danger.description", { business: access.businessName }) : t(locale, "members.danger.descriptionNoName");
  return (
    <div className={s.page}>
      <PageHeader title={t(locale, "members.danger.title")} description={description} />
      <section className="lh-card" aria-labelledby="danger-alone">
        <div className={s.section}>
          {access ? (
            <div className={s.stack}>
              <div>
                <Badge tone={access.businessOpen ? "positive" : "warning"}>{t(locale, access.businessOpen ? "members.danger.badgeOpen" : "members.danger.badgePaused")}</Badge>
              </div>
              <p className={s.line}>{t(locale, access.businessOpen ? "members.danger.statusOpen" : "members.danger.statusPaused")}</p>
            </div>
          ) : null}
          <Notice tone="info" title={t(locale, "members.danger.whoTitle")}>{t(locale, "members.danger.whoBody")}</Notice>
          <h2 id="danger-alone">{t(locale, "members.danger.aloneTitle")}</h2>
          <ul className={s.rows}>
            <li className={s.row}>
              <p className={s.rowTitle}>{t(locale, "members.danger.alonePeople")}</p>
              <div className="lh-row-actions"><ButtonLink href={hrefFor(`/business/${businessId}/settings/members`)}>{t(locale, "members.danger.alonePeopleLink")}</ButtonLink></div>
            </li>
            {access?.isOwner ? (
              <li className={s.row}>
                <div className={s.rowMain}>
                  <p className={s.rowTitle}>{t(locale, "members.danger.aloneArchive")}</p>
                  <p className={s.rowMeta}>{t(locale, "archive.description")}</p>
                </div>
                <div className="lh-row-actions"><ButtonLink href={`/api/businesses/${businessId}/archive`} download>{t(locale, "archive.download")}</ButtonLink></div>
              </li>
            ) : null}
          </ul>
        </div>
      </section>
    </div>
  );
}
