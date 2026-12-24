"use client";

import { createContext, useContext, useEffect, useId, useRef, useState } from "react";
import type { FormEvent, ReactNode, RefObject } from "react";

import { Button } from "./Button";
import styles from "./capture.module.css";
import { focusFirstInvalid } from "./form";
import { fillText, useCaptureText } from "./use-capture-text";

type Errors = Readonly<Record<string, string | null | undefined>>;

export interface FormStepInfo {
  title: string;
  hint?: string;
  /** The error keys shown in this step. A key that ends in "-" stands for every key that starts with it (one per row). */
  fields?: readonly string[];
}

/** The questions of a form (from its messages) with the error keys of each, in the same order. */
export function withFields(steps: readonly { title: string; hint: string }[], ...fields: ReadonlyArray<readonly string[]>): FormStepInfo[] {
  return fields.map((own, n) => ({ ...steps[n], fields: own }));
}

export function errorsIn(step: FormStepInfo, errors: Errors): Record<string, string> {
  const mine = (key: string) => step.fields?.some((field) => (field.endsWith("-") ? key.startsWith(field) : key === field)) ?? false;
  return Object.fromEntries(Object.entries(errors).filter((entry): entry is [string, string] => Boolean(entry[1]) && mine(entry[0])));
}

/** The first step with something to correct, or -1. */
export function stepWithError(steps: readonly FormStepInfo[], errors: Errors): number {
  return steps.findIndex((step) => Object.keys(errorsIn(step, errors)).length > 0);
}

// The same width as the styles below which one step is shown at a time.
const onPhone = () => window.matchMedia?.("(max-width: 639.98px)").matches ?? false;

export interface FormStepsOptions {
  steps: readonly FormStepInfo[];
  formRef: RefObject<HTMLFormElement | null>;
  /** The errors on screen now. */
  errors: Errors;
  /** Everything wrong with the form as it is typed; only the part of the current step is shown. */
  validate(): Errors;
  onErrors(errors: Record<string, string>): void;
  /** Changes after each save, when the emptied form starts again at its first step. */
  resetKey?: string | number;
  /** False keeps the form whole on the phone too: a record that is already filled in is quicker to correct on one page. */
  enabled?: boolean;
}

export interface FormStepsFlow {
  steps: readonly FormStepInfo[];
  active: number;
  /** The step whose question has to be read out: its first box took the cursor, and a box only says its own name. */
  said: number | null;
  enabled: boolean;
  back(): void;
  /** Wraps the form's own submit handler: before the last step, on the phone, "Continue" and Enter go to the next one. */
  onSubmit(handler: (event: FormEvent<HTMLFormElement>) => void): (event: FormEvent<HTMLFormElement>) => void;
}

/**
 * LH-096: a long form, one step per screen on the phone and whole from 640 px. The form keeps its own state, handler and
 * request: this only decides what is on screen. Each step is an entry in the phone's history, so its Back goes one step back.
 */
