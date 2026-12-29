import { Suspense } from "react";

import { getFirebaseClientConfig } from "@/modules/auth/firebase-config";
import OnboardingFirebaseConfigProvider from "@/ui/OnboardingFirebaseConfigProvider";
import AcceptInvitation from "./AcceptInvitation";

export default function AcceptInvitationPage() {
  return (
    <OnboardingFirebaseConfigProvider config={process.env.AUTH_MODE === "firebase" ? getFirebaseClientConfig() : undefined}>
      <Suspense><AcceptInvitation /></Suspense>
    </OnboardingFirebaseConfigProvider>
  );
}
