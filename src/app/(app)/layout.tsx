import { headers } from "next/headers";
import { redirect } from "next/navigation";
import type { ReactNode } from "react";

import { readOnce } from "@/db/read-once";
import { getCurrentIdentity } from "@/modules/auth/session";
import { getFirebaseClientConfig } from "@/modules/auth/firebase-config";
import { listUserBusinesses } from "@/modules/tenancy/portfolio-service";
import { resolveOnboardingActor } from "@/modules/tenancy/business-service";
import { getPersistenceContext } from "@/modules/persistence/repository-factory";
import { signOutAction } from "@/app/onboarding/actions";
import { shellNavForBusinesses } from "@/modules/registry/shell-nav";
import AppShell from "@/ui/AppShell";
import { loginRedirectTarget } from "@/ui/shell/safe-next";

export const dynamic = "force-dynamic";

async function drawAppLayout({ children }: { children: ReactNode }) {
  const identity = await getCurrentIdentity();
  if (!identity) {
    console.info("app layout", "no session");
    redirect(loginRedirectTarget((await headers()).get("x-lh-path")));
  }

  const persistence = getPersistenceContext();
  const userId = await resolveOnboardingActor(persistence.tenancyRepository, identity);
  const [businesses, member] = await Promise.all([
    listUserBusinesses(identity, {
      tenancyRepository: persistence.tenancyRepository,
      documentRepository: persistence.documentRepository,
      invoiceRepository: persistence.invoiceRepository,
    }, true),
    persistence.platformRepository.findActiveMemberByUserId(userId),
  ]);
  const platformAdmin = Boolean(member);
  const locale = "en" as const;
  const extraNav = await shellNavForBusinesses(businesses.filter((business) => business.isActive).map((business) => business.id), persistence.profileReader, new Date().toISOString().slice(0, 10));
  const firebaseConfig = process.env.AUTH_MODE === "firebase"
    ? getFirebaseClientConfig()
    : undefined;

  return <AppShell identity={identity} businesses={businesses} locale={locale} platformAdmin={platformAdmin} firebaseConfig={firebaseConfig} signOutAction={signOutAction} extraNav={extraNav}>{children}</AppShell>;
}

/** Everything it shows is read asking the database each question once. */
export default function AppLayout(props: { children: ReactNode }) {
  return readOnce(() => drawAppLayout(props));
}
