"use client";

import styles from "./capture.module.css";
import { useCaptureText } from "./use-capture-text";

export interface DateQuickProps {
  id: string;
  /** ISO day (YYYY-MM-DD) or "". */
  value: string;
  onChange(iso: string): void;
  shortcuts: { label: string; value: string }[];
  min?: string;
  max?: string;
  disabled?: boolean;
  "aria-describedby"?: string;
  "aria-invalid"?: true;
  /** The id of the heading that asks the question, when there is no visible label. */
  "aria-labelledby"?: string;
  enterKeyHint?: "next" | "done";
}

/** A date copied from the paper: one-tap shortcuts ("Today", "Same as the invoice"…) and the phone's own date picker. */
export function DateQuick({ id, value, onChange, shortcuts, min, max, disabled, "aria-describedby": describedBy, "aria-invalid": invalid, "aria-labelledby": labelledBy, enterKeyHint }: DateQuickProps) {
  const { capture } = useCaptureText();
  return (
    <div className={styles.dateQuick}>
      {shortcuts.length > 0 ? (
        <div className={styles.shortcuts} role="group" aria-label={capture.dates.shortcuts}>
          {shortcuts.map((shortcut) => (
            <button key={shortcut.label} type="button" className={styles.shortcut} aria-pressed={shortcut.value !== "" && shortcut.value === value} disabled={disabled || shortcut.value === ""} onClick={() => onChange(shortcut.value)}>
              {shortcut.label}
            </button>
          ))}
        </div>
      ) : null}
      {shortcuts.length > 0 ? <p className={styles.orChoose} aria-hidden="true">{capture.dates.orChoose}</p> : null}
      <input
        className="lh-input"
        id={id}
        type="date"
        value={value}
        min={min}
        max={max}
        disabled={disabled}
        autoComplete="off"
        enterKeyHint={enterKeyHint}
        aria-describedby={describedBy}
        aria-invalid={invalid}
        aria-labelledby={labelledBy}
        onChange={(event) => onChange(event.target.value)}
      />
    </div>
  );
}

/** Adds days to an ISO day, in UTC so that a clock change never moves it. "" when the day is not valid. */
export function addDays(iso: string, days: number): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return "";
  const date = new Date(`${iso}T00:00:00Z`);
  if (Number.isNaN(date.getTime())) return "";
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

/** Today as an ISO day in the phone's own time zone. */
export function todayIso(now: Date = new Date()): string {
  const local = new Date(now.getTime() - now.getTimezoneOffset() * 60_000);
  return local.toISOString().slice(0, 10);
}

/** True for a day that exists on the calendar (2026-02-30 does not). */
export function isRealDay(iso: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return false;
  const date = new Date(`${iso}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === iso;
}
