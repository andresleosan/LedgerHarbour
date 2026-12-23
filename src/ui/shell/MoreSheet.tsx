"use client";

import { messages } from "@/i18n/config";
import type { AuthIdentity } from "@/modules/auth/auth-provider";
import type { FirebaseClientConfig } from "@/modules/auth/firebase-client";
import BusinessSwitcher from "@/ui/BusinessSwitcher";
import { Sheet } from "@/ui/primitives/Sheet";
import AccountMenu from "./AccountMenu";
import SectionLink from "./SectionLink";
import { TAB_SECTIONS } from "./TabBar";
import type { ShellState } from "./shell-context";

interface MoreSheetProps {
  state: ShellState;
  open: boolean;
  onClose(): void;
  identity: AuthIdentity;
  firebaseConfig?: FirebaseClientConfig;
  signOutAction: () => Promise<never>;
}

/** The sections that are not on the bar, the business switcher and the account controls, as a bottom sheet. */
export default function MoreSheet({ state, open, onClose, identity, firebaseConfig, signOutAction }: MoreSheetProps) {
  const copy = messages[state.locale].ui.shell;
  const { activeBusiness } = state;
  return (
    <Sheet open={open} onClose={onClose} title={copy.menu}>
      <div className="shell-more" onClick={(event) => { if ((event.target as HTMLElement).closest("a")) onClose(); }}>
        {activeBusiness ? (
          <ul className="shell-nav-list">
            {state.sections.filter((section) => !TAB_SECTIONS.includes(section.id)).map((section) => <li key={section.id}><SectionLink state={state} section={section} /></li>)}
          </ul>
        ) : null}
        {state.businesses.length > 1 || !activeBusiness ? (
          <section>
            <h3 className="shell-group-title">{activeBusiness ? copy.switchBusiness : copy.chooseBusiness}</h3>
            <BusinessSwitcher businesses={state.businesses} locale={state.locale} activeBusinessId={activeBusiness?.id} label={copy.businesses} />
          </section>
        ) : null}
        <section>
          <h3 className="shell-group-title">{copy.account}</h3>
          <AccountMenu state={state} identity={identity} firebaseConfig={firebaseConfig} signOutAction={signOutAction} />
        </section>
      </div>
    </Sheet>
  );
}
