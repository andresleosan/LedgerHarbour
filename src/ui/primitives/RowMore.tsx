"use client";

import { useState, type ReactNode } from "react";

import { Button, ButtonLink } from "./Button";
import { NewTabHint } from "./NewTabHint";
import { Sheet } from "./Sheet";
import { fillText } from "./use-capture-text";
import { useUiText } from "./use-ui-text";

export interface RowMoreProps {
  name: string;                // what it is about: the sheet's title and "More actions for {name}"
  actions: Array<{ label: string; onSelect(): void } | { label: string; href: string; download?: boolean; newTab?: boolean }>;
  children?: ReactNode;        // above the actions: a file name, a reason in grey
  label?: string;              // only when the accessible name must be another one
  id?: string;                 // of the button, so focus can go back to it
  disabled?: boolean;
}

/** The rare actions of a line: «⋯», which opens a sheet of full-width buttons. */
export function RowMore({ name, actions, children, label, id, disabled }: RowMoreProps) {
  const { ui } = useUiText();
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button id={id} disabled={disabled} variant="quiet" iconOnly aria-label={label ?? fillText(ui.common.moreFor, { name })} aria-haspopup="dialog" onClick={() => setOpen(true)} icon={<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M5 12h.01M12 12h.01M19 12h.01" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" /></svg>} />
      <Sheet open={open} onClose={() => setOpen(false)} title={name}>
        <div className="lh-more-list" onClick={(event) => { if ((event.target as HTMLElement).closest("a")) setOpen(false); }}>
          {children}
          {actions.map((action) => "href" in action
            ? <ButtonLink key={action.label} fullWidth href={action.href} download={action.download} target={action.newTab ? "_blank" : undefined}>{action.label}{action.newTab ? <NewTabHint /> : null}</ButtonLink>
            : <Button key={action.label} fullWidth onClick={() => { setOpen(false); action.onSelect(); }}>{action.label}</Button>)}
        </div>
      </Sheet>
    </>
  );
}