export function useFormSteps({ steps, formRef, errors, validate, onErrors, resetKey, enabled = true }: FormStepsOptions): FormStepsFlow {
  const id = useId();
  const [step, setStep] = useState(0);
  // A form can lose its last step while it is on screen: saved, the takings have no cash to place any more.
  const active = Math.min(step, steps.length - 1);
  const [said, setSaid] = useState<number | null>(null);
  const at = useRef(0);
  const waiting = useRef<"next" | "submit" | null>(null);
  const shown = useRef(0);
  const refused = useRef(false);

  const show = (step: number) => { at.current = step; setStep(step); };
  /** Back to an earlier step, taking its history entries with it. */
  const rewind = (step: number) => {
    const entries = at.current - step;
    if (entries <= 0) return;
    show(step);
    window.history.go(-entries);
  };

  useEffect(() => {
    const path = window.location.pathname;
    const onBack = (event: PopStateEvent) => {
      const entry = (event.state as { lhStep?: { form: string; step: number } } | null)?.lhStep;
      const step = entry?.form === id ? entry.step : 0;
      // Never forward: after a reload the entries are still there and the answers are not.
      if (step < at.current) show(step);
    };
    window.addEventListener("popstate", onBack);
    return () => {
      window.removeEventListener("popstate", onBack);
      // Closed after saving: its steps leave the history. When the page itself was left there is nothing to undo.
      if (at.current > 0 && window.location.pathname === path) window.history.go(-at.current);
    };
  }, [id]);

  const firstKey = useRef(resetKey);
  useEffect(() => {
    if (firstKey.current === resetKey) return;
    firstKey.current = resetKey;
    waiting.current = null;
    rewind(0);
  }, [resetKey]);

  // After "Continue" or a save, the errors take the owner to the step and the field to correct.
  useEffect(() => {
    const step = stepWithError(steps, errors);
    if (waiting.current === null || step < 0 || !onPhone()) return;
    refused.current = waiting.current === "next";
    waiting.current = null;
    if (step < at.current) rewind(step);
    else if (formRef.current) focusFirstInvalid(formRef.current);
  }, [errors]);

  // A field that "Continue" refused stops being an error as soon as it is right. What the server refused stays.
  useEffect(() => {
    if (!refused.current) return;
    const left = validate();
    const still = Object.entries(errorsIn(steps[active], errors)).filter(([key]) => left[key]);
    refused.current = still.length > 0;
    if (still.length < Object.values(errors).filter(Boolean).length) onErrors(Object.fromEntries(still));
  });

  useEffect(() => {
    if (shown.current === active) return;
    shown.current = active;
    const form = formRef.current;
    if (!form || !onPhone()) return;
    if (form.querySelector('[aria-invalid="true"]')) { focusFirstInvalid(form); return; }
    // A text box takes the cursor; before any other control, the question is read first.
    const first = [...form.querySelectorAll<HTMLElement>("[data-step-body] :is(input, select, textarea, button, summary)")].find((control) => control.offsetParent !== null);
    const target = first?.matches("input[type=text], input:not([type]), textarea") ? first : form.querySelector<HTMLElement>("[data-step-title]");
    target?.focus({ preventScroll: true });
    setSaid(target === first ? active : null);
    form.scrollIntoView({ block: "start" });
  }, [active]);

  return {
    steps,
    active,
    said,
    enabled,
    back: () => window.history.back(),
    onSubmit: (handler) => (event) => {
      if (!enabled || at.current >= steps.length - 1 || !onPhone()) {
        waiting.current = "submit";
        handler(event);
        return;
      }
      event.preventDefault();
      const found = errorsIn(steps[at.current], validate());
      onErrors(found);
      if (Object.keys(found).length > 0) { waiting.current = "next"; return; }
      refused.current = false;
      const step = at.current + 1;
      window.history.pushState({ lhStep: { form: id, step } }, "");
      show(step);
    },
  };
}

const Flow = createContext<FormStepsFlow | null>(null);

/** The steps of a form, inside it: on the phone, the question of the current one and "Continue". `end` is the notice and the button of the last. */
export function FormSteps({ flow, end, children }: { flow: FormStepsFlow; end: ReactNode; children: ReactNode }) {
  const { capture } = useCaptureText();
  const { active, said, steps } = flow;
  const last = active === steps.length - 1;
  if (!flow.enabled) return <Flow.Provider value={flow}>{children}{end}</Flow.Provider>;
  const { title, hint } = steps[active];
  return (
    <Flow.Provider value={flow}>
      <div className={styles.stepsTop} data-form-steps="">
        {active > 0 ? <button type="button" className={styles.guidedBack} onClick={flow.back}>{`‹ ${capture.common.back}`}</button> : null}
        <p className={styles.guidedProgressText}>{fillText(capture.common.step, { n: active + 1, total: steps.length })}</p>
        <div className={styles.guidedProgress} aria-hidden="true"><span className={styles.guidedProgressFill} style={{ width: `${Math.round(((active + 1) / steps.length) * 100)}%` }} /></div>
        <p className={styles.stepTitle} tabIndex={-1} data-step-title="">{title}</p>
        {hint ? <p className={styles.guidedHint}>{hint}</p> : null}
        <p className="sr-only" aria-live="polite">{said === active ? `${fillText(capture.common.step, { n: active + 1, total: steps.length })}. ${title}` : ""}</p>
      </div>
      <div className={`${styles.stepsBody} ${active > 0 ? styles.stepsFull : ""}`} data-step-body="">{children}</div>
      {last ? null : <div className={styles.stepsNext}><Button type="submit" variant="primary" fullWidth>{capture.common.continue}</Button></div>}
      <div className={`${styles.stepsEnd} ${last ? "" : styles.stepAway}`}>{end}</div>
    </Flow.Provider>
  );
}

/** What belongs to a step, or to several. On a wide screen it is always there, laid out by its own parent. */
export function FormStep({ n, children }: { n: number | readonly number[]; children: ReactNode }) {
  const flow = useContext(Flow);
  if (!flow) throw new Error("FormStep goes inside FormSteps");
  const here = !flow.enabled || (typeof n === "number" ? n === flow.active : n.includes(flow.active));
  return <div className={`${styles.step} ${here ? "" : styles.stepAway}`}>{children}</div>;
}
