"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";

import { messages } from "@/i18n/config";
import { localeHref } from "@/modules/experience/ui/format";
import home from "@/modules/experience/ui/home.module.css";
import { daysInMonth } from "@/modules/experience/ui/profile-save";
import { EMPTY_DRAFT, EMPTY_NUMBERS, firstOpenStep, needsBusinessReference, setupErrors, setupRequest, setupSteps, SETUP_ACTIVITIES, specialCasesFor, unsupportedBy, withChanges, type SetupDraft, type SetupError, type SetupNumbers, type SetupStep, type SpecialCase } from "@/modules/profile/setup";
import { formatDate, formatMoney } from "@/ui/format";
import { labelFrom } from "@/ui/labels/human-label";
import { Button, ChoiceCards, DateQuick, Field, fillText, focusFirstInvalid, GuidedStep, LoadingState, Notice, Select, StickyActions, TextInput, WhereToFind, type ChoiceCardOption } from "@/ui/primitives";
import { useUrlLocale } from "@/ui/useUrlLocale";

import { CheckAnswers, type CheckAnswerRow } from "../invoices/[invoiceId]/CheckAnswers";
import flow from "../invoices/[invoiceId]/capture.module.css";
import own from "./setup.module.css";
import { SETUP_LATER_COOKIE, SETUP_LATER_SECONDS } from "./setup-cookie";

export interface SetupClientProps {
  businessId: string;
  today: string;
  /** Profile keys that already had an answer when the page opened. */
  answered: string[];
  gstLimitPence: number;
}

type Screen = SetupStep | "check";

/** What the page itself calls the usual answer: it arrives chosen, and «Continue» is what gives it. */
const USUAL: Partial<Record<Screen, Partial<SetupDraft>>> = { yearEnd: { yearEnd: "december" }, gstScheme: { gstScheme: "invoice" }, gstFrequency: { gstFrequency: "quarterly" } };

const REGISTRY = "https://www.jerseyfsc.org/registry/";
const GST_REGISTER = "https://www.gov.je/TaxesMoney/GST/Businesses/Registration/Pages/ShouldIBe.aspx";
const LINKS: Partial<Record<SetupStep, string>> = {
  legalForm: REGISTRY,
  gst: GST_REGISTER,
  gstFrequency: "https://www.gov.je/TaxesMoney/GST/Businesses/SubmittingReturn/Pages/Return.aspx",
  numbers: "https://www.gov.je/TaxesMoney/IncomeTax/Individuals/YourTaxReturn/pages/taxidentificationnumberintroduction.aspx",
};

