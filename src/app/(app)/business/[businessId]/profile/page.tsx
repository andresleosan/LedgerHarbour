"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { use, useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import { flushSync } from "react-dom";

import { messages } from "@/i18n/config";
import type { FinancialYear } from "@/modules/accounting/money-repository";
import { localeHref } from "@/modules/experience/ui/format";
import { ASKED_DATE, datedAnswers, gstDetailsFrom, heldSince, plannedFact, proposedDate, sensibleDate, shownFact, type DatedFact } from "@/modules/experience/ui/profile-dates";
import { daysInMonth, normalizeLeadDays, planProfileSave, REMOVE_MARKER } from "@/modules/experience/ui/profile-save";
import { formatPence, parsePounds } from "@/modules/accounting/money";
import { BOOLEAN_ANSWERS, COMPANY_ACTIVITIES, TAKINGS_METHODS, type Answers } from "@/modules/profile/answers";
import { IDENTIFIER_KINDS, type IdentifierKind } from "@/modules/profile/identifier-kinds";
import type { ProfileView } from "@/modules/profile/service";
import { EMPTY_DRAFT, SPECIAL_CASES, specialCasesFor, type SpecialCase } from "@/modules/profile/setup";
import { formatDate } from "@/ui/format";
import { labelFrom } from "@/ui/labels/human-label";
import { AmountInput, Button, ButtonLink, EmptyState, ErrorState, Field, focusFirstInvalid, LoadingState, Notice, PageHeader, Row, Rows, Select, TextInput, useConfirm, useToast } from "@/ui/primitives";
import { useCanEdit } from "@/ui/shell/viewer-context";
import { useUrlLocale } from "@/ui/useUrlLocale";

import compact from "../calendar/compact.module.css";
import styles from "./profile.module.css";

const SELECTS = { legal_form: ["sole_trader", "company", "partnership"], gst_scheme: ["invoice", "cash", "retail", "annual"], gst_frequency: ["quarterly", "monthly"], company_activity: [...COMPANY_ACTIVITIES] } as const;
const DATES = ["start_date", "incorporation_date", "business_name_renewal_date", "business_licence_renewal_date"] as const;
type FoldId = "identifiers" | "limits" | "reminders" | "unused";
/** The answers the app works with first: they stand at the top, as a question while they are missing and as a line once answered. */
const MAIN_KEYS = ["legal_form", "trading_name", "gst_registered", "gst_scheme", "gst_frequency", "employer", "company_activity", "retail_business", "retail_turnover_pence", "business_licence_renewal_date"];
const REMINDER_KEYS = ["business_licence", "business_licence_renewal_date", "business_name_renewal_date", "reminder_lead_days", "gst_customs_approved"];
/** A tax residence is asked the other way round: the case is not living in Jersey. */
const caseKey = (item: SpecialCase): string => (item === "not_jersey_resident" ? "jersey_resident" : item);
const caseYes = (item: SpecialCase) => (item === "not_jersey_resident" ? "false" : "true");
const caseNo = (item: SpecialCase) => (item === "not_jersey_resident" ? "true" : "false");
const LIMIT_KEYS = new Set(SPECIAL_CASES.map(caseKey));
/** The fold that holds the field of an answer; none for the ones at the top. */
function foldOf(key: string): FoldId | null {
  if (LIMIT_KEYS.has(key)) return "limits";
  if (REMINDER_KEYS.includes(key)) return "reminders";
  return MAIN_KEYS.includes(key) || key === "yearEndDay" ? null : "unused";
}
const LEAD_DAYS = /^\d{1,3}(,\d{1,3}){0,5}$/;

/** `block`: the part of the page that was being saved. */
type SaveNotice = { block: string; tone: "error" | "info"; title?: string; text?: string };
/** `keep`: an answer whose change saved for a later day is called off. `drop`: answers half written that no longer apply. */
type SaveOptions = { withYearEnd?: boolean; numbers?: Partial<Record<IdentifierKind, string>>; keep?: string; drop?: readonly string[] };

const fill = (text: string, values: Record<string, string | number>) => text.replace(/\{(\w+)\}/g, (match, key: string) => (key in values ? String(values[key]) : match));

/** The sentence for a failed request: from the error code when there is one, never the code itself. */
async function failureText(response: Response | null, errors: Record<string, string>): Promise<string> {
  if (!response) return errors._unknown;
  const code = (await response.json().catch(() => null) as { error?: { code?: string } } | null)?.error?.code;
  if (code) return labelFrom(errors, code, errors._unknown);
  return response.status === 403 ? errors.INSUFFICIENT_CAPABILITY : errors._unknown;
}

/** The answers the page shows: each one in force today or, if there is none yet, the first one to come. */
function shownAnswers(facts: readonly DatedFact[], today: string): Answers {
  return Object.fromEntries([...new Set(facts.map((fact) => fact.key))].map((key) => [key, shownFact(facts, key, today)!.value]));
}

/** The stored retail turnover is pence; the form asks in pounds. */
function toForm(answers: Answers): Answers {
  const turnover = answers.retail_turnover_pence;
  if (turnover === undefined || turnover === "") return { ...answers };
  try { return { ...answers, retail_turnover_pence: formatPence(Number(turnover)) }; } catch { return { ...answers, retail_turnover_pence: "" }; }
}

