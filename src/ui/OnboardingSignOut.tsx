"use client";

import { signOutAction } from "@/app/onboarding/actions";
import { signOutFirebaseUser } from "@/modules/auth/firebase-client";
import { useOnboardingFirebaseConfig } from "@/ui/OnboardingFirebaseConfigProvider";
import { Button } from "@/ui/primitives/Button";
import { forgetTab } from "@/ui/shell/tab-memory";

export default function OnboardingSignOut({ label }: { label: string }) {
  const firebaseConfig = useOnboardingFirebaseConfig();

  return (
    <form
      action={signOutAction}
      onSubmit={async (event) => {
        event.preventDefault();
        forgetTab();
        try {
          await signOutFirebaseUser(firebaseConfig);
        } finally {
          await signOutAction();
        }
      }}
    >
      <Button type="submit" variant="secondary">{label}</Button>
    </form>
  );
}
