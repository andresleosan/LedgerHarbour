"use client";

import Link from "next/link";

import { t } from "@/modules/experience/text";
import { Badge, ButtonLink, Notice, PageHeader } from "@/ui/primitives";
import { useUrlLocale } from "@/ui/useUrlLocale";

import type { PageAccess } from "../_lib/page-access";
import s from "../_lib/settings.module.css";

/**
 * A copy of everything first. Only the LedgerHarbour team can pause or reactivate a business, so closing it is said in
 * words, with the one thing the owner can do alone. It makes no request.
 */
export default function DangerZoneView({ businessId, access }: { businessId: string; access: PageAccess | null }) {
  const { locale, hrefFor } = useUrlLocale();
  return (
    <div className="lh-page">
      <PageHeader title={t(locale, "members.danger.title")} />
      {access?.isOwner ? (
        <section className="lh-card" aria-labelledby="backup-title">
          <div className={s.section}>
            <h2 id="backup-title">{t(locale, "members.danger.aloneArchive")}</h2>
            <p className={s.hint}>{t(locale, "archive.description")}</p>
            <div className="lh-actions"><ButtonLink variant="primary" href={`/api/businesses/${businessId}/archive`} download>{t(locale, "archive.download")}</ButtonLink></div>
          </div>
        </section>
      ) : access ? <p className={s.hint}>{t(locale, "members.danger.ownerOnly")}</p> : null}
      <section className="lh-card" aria-labelledby="closing-title">
        <div className={s.section}>
          <div className="lh-row-actions">
            <h2 className={s.sectionTitle} id="closing-title">{t(locale, "members.danger.closingTitle")}</h2>
            {access && !access.businessOpen ? <Badge tone="warning">{t(locale, "members.danger.badgePaused")}</Badge> : null}
          </div>
          {access && !access.businessOpen ? <Notice tone="warning">{t(locale, "members.danger.statusPaused")}</Notice> : null}
          <p className={s.line}>{t(locale, "members.danger.whoBody")}</p>
          <p className={s.line}>{t(locale, "members.danger.alonePeople")} <Link className={s.textLink} href={hrefFor(`/business/${businessId}/settings/members`)}>{t(locale, "members.danger.alonePeopleLink")}</Link></p>
        </div>
      </section>
    </div>
  );
}
