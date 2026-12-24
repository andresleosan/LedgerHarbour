"use client";

import { messages } from "@/i18n/config";
import type { AuthIdentity } from "@/modules/auth/auth-provider";
import type { FirebaseClientConfig } from "@/modules/auth/firebase-client";
import { Sheet } from "@/ui/primitives/Sheet";
import AccountMenu from "./AccountMenu";
import SectionLink from "./SectionLink";
import { TAB_SECTIONS } from "./TabBar";
import { SETTINGS_LIST } from "./nav-model";
import type { ShellState } from "./shell-context";

interface MoreSheetProps {
  state: ShellState;
  open: boolean;
  onClose(): void;
  identity: AuthIdentity;
  firebaseConfig?: FirebaseClientConfig;
  signOutAction: () => Promise<never>;
}

/** The sections that are not on the bar and the account controls, as a bottom sheet. */
export default function MoreSheet({ state, open, onClose, identity, firebaseConfig, signOutAction }: MoreSheetProps) {
  const copy = messages[state.locale].ui.shell;
  const { activeBusiness } = state;
  return (
    <Sheet open={open} onClose={onClose} title={copy.menu}>
      <div className="shell-more" onClick={(event) => { if ((event.target as HTMLElement).closest("a")) onClose(); }}>
        {activeBusiness ? (
          <ul className="shell-nav-list">
            {state.sections.filter((section) => !TAB_SECTIONS.includes(section.id)).map((section) => <li key={section.id}><SectionLink state={state} section={section} href={section.id === "settings" ? SETTINGS_LIST : undefined} /></li>)}
          </ul>
        ) : null}
        <section>
          <h3 className="shell-group-title">{copy.account}</h3>
          <AccountMenu state={state} identity={identity} firebaseConfig={firebaseConfig} signOutAction={signOutAction} />
        </section>
      </div>
    </Sheet>
  );
}
