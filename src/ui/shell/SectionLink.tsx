import Link from "next/link";

import { messages } from "@/i18n/config";
import NavIcon from "./NavIcon";
import type { NavSection } from "./nav-model";
import type { ShellState } from "./shell-context";

/** The number beside "To review". Nothing when it is zero or not known. */
export function PendingBadge({ state }: { state: ShellState }) {
  const copy = messages[state.locale].ui.shell;
  if (!state.pending) return null;
  return (
    <span className="shell-count">
      <span aria-hidden="true">{state.pending > 99 ? "99+" : state.pending}</span>
      <span className="sr-only"> ({state.pending === 1 ? copy.pendingOne : copy.pending.replace("{count}", String(state.pending))})</span>
    </span>
  );
}

/** One row of the menu, in the sidebar and in the More sheet, where Settings opens its list instead of its first page. */
export default function SectionLink({ state, section, href = section.href }: { state: ShellState; section: NavSection; href?: string }) {
  return (
    <Link className="shell-nav-link" data-nav-key={section.id} href={state.hrefFor(`/business/${state.activeBusiness?.id}${href}`)} aria-current={state.place?.section.id === section.id ? "page" : undefined}>
      <NavIcon className="shell-nav-icon" name={section.icon} />
      <span className="shell-nav-text">{section.label[state.locale]}</span>
      {section.id === "review" ? <PendingBadge state={state} /> : null}
    </Link>
  );
}
