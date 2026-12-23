"use client";

import { useRouter } from "next/navigation";
import { use, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { flushSync } from "react-dom";

import { messages } from "@/i18n/config";
import { localeHref } from "@/modules/experience/ui/format";
import { daysInMonth, normalizeLeadDays, planProfileSave, REMOVE_MARKER } from "@/modules/experience/ui/profile-save";
import { formatPence, parsePounds } from "@/modules/accounting/money";
import { BOOLEAN_ANSWERS, COMPANY_ACTIVITIES, TAKINGS_METHODS, type Answers } from "@/modules/profile/answers";
import { IDENTIFIER_KINDS, type IdentifierKind } from "@/modules/profile/identifier-kinds";
import type { ProfileView } from "@/modules/profile/service";
import { formatDate } from "@/ui/format";
import { labelFrom } from "@/ui/labels/human-label";
import { AmountInput, Button, ButtonLink, EmptyState, ErrorState, Field, focusFirstInvalid, LoadingState, Notice, PageHeader, Select, TextInput, useConfirm, useToast } from "@/ui/primitives";
import { useUrlLocale } from "@/ui/useUrlLocale";

import styles from "./profile.module.css";

const SELECTS = { legal_form: ["sole_trader", "company", "partnership"], gst_scheme: ["invoice", "cash", "retail", "annual"], gst_frequency: ["quarterly", "monthly"], company_activity: [...COMPANY_ACTIVITIES] } as const;
const DATES = ["start_date", "incorporation_date", "business_name_renewal_date", "business_licence_renewal_date"] as const;
type SectionId = "business" | "gst" | "people" | "company" | "money" | "limits" | "dates" | "reminders" | "identifiers" | "effective";
const SECTIONS: Array<{ id: Exclude<SectionId, "identifiers" | "effective">; keys: string[] }> = [
  { id: "business", keys: ["legal_form", "trading_name", "start_date", "business_licence"] },
  { id: "gst", keys: ["gst_registered", "gst_scheme", "gst_frequency", "gst_customs_approved"] },
  { id: "people", keys: ["employer"] },
  { id: "company", keys: ["incorporation_date", "jersey_resident", "company_activity", "economic_substance", "large_shareholders", "retail_business", "retail_turnover_pence"] },
  { id: "money", keys: ["takings_methods", "stock_held", "vehicles", "home_use"] },
  { id: "limits", keys: ["non_sterling_account", "group_structure", "public_company", "international_services_entity", "stock_costing_other", "outside_jersey", "gst_partial_exemption"] },
  { id: "dates", keys: ["business_name_renewal_date", "business_licence_renewal_date"] },
  { id: "reminders", keys: ["reminder_lead_days"] },
];
const SECTION_OF: Record<string, SectionId> = Object.fromEntries(SECTIONS.flatMap((section) => section.keys.map((key) => [key, section.id])));
const COMPANY_KEYS = SECTIONS.find((section) => section.id === "company")!.keys;
const CARD_SECTIONS = SECTIONS.filter((section) => section.id === "business" || section.id === "gst");
const DISCLOSURE_SECTIONS = SECTIONS.filter((section) => section.id !== "business" && section.id !== "gst");
/** Asked only of a business that is registered. */
const GST_DETAILS = new Set(["gst_scheme", "gst_frequency", "gst_customs_approved"]);
const LEAD_DAYS = /^\d{1,3}(,\d{1,3}){0,5}$/;

type SaveNotice = { tone: "error" | "info"; title?: string; text?: string };

const fill = (text: string, values: Record<string, string | number>) => text.replace(/\{(\w+)\}/g, (match, key: string) => (key in values ? String(values[key]) : match));

/** The sentence for a failed request: from the error code when there is one, never the code itself. */
async function failureText(response: Response | null, errors: Record<string, string>): Promise<string> {
  if (!response) return errors._unknown;
  const code = (await response.json().catch(() => null) as { error?: { code?: string } } | null)?.error?.code;
  if (code) return labelFrom(errors, code, errors._unknown);
  return response.status === 403 ? errors.INSUFFICIENT_CAPABILITY : errors._unknown;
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
  const formRef = useRef<HTMLFormElement>(null);
  const resultRef = useRef<HTMLDivElement>(null);
  const [view, setView] = useState<ProfileView | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "forbidden" | "error">("loading");
  const [baseline, setBaseline] = useState<Answers>({});
  const [values, setValues] = useState<Answers>({});
  const [effectiveFrom, setEffectiveFrom] = useState(new Date().toISOString().slice(0, 10));
  const [yearEnd, setYearEnd] = useState({ month: "12", day: "31" });
  const [identifiers, setIdentifiers] = useState<Partial<Record<IdentifierKind, string>>>({});
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [opened, setOpened] = useState<Record<string, boolean>>({});
  const [notice, setNotice] = useState<SaveNotice | null>(null);
  const [saving, setSaving] = useState(false);

  const apply = (loaded: ProfileView) => {
    const form = toForm(loaded.answers);
    setView(loaded);
    setBaseline(form);
    setValues(form);
    setYearEnd({ month: String(loaded.profile.yearEnd.month), day: String(loaded.profile.yearEnd.day) });
    setIdentifiers({});
    setFieldErrors({});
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
  const storedOf = (key: string) => (view?.answers as Record<string, string | undefined> | undefined)?.[key] ?? "";
  const touch = () => setNotice(null);
  const set = (key: string, value: string) => {
    touch();
    setValues((current) => ({ ...current, [key]: value }));
    setFieldErrors((current) => { if (!(key in current)) return current; const next = { ...current }; delete next[key]; return next; });
  };

  const dirty = view !== null && (!sameAnswers(values, baseline)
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

  /** Shows the errors, opens the sections that hold them, and only then moves focus to the first one. */
  const reveal = (errors: Record<string, string>, extra: Record<string, string> = {}) => {
    const open: Record<string, boolean> = {};
    for (const key of Object.keys(errors)) { const section = SECTION_OF[key]; if (section) open[section] = true; }
    if (errors.effectiveFrom) open.effective = true;
    flushSync(() => {
      setFieldErrors({ ...errors, ...extra });
      setOpened((current) => ({ ...current, ...open }));
    });
    if (formRef.current) focusFirstInvalid(formRef.current);
  };

  const submit = async () => {
    if (!view || saving) return;
    setNotice(null);

    const errors: Record<string, string> = {};
    if (!effectiveFrom) errors.effectiveFrom = errorTexts.INVALID_RANGE;
    const day = Number(yearEnd.day);
    if (!Number.isInteger(day) || day < 1 || day > daysInMonth(Number(yearEnd.month))) errors.yearEndDay = errorTexts.INVALID_RANGE;
    const leadDays = normalizeLeadDays(valueOf("reminder_lead_days"));
    if (leadDays !== "" && !LEAD_DAYS.test(leadDays)) errors.reminder_lead_days = page.reminderError;
    let turnover = "";
    if (valueOf("retail_turnover_pence") !== "") {
      try {
        const pence = parsePounds(valueOf("retail_turnover_pence"));
        if (pence < 0) throw new RangeError("negative");
        turnover = String(pence);
      } catch { errors.retail_turnover_pence = page.turnoverError; }
    }
    if (Object.keys(errors).length > 0) { reveal(errors); return; }

    const plan = planProfileSave({
      stored: view.answers,
      values: { ...values, retail_turnover_pence: turnover },
      storedYearEnd: view.profile.yearEnd,
      yearEnd,
      identifiers,
      effectiveFrom,
    });

    if (plan.blocked.length > 0) {
      const blocked: Record<string, string> = {};
      for (const key of plan.blocked) blocked[key] = key === "takings_methods" ? page.cannotClearTakings : page.cannotClear;
      flushSync(() => setNotice({ tone: "error", title: page.notSavedTitle }));
      reveal(blocked);
      return;
    }
    if (plan.sent === 0) { setNotice({ tone: "info", text: page.nothingChanged }); return; }

    if (plan.removed.length > 0) {
      const labels = plan.removed.map((kind) => labelFrom(identifierLabels, kind, kind)).join(", ");
      const confirmed = await confirm({ title: fill(page.removeConfirmTitle, { labels }), body: page.removeConfirmBody, confirmLabel: page.removeConfirm, cancelLabel: page.removeCancel, tone: "danger" });
      if (!confirmed) return;
    }

    setSaving(true);
    try {
      const response = await fetch(api, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(plan.body) });
      if (response.ok) {
        const saved = await response.json() as ProfileView;
        apply(saved);
        const date = formatDate(effectiveFrom, locale);
        toast.show({ message: plan.sent === 1 ? fill(page.savedOne, { date }) : fill(page.savedCount, { count: plan.sent, date }) });
        const hidden = plan.body.answers.some((answer) => (saved.answers as Record<string, string | undefined>)[answer.key] !== answer.value);
        setNotice(hidden ? { tone: "info", text: fill(page.savedNotShown, { date }) } : null);
        resultRef.current?.focus();
        resultRef.current?.scrollIntoView({ block: "start" });
      } else {
        setNotice({ tone: "error", title: page.saveErrorTitle, text: await failureText(response, errorTexts) });
      }
    } catch {
      setNotice({ tone: "error", title: page.saveErrorTitle, text: errorTexts._unknown });
    } finally {
      setSaving(false);
    }
  };

  const leaveForCalendar = async () => {
    if (await confirm({ title: page.leaveWarning, confirmLabel: page.leave, cancelLabel: page.stay, tone: "default" })) router.push(calendar);
  };

  const renderKey = (key: string) => {
    const label = fieldLabels[key];
    const error = fieldErrors[key] ?? null;
    const value = valueOf(key);
    if (key in SELECTS) {
      const options = SELECTS[key as keyof typeof SELECTS] as readonly string[];
      return (
        <Field key={key} label={label} error={error}>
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
        <Field key={key} label={label} error={error}>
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
      return <Field key={key} label={label} error={error}>{(control) => <TextInput {...control} type="date" value={value} onChange={(event) => set(key, event.target.value)} />}</Field>;
    }
    if (key === "takings_methods") {
      const chosen = new Set(value.split(",").filter(Boolean));
      return (
        <fieldset className={`${styles.plainFieldset} ${styles.spanBoth}`} key={key}>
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
      return <Field key={key} label={label} error={error}>{(control) => <TextInput {...control} maxLength={200} value={value} onChange={(event) => set(key, event.target.value)} />}</Field>;
    }
    if (key === "retail_turnover_pence") {
      return <Field key={key} label={label} error={error}>{(control) => <AmountInput {...control} value={value} onValueChange={(text) => set(key, text)} />}</Field>;
    }
    if (key === "reminder_lead_days") {
      return (
        <Field key={key} label={label} hint={page.reminderHint} error={error}>
          {(control) => <TextInput {...control} inputMode="text" pattern="[0-9, ]*" value={value} onChange={(event) => set(key, event.target.value)} />}
        </Field>
      );
    }
    return null;
  };

  const yearEndFields = (
    <fieldset className={`${styles.plainFieldset} ${styles.spanBoth}`}>
      <legend className={styles.subLegend}>{page.fields.yearEnd}</legend>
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

  const identifierFields = IDENTIFIER_KINDS.map((kind) => {
    const stored = view?.identifiers[kind] ?? null;
    const label = identifierLabels[kind];
    const removing = identifiers[kind] === REMOVE_MARKER;
    return (
      <div className={styles.identifier} key={kind}>
        <Field label={label} hint={stored ? fill(page.identifierStored, { masked: stored }) : page.identifierNone}>
          {(control) => (
            <TextInput {...control} autoComplete="off" maxLength={100} value={removing ? "" : identifiers[kind] ?? ""} disabled={removing} onChange={(event) => { touch(); setIdentifiers({ ...identifiers, [kind]: event.target.value }); }} />
          )}
        </Field>
        {stored && (
          <div>
            <Button variant="secondary" onClick={() => { touch(); setIdentifiers({ ...identifiers, [kind]: removing ? "" : REMOVE_MARKER }); }}>
              {removing ? page.identifierKeep : page.identifierClear}<span className="sr-only">: {label}</span>
            </Button>
          </div>
        )}
        {removing && <Notice tone="warning">{page.identifierWillRemove}</Notice>}
      </div>
    );
  });

  const unsupported = view?.profile.code === "unsupported";
  const profileName = view ? `${page.profileCode}: ${labelFrom(page.codes as Record<string, string>, view.profile.code, page.codes.unsupported)}` : "";
  const reason = view?.unsupportedReasonCode ? labelFrom(copy.unsupported as Record<string, string>, view.unsupportedReasonCode, "") : "";
  const showCompany = view !== null && (valueOf("legal_form") === "company" || COMPANY_KEYS.some((key) => storedOf(key) !== ""));
  const identifiersAnswered = IDENTIFIER_KINDS.filter((kind) => (view?.identifiers[kind] ?? "") !== "" || (identifiers[kind] ?? "") !== "").length;

  const today = new Date().toISOString().slice(0, 10);
  const fold = (id: SectionId, summary: string, children: ReactNode) => (
    <details className="lh-disclosure" key={id} open={opened[id] ?? false} onToggle={(event) => { const open = event.currentTarget.open; setOpened((current) => (current[id] === open ? current : { ...current, [id]: open })); }}>
      <summary>{summary}</summary>
      {children}
    </details>
  );
  const disclosure = (id: SectionId, answered: number, total: number, children: ReactNode) => fold(id, fill(page.answeredCount, { section: (page.sections as Record<string, string>)[id], answered, total }), (
    <fieldset className={styles.plainFieldset}>
      <legend className="sr-only">{(page.sections as Record<string, string>)[id]}</legend>
      <div className={styles.fieldGrid}>{children}</div>
    </fieldset>
  ));

  return (
    <div className={styles.page}>
      <PageHeader title={page.title} description={page.intro} />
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
            ) : <p className={styles.text}><strong>{profileName}.</strong> {page.supported}</p>}
          </div>
          <form className={styles.form} ref={formRef} noValidate onSubmit={(event) => { event.preventDefault(); void submit(); }}>
            {CARD_SECTIONS.map((section) => (
              <div className="lh-card" key={section.id}>
                <h2 className={styles.legend} id={`profile-${section.id}`}>{(page.sections as Record<string, string>)[section.id]}</h2>
                <fieldset className={styles.plainFieldset} aria-labelledby={`profile-${section.id}`}>
                  <div className={styles.fieldGrid}>
                    {section.keys.filter((key) => !GST_DETAILS.has(key) || valueOf("gst_registered") === "true" || fieldErrors[key]).map(renderKey)}
                    {section.id === "business" && yearEndFields}
                  </div>
                </fieldset>
              </div>
            ))}
            <div className="lh-card">
              {DISCLOSURE_SECTIONS.filter((section) => section.id !== "company" || showCompany).map((section) => disclosure(
                section.id,
                section.keys.filter((key) => valueOf(key) !== "").length,
                section.keys.length,
                section.keys.map(renderKey),
              ))}
              {disclosure("identifiers", identifiersAnswered, IDENTIFIER_KINDS.length, <>
                <p className={`${styles.muted} ${styles.spanBoth}`}>{page.identifierHelp}</p>
                {identifierFields}
              </>)}
            </div>
            <div className={styles.saveBlock}>
              {fold("effective", effectiveFrom === today ? page.effectiveToday : fill(page.effectiveOn, { date: effectiveFrom ? formatDate(effectiveFrom, locale) : "–" }), (
                <div className={styles.dateField}>
                  <Field label={page.effectiveFrom} hint={page.effectiveFromHint} error={fieldErrors.effectiveFrom ?? null}>
                    {(control) => <TextInput {...control} type="date" required value={effectiveFrom} onChange={(event) => { touch(); setEffectiveFrom(event.target.value); setFieldErrors((current) => { const next = { ...current }; delete next.effectiveFrom; return next; }); }} />}
                  </Field>
                </div>
              ))}
              {notice && <Notice tone={notice.tone} title={notice.title}>{notice.text ?? null}</Notice>}
              <div className="lh-actions">
                <Button type="submit" variant="primary" busy={saving} busyLabel={page.saving}>{page.save}</Button>
                {dirty
                  ? <Button variant="quiet" onClick={() => void leaveForCalendar()}>{copy.calendar.title}</Button>
                  : <ButtonLink href={calendar} variant="quiet">{copy.calendar.title}</ButtonLink>}
              </div>
            </div>
          </form>
        </>
      )}
    </div>
  );
}
