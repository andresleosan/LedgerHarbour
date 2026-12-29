import { redirect } from "next/navigation";

import { messages } from "@/i18n/config";
import { resolveLocale, withLocale } from "@/i18n/locale";
import { businessDestination } from "@/modules/auth/post-login-destination";
import { getCurrentIdentity } from "@/modules/auth/session";
import { getPersistenceContext } from "@/modules/persistence/repository-factory";
import { listOwnBusinessRequests } from "@/modules/tenancy/own-business-requests";
import OwnRequestList from "@/ui/entry/OwnRequestList";
import WaitingRefresh from "@/ui/entry/WaitingRefresh";
import entry from "@/ui/entry/entry.module.css";
import { PageHeader, Row, Rows } from "@/ui/primitives";
import styles from "./onboarding.module.css";

export const dynamic = "force-dynamic";

type SearchParams = Record<string, string | string[] | undefined>;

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
  // Who already has a business does not start here: a request approved while they waited opens by itself (WaitingRefresh).
  const destination = identity ? await businessDestination(identity, tenancyRepository) : "/onboarding";
  if (destination !== "/onboarding") redirect(hrefFor(destination));
  const requests = identity ? await listOwnBusinessRequests(identity, tenancyRepository) : [];

  const pending = requests.filter((request) => request.status === "pending");
  // One request alone is the title of the page: a list would only repeat its name.
  const alone = requests.length === 1 && pending.length === 1;
  const title = pending.length === 0 ? copy.title : alone ? copy.waitingFor.replace("{name}", pending[0].name) : copy.waitingMany;
  const choices = (
    <Rows label={copy.title}>
      <Row title={copy.createAction} detail={copy.createHint} href={hrefFor("/onboarding/create-business")} />
      <Row title={copy.joinAction} detail={copy.joinHint} href={hrefFor("/onboarding/join-business")} />
    </Rows>
  );

  return (
    <div className="lh-page">
      <PageHeader title={title} description={pending.length > 0 ? copy.requestPending : undefined} />
      {pending.length > 0 ? <WaitingRefresh /> : null}
      {alone ? <p className={styles.meanwhile}>{copy.meanwhile}</p> : null}
      {requests.length > 0 && !alone ? (
        <section className={entry.requests} aria-labelledby="onboarding-requests">
          <h2 className={entry.requestsTitle} id="onboarding-requests">{copy.requestsTitle}</h2>
          <OwnRequestList
            requests={requests}
            labelledBy="onboarding-requests"
            copy={{ waiting: copy.requestWaiting, notApproved: copy.requestNotApproved, rejectedNote: copy.ownRequestRejected }}
          />
        </section>
      ) : null}
      {pending.length > 0 ? <details className="lh-disclosure"><summary>{copy.another}</summary>{choices}</details> : choices}
    </div>
  );
}
