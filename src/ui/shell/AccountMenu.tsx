"use client";

import Link from "next/link";

import type { AuthIdentity } from "@/modules/auth/auth-provider";
import type { FirebaseClientConfig } from "@/modules/auth/firebase-config";
import { signOutFirebase } from "@/modules/auth/sign-out";
import { messages } from "@/i18n/config";
import LanguageSwitcher from "@/ui/LanguageSwitcher";
import { Button } from "@/ui/primitives/Button";
import NavIcon from "./NavIcon";
import { ACCOUNT_NAV_ITEMS } from "./nav-model";
import type { ShellState } from "./shell-context";
import { forgetTab } from "./tab-memory";

interface AccountMenuProps {
  state: ShellState;
  identity: AuthIdentity;
  firebaseConfig?: FirebaseClientConfig;
  signOutAction: () => Promise<never>;
}

/** Who is signed in, their businesses, the language and Sign out: the content of the desktop account menu and the end of the phone More sheet. */
export default function AccountMenu({ state, identity, firebaseConfig, signOutAction }: AccountMenuProps) {
  const { locale, pathname } = state;
  const copy = messages[locale].ui.shell;
  const items = ACCOUNT_NAV_ITEMS.filter((item) => item.key !== "admin" || state.platformAdmin);
  const name = identity.displayName?.trim();
  // A name made from the address says nothing the address does not.
  const ownName = name && name !== identity.email.split("@")[0] ? name : null;
  return (
    <div className="shell-account">
      <p className="shell-account-identity">
        {ownName ? <strong>{ownName}</strong> : null}
        <span>{identity.email}</span>
      </p>
      <ul className="shell-nav-list">
        {items.map((item) => (
          <li key={item.key}>
            <Link className="shell-nav-link" data-nav-key={item.key} href={state.hrefFor(item.href)} aria-current={(item.key === "admin" ? pathname.startsWith("/admin") : pathname === item.href) ? "page" : undefined}>
              <NavIcon className="shell-nav-icon" name={item.icon} />
              <span className="shell-nav-text">{item.label[locale]}</span>
            </Link>
          </li>
        ))}
      </ul>
      <div className="shell-account-row">
        <LanguageSwitcher locale={locale} />
        <form
          action={signOutAction}
          onSubmit={async (event) => {
            event.preventDefault();
            forgetTab();
            try { await signOutFirebase(firebaseConfig); } finally { await signOutAction(); }
          }}
        >
          <Button type="submit" variant="secondary">{copy.signOut}</Button>
        </form>
      </div>
    </div>
  );
}
