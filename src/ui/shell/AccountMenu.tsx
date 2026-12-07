"use client";

import type { AuthIdentity } from "@/modules/auth/auth-provider";
import { signOutFirebaseUser, type FirebaseClientConfig } from "@/modules/auth/firebase-client";
import { messages, type SupportedLocale } from "@/i18n/config";
import LanguageSwitcher from "@/ui/LanguageSwitcher";
import { Button } from "@/ui/primitives/Button";

interface AccountMenuProps {
  identity: AuthIdentity;
  locale: SupportedLocale;
  firebaseConfig?: FirebaseClientConfig;
  signOutAction: () => Promise<never>;
  variant: "header" | "sheet";
}

/** Language, who is signed in and Sign out. One component, rendered in the desktop header and in the phone More sheet. */
export default function AccountMenu({ identity, locale, firebaseConfig, signOutAction, variant }: AccountMenuProps) {
  const copy = messages[locale].ui.shell;
  const signOut = (
    <form
      action={signOutAction}
      onSubmit={async (event) => {
        event.preventDefault();
        try { await signOutFirebaseUser(firebaseConfig); } finally { await signOutAction(); }
      }}
    >
      <Button type="submit" variant="secondary">{copy.signOut}</Button>
    </form>
  );
  const identityBlock = (
    <p className="shell-account-identity">
      <strong>{identity.displayName}</strong>
      <span>{identity.email}</span>
    </p>
  );
  if (variant === "sheet") {
    return (
      <div className="shell-account-sheet">
        {identityBlock}
        <div className="shell-account-row">
          <LanguageSwitcher locale={locale} />
          {signOut}
        </div>
      </div>
    );
  }
  return (
    <div className="shell-account">
      <LanguageSwitcher locale={locale} />
      {identityBlock}
      {signOut}
    </div>
  );
}