export function SetupClient({ businessId, today, answered, gstLimitPence }: SetupClientProps) {
  const router = useRouter();
  const query = useSearchParams();
  const { locale } = useUrlLocale();
  const copy = messages[locale].setup;
  const profileCopy = messages[locale].profile;
  const common = messages[locale].capture.common;
  const storageKey = `lh-setup:${businessId}`;
  const path = `/business/${businessId}`;

  const [draft, setDraft] = useState<SetupDraft>(EMPTY_DRAFT);
  const [numbers, setNumbers] = useState<SetupNumbers>(EMPTY_NUMBERS);
  const [restored, setRestored] = useState(false);
  const [errors, setErrors] = useState<Record<string, SetupError>>({});
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);

  // The draft stays on this device until it is saved. The official numbers are never written to it.
  useEffect(() => {
    try {
      const kept = JSON.parse(window.localStorage.getItem(storageKey) ?? "null") as Partial<SetupDraft> | null;
      if (kept) setDraft({ ...EMPTY_DRAFT, ...kept });
    } catch { /* private mode, or something else's text: start again */ }
    setRestored(true);
  }, [storageKey]);

  const change = (changes: Partial<SetupDraft>) => {
    const next = withChanges(draft, changes);
    setDraft(next);
    setErrors({});
    try { window.localStorage.setItem(storageKey, JSON.stringify(next)); } catch { /* private mode */ }
    return next;
  };

  // The step is in the address, so the phone's own Back goes to the question before.
  const steps = setupSteps(draft);
  const open = firstOpenStep(draft, today);
  const asked = query.get("step");
  const editing = query.get("edit") === "1";
  const reachable = (screen: string | null): screen is Screen => {
    if (screen === "check") return open === null;
    const index = steps.indexOf(screen as SetupStep);
    return index >= 0 && (open === null || index <= steps.indexOf(open));
  };
  // Without a step in the address (or with one not reached yet) the first open question is written there, once: worked out
  // on every render instead, the screen would jump ahead as soon as an answer is tapped, before "Continue".
  const screen: Screen | null = restored && reachable(asked) ? asked : null;
  const go = (target: Screen, options: { edit?: boolean; replace?: boolean } = {}) => {
    const params = new URLSearchParams(window.location.search);
    params.set("step", target);
    if (options.edit) params.set("edit", "1"); else params.delete("edit");
    window.history[options.replace ? "replaceState" : "pushState"](null, "", `?${params}`);
    setErrors({});
  };

  useEffect(() => {
    if (restored && screen === null) go(open ?? "check", { replace: true });
  }, [restored, screen]);

  const onHeadingScreen = screen === "check";
  useEffect(() => {
    if (!onHeadingScreen) return;
    headingRef.current?.focus();
    window.scrollTo?.({ top: 0 });
  }, [onHeadingScreen]);

  /** On to the next question, worked out on the draft just written and not on the one before it. */
  const goOn = (from: SetupStep, answers: SetupDraft) => {
    const left = firstOpenStep(answers, today);
    if (editing) { go(left ?? "check", { edit: left !== null }); return; }
    const order = setupSteps(answers);
    go(order[order.indexOf(from) + 1] ?? "check");
  };

  const next = () => {
    if (screen === null || screen === "check") return;
    const usual = USUAL[screen];
    const answers = usual && draft[screen as "yearEnd" | "gstScheme" | "gstFrequency"] === "" ? change(usual) : draft;
    const found = setupErrors(screen, answers, today);
    if (Object.keys(found).length > 0) {
      flushSync(() => setErrors(found));
      const form = document.querySelector<HTMLFormElement>("form[data-guided-step]");
      if (form) focusFirstInvalid(form);
      return;
    }
    goOn(screen, answers);
  };

  const later = () => {
    document.cookie = `${SETUP_LATER_COOKIE}=1; path=${path}; max-age=${SETUP_LATER_SECONDS}; samesite=lax`;
    router.push(localeHref(path, locale));
  };

  const save = async () => {
    setSaving(true);
    setSaveError(null);
    const failures = profileCopy.errors as Record<string, string>;
    try {
      const response = await fetch(`/api/businesses/${businessId}/profile`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(setupRequest(draft, numbers, { today, answered })) });
      if (!response.ok) {
        const code = ((await response.json().catch(() => null)) as { error?: { code?: string } } | null)?.error?.code ?? "";
        setSaveError(labelFrom(failures, code, failures._unknown));
        setSaving(false);
        return;
      }
    } catch {
      setSaveError(failures._unknown);
      setSaving(false);
      return;
    }
    try { window.localStorage.removeItem(storageKey); } catch { /* private mode */ }
    // `saving` stays on until the last page is there.
    router.replace(localeHref(`${path}/setup?done=1`, locale));
  };

  const monthNames = useMemo(() => {
    const format = new Intl.DateTimeFormat(locale === "es" ? "es-ES" : "en-GB", { month: "long", timeZone: "UTC" });
    return Array.from({ length: 12 }, (_, index) => format.format(new Date(Date.UTC(2024, index, 1))));
  }, [locale]);

  const errorText = (field: string) => (errors[field] ? copy.errors[errors[field]] : null);
  const optionsOf = (step: "legalForm" | "activity" | "yearEnd" | "gst" | "gstScheme" | "gstFrequency" | "employer") => copy.steps[step].options as Record<string, { label: string; description: string }>;
  const cards = (step: Parameters<typeof optionsOf>[0], order: readonly string[] = Object.keys(optionsOf(step))): ChoiceCardOption[] => order.map((value) => ({ value, label: optionsOf(step)[value].label, description: optionsOf(step)[value].description || undefined }));
  const chosenLabel = (step: Parameters<typeof optionsOf>[0]) => optionsOf(step)[draft[step]]?.label ?? "";
  const unsupported = unsupportedBy(draft);
  const unsupportedNotice = unsupported === null ? null : (
    <Notice tone="warning" title={copy.steps.special.noticeTitle}>
      <p className={home.text}>{profileCopy.unsupported[unsupported]}</p>
      <p className={home.text}>{profileCopy.page.unsupportedHelp}</p>
    </Notice>
  );

  if (screen === null) return <LoadingState label={copy.home.title} />;

  if (screen === "check") {
    const row = (step: SetupStep, key: string, label: string, value: string): CheckAnswerRow => ({
      key, label, value, missingText: common.notGiven, changeText: common.change, changeLabel: label, onChange: () => go(step, { edit: true }),
    });
    const when = (day: string) => formatDate(day, locale);
    const yearEnd = draft.yearEnd === "other" ? fillText(copy.check.yearEndValue, { day: draft.yearEndDay, month: monthNames[Number(draft.yearEndMonth) - 1] }) : chosenLabel("yearEnd");
    const has = (step: SetupStep) => steps.includes(step);
    const groups = [
      { title: copy.check.groups.business, rows: [
        row("legalForm", "legalForm", copy.steps.legalForm.label, chosenLabel("legalForm")),
        ...(has("activity") ? [row("activity", "activity", copy.steps.activity.label, chosenLabel("activity")), row("yearEnd", "yearEnd", copy.steps.yearEnd.label, yearEnd)] : []),
        row("special", "special", copy.steps.special.label, draft.special?.map((key) => copy.steps.special.options[key]).join(". ") || copy.check.none),
      ] },
      { title: copy.check.groups.gst, rows: [
        row("gst", "gst", copy.steps.gst.label, chosenLabel("gst")),
        ...(has("gstLetter") ? [row("gstLetter", "gstFrom", copy.steps.gstLetter.dateLabel, when(draft.gstFrom)), row("gstLetter", "gstNumber", copy.steps.gstLetter.numberLabel, numbers.gstNumber), row("gstScheme", "gstScheme", copy.steps.gstScheme.label, chosenLabel("gstScheme"))] : []),
        ...(has("gstFrequency") ? [row("gstFrequency", "gstFrequency", copy.steps.gstFrequency.label, chosenLabel("gstFrequency"))] : []),
      ] },
      { title: copy.check.groups.people, rows: [
        row("employer", "employer", copy.steps.employer.label, chosenLabel("employer")),
        ...(has("employerFrom") ? [row("employerFrom", "employerFrom", copy.steps.employerFrom.dateLabel, when(draft.employerFrom))] : []),
      ] },
      { title: copy.check.groups.numbers, rows: [
        row("numbers", "tin", copy.steps.numbers.tinLabel, numbers.tin),
        ...(needsBusinessReference(draft) ? [row("numbers", "employerReference", copy.steps.numbers.referenceLabel, numbers.employerReference)] : []),
      ] },
    ];
    return (
      <div className={`${flow.flow} ${flow.task}`}>
        <div className="lh-page-header">
          <button type="button" className={`lh-back ${own.backButton}`} onClick={() => go("numbers", { replace: true })}>{`‹ ${common.back}`}</button>
          <h1 className="lh-page-title" ref={headingRef} tabIndex={-1}>{copy.check.title}</h1>
          <p className="lh-page-description">{copy.check.lead}</p>
        </div>
        <CheckAnswers groups={groups} />
        {saveError ? <Notice tone="error" title={copy.check.errorTitle}>{saveError}</Notice> : null}
        <StickyActions footer={<Button variant="quiet" disabled={saving} onClick={later}>{common.later}</Button>}>
          <Button variant="primary" fullWidth busy={saving} busyLabel={common.saving} onClick={() => void save()}>{copy.check.save}</Button>
        </StickyActions>
      </div>
    );
  }

  const index = steps.indexOf(screen);
  const text = copy.steps[screen];
  const reference = needsBusinessReference(draft);
  const where = screen === "gst" ? fillText(copy.steps.gst.where, { limit: formatMoney(gstLimitPence).replace(/\.00$/, "") }) : screen === "numbers" && reference ? copy.steps.numbers.whereReference : text.where;
  // An answer being changed goes back to the check, unless it opened new questions: then the check cannot open yet.
  const backToCheck = editing && open === null;
  const noneTicked = screen === "special" && !draft.special?.length;
  const goBack = () => go(backToCheck ? "check" : steps[index - 1], { replace: true });

  const choice = (step: Parameters<typeof optionsOf>[0], headingId: string, hintId: string | undefined, options = cards(step), after?: Partial<Record<string, React.ReactNode>>) => (
    <ChoiceCards name={`setup-${step}`} labelledBy={headingId} describedBy={hintId} value={draft[step] || USUAL[step]?.[step] || ""} options={options} error={errorText(step)} after={after} onChange={(value) => change({ [step]: value })} />
  );

  const control = (headingId: string, hintId: string | undefined) => {
    switch (screen) {
      case "activity": return choice("activity", headingId, hintId, cards("activity", SETUP_ACTIVITIES), {
        financial_services: unsupportedNotice,
        utilities: unsupportedNotice,
        jersey_rent_property: unsupportedNotice,
      });
      case "yearEnd": return choice("yearEnd", headingId, hintId, undefined, {
        other: (
          <div className={own.yearEnd}>
            <Field label={copy.steps.yearEnd.day}>
              {(field) => (
                <Select {...field} value={draft.yearEndDay} onChange={(event) => change({ yearEndDay: event.target.value })}>
                  {Array.from({ length: daysInMonth(Number(draft.yearEndMonth)) }, (_, day) => <option key={day + 1} value={String(day + 1)}>{day + 1}</option>)}
                </Select>
              )}
            </Field>
            <Field label={copy.steps.yearEnd.month}>
              {(field) => (
                <Select {...field} value={draft.yearEndMonth} onChange={(event) => change({ yearEndMonth: event.target.value, yearEndDay: String(Math.min(Number(draft.yearEndDay), daysInMonth(Number(event.target.value)))) })}>
                  {monthNames.map((name, month) => <option key={name} value={String(month + 1)}>{name}</option>)}
                </Select>
              )}
            </Field>
          </div>
        ),
      });
      case "gstLetter": return (
        <>
          <Field label={copy.steps.gstLetter.dateLabel} error={errorText("gstFrom")}>
            {(field) => <DateQuick {...field} value={draft.gstFrom} shortcuts={[]} enterKeyHint="next" onChange={(gstFrom) => change({ gstFrom })} />}
          </Field>
          <Field label={copy.steps.gstLetter.numberLabel} hint={copy.steps.gstLetter.numberHint} optional>
            {(field) => <TextInput {...field} inputMode="numeric" autoComplete="off" maxLength={100} enterKeyHint="next" value={numbers.gstNumber} onChange={(event) => setNumbers({ ...numbers, gstNumber: event.target.value })} />}
          </Field>
        </>
      );
      case "employerFrom": return (
        <Field label={copy.steps.employerFrom.dateLabel} error={errorText("employerFrom")}>
          {(field) => <DateQuick {...field} value={draft.employerFrom} shortcuts={[{ label: messages[locale].capture.dates.today, value: today }]} enterKeyHint="next" onChange={(employerFrom) => change({ employerFrom })} />}
        </Field>
      );
      case "special": {
        const cases = specialCasesFor(draft);
        const toggle = (key: SpecialCase, on: boolean) => {
          const chosen = cases.filter((item) => (item === key ? on : draft.special?.includes(item)));
          change({ special: chosen.length > 0 ? chosen : null });
        };
        const error = errorText("special");
        return (
          <fieldset className={own.plainFieldset} aria-labelledby={headingId} aria-describedby={[hintId, error ? "setup-special-error" : null].filter(Boolean).join(" ") || undefined}>
            <div className={own.checkRow}>
              {cases.map((key, position) => (
                <label className="lh-choice" key={key}>
                  <input type="checkbox" checked={draft.special?.includes(key) ?? false} aria-invalid={error && position === 0 ? true : undefined} onChange={(event) => toggle(key, event.target.checked)} />
                  <span>{copy.steps.special.options[key]}</span>
                </label>
              ))}
            </div>
            {error ? <p className="lh-field-error" id="setup-special-error" role="alert"><span>{error}</span></p> : null}
            {draft.special?.length ? unsupportedNotice : null}
          </fieldset>
        );
      }
      case "numbers": return (
        <>
          <Field label={copy.steps.numbers.tinLabel} optional>
            {(field) => <TextInput {...field} inputMode="numeric" autoComplete="off" maxLength={100} enterKeyHint={reference ? "next" : "done"} value={numbers.tin} onChange={(event) => setNumbers({ ...numbers, tin: event.target.value })} />}
          </Field>
          {reference ? (
            <Field label={copy.steps.numbers.referenceLabel} optional>
              {(field) => <TextInput {...field} autoComplete="off" autoCapitalize="characters" spellCheck={false} maxLength={100} enterKeyHint="done" value={numbers.employerReference} onChange={(event) => setNumbers({ ...numbers, employerReference: event.target.value })} />}
            </Field>
          ) : null}
          <p className={home.muted}>{copy.steps.numbers.private}</p>
        </>
      );
      default: return choice(screen, headingId, hintId);
    }
  };

  return (
    <div className={`${flow.flow} ${flow.task}`}>
      <GuidedStep
        step={editing ? 1 : index + 1}
        steps={editing ? 1 : steps.length}
        stepKey={screen}
        title={text.question}
        hint={text.hint}
        onBack={backToCheck || index > 0 ? goBack : undefined}
        // With nothing ticked there is one answer to give, and the button says it.
        onContinue={noneTicked ? () => goOn("special", change({ special: [] })) : next}
        continueLabel={noneTicked ? copy.steps.special.none : undefined}
        onLater={editing ? undefined : later}
        optionalSkipLabel={screen === "numbers" && !editing && Object.values(numbers).every((value) => value.trim() === "") ? copy.steps.numbers.skip : undefined}
        onSkip={() => go("check")}
      >
        {({ headingId, hintId }) => (
          <>
            {control(headingId, hintId)}
            {/* Keyed: help opened for one question must not stay open on the next. */}
            <WhereToFind key={screen} text={where} link={LINKS[screen] ? { href: LINKS[screen], label: copy.officialLink } : undefined} />
          </>
        )}
      </GuidedStep>
    </div>
  );
}
