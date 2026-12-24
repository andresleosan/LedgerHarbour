"use client";

import { createContext, useCallback, useContext, useEffect, useId, useRef, useState } from "react";
import type { ReactNode } from "react";

import { Button } from "./Button";
import { openDialog } from "./dialog-focus";
import { Field } from "./Field";
import { Notice } from "./Notice";
import { TextInput } from "./TextInput";
import { useUiText } from "./use-ui-text";

export interface ConfirmDialogProps {
  open: boolean;
  title: string;                 // a question naming the thing: "Remove Ana from this business?"
  body?: ReactNode;              // what happens and whether it can be undone
  confirmLabel: string;          // a verb: "Remove", not "OK"
  cancelLabel: string;
  tone?: "danger" | "default";   // default "danger"
  focus?: "cancel";              // which button Enter presses; by the tone when it is not said
  busy?: boolean;
  error?: string | null;         // shown inside the dialog, above the buttons
  confirmPhrase?: string;        // when set, the user must type it to enable Confirm (danger zone)
  children?: ReactNode;          // extra fields, for example a reason
  onConfirm: () => void;
  onCancel: () => void;
}

export function ConfirmDialog({ open, title, body, confirmLabel, cancelLabel, tone = "danger", focus, busy, error, confirmPhrase, children, onConfirm, onCancel }: ConfirmDialogProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const giveBack = useRef<() => void>(undefined);
  const titleId = useId();
  const bodyId = useId();
  const { ui } = useUiText();
  const [typed, setTyped] = useState("");
  const phraseOk = confirmPhrase === undefined || typed.trim() === confirmPhrase;

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      setTyped("");
      giveBack.current = openDialog(dialog);
      dialog.querySelector<HTMLElement>(tone === "danger" || focus === "cancel" ? "[data-confirm-cancel]" : "[data-confirm-ok]")?.focus();
    }
    if (!open && dialog.open) dialog.close();
  }, [open, tone, focus]);

  return (
    <dialog ref={ref} className="lh-dialog" aria-labelledby={titleId} aria-describedby={body ? bodyId : undefined} onClose={() => giveBack.current?.()} onCancel={(event) => { event.preventDefault(); onCancel(); }} onClick={(event) => { if (event.target === event.currentTarget) onCancel(); }}>
      <form className="lh-dialog-panel" method="dialog" onSubmit={(event) => { event.preventDefault(); if (phraseOk && !busy) onConfirm(); }}>
        <h2 className="lh-dialog-title" id={titleId}>{title}</h2>
        {body ? <div className="lh-dialog-body" id={bodyId}>{body}</div> : null}
        {children}
        {confirmPhrase !== undefined ? (
          <Field label={ui.confirm.typePhrase.replace("{phrase}", confirmPhrase)}>
            {(control) => <TextInput {...control} value={typed} autoComplete="off" onChange={(event) => setTyped(event.target.value)} />}
          </Field>
        ) : null}
        {error ? <Notice tone="error">{error}</Notice> : null}
        <div className="lh-actions">
          <Button variant="secondary" onClick={onCancel} disabled={busy} data-confirm-cancel="">{cancelLabel}</Button>
          <Button variant={tone === "danger" ? "danger" : "primary"} type="submit" busy={busy} disabled={!phraseOk} data-confirm-ok="">{confirmLabel}</Button>
        </div>
      </form>
    </dialog>
  );
}

interface ConfirmRequest {
  title: string;
  body?: ReactNode;
  confirmLabel: string;
  cancelLabel: string;
  tone?: "danger" | "default";
  focus?: "cancel";
}
type ConfirmFn = (request: ConfirmRequest) => Promise<boolean>;
const ConfirmContext = createContext<ConfirmFn | null>(null);

/** `if (!(await confirm({ title, body, confirmLabel, cancelLabel, tone }))) return;` replaces window.confirm. */
export function useConfirm(): ConfirmFn {
  const confirm = useContext(ConfirmContext);
  if (!confirm) throw new Error("useConfirm needs a ConfirmProvider (the app and platform shells mount one).");
  return confirm;
}

export function ConfirmProvider({ children }: { children: ReactNode }) {
  const [pending, setPending] = useState<{ request: ConfirmRequest; resolve: (answer: boolean) => void } | null>(null);
  const [last, setLast] = useState<ConfirmRequest | null>(null);
  const confirm = useCallback<ConfirmFn>((request) => new Promise<boolean>((resolve) => {
    setLast(request);
    setPending({ request, resolve });
  }), []);
  const settle = (answer: boolean) => {
    pending?.resolve(answer);
    setPending(null);
  };
  return (
    <ConfirmContext.Provider value={confirm}>
      {children}
      {last ? (
        <ConfirmDialog open={pending !== null} title={last.title} body={last.body} confirmLabel={last.confirmLabel} cancelLabel={last.cancelLabel} tone={last.tone} focus={last.focus} onConfirm={() => settle(true)} onCancel={() => settle(false)} />
      ) : null}
    </ConfirmContext.Provider>
  );
}
