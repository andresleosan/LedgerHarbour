import { redirect } from "next/navigation";

import { messages } from "@/i18n/config";
import { resolveLocale, withLocale } from "@/i18n/locale";
import { getCurrentIdentity } from "@/modules/auth/session";
import { listUserBusinesses } from "@/modules/tenancy/portfolio-service";
import { listOwnBusinessRequests } from "@/modules/tenancy/own-business-requests";
import { getPersistenceContext } from "@/modules/persistence/repository-factory";
import OwnRequestList from "@/ui/entry/OwnRequestList";
import WaitingRefresh from "@/ui/entry/WaitingRefresh";
import entry from "@/ui/entry/entry.module.css";
import { humanLabel } from "@/ui/labels/human-label";
import { Badge, ButtonLink, EmptyState, PageHeader, Row, Rows } from "@/ui/primitives";

export default async function PortfolioPage({ searchParams }: { searchParams?: Promise<{ locale?: string }> }) {
  const identity = await getCurrentIdentity();
  if (!identity) return null;
  const locale = resolveLocale((await searchParams)?.locale);
  const localeQuery = `?locale=${locale}`;
  const persistence = getPersistenceContext();
  const businesses = await listUserBusinesses(identity, {
    tenancyRepository: persistence.tenancyRepository,
    documentRepository: persistence.documentRepository,
    invoiceRepository: persistence.invoiceRepository,
  }, true);
  const requests = await listOwnBusinessRequests(identity, persistence.tenancyRepository);
  const copy = messages[locale].onboarding.portfolio;
  const onboarding = messages[locale].onboarding;
  // Nothing to choose yet: there is one page to wait on.
  if (businesses.length === 0 && requests.length > 0) redirect(withLocale("/onboarding", "", locale));
  const severalToOpen = businesses.filter((business) => business.isActive).length > 1;
  const waiting = requests.some((request) => request.status === "pending");

  return (
    <div className="lh-page">
      <PageHeader title={copy.title} description={severalToOpen ? copy.description : undefined} />
      {businesses.length === 0 ? (
        <EmptyState
          title={copy.emptyTitle}
          body={copy.emptyBody}
          action={<ButtonLink href={`/onboarding${localeQuery}`} variant="primary">{copy.emptyAction}</ButtonLink>}
        />
      ) : (
        <Rows label={copy.title}>
          {businesses.map((business) => (
            <Row
              key={business.id}
              title={business.name}
              href={business.isActive ? `/business/${business.id}${localeQuery}` : undefined}
              detail={!business.isActive ? copy.inactiveNote : business.role === "owner_admin" ? undefined : humanLabel("role", business.role, locale)}
              badge={business.isActive ? undefined : <Badge tone="neutral">{copy.inactive}</Badge>}
            />
          ))}
        </Rows>
      )}
      {requests.length > 0 ? (
        <section className={entry.requests} aria-labelledby="portfolio-requests">
          <h2 className={entry.requestsTitle} id="portfolio-requests">{onboarding.requestsTitle}</h2>
          {waiting ? <><WaitingRefresh /><p className={entry.note}>{onboarding.requestPending}</p></> : null}
          <OwnRequestList
            requests={requests}
            labelledBy="portfolio-requests"
            copy={{ waiting: onboarding.requestWaiting, notApproved: onboarding.requestNotApproved, rejectedNote: onboarding.ownRequestRejected }}
          />
        </section>
      ) : null}
      {businesses.length > 0 ? (
        // Not to /onboarding: it sends whoever has a business back here.
        <div className="lh-actions">
          <ButtonLink href={`/onboarding/create-business${localeQuery}`} variant="secondary">{copy.addAnother}</ButtonLink>
          <ButtonLink href={`/onboarding/join-business${localeQuery}`} variant="quiet">{copy.joinAnother}</ButtonLink>
        </div>
      ) : null}
    </div>
  );
}
