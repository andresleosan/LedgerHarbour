"use client";

import { useId } from "react";
import type { ReactNode } from "react";

import { useUiText } from "./use-ui-text";

export interface FieldProps {
  label: string;
  hint?: string;
  error?: string | null;     // shown directly under the control
  optional?: boolean;        // appends "(optional)" / "(opcional)" to the label
  children: (control: { id: string; "aria-describedby"?: string; "aria-invalid"?: true }) => ReactNode;
}

export function Field({ label, hint, error, optional, children }: FieldProps) {
  const id = useId();
  const { ui } = useUiText();
  const hintId = hint ? `${id}-hint` : undefined;
  const errorId = error ? `${id}-error` : undefined;
  const describedBy = [hintId, errorId].filter(Boolean).join(" ") || undefined;
  return (
    <div className="lh-field">
      <label className="lh-field-label" htmlFor={id}>{label}{optional ? ` ${ui.field.optional}` : ""}</label>
      {hint ? <p className="lh-field-hint" id={hintId}>{hint}</p> : null}
      {children({ id, "aria-describedby": describedBy, "aria-invalid": error ? true : undefined })}
      {error ? (
        <p className="lh-field-error" id={errorId} role="alert">
          <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M12 3l10 18H2zM12 10v5M12 18v.01" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /></svg>
          <span>{error}</span>
        </p>
      ) : null}
    </div>
  );
}