function sameAnswers(a: Answers, b: Answers): boolean {
  const left = a as Record<string, string | undefined>;
  const right = b as Record<string, string | undefined>;
  for (const key of new Set([...Object.keys(left), ...Object.keys(right)])) if ((left[key] ?? "") !== (right[key] ?? "")) return false;
  return true;
}

const same = (a: string | undefined, b: string | undefined) => (a ?? "") === (b ?? "");
const without = <T,>(record: Record<string, T>, keys: readonly string[]): Record<string, T> => Object.fromEntries(Object.entries(record).filter(([key]) => !keys.includes(key)));

export default function ProfilePage({ params }: { params: Promise<{ businessId: string }> }) {
  const { businessId } = use(params);
  const { locale } = useUrlLocale();
  const router = useRouter();
  const toast = useToast();
  const confirm = useConfirm();
  const copy = messages[locale].profile;
  const common = messages[locale].experience.common;
  const page = copy.page;
  const errorTexts = copy.errors as Record<string, string>;
  const api = `/api/businesses/${businessId}/profile`;
  const dashboard = localeHref(`/business/${businessId}`, locale);
  const calendar = localeHref(`/business/${businessId}/calendar`, locale);
  const today = new Date().toISOString().slice(0, 10);
  const missingRef = useRef<HTMLElement>(null);
  const resultRef = useRef<HTMLDivElement>(null);
  const [view, setView] = useState<ProfileView | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "forbidden" | "error">("loading");
  const [baseline, setBaseline] = useState<Answers>({});
  const [values, setValues] = useState<Answers>({});
  /** The dates the owner has touched; the others are proposed. */
  const [since, setSince] = useState<Record<string, string>>({});
  const [dating, setDating] = useState<Record<string, boolean>>({});
  const [yearEnd, setYearEnd] = useState({ month: "12", day: "31" });
  const [identifiers, setIdentifiers] = useState<Partial<Record<IdentifierKind, string>>>({});
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  /** Answered things the owner has asked to change: a field again until they are saved. */
  const [changing, setChanging] = useState<Record<string, boolean>>({});
  const [opened, setOpened] = useState<Record<string, boolean>>({});
  const [notice, setNotice] = useState<SaveNotice | null>(null);
  const [saving, setSaving] = useState<string | null>(null);
  /** The last day of the open year, when it is not the year end just saved. */
  const [openYearEnd, setOpenYearEnd] = useState<string | null>(null);

  const apply = (loaded: ProfileView) => {
    const form = toForm(shownAnswers(loaded.facts, today));
    setView(loaded);
    setBaseline(form);
    setValues(form);
    setYearEnd({ month: String(loaded.profile.yearEnd.month), day: String(loaded.profile.yearEnd.day) });
    setIdentifiers({});
    setSince({});
    setDating({});
    setFieldErrors({});
    setChanging({});
    setState("ready");
  };

  const load = async () => {
    try {
      const response = await fetch(api);
      if (response.status === 403 || response.status === 404) { setState("forbidden"); return; }
      if (!response.ok) throw new Error();
      apply(await response.json() as ProfileView);
    } catch {
      setState("error");
    }
  };
  useEffect(() => { void load(); }, [businessId]);

  const valueOf = (key: string) => (values as Record<string, string | undefined>)[key] ?? "";
  const facts: readonly DatedFact[] = view?.facts ?? [];
  const stored = shownAnswers(facts, today) as Record<string, string | undefined>;
  const storedOf = (key: string) => stored[key] ?? "";
  const differs = (key: string) => !same(valueOf(key), (baseline as Record<string, string | undefined>)[key]);
  /** The answer the rest of the page follows: one being changed in its own row does not count until it is saved. */
  const settled = (key: string) => (changing[key] ? storedOf(key) : valueOf(key));
  const touch = () => setNotice(null);
  const setMany = (changes: Record<string, string>) => {
    touch();
    const keys = Object.keys(changes);
    setValues((current) => ({ ...current, ...changes }));
    // Another answer, another date to propose.
    setSince((current) => without(current, keys));
    setDating((current) => without(current, keys));
    setFieldErrors((current) => without(current, [...keys, ...keys.map((key) => `since:${key}`)]));
  };
  const set = (key: string, value: string) => setMany({ [key]: value });
  const setDate = (keys: readonly string[], day: string) => {
    touch();
    setSince((current) => ({ ...current, ...Object.fromEntries(keys.map((key) => [key, day])) }));
    setFieldErrors((current) => without(current, keys.map((key) => `since:${key}`)));
  };
  const dateOf = (key: string): string => since[key] ?? proposedDate(key, valueOf(key), facts, today, key !== "gst_registered" && settled("gst_registered") === "true" ? dateOf("gst_registered") : "");

  const dirty = view !== null && (!sameAnswers(values, baseline) || Object.keys(since).length > 0
    || Number(yearEnd.month) !== view.profile.yearEnd.month || Number(yearEnd.day) !== view.profile.yearEnd.day
    || Object.values(identifiers).some((value) => value !== undefined && value !== ""));

  useEffect(() => {
    if (!dirty) return undefined;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ""; };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  const monthNames = useMemo(() => {
    const format = new Intl.DateTimeFormat(locale === "es" ? "es-ES" : "en-GB", { month: "long", timeZone: "UTC" });
    return Array.from({ length: 12 }, (_, index) => format.format(new Date(Date.UTC(2024, index, 1))));
  }, [locale]);

  const fieldLabels = page.fields as Record<string, string>;
  const optionLabels = page.options as unknown as Record<string, Record<string, string>>;
  const identifierLabels = page.identifierLabels as Record<string, string>;

  /** Shows the errors, opens the fold that holds them, and only then moves focus to the first one. */
  const reveal = (form: HTMLFormElement, errors: Record<string, string>) => {
    const open: Record<string, boolean> = {};
    for (const key of Object.keys(errors)) { const fold = foldOf(key.replace("since:", "")); if (fold) open[fold] = true; }
    flushSync(() => {
      setFieldErrors(errors);
      setOpened((current) => ({ ...current, ...open }));
    });
    focusFirstInvalid(form);
  };

  const cancelRow = (block: string, keys: readonly string[]) => {
    flushSync(() => {
      setMany(Object.fromEntries(keys.map((key) => [key, (baseline as Record<string, string | undefined>)[key] ?? ""])));
      if (block === "yearEnd" && view) setYearEnd({ month: String(view.profile.yearEnd.month), day: String(view.profile.yearEnd.day) });
      if (block.startsWith("id:")) setIdentifiers((current) => without(current as Record<string, string>, [block.slice(3)]));
      setFieldErrors((current) => without(current, ["yearEndDay"]));
      setChanging((current) => without(current, [block]));
    });
    focusRow(block);
  };
  const focusRow = (block: string) => document.querySelector<HTMLElement>(`[data-testid="answer-${block}"] .lh-row-end button`)?.focus();

  /** Puts what came back on the page without touching what another block still has half written. */
  const applySaved = (saved: ProfileView, keys: readonly string[], options: SaveOptions) => {
    const form = toForm(shownAnswers(saved.facts, today)) as Record<string, string | undefined>;
    const kept = [...new Set([...Object.keys(values), ...Object.keys(form)])].filter((key) => !keys.includes(key) && !options.drop?.includes(key) && differs(key));
    const yearEndHeld = !options.withYearEnd && view !== null && (Number(yearEnd.month) !== view.profile.yearEnd.month || Number(yearEnd.day) !== view.profile.yearEnd.day);
    setView(saved);
    setBaseline(form as Answers);
    setValues({ ...form, ...Object.fromEntries(kept.map((key) => [key, valueOf(key)])) } as Answers);
    if (!yearEndHeld) setYearEnd({ month: String(saved.profile.yearEnd.month), day: String(saved.profile.yearEnd.day) });
    setIdentifiers((current) => without(current as Record<string, string>, Object.keys(options.numbers ?? {})));
    setSince((current) => without(current, keys));
    setDating((current) => without(current, keys));
    setFieldErrors({});
  };

  /** Year end only: an open year keeps its own dates, so the owner is told when they no longer match. */
  const checkOpenYear = async (saved: ProfileView) => {
    try {
      const response = await fetch(`/api/businesses/${businessId}/financial-years`);
      if (!response.ok) return;
      const open = (await response.json() as FinancialYear[]).find((year) => year.status === "open");
      const { month, day } = saved.profile.yearEnd;
      const expected = open ? Math.min(day, new Date(Date.UTC(Number(open.endDate.slice(0, 4)), month, 0)).getUTCDate()) : 0;
      setOpenYearEnd(open && (Number(open.endDate.slice(5, 7)) !== month || Number(open.endDate.slice(8, 10)) !== expected) ? open.endDate : null);
    } catch { /* Only a hint: the year end is saved. */ }
  };

  /** Saves one block: its own answers, each with its date, and nothing of the others. */
  const save = async (block: string, keys: readonly string[], form: HTMLFormElement, options: SaveOptions = {}) => {
    if (!view || saving) return;
    setNotice(null);

    const errors: Record<string, string> = {};
    const day = Number(yearEnd.day);
    if (options.withYearEnd && (!Number.isInteger(day) || day < 1 || day > daysInMonth(Number(yearEnd.month)))) errors.yearEndDay = errorTexts.INVALID_RANGE;
    if (keys.includes("reminder_lead_days")) {
      const leadDays = normalizeLeadDays(valueOf("reminder_lead_days"));
      if (leadDays !== "" && !LEAD_DAYS.test(leadDays)) errors.reminder_lead_days = page.reminderError;
    }
    let turnover = "";
    if (keys.includes("retail_turnover_pence") && valueOf("retail_turnover_pence") !== "") {
      try {
        const pence = parsePounds(valueOf("retail_turnover_pence"));
        if (pence < 0) throw new RangeError("negative");
        turnover = String(pence);
      } catch { errors.retail_turnover_pence = page.turnoverError; }
    }
    if (Object.keys(errors).length > 0) { reveal(form, errors); return; }

    const only = (from: (key: string) => string) => Object.fromEntries(keys.map((key) => [key, from(key)])) as Answers;
    const plan = planProfileSave({
      stored: only(storedOf),
      values: only((key) => (key === "retail_turnover_pence" ? turnover : valueOf(key))),
      storedYearEnd: view.profile.yearEnd,
      yearEnd: options.withYearEnd ? yearEnd : { month: String(view.profile.yearEnd.month), day: String(view.profile.yearEnd.day) },
      identifiers: options.numbers ?? {},
      effectiveFrom: today,
    });

    if (plan.blocked.length > 0) {
      flushSync(() => setNotice({ block, tone: "error", title: page.notSavedTitle }));
      reveal(form, Object.fromEntries(plan.blocked.map((key) => [key, key === "takings_methods" ? page.cannotClearTakings : page.cannotClear])));
      return;
    }

    const sent = plan.body.answers.map(({ key, value }) => ({ key, value }));
    for (const key of ["gst_registered", "employer"]) {
      if (keys.includes(key) && !sent.some((answer) => answer.key === key) && storedOf(key) === "true" && dateOf(key) !== heldSince(facts, key, today)) sent.push({ key, value: "true" });
    }
    for (const { key } of sent) if (!sensibleDate(dateOf(key), today)) errors[`since:${key}`] = page.sinceError;
    if (Object.keys(errors).length > 0) { reveal(form, errors); return; }

    const now = options.keep ? shownFact(facts, options.keep, today) : null;
    const calledOff = now ? facts.filter((fact) => fact.key === now.key && fact.effectiveFrom > today && fact.effectiveFrom > now.effectiveFrom && fact.value !== now.value).map((fact) => ({ key: now.key, value: now.value, effectiveFrom: fact.effectiveFrom })) : [];

    if (sent.length === 0 && plan.sent === 0 && calledOff.length === 0) {
      if (changing[block]) cancelRow(block, keys); else setNotice({ block, tone: "info", text: page.nothingChanged });
      return;
    }

    if (plan.removed.length > 0) {
      const labels = plan.removed.map((kind) => labelFrom(identifierLabels, kind, kind)).join(", ");
      const confirmed = await confirm({ title: fill(page.removeConfirmTitle, { labels }), body: page.removeConfirmBody, confirmLabel: page.removeConfirm, cancelLabel: page.removeCancel, tone: "danger" });
      if (!confirmed) return;
    }

    // `legal_form` goes last: it is what marks the business as set up.
    const answers = [...sent].sort((a, b) => Number(a.key === "legal_form") - Number(b.key === "legal_form")).flatMap(({ key, value }) => datedAnswers(key, value, dateOf(key), facts, today));
    if (sent.some((answer) => answer.key === "gst_registered" && answer.value === "true")) {
      answers.unshift(...gstDetailsFrom(dateOf("gst_registered"), facts).filter((detail) => !sent.some((answer) => answer.key === detail.key)));
    }

    answers.push(...calledOff);

    setSaving(block);
    try {
      const response = await fetch(api, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...plan.body, answers }) });
      if (!response.ok) {
        setNotice({ block, tone: "error", title: page.saveErrorTitle, text: await failureText(response, errorTexts) });
        return;
      }
      const saved = await response.json() as ProfileView;
      const dates = [...new Set(sent.map(({ key }) => dateOf(key)))];
      const known = sent.some(({ key }) => storedOf(key) !== "") && dates.length === 1;
      const values = { count: sent.length, date: known ? formatDate(dates[0], locale) : "" };
      const decides = options.withYearEnd || calledOff.length > 0 || sent.some(({ key }) => MAIN_KEYS.includes(key) || LIMIT_KEYS.has(key));
      const shown = shownAnswers(saved.facts, today) as Record<string, string | undefined>;
      const hidden = sent.find(({ key, value }) => foldOf(key) !== null && shown[key] !== value);
      const row = changing[block];
      flushSync(() => {
        applySaved(saved, options.keep ? [...keys, options.keep] : keys, options);
        setChanging((current) => without(current, [block]));
        setNotice(hidden ? { block, tone: "info", text: fill(page.savedNotShown, { date: formatDate(dateOf(hidden.key), locale) }) } : null);
        setSaving(null);
      });
      toast.show({
        message: known ? fill(sent.length === 1 ? page.savedOne : page.savedCount, values) : page.saved,
        ...(decides ? { action: { label: page.seeDates, run: () => router.push(calendar) } } : {}),
      });
      if (row) focusRow(block);
      else if (block === "missing") (missingRef.current?.querySelector<HTMLElement>("input, select") ?? resultRef.current)?.focus();
      if (options.withYearEnd) void checkOpenYear(saved);
    } catch {
      setNotice({ block, tone: "error", title: page.saveErrorTitle, text: errorTexts._unknown });
    } finally {
      setSaving(null);
    }
  };

  const dateInput = (keys: readonly string[], label: string, hint?: string) => (
    <Field label={label} hint={hint} error={keys.map((key) => fieldErrors[`since:${key}`]).find(Boolean) ?? null}>
      {(control) => <TextInput {...control} type="date" value={dateOf(keys[0])} onChange={(event) => setDate(keys, event.target.value)} />}
    </Field>
  );

  /** From when a changed answer counts, with a way to say another day. */
  const appliesFrom = (keys: readonly string[]) => {
    if (keys.some((key) => dating[key] || fieldErrors[`since:${key}`])) return dateInput(keys, page.dateLabel, keys[0] === "gst_scheme" || keys[0] === "gst_frequency" ? page.periodHint : undefined);
    const day = dateOf(keys[0]);
    const text = day === today ? page.appliesToday : keys[0] === "gst_scheme" || keys[0] === "gst_frequency" ? page.appliesPeriod : page.applies;
    return (
      <p className={styles.applies}>
        <span>{fill(text, { date: formatDate(day, locale) })}</span>
        <Button variant="quiet" onClick={() => setDating((current) => ({ ...current, ...Object.fromEntries(keys.map((key) => [key, true])) }))}>{page.changeDate}</Button>
      </p>
    );
  };

  /** What goes under a field about its date: asked when only the owner knows it, said when the answer changes, nothing otherwise. */
  const dateBlock = (key: string): ReactNode => {
    const value = valueOf(key);
    if (value === "") return null;
    if (!ASKED_DATE.has(key)) return storedOf(key) !== "" && differs(key) ? appliesFrom([key]) : null;
    const unchanged = value === storedOf(key);
    if (key === "legal_form") return storedOf(key) === "" || unchanged ? null : dateInput([key], page.sinceForm, page.sinceFormHint);
    if (value === "false") return storedOf(key) === "" || unchanged ? null : dateInput([key], page.sinceNo, page.sinceNoHint);
    const held = heldSince(facts, key, today);
    const later = unchanged && held !== null && dateOf(key) > held;
    return key === "gst_registered"
      ? dateInput([key], page.sinceGst, later ? page.sinceLater : page.sinceGstHint)
      : dateInput([key], page.sinceEmployer, later ? page.sinceLater : page.sinceEmployerHint);
  };

  const renderKey = (key: string, hint?: string) => (
    <div className={`${styles.answer} ${key === "takings_methods" ? styles.spanBoth : ""}`} key={key}>
      {renderField(key, hint)}
      {key === "gst_registered" && valueOf(key) === "false" && (storedOf("gst_scheme") !== "" || storedOf("gst_frequency") !== "") && differs(key) ? <p className={styles.muted}>{page.gstKept}</p> : null}
      {dateBlock(key)}
    </div>
  );

  const renderField = (key: string, hint?: string) => {
    const label = fieldLabels[key];
    const error = fieldErrors[key] ?? null;
    const value = valueOf(key);
    if (key in SELECTS) {
      const options = SELECTS[key as keyof typeof SELECTS] as readonly string[];
      return (
        <Field label={label} hint={hint} error={error}>
          {(control) => (
            <Select {...control} value={value} onChange={(event) => set(key, event.target.value)}>
              {!storedOf(key) && <option value="">{page.options.bool.unset}</option>}
              {options.map((option) => <option key={option} value={option}>{optionLabels[key][option]}</option>)}
            </Select>
          )}
        </Field>
      );
    }
    if ((BOOLEAN_ANSWERS as readonly string[]).includes(key)) {
      return (
        <Field label={label} hint={hint} error={error}>
          {(control) => (
            <Select {...control} value={value} onChange={(event) => set(key, event.target.value)}>
              {!storedOf(key) && <option value="">{page.options.bool.unset}</option>}
              <option value="true">{page.options.bool.true}</option>
              <option value="false">{page.options.bool.false}</option>
            </Select>
          )}
        </Field>
      );
    }
    if ((DATES as readonly string[]).includes(key)) {
      return <Field label={label} hint={hint} error={error}>{(control) => <TextInput {...control} type="date" value={value} onChange={(event) => set(key, event.target.value)} />}</Field>;
    }
    if (key === "takings_methods") {
      const chosen = new Set(value.split(",").filter(Boolean));
      return (
        <fieldset className={styles.plainFieldset}>
          <legend className={styles.subLegend}>{label}</legend>
          <div className={styles.checkRow}>
            {TAKINGS_METHODS.map((method, index) => (
              <label className="lh-choice" key={method}>
                <input
                  type="checkbox"
                  checked={chosen.has(method)}
                  aria-invalid={index === 0 && error ? true : undefined}
                  aria-describedby={index === 0 && error ? "takings-error" : undefined}
                  onChange={(event) => {
                    const next = new Set(chosen);
                    if (event.target.checked) next.add(method); else next.delete(method);
                    set(key, [...next].join(","));
                  }}
                />
                <span>{labelFrom(optionLabels.takings_methods, method, method)}</span>
              </label>
            ))}
          </div>
          {error && <p className="lh-field-error" id="takings-error" role="alert"><span>{error}</span></p>}
        </fieldset>
      );
    }
    if (key === "trading_name") {
      return <Field label={label} hint={hint} error={error}>{(control) => <TextInput {...control} maxLength={200} value={value} onChange={(event) => set(key, event.target.value)} />}</Field>;
    }
    if (key === "retail_turnover_pence") {
      return <Field label={label} hint={hint} error={error}>{(control) => <AmountInput {...control} value={value} onValueChange={(text) => set(key, text)} />}</Field>;
    }
    if (key === "reminder_lead_days") {
      return (
        <Field label={label} hint={valueOf(key) === "" ? page.reminderHintNow : page.reminderHint} error={error}>
          {(control) => <TextInput {...control} inputMode="text" pattern="[0-9, ]*" value={value} onChange={(event) => set(key, event.target.value)} />}
        </Field>
      );
    }
    return null;
  };

  const yearEndFields = (
    <fieldset className={styles.plainFieldset}>
      <legend className="sr-only">{page.fields.yearEnd}</legend>
      <div className={styles.yearEnd}>
        <Field label={page.month}>
          {(control) => (
            <Select {...control} value={yearEnd.month} onChange={(event) => {
              touch();
              const month = event.target.value;
              setYearEnd((current) => ({ month, day: String(Math.min(Number(current.day), daysInMonth(Number(month)))) }));
              setFieldErrors((current) => { const next = { ...current }; delete next.yearEndDay; return next; });
            }}>
              {monthNames.map((name, index) => <option key={name} value={String(index + 1)}>{name}</option>)}
            </Select>
          )}
        </Field>
        <Field label={page.day} error={fieldErrors.yearEndDay ?? null}>
          {(control) => (
            <Select {...control} value={yearEnd.day} onChange={(event) => { touch(); setYearEnd((current) => ({ ...current, day: event.target.value })); setFieldErrors((current) => { const next = { ...current }; delete next.yearEndDay; return next; }); }}>
              {Array.from({ length: daysInMonth(Number(yearEnd.month)) }, (_, index) => <option key={index + 1} value={String(index + 1)}>{index + 1}</option>)}
            </Select>
          )}
        </Field>
      </div>
    </fieldset>
  );

  const canEdit = useCanEdit();
  const company = settled("legal_form") === "company";
  const annual = settled("gst_scheme") === "annual";

  /** Whether a question makes sense for this business as it stands on the page. */
  const applies = (key: string) => {
    switch (key) {
      // A trading name is only used on a self-employment return.
      case "trading_name": return !company;
      case "gst_scheme": return settled("gst_registered") === "true";
      case "gst_frequency": return settled("gst_registered") === "true" && !annual;
      case "company_activity": case "retail_business": return company || storedOf(key) !== "";
      case "retail_turnover_pence": return settled("retail_business") === "true";
      case "business_licence_renewal_date": return storedOf("business_licence") === "true" || storedOf(key) !== "";
      default: return true;
    }
  };
  const why = page.why as Record<string, string>;
  const main = MAIN_KEYS.filter(applies);
  const missing = main.filter((key) => storedOf(key) === "");
  const answered = main.filter((key) => storedOf(key) !== "");
  const reminders = REMINDER_KEYS.filter((key) => (key === "business_licence_renewal_date" ? !main.includes(key) && valueOf("business_licence") === "true" : key !== "gst_customs_approved" || settled("gst_registered") === "true"));
  const unused = [...(company ? ["trading_name"] : []), "start_date", "takings_methods", "stock_held", "vehicles", "home_use", ...["incorporation_date", "large_shareholders"].filter((key) => company || storedOf(key) !== "")];
  const undecided = ["gst_registered", "employer", ...(company ? ["company_activity"] : [])].some((key) => storedOf(key) === "");

  /** A stored answer in words, as its own field shows it. */
  const said = (key: string, value: string): string => {
    if (key in SELECTS) return labelFrom(optionLabels[key], value, value);
    if ((BOOLEAN_ANSWERS as readonly string[]).includes(key)) return value === "true" ? page.options.bool.true : page.options.bool.false;
    if (key === "retail_turnover_pence") return `£${formatPence(Number(value))}`;
    return (DATES as readonly string[]).includes(key) ? formatDate(value, locale) : value;
  };
  const saidWithDates = (key: string): string => {
    const shown = shownFact(facts, key, today)!;
    const value = said(key, shown.value);
    const from = shown.effectiveFrom > today
      ? fill(page.valueFrom, { value, date: formatDate(shown.effectiveFrom, locale) })
      : shown.value === "true" && (key === "gst_registered" || key === "employer")
        ? fill(page.valueSince, { value, date: formatDate(heldSince(facts, key, today)!, locale) }) : value;
    const next = plannedFact(facts, key, today);
    return next ? fill(page.valueThen, { value: from, next: said(key, next.value), date: formatDate(next.effectiveFrom, locale) }) : from;
  };

  const change = (block: string) => {
    flushSync(() => setChanging((current) => ({ ...current, [block]: true })));
    document.querySelector<HTMLElement>(`[data-testid="answer-${block}"] :is(input, select)`)?.focus();
  };
  const noticeFor = (block: string) => (notice?.block === block ? <Notice tone={notice.tone} title={notice.title}>{notice.text ?? null}</Notice> : null);
  const onSave = (block: string, keys: readonly string[], options?: SaveOptions) => (event: FormEvent<HTMLFormElement>) => { event.preventDefault(); void save(block, keys, event.currentTarget, options); };

  /** One answer: a line with «Change», and its own small form while it is being changed. */
  const answerRow = (block: string, label: string, value: string, field: ReactNode, keys: readonly string[], options: SaveOptions & { action?: string; remove?: IdentifierKind; after?: ReactNode } = {}) => {
    const { action = page.change, remove, after, ...saveOptions } = options;
    const planned = keys.length === 1 ? plannedFact(facts, keys[0], today) : null;
    return (
      <Row
        key={block}
        testId={`answer-${block}`}
        title={label}
        detail={<span className={styles.value}>{value}</span>}
        action={canEdit && !changing[block] ? <Button variant="quiet" onClick={() => change(block)}>{action}<span className="sr-only">: {label}</span></Button> : undefined}
        below={changing[block] ? (
          <form className={`${styles.rowForm} lh-measure`} noValidate onSubmit={onSave(block, keys, saveOptions)} onKeyDown={(event) => { if (event.key === "Escape" && saving === null) { event.preventDefault(); cancelRow(block, keys); } }}>
            {field}
            {noticeFor(block)}
            <div className="lh-actions">
              <Button type="submit" variant="primary" busy={saving === block} busyLabel={page.saving}>{page.save}</Button>
              <Button onClick={() => cancelRow(block, keys)} disabled={saving === block}>{page.cancel}</Button>
              {planned ? <Button variant="quiet" disabled={saving === block} onClick={(event) => void save(block, [], event.currentTarget.form!, { keep: keys[0] })}>{fill(page.keepAnswer, { date: formatDate(planned.effectiveFrom, locale) })}</Button> : null}
              {remove ? <Button variant="quiet" disabled={saving === block} onClick={(event) => void save(block, [], event.currentTarget.form!, { numbers: { [remove]: REMOVE_MARKER } })}>{page.identifierClear}<span className="sr-only">: {label}</span></Button> : null}
            </div>
          </form>
        ) : after}
      />
    );
  };

  const fold = (id: FoldId, children: ReactNode) => (
    <details className="lh-disclosure" key={id} open={opened[id] ?? false} onToggle={(event) => { const open = event.currentTarget.open; setOpened((current) => (current[id] === open ? current : { ...current, [id]: open })); }}>
      <summary>{page.sections[id]}</summary>
      {children}
    </details>
  );
  /** A fold whose fields are saved together. */
  const foldForm = (id: Exclude<FoldId, "identifiers">, keys: readonly string[], children: ReactNode) => fold(id, (
    <form className={styles.foldForm} noValidate onSubmit={onSave(id, keys)}>
      <fieldset className={styles.plainFieldset} disabled={!canEdit}>
        <legend className="sr-only">{page.sections[id]}</legend>
        {children}
      </fieldset>
      {noticeFor(id)}
      {canEdit ? <div className="lh-actions"><Button type="submit" busy={saving === id} busyLabel={page.saving}>{page.save}<span className="sr-only">: {page.sections[id]}</span></Button></div> : null}
    </form>
  ));

  // The cases the app does not prepare, in the words of the setup. One stored as true stays in sight even if it no longer applies.
  const special = messages[locale].setup.steps.special;
  const asked = specialCasesFor({ ...EMPTY_DRAFT, legalForm: company ? "company" : "sole_trader", gst: settled("gst_registered") === "true" ? "yes" : "no" });
  const cases = SPECIAL_CASES.filter((item) => asked.includes(item) || storedOf(caseKey(item)) === caseYes(item));
  const caseKeys = cases.map(caseKey);
  const marked = (item: SpecialCase) => valueOf(caseKey(item)) === caseYes(item);
  const noneMarked = cases.every((item) => valueOf(caseKey(item)) === caseNo(item));
  const newlyMarked = cases.some((item) => marked(item) && storedOf(caseKey(item)) !== caseYes(item));
  const limitsDated = cases.filter((item) => differs(caseKey(item)) && (marked(item) || storedOf(caseKey(item)) !== "")).map(caseKey);
  const markCase = (item: SpecialCase, on: boolean) => {
    // "None of these" goes away with the first case: what it had filled in and was never saved is unanswered again.
    const rest = Object.fromEntries(cases.map((other) => { const key = caseKey(other); return [key, storedOf(key) === "" && !marked(other) ? "" : valueOf(key)]; }));
    setMany({ ...rest, [caseKey(item)]: on ? caseYes(item) : storedOf(caseKey(item)) === "" ? "" : caseNo(item) });
  };
  const markNone = (on: boolean) => setMany(Object.fromEntries(cases.map((item) => { const key = caseKey(item); return [key, on ? caseNo(item) : storedOf(key)]; })));

  const unsupported = view?.profile.code === "unsupported";
  const profileName = view ? labelFrom(page.codes as Record<string, string>, view.profile.code, page.codes.unsupported) : "";
  const reason = view?.unsupportedReasonCode ? labelFrom(copy.unsupported as Record<string, string>, view.unsupportedReasonCode, "") : "";

  return (
    <div className="lh-page">
      <PageHeader title={page.title} />
      {state === "loading" && <LoadingState label={page.loading} />}
      {state === "error" && <ErrorState title={common.loadErrorTitle} body={common.loadErrorBody} retry={{ label: common.retry, onClick: () => { setState("loading"); void load(); } }} />}
      {state === "forbidden" && <EmptyState title={common.forbiddenTitle} body={common.forbiddenBody} action={<ButtonLink href={dashboard}>{common.toHome}</ButtonLink>} />}
      {state === "ready" && view && (
        <>
          <div className={styles.resultNotice} ref={resultRef} tabIndex={-1}>
            {!view.facts.some((fact) => fact.key === "legal_form") ? (
              <Notice tone="info" title={messages[locale].setup.home.title} action={<ButtonLink variant="primary" href={localeHref(`/business/${businessId}/setup`, locale)}>{messages[locale].setup.home.start}</ButtonLink>}>{messages[locale].setup.home.body}</Notice>
            ) : unsupported ? (
              <Notice tone="error" title={profileName}><p className={styles.text}>{page.unsupportedTitle}</p>{reason && <p className={styles.text}>{reason}</p>}<p className={styles.text}>{page.unsupportedHelp}</p></Notice>
            ) : undecided ? <p className={styles.text}>{page.statusMissing}</p>
              : <p className={styles.status}><span><strong>{profileName}.</strong> {page.supported}</span><Link className={styles.link} href={calendar}>{page.seeDates}</Link></p>}
          </div>
          {canEdit ? null : <Notice tone="info">{messages[locale].profile.errors.INSUFFICIENT_CAPABILITY}</Notice>}
          {canEdit && missing.length > 0 && (
            <section className="lh-card" aria-labelledby="profile-missing" ref={missingRef}>
              <h2 className={compact.title} id="profile-missing">{page.missingTitle}</h2>
              <form noValidate onSubmit={onSave("missing", missing, { drop: MAIN_KEYS.filter((key) => storedOf(key) === "" && !missing.includes(key)) })}>
                <div className={styles.fieldGrid}>{missing.map((key) => renderKey(key, why[key]))}</div>
                {noticeFor("missing")}
                <div className="lh-actions"><Button type="submit" variant="primary" busy={saving === "missing"} busyLabel={page.saving}>{page.save}</Button></div>
              </form>
            </section>
          )}
          <section className="lh-card" aria-labelledby="profile-answered">
            <h2 className={compact.title} id="profile-answered">{page.answeredTitle}</h2>
            <Rows labelledBy="profile-answered">
              {answered.map((key) => answerRow(key, fieldLabels[key], saidWithDates(key), renderKey(key), [key]))}
              {answerRow("yearEnd", page.fields.yearEnd, fill(page.dayOfMonth, { day: view.profile.yearEnd.day, month: monthNames[view.profile.yearEnd.month - 1] }), yearEndFields, [], {
                withYearEnd: true,
                after: openYearEnd ? <p className={styles.status}><span>{fill(page.openYearEnds, { date: formatDate(openYearEnd, locale) })}</span><Link className={styles.link} href={localeHref(`/business/${businessId}/settings/accounts`, locale)}>{page.openYearLink}</Link></p> : undefined,
              })}
            </Rows>
          </section>
          <section className="lh-card" aria-labelledby="profile-more">
            <h2 className={compact.title} id="profile-more">{page.moreTitle}</h2>
            <div className={styles.folds}>
              {fold("identifiers", <>
                <p className={styles.muted}>{page.identifierHelp}</p>
                <Rows label={page.sections.identifiers}>
                  {IDENTIFIER_KINDS.map((kind) => {
                    const masked = view.identifiers[kind] ?? null;
                    return answerRow(`id:${kind}`, identifierLabels[kind], masked ?? page.notSaved, (
                      <Field label={identifierLabels[kind]}>
                        {(control) => <TextInput {...control} autoComplete="off" maxLength={100} value={identifiers[kind] ?? ""} onChange={(event) => { touch(); setIdentifiers({ ...identifiers, [kind]: event.target.value }); }} />}
                      </Field>
                    ), [], { numbers: { [kind]: identifiers[kind] ?? "" }, action: masked ? page.change : page.add, remove: masked ? kind : undefined });
                  })}
                </Rows>
              </>)}
              {foldForm("limits", caseKeys, (
                <div className={styles.limits}>
                  <p className={styles.muted}>{special.where}</p>
                  {cases.map((item) => (
                    <label className="lh-choice" key={item}>
                      <input type="checkbox" checked={marked(item)} aria-invalid={fieldErrors[caseKey(item)] ? true : undefined} onChange={(event) => markCase(item, event.target.checked)} />
                      <span>{special.options[item]}</span>
                    </label>
                  ))}
                  <label className="lh-choice">
                    <input type="checkbox" checked={noneMarked} onChange={(event) => markNone(event.target.checked)} />
                    <span>{special.none}</span>
                  </label>
                  {newlyMarked ? <Notice tone="warning">{page.limitsWarning}</Notice> : null}
                  {limitsDated.length > 0 ? appliesFrom(limitsDated) : null}
                </div>
              ))}
              {foldForm("reminders", reminders, <div className={styles.fieldGrid}>{reminders.map((key) => renderKey(key))}</div>)}
              {foldForm("unused", unused, <>
                <p className={styles.muted}>{page.unusedHint}</p>
                <div className={styles.fieldGrid}>{unused.map((key) => renderKey(key))}</div>
              </>)}
            </div>
          </section>
        </>
      )}
    </div>
  );
}
