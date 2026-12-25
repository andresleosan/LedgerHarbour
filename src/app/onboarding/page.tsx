import Link from "next/link";
import { redirect } from "next/navigation";

import { messages } from "@/i18n/config";
import { resolveLocale, withLocale } from "@/i18n/locale";
import { businessDestination } from "@/modules/auth/post-login-destination";
import { getCurrentIdentity } from "@/modules/auth/session";
import { getPersistenceContext } from "@/modules/persistence/repository-factory";
import { listOwnBusinessRequests } from "@/modules/tenancy/own-business-requests";
import OwnRequestList from "@/ui/entry/OwnRequestList";
import { PageHeader } from "@/ui/primitives";
import styles from "./onboarding.module.css";

export const dynamic = "force-dynamic";

type SearchParams = Record<string, string | string[] | undefined>;

function Chevron() {
  return (
    <svg className={styles.chevron} viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path d="M9 5l7 7-7 7" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export default async function OnboardingPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(await searchParams)) {
    if (Array.isArray(value)) value.forEach((item) => params.append(key, item));
    else if (value !== undefined) params.set(key, value);
  }
  const locale = resolveLocale(params.get("locale"));
  const copy = messages[locale].onboarding;
  const hrefFor = (path: string) => withLocale(path, params, locale);

  const identity = await getCurrentIdentity();
  const { tenancyRepository } = getPersistenceContext();
  // Who already has a business does not start here: a request approved while they waited opens on "Back to start" or a reload.
  const destination = identity ? await businessDestination(identity, tenancyRepository) : "/onboarding";
  if (destination !== "/onboarding") redirect(hrefFor(destination));
  const requests = identity ? await listOwnBusinessRequests(identity, tenancyRepository) : [];

  return (
    <div className={styles.stack}>
      <PageHeader title={copy.title} description={copy.description} />
      {requests.length > 0 ? (
        <section className={styles.requests} aria-labelledby="onboarding-requests">
          <h2 className={styles.sectionTitle} id="onboarding-requests">{copy.requestsTitle}</h2>
          <OwnRequestList
            requests={requests}
            copy={{ waiting: copy.requestWaiting, notApproved: copy.requestNotApproved, pendingNote: copy.requestPending, rejectedNote: copy.ownRequestRejected }}
          />
        </section>
      ) : null}
      <div className={styles.choices}>
        <Link className={`lh-card ${styles.choice}`} href={hrefFor("/onboarding/create-business")}>
          <div className={styles.choiceText}>
            <h2 className={styles.choiceTitle}>{copy.createAction}</h2>
            <p className={styles.choiceBody}>{copy.createDescription}</p>
          </div>
          <Chevron />
        </Link>
        <Link className={`lh-card ${styles.choice}`} href={hrefFor("/onboarding/join-business")}>
          <div className={styles.choiceText}>
            <h2 className={styles.choiceTitle}>{copy.joinAction}</h2>
            <p className={styles.choiceBody}>{copy.joinDescription}</p>
          </div>
          <Chevron />
        </Link>
      </div>
    </div>
  );
}
