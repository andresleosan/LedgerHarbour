"use client";

import { messages } from "@/i18n/config";
import BusinessSwitcher from "@/ui/BusinessSwitcher";
import { Sheet } from "@/ui/primitives/Sheet";
import type { ShellState } from "./shell-context";

/** The user's businesses and nothing else: what the business name in the phone header opens. */
export default function BusinessSheet({ state, open, onClose }: { state: ShellState; open: boolean; onClose(): void }) {
  const copy = messages[state.locale].ui.shell;
  return (
    <Sheet open={open} onClose={onClose} title={state.activeBusiness ? copy.switchBusiness : copy.chooseBusiness}>
      <div onClick={(event) => { if ((event.target as HTMLElement).closest("a")) onClose(); }}>
        <BusinessSwitcher businesses={state.businesses} locale={state.locale} activeBusinessId={state.activeBusiness?.id} label={copy.businesses} />
      </div>
    </Sheet>
  );
}
