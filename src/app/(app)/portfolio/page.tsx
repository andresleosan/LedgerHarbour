import { messages } from "@/i18n/config";
import { resolveLocale } from "@/i18n/locale";
import { getCurrentIdentity } from "@/modules/auth/session";
import { listUserBusinesses } from "@/modules/tenancy/portfolio-service";
import { listOwnBusinessRequests } from "@/modules/tenancy/own-business-requests";
import { getPersistenceContext } from "@/modules/persistence/repository-factory";
import OwnRequestList from "@/ui/entry/OwnRequestList";
import { humanLabel } from "@/ui/labels/human-label";
import { Badge, ButtonLink, EmptyState, PageHeader } from "@/ui/primitives";
import styles from "./portfolio.module.css";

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
  // One primary button per view: it goes to the only business when there is exactly one to open.
  const openVariant = businesses.filter((business) => business.isActive).length === 1 ? "primary" : "secondary";

  return (
    <div className={styles.page}>
      <PageHeader title={copy.title} description={copy.description} />
      {businesses.length === 0 && requests.length === 0 ? (
        <EmptyState
          title={copy.emptyTitle}
          body={copy.emptyBody}
          action={<ButtonLink href={`/onboarding${localeQuery}`} variant="primary">{copy.emptyAction}</ButtonLink>}
        />
      ) : null}
      {businesses.length > 0 ? (
        <ul className={styles.grid}>
          {businesses.map((business) => (
            <li key={business.id}><article className={`lh-card ${styles.card}`} aria-label={business.name}>
              <div className={styles.head}>
                <h2 className={styles.name}>{business.name}</h2>
                <Badge tone={business.isActive ? "positive" : "neutral"}>{business.isActive ? copy.active : copy.inactive}</Badge>
              </div>
              <p className={styles.role}>{copy.roleLine.replace("{role}", humanLabel("role", business.role, locale))}</p>
              {business.isActive ? (
                <ButtonLink href={`/business/${business.id}${localeQuery}`} variant={openVariant} fullWidth>
                  {copy.open}<span className="sr-only">: {business.name}</span>
                </ButtonLink>
              ) : (
                <p className={styles.note}>{copy.inactiveNote}</p>
              )}
            </article></li>
          ))}
        </ul>
      ) : null}
      {requests.length > 0 ? (
        <section className={styles.requests} aria-labelledby="portfolio-waiting">
          <h2 className={styles.sectionTitle} id="portfolio-waiting">{copy.waitingTitle}</h2>
          <OwnRequestList
            requests={requests}
            copy={{ waiting: onboarding.requestWaiting, notApproved: onboarding.requestNotApproved, pendingNote: onboarding.requestPending, rejectedNote: onboarding.ownRequestRejected }}
          />
        </section>
      ) : null}
    </div>
  );
}
