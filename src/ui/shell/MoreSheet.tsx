"use client";

import Link from "next/link";

import { messages } from "@/i18n/config";
import type { AuthIdentity } from "@/modules/auth/auth-provider";
import type { FirebaseClientConfig } from "@/modules/auth/firebase-client";
import BusinessSwitcher from "@/ui/BusinessSwitcher";
import { Sheet } from "@/ui/primitives/Sheet";
import AccountMenu from "./AccountMenu";
import NavIcon from "./NavIcon";
import { ACCOUNT_NAV_ITEMS, isCurrent } from "./nav-model";
import type { ShellState } from "./shell-context";

interface MoreSheetProps {
  state: ShellState;
  open: boolean;
  onClose(): void;
  identity: AuthIdentity;
  firebaseConfig?: FirebaseClientConfig;
  signOutAction: () => Promise<never>;
}

/** Every destination that is not a tab, the business switcher and the account controls, as a bottom sheet. */
export default function MoreSheet({ state, open, onClose, identity, firebaseConfig, signOutAction }: MoreSheetProps) {
  const copy = messages[state.locale].ui.shell;
  const { activeBusiness } = state;
  const tabKeys = new Set(state.tabs.map((item) => item.key));
  const accountItems = ACCOUNT_NAV_ITEMS.filter((item) => item.key !== "admin" || state.platformAdmin);
  return (
    <Sheet open={open} onClose={onClose} title={copy.menu}>
      <div className="shell-more" onClick={(event) => { if ((event.target as HTMLElement).closest("a")) onClose(); }}>
        <h3 className="shell-group-title">{copy.businesses}</h3>
        <BusinessSwitcher businesses={state.businesses} locale={state.locale} activeBusinessId={activeBusiness?.id} label={copy.businesses} />
        {activeBusiness ? state.groups.map((group) => {
          const items = group.items.filter((item) => !tabKeys.has(item.key));
          if (items.length === 0) return null;
          return (
            <section key={group.id}>
              <h3 className="shell-group-title">{copy.groups[group.id as keyof typeof copy.groups]}</h3>
              <ul className="shell-nav-list">
                {items.map((item) => (
                  <li key={item.key}>
                    <Link className="shell-nav-link" data-nav-key={item.key} href={state.hrefFor(`/business/${activeBusiness.id}${item.href}`)} aria-current={isCurrent(item, state.businessPath) ? "page" : undefined}>
                      <NavIcon className="shell-nav-icon" name={item.icon} />{item.label[state.locale]}
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          );
        }) : null}
        <section>
          <h3 className="shell-group-title">{copy.groups.account}</h3>
          <ul className="shell-nav-list">
            {accountItems.map((item) => (
              <li key={item.key}>
                <Link className="shell-nav-link" data-nav-key={item.key} href={state.hrefFor(item.href)} aria-current={(item.key === "portfolio" ? state.pathname === "/portfolio" : state.pathname.startsWith("/admin")) ? "page" : undefined}>
                  <NavIcon className="shell-nav-icon" name={item.icon} />{item.label[state.locale]}
                </Link>
              </li>
            ))}
          </ul>
          <AccountMenu variant="sheet" identity={identity} locale={state.locale} firebaseConfig={firebaseConfig} signOutAction={signOutAction} />
        </section>
      </div>
    </Sheet>
  );
}
