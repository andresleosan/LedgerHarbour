"use client";

import { useEffect, useId, useRef, useState } from "react";
import type { ReactNode } from "react";

import type { FieldGuideEntry, PaperKind } from "@/modules/documents/field-guide";
import { Badge, Button, WhereToFind, fillText, useCaptureText } from "@/ui/primitives";

import styles from "./capture.module.css";
import type { CardStatus } from "./capture-shared";

export interface ReviewFieldCardProps {
  field: string;
  label: string;
  /** The value as the owner reads it ("£84.00", "14 Mar 2026"); "" when there is none. */
  display: string;
  status: CardStatus;
  /** The reader's warning, in words. */
  warning?: string;
  guide: FieldGuideEntry;
  paper: PaperKind;
  whereText: string;
  /** The control that changes it (FieldInput), given its id and the error ids. */
  editor(control: { id: string; "aria-describedby"?: string; "aria-invalid"?: true }): ReactNode;
  /** Validates and sends the edited value; returns an error sentence, or null when it was saved. */
  onSave(): Promise<string | null>;
  onConfirm(): Promise<string | null>;
  /** Called when "Change" is pressed: the parent copies the stored value into the edit. */
  onStartEdit(): void;
  onCancelEdit(): void;
  disabled: boolean;
}

const WARNING = "M12 3l10 18H2zM12 10v5M12 18v.01";

/**
 * One read detail as a card: its value large, its status in words ("Check this", "OK", "Empty", "Could not be read"),
 * the reader's warning in words, "Where do I find it?", and two actions: "Looks right" (the same value, now confirmed by
 * the owner) and "Change" (the control opens inside the card, with the right keyboard). A save error stays under the
 * card and the typed value is kept.
 */
export function ReviewFieldCard({ field, label, display, status, warning, guide, paper, whereText, editor, onSave, onConfirm, onStartEdit, onCancelEdit, disabled }: ReviewFieldCardProps) {
  const { capture } = useCaptureText();
  const base = useId();
  const titleId = `${base}-title`;
  const errorId = `${base}-error`;
  const controlId = `${base}-control`;
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState<"save" | "confirm" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const changeRef = useRef<HTMLDivElement>(null);
  const editorRef = useRef<HTMLDivElement>(null);

  // Opening the editor puts the cursor in it; closing it puts focus back on the card's actions.
  useEffect(() => {
    if (editing) editorRef.current?.querySelector<HTMLElement>("input:not([type=radio]), textarea, input[type=radio]:checked, input[type=radio]")?.focus();
  }, [editing]);

  const statusTone = status === "ok" ? "positive" : status === "unread" ? "negative" : status === "check" ? "warning" : "neutral";
  const empty = display.trim() === "";

  const save = async () => {
    setBusy("save"); setError(null);
    const problem = await onSave();
    setBusy(null);
    if (problem) { setError(problem); return; }
    setEditing(false);
  };
  const confirm = async () => {
    setBusy("confirm"); setError(null);
    const problem = await onConfirm();
    setBusy(null);
    if (problem) setError(problem);
  };

  return (
    <section
      className={`${styles.card} ${status === "check" ? styles.cardCheck : status === "unread" ? styles.cardUnread : ""}`}
      aria-labelledby={titleId}
      data-card={field}
      data-status={status}
    >
      <div className={styles.cardHead}>
        <h3 className={styles.cardLabel} id={titleId} tabIndex={-1}>{label}</h3>
        <Badge tone={statusTone}>{capture.review.status[status]}</Badge>
      </div>
      {editing ? null : empty ? <p className={styles.cardValueEmpty}>{status === "unread" ? capture.review.status.unread : capture.common.notGiven}</p> : <p className={styles.cardValue}>{display}</p>}
      {warning ? (
        <p className={styles.cardWarning}>
          <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d={WARNING} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /></svg>
          <span>{warning}</span>
        </p>
      ) : null}
      {editing ? (
        <div className={styles.editor} ref={editorRef}>
          <label className="sr-only" htmlFor={controlId}>{label}</label>
          {editor({ id: controlId, "aria-describedby": error ? errorId : undefined, "aria-invalid": error ? true : undefined })}
        </div>
      ) : null}
      {error ? (
        <p className="lh-field-error" id={errorId} role="alert">
          <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d={WARNING} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /></svg>
          <span>{error}</span>
        </p>
      ) : null}
      <WhereToFind text={whereText} zone={guide.zones} paper={paper} subject={label} />
      {disabled ? null : editing ? (
        <div className={styles.cardActions}>
          <Button variant="primary" busy={busy === "save"} busyLabel={capture.common.saving} onClick={() => void save()}>{capture.common.save}<span className="sr-only"> {label}</span></Button>
          <Button variant="secondary" disabled={busy !== null} onClick={() => { setEditing(false); setError(null); onCancelEdit(); requestAnimationFrame(() => changeRef.current?.querySelector<HTMLElement>("button")?.focus()); }}>{capture.common.cancel}</Button>
        </div>
      ) : (
        <div className={styles.cardActions} ref={changeRef}>
          {status === "check" && !empty ? (
            <Button variant="primary" data-card-primary busy={busy === "confirm"} busyLabel={capture.common.saving} aria-label={fillText(capture.common.looksRightLabel, { field: label })} onClick={() => void confirm()}>
              {capture.common.looksRight}
            </Button>
          ) : null}
          <Button
            variant={status === "unread" ? "primary" : "secondary"}
            data-card-primary={status === "unread" ? true : undefined}
            disabled={busy !== null}
            onClick={() => { onStartEdit(); setEditing(true); }}
          >
            {empty ? capture.common.fillIn : capture.common.change}<span className="sr-only"> {label}</span>
          </Button>
        </div>
      )}
    </section>
  );
}
