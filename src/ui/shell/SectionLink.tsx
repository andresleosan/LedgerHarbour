import Link from "next/link";
import { useId } from "react";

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

/** One row of the menu, in the sidebar and in the More sheet, where Settings opens its list instead of its first page and each row says what is inside. */
export default function SectionLink({ state, section, href = section.href, hint }: { state: ShellState; section: NavSection; href?: string; hint?: string }) {
  const hintId = useId();
  return (
    <Link className="shell-nav-link" data-nav-key={section.id} href={state.hrefFor(`/business/${state.activeBusiness?.id}${href}`)} aria-current={state.place?.section.id === section.id ? "page" : undefined} aria-describedby={hint ? hintId : undefined}>
      <NavIcon className="shell-nav-icon" name={section.icon} />
      <span className="shell-nav-text">{section.label[state.locale]}{hint ? <span className="shell-nav-hint" id={hintId} aria-hidden="true">{hint}</span> : null}</span>
      {section.id === "review" ? <PendingBadge state={state} /> : null}
    </Link>
  );
}
