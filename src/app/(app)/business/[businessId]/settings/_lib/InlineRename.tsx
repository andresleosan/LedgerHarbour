"use client";

import { useEffect, useRef, useState } from "react";
import type { KeyboardEvent } from "react";

import { Button, Field, TextInput } from "@/ui/primitives";

import styles from "./settings.module.css";

export interface InlineRenameProps {
  label: string;            // "New name for Barclays"
  initial: string;
  maxLength: number;        // 100
  busy: boolean;
  error: string | null;     // shown by Field under the input
  saveLabel: string;
  cancelLabel: string;
  triggerId: string;        // id of the button that opened it; focus returns there
  onSave(name: string): void;
  onCancel(): void;
}

/** One inline rename form for accounts, categories, headings and book categories. Enter saves, Escape cancels, focus goes back to the trigger. */
export function InlineRename({ label, initial, maxLength, busy, error, saveLabel, cancelLabel, triggerId, onSave, onCancel }: InlineRenameProps) {
  const [name, setName] = useState(initial);
  const triggerRef = useRef(triggerId);
  triggerRef.current = triggerId;

  useEffect(() => () => {
    const id = triggerRef.current;
    requestAnimationFrame(() => document.getElementById(id)?.focus());
  }, []);

  const onKeyDown = (event: KeyboardEvent<HTMLFormElement>) => {
    if (event.key === "Escape") { event.preventDefault(); onCancel(); }
  };

  return (
    <form className={styles.rowForm} noValidate onKeyDown={onKeyDown} onSubmit={(event) => { event.preventDefault(); onSave(name.trim()); }}>
      <Field label={label} error={error}>
        {(control) => <TextInput {...control} value={name} maxLength={maxLength} autoFocus autoComplete="off" onChange={(event) => setName(event.target.value)} />}
      </Field>
      <div className="lh-actions">
        <Button variant="primary" type="submit" busy={busy}>{saveLabel}</Button>
        <Button variant="secondary" onClick={onCancel} disabled={busy}>{cancelLabel}</Button>
      </div>
    </form>
  );
}
