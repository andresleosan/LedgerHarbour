"use client";

import { useEffect, useId, useRef } from "react";
import type { FormEvent, ReactNode } from "react";

import { Button } from "./Button";
import styles from "./capture.module.css";
import { StickyActions } from "./StickyActions";
import { fillText, useCaptureText } from "./use-capture-text";

export interface GuidedStepIds {
  /** The h1 that asks the question: the control's accessible name (aria-labelledby). */
  headingId: string;
  hintId?: string;
}

export interface GuidedStepProps {
  step: number;
  steps: number;
  title: string;
  hint?: string;
  onBack?(): void;
  onContinue(): void | Promise<void>;
  /** Saves what is there and leaves; the paper is kept as half done. */
  onLater?(): void;
  /** An optional question gets a second button that answers "it is not on the paper". */
  optionalSkipLabel?: string;
  onSkip?(): void;
  busy?: boolean;
  continueLabel?: string;
  /** Changes whenever the screen shows a new question, so focus moves to it. */
  stepKey?: string;
  /** 1 on a page of its own (the default); 2 when it is shown inside another page, as in the UI kit. */
  headingLevel?: 1 | 2;
  /** False leaves focus alone on the first screen (a step shown among other things); later steps still take it. */
  focusOnMount?: boolean;
  children: (ids: GuidedStepIds) => ReactNode;
}

/**
 * One question per screen (GOV.UK question pages): "Back" and "Step 2 of 6" on top, the question as the page's h1, a
 * one-line hint, the control, and the action bar with "Continue" and a quiet "Finish later". Enter continues.
 * When the question changes, focus goes to its text box (whose name is the question) or, for a choice, to the question.
 */
export function GuidedStep({ step, steps, title, hint, onBack, onContinue, onLater, optionalSkipLabel, onSkip, busy, continueLabel, stepKey, headingLevel = 1, focusOnMount = true, children }: GuidedStepProps) {
  const { capture } = useCaptureText();
  const base = useId();
  const headingId = `${base}-question`;
  const hintId = hint ? `${base}-hint` : undefined;
  const headingRef = useRef<HTMLHeadingElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const key = stepKey ?? `${step}`;
  const mounted = useRef(false);

  useEffect(() => {
    const first = !mounted.current;
    mounted.current = true;
    if (first && !focusOnMount) return;
    const field = bodyRef.current?.querySelector<HTMLElement>("input[type=text]:not([disabled]), input[type=date]:not([disabled]), textarea:not([disabled])");
    (field ?? headingRef.current)?.focus({ preventScroll: false });
    if (headingLevel === 1) window.scrollTo?.({ top: 0 });
    // (only a new question moves focus)
  }, [key]);

  // The browser tab says where the owner is: "Step 2 of 6: What is the total?".
  useEffect(() => {
    if (headingLevel !== 1) return undefined;
    const previous = document.title;
    document.title = `${fillText(capture.common.step, { n: step, total: steps })}: ${title} · LedgerHarbour`;
    return () => { document.title = previous; };
  }, [capture.common.step, step, steps, title, headingLevel]);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!busy) void onContinue();
  };
  const percent = steps > 0 ? Math.round((Math.min(step, steps) / steps) * 100) : 0;

  return (
    <form className={styles.guided} noValidate onSubmit={submit} data-guided-step={key}>
      <div className={styles.guidedTop}>
        {onBack ? <button type="button" className={styles.guidedBack} onClick={onBack}>{`‹ ${capture.common.back}`}</button> : null}
        {steps > 1 ? (
          <>
            <p className={styles.guidedProgressText}>{fillText(capture.common.step, { n: step, total: steps })}</p>
            <div className={styles.guidedProgress} aria-hidden="true"><span className={styles.guidedProgressFill} style={{ width: `${percent}%` }} /></div>
          </>
        ) : null}
      </div>
      <div className={styles.guidedBody} ref={bodyRef}>
        {headingLevel === 1
          ? <h1 className={styles.guidedTitle} id={headingId} ref={headingRef} tabIndex={-1}>{title}</h1>
          : <h2 className={styles.guidedTitle} id={headingId} ref={headingRef} tabIndex={-1}>{title}</h2>}
        {hint ? <p className={styles.guidedHint} id={hintId}>{hint}</p> : null}
        {children({ headingId, hintId })}
      </div>
      <StickyActions footer={onLater ? <Button variant="quiet" disabled={busy} onClick={onLater}>{capture.common.later}</Button> : undefined}>
        <Button type="submit" variant="primary" busy={busy} busyLabel={capture.common.saving} fullWidth>{continueLabel ?? capture.common.continue}</Button>
        {optionalSkipLabel && onSkip ? <Button variant="secondary" disabled={busy} fullWidth onClick={onSkip}>{optionalSkipLabel}</Button> : null}
      </StickyActions>
    </form>
  );
}
