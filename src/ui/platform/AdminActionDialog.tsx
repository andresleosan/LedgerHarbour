"use client";

import { useEffect, useRef, useState } from "react";

import { ConfirmDialog } from "@/ui/primitives/ConfirmDialog";
import { Field } from "@/ui/primitives/Field";
import { Textarea } from "@/ui/primitives/Textarea";
import { TextInput } from "@/ui/primitives/TextInput";

export interface AdminActionValues {
  reason: string;
  /** `YYYY-MM-DD`, only when the dialog asks for a service end date. */
  serviceExpiresAt?: string;
}

export interface AdminActionDialogProps {
  open: boolean;
  title: string;
  body: string;
  /** The action's verb: it is the confirm button. */
  verb: string;
  tone: "danger" | "default";
  withDate: boolean;
  busy: boolean;
  error: string | null;
  copy: { cancel: string; saving: string; reason: string; reasonHint: string; serviceExpiration: string; reasonRequired: string; dateRequired: string };
  onSubmit: (values: AdminActionValues) => void;
  onCancel: () => void;
}

/** The service of a new business ends one year after it is approved unless the administrator chooses another date. */
function defaultServiceEnd(): string {
  const date = new Date();
  date.setUTCFullYear(date.getUTCFullYear() + 1);
  return date.toISOString().slice(0, 10);
}

/**
 * A controlled ConfirmDialog with a reason (always) and a service end date (when approving a business).
 * It stays mounted while closed, so the browser returns focus to the button that opened it.
 * Validation lives in the confirm handler; a server error is shown inside the dialog by the caller.
 */
export function AdminActionDialog({ open, title, body, verb, tone, withDate, busy, error, copy, onSubmit, onCancel }: AdminActionDialogProps) {
  const [reason, setReason] = useState("");
  const [date, setDate] = useState("");
  const [reasonError, setReasonError] = useState<string | null>(null);
  const [dateError, setDateError] = useState<string | null>(null);
  const reasonRef = useRef<HTMLTextAreaElement>(null);
  const dateRef = useRef<HTMLInputElement>(null);

  // Runs after ConfirmDialog's own effect, which moves focus to a button: the first field gets it back.
  useEffect(() => {
    if (!open) return;
    setReason("");
    setReasonError(null);
    setDateError(null);
    setDate(withDate ? defaultServiceEnd() : "");
    (withDate ? dateRef.current : reasonRef.current)?.focus();
  }, [open, withDate]);

  const confirm = () => {
    const missingReason = reason.trim() === "";
    const missingDate = withDate && date === "";
    setReasonError(missingReason ? copy.reasonRequired : null);
    setDateError(missingDate ? copy.dateRequired : null);
    if (missingDate) { dateRef.current?.focus(); return; }
    if (missingReason) { reasonRef.current?.focus(); return; }
    onSubmit({ reason: reason.trim(), serviceExpiresAt: withDate ? date : undefined });
  };

  return (
    <ConfirmDialog
      open={open}
      title={title}
      body={body}
      confirmLabel={busy ? copy.saving : verb}
      cancelLabel={copy.cancel}
      tone={tone}
      busy={busy}
      error={error}
      onConfirm={confirm}
      onCancel={() => { if (!busy) onCancel(); }}
    >
      {withDate ? (
        <Field label={copy.serviceExpiration} error={dateError}>
          {(control) => <TextInput {...control} ref={dateRef} type="date" value={date} onChange={(event) => setDate(event.target.value)} />}
        </Field>
      ) : null}
      <Field label={copy.reason} hint={copy.reasonHint} error={reasonError}>
        {(control) => <Textarea {...control} ref={reasonRef} value={reason} maxLength={1000} rows={3} onChange={(event) => setReason(event.target.value)} />}
      </Field>
    </ConfirmDialog>
  );
}
