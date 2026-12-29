import { cookies } from "next/headers";
import { redirect } from "next/navigation";

import { readOnce } from "@/db/read-once";
import { askAhead } from "@/db/transaction-scope";
import { getCurrentIdentity } from "@/modules/auth/session";
import { getBusinessDashboard, listUserBusinesses } from "@/modules/tenancy/portfolio-service";
import type { BusinessId } from "@/modules/tenancy/types";
import { BusinessLifecycleError, LIFECYCLE_ERROR_CODES } from "@/modules/tenancy/business-lifecycle-service";
import { AUTHORIZATION_ERROR_CODES, AuthorizationError } from "@/modules/permissions/authorize";
import { getPersistenceContext } from "@/modules/persistence/repository-factory";
import { BUSINESS_ACCESS_DENIAL_REASONS } from "@/modules/tenancy/tenant-context";
import { pendingAccessRequests } from "@/modules/experience/access-requests";
import { loadDashboard, type Dashboard } from "@/modules/experience/dashboard";
import { runtimeExperienceDependencies } from "@/modules/experience/runtime";
import { BusinessNotOpen, type NotOpenReason } from "@/modules/experience/ui/BusinessNotOpen";
import { DashboardSections } from "@/modules/experience/ui/DashboardSections";
import { localeHref } from "@/modules/experience/ui/format";
import styles from "@/modules/experience/ui/home.module.css";
import { OverviewError } from "@/modules/experience/ui/OverviewError";
import { readTaxDates } from "@/modules/filings/load-tax-dates";
import { resolveOnboardingActor } from "@/modules/tenancy/business-service";
import { PageHeader } from "@/ui/primitives";

import { viewerCanEdit } from "./_money/viewer-access";
import { SETUP_LATER_COOKIE } from "./setup/setup-cookie";

const NOT_OPEN: Record<string, NotOpenReason> = {
  [BUSINESS_ACCESS_DENIAL_REASONS.BUSINESS_PENDING]: "pending",
  [BUSINESS_ACCESS_DENIAL_REASONS.BUSINESS_REJECTED]: "rejected",
  [BUSINESS_ACCESS_DENIAL_REASONS.BUSINESS_SUSPENDED]: "paused",
};

async function drawBusinessDashboardPage({ params, searchParams }: { params: Promise<{ businessId: string }>; searchParams?: Promise<{ locale?: string }> }) {
  const identity = await getCurrentIdentity();
  if (!identity) redirect("/login");
  const { businessId } = await params;
  const locale = (await searchParams)?.locale === "es" ? "es" : "en";
  const persistence = getPersistenceContext();
  // Its own check of who asks comes first, so it can leave together with the one below.
  const overviewAsked = askAhead(async () => loadDashboard(businessId as BusinessId, await resolveOnboardingActor(persistence.tenancyRepository, identity), await runtimeExperienceDependencies()));
  const datesAsked = askAhead(() => readTaxDates(businessId));
  const requestsAsked = askAhead(() => pendingAccessRequests(businessId));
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

  // If the overview cannot be worked out, the page still opens and says so.
  let overview: Dashboard | null = null;
  let overviewFailed = false;
  try {
    overview = await overviewAsked();
  } catch {
    overview = null;
    overviewFailed = true;
  }

  const base = `/business/${businessId}`;
  // The first visit starts with the setup: until then nobody knows which deadlines this business has.
  const canEdit = overview !== null && await viewerCanEdit(businessId);
  const canSetUp = overview !== null && !overview.setup.done && canEdit;
  if (canSetUp && !(await cookies()).has(SETUP_LATER_COOKIE)) redirect(localeHref(`${base}/setup`, locale));

  return (
    <div className={`lh-page ${styles.home}`}>
      <div className={styles.homeHead}>
        <PageHeader title={dashboard.business.name} />
      </div>
      {overviewFailed && <OverviewError locale={locale} />}
      {overview && (
        <DashboardSections dashboard={overview} dates={await datesAsked()} requests={await requestsAsked()} empty={dashboard.documentCount === 0 && !overview.hasAccounts} businessId={businessId} locale={locale} canSetUp={canSetUp} canEdit={canEdit}
          missing={canEdit && overview.setup.done ? { paper: dashboard.documentCount === 0, account: !overview.hasAccounts } : undefined} />
      )}
    </div>
  );
}

/** Everything it shows is read asking the database each question once. */
export default function BusinessDashboardPage(props: { params: Promise<{ businessId: string }>; searchParams?: Promise<{ locale?: string }> }) {
  return readOnce(() => drawBusinessDashboardPage(props));
}
