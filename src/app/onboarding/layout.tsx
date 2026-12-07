import type { ReactNode } from "react";

import { getFirebaseClientConfig } from "@/modules/auth/firebase-config";
import { getCurrentIdentity } from "@/modules/auth/session";
import EntryShell from "@/ui/entry/EntryShell";
import OnboardingFirebaseConfigProvider from "@/ui/OnboardingFirebaseConfigProvider";

export const dynamic = "force-dynamic";

export default async function OnboardingLayout({ children }: { children: ReactNode }) {
  // A signed-out visitor is not redirected here (it never was): the API calls on the pages answer 401.
  const identity = await getCurrentIdentity();
  return (
    <OnboardingFirebaseConfigProvider config={getFirebaseClientConfig()}>
      <EntryShell layout="flow" accountEmail={identity?.email} showSignOut>
        {children}
      </EntryShell>
    </OnboardingFirebaseConfigProvider>
  );
}
