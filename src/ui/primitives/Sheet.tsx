"use client";

import { useEffect, useId, useRef } from "react";
import type { ReactNode } from "react";

import { openDialog } from "./dialog-focus";
import { useUiText } from "./use-ui-text";

export interface SheetProps { open: boolean; onClose(): void; title: string; children: ReactNode }

/** A native <dialog> drawn as a bottom sheet: focus trap, Escape and the backdrop come from the browser. */
export function Sheet({ open, onClose, title, children }: SheetProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const giveBack = useRef<() => void>(undefined);
  const titleId = useId();
  const { ui } = useUiText();
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) giveBack.current = openDialog(dialog);
    if (!open && dialog.open) dialog.close();
  }, [open]);
  return (
    <dialog ref={ref} className="lh-sheet" aria-labelledby={titleId} onClose={() => { giveBack.current?.(); onClose(); }} onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <div className="lh-sheet-panel">
        <div className="lh-sheet-head">
          <h2 className="lh-sheet-title" id={titleId}>{title}</h2>
          <button type="button" className="lh-button lh-button-quiet lh-button-icon-only" aria-label={ui.common.close} onClick={onClose}>
            <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M6 6l12 12M18 6L6 18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" /></svg>
          </button>
        </div>
        <div className="lh-sheet-body">{children}</div>
      </div>
    </dialog>
  );
}
