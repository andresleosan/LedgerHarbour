import Link from "next/link";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";

import { messages } from "@/i18n/config";
import { getCurrentIdentity } from "@/modules/auth/session";
import { getBusinessDashboard, listUserBusinesses } from "@/modules/tenancy/portfolio-service";
import type { BusinessId } from "@/modules/tenancy/types";
import { BusinessLifecycleError, LIFECYCLE_ERROR_CODES } from "@/modules/tenancy/business-lifecycle-service";
import { AUTHORIZATION_ERROR_CODES, AuthorizationError } from "@/modules/permissions/authorize";
import { getPersistenceContext } from "@/modules/persistence/repository-factory";
import { BUSINESS_ACCESS_DENIAL_REASONS } from "@/modules/tenancy/tenant-context";
import { loadDashboard, type Dashboard } from "@/modules/experience/dashboard";
import { runtimeExperienceDependencies } from "@/modules/experience/runtime";
import { t } from "@/modules/experience/text";
import { BusinessNotOpen, type NotOpenReason } from "@/modules/experience/ui/BusinessNotOpen";
import { DashboardSections } from "@/modules/experience/ui/DashboardSections";
import { localeHref, dateTime } from "@/modules/experience/ui/format";
import styles from "@/modules/experience/ui/home.module.css";
import { OverviewError } from "@/modules/experience/ui/OverviewError";
import { resolveOnboardingActor } from "@/modules/tenancy/business-service";
import { humanLabel } from "@/ui/labels/human-label";
import { Badge, ButtonLink, DataTable, EmptyState, PageHeader } from "@/ui/primitives";

import { viewerCanEdit } from "./_money/viewer-access";
import { SETUP_LATER_COOKIE } from "./setup/setup-cookie";

const NOT_OPEN: Record<string, NotOpenReason> = {
  [BUSINESS_ACCESS_DENIAL_REASONS.BUSINESS_PENDING]: "pending",
  [BUSINESS_ACCESS_DENIAL_REASONS.BUSINESS_REJECTED]: "rejected",
  [BUSINESS_ACCESS_DENIAL_REASONS.BUSINESS_SUSPENDED]: "paused",
};

export default async function BusinessDashboardPage({ params, searchParams }: { params: Promise<{ businessId: string }>; searchParams?: Promise<{ locale?: string }> }) {
  const identity = await getCurrentIdentity();
  if (!identity) redirect("/login");
  const { businessId } = await params;
  const locale = (await searchParams)?.locale === "es" ? "es" : "en";
  const persistence = getPersistenceContext();
  let dashboard;
  try {
    dashboard = await getBusinessDashboard(businessId as BusinessId, identity, {
      tenancyRepository: persistence.tenancyRepository,
      documentRepository: persistence.documentRepository,
      invoiceRepository: persistence.invoiceRepository,
    });
  } catch (error) {
    if (!((error instanceof AuthorizationError && error.code === AUTHORIZATION_ERROR_CODES.BUSINESS_ACCESS_DENIED) || (error instanceof BusinessLifecycleError && (error.code === LIFECYCLE_ERROR_CODES.BUSINESS_NOT_FOUND || error.code === LIFECYCLE_ERROR_CODES.INACTIVE_BUSINESS)))) throw error;
    // The reason alone does not prove the user belongs to this business: it is shown only when their own list holds it.
    const reason = error instanceof AuthorizationError && error.reason ? NOT_OPEN[error.reason] : undefined;
    if (reason) {
      const mine = (await listUserBusinesses(identity, { tenancyRepository: persistence.tenancyRepository }, true)).find((summary) => summary.id === businessId);
      if (mine) return <BusinessNotOpen name={mine.name} reason={reason} locale={locale} />;
    }
    redirect(`/portfolio?locale=${locale}`);
  }

  // The overview is added above the old counters. If it cannot be worked out, the page still shows the rest.
  let overview: Dashboard | null = null;
  let overviewFailed = false;
  try {
    overview = await loadDashboard(businessId as BusinessId, await resolveOnboardingActor(persistence.tenancyRepository, identity), await runtimeExperienceDependencies());
  } catch {
    overview = null;
    overviewFailed = true;
  }

  const base = `/business/${businessId}`;
  // The first visit starts with the setup: until then nobody knows which deadlines this business has.
  const canSetUp = overview !== null && !overview.setup.done && await viewerCanEdit(businessId);
  if (canSetUp && !(await cookies()).has(SETUP_LATER_COOKIE)) redirect(localeHref(`${base}/setup`, locale));
  const copy = messages[locale].experience.dashboard;
  const documentsHref = localeHref(`${base}/documents`, locale);
  const uploads = [...dashboard.recentUploads];

  return (
    <div className={styles.page}>
      <PageHeader title={dashboard.business.name} actions={<ButtonLink variant={canSetUp ? "secondary" : "primary"} href={localeHref(`${base}/upload`, locale)}>{copy.add}</ButtonLink>} />
      <p className={styles.roleLine}>
        <span>{humanLabel("role", dashboard.business.role, locale)}</span>
        <Badge tone={dashboard.business.isActive ? "positive" : "negative"}>{dashboard.business.isActive ? copy.active : copy.inactive}</Badge>
      </p>
      {overviewFailed && <OverviewError locale={locale} />}
      {overview && <DashboardSections dashboard={overview} businessId={businessId} locale={locale} canSetUp={canSetUp} />}
      <div className={styles.figures}>
        <Link className={`lh-card ${styles.counter}`} href={documentsHref}><strong className={styles.figure}>{dashboard.documentCount}</strong><span className={styles.figureLabel}>{copy.documents}</span></Link>
        <Link className={`lh-card ${styles.counter}`} href={localeHref(`${base}/invoices`, locale)}><strong className={styles.figure}>{dashboard.invoicesNeedingReview}</strong><span className={styles.figureLabel}>{copy.review}</span></Link>
      </div>
      <DataTable
        caption={copy.recent}
        rows={uploads}
        rowKey={(upload) => upload.id}
        columns={[
          { key: "file", header: copy.colFile, primary: true, cell: (upload) => <Link className={styles.fileLink} href={documentsHref}>{upload.originalFileName}</Link> },
          { key: "uploaded", header: copy.colUploaded, cell: (upload) => <time dateTime={upload.createdAt}>{dateTime(upload.createdAt, locale)}</time> },
          { key: "status", header: copy.colStatus, cell: (upload) => <Badge tone={upload.status === "needs_review" || upload.status === "failed" ? "warning" : "neutral"}>{humanLabel("documentStatus", upload.status, locale)}</Badge> },
        ]}
        empty={<section className="lh-card"><h2 className={styles.sectionTitle}>{copy.recent}</h2><EmptyState title={copy.noRecent} body={copy.noRecentHint} /></section>}
      />
      <div><ButtonLink variant="quiet" href={localeHref(`${base}/activity`, locale)}>{t(locale, "dashboard.seeActivity")}</ButtonLink></div>
    </div>
  );
}
