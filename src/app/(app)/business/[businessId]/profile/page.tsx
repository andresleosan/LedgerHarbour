"use client";

import Link from "next/link";
import { use, useEffect, useState } from "react";

import { messages } from "@/i18n/config";
import { BOOLEAN_ANSWERS, COMPANY_ACTIVITIES, TAKINGS_METHODS, type Answers } from "@/modules/profile/answers";
import { IDENTIFIER_KINDS, type IdentifierKind } from "@/modules/profile/identifier-kinds";
import type { ProfileView } from "@/modules/profile/service";
import { useUrlLocale } from "@/ui/useUrlLocale";

import styles from "./profile.module.css";

const SELECTS = { legal_form: ["sole_trader", "company", "partnership"], gst_scheme: ["invoice", "cash", "retail", "annual"], gst_frequency: ["quarterly", "monthly"], company_activity: [...COMPANY_ACTIVITIES] } as const;
const DATES = ["start_date", "incorporation_date", "business_name_renewal_date", "business_licence_renewal_date"] as const;
const TEXTS = ["trading_name", "retail_turnover_pence", "reminder_lead_days"] as const;
const SECTIONS: Array<{ id: "business" | "gst" | "people" | "company" | "money" | "limits" | "dates" | "reminders"; keys: string[] }> = [
  { id: "business", keys: ["legal_form", "trading_name", "start_date", "business_licence"] },
  { id: "gst", keys: ["gst_registered", "gst_scheme", "gst_frequency", "gst_customs_approved"] },
  { id: "people", keys: ["employer"] },
  { id: "company", keys: ["incorporation_date", "jersey_resident", "company_activity", "economic_substance", "large_shareholders", "retail_business", "retail_turnover_pence"] },
  { id: "money", keys: ["takings_methods", "stock_held", "vehicles", "home_use"] },
  { id: "limits", keys: ["non_sterling_account", "group_structure", "public_company", "international_services_entity", "stock_costing_other", "outside_jersey", "gst_partial_exemption"] },
  { id: "dates", keys: ["business_name_renewal_date", "business_licence_renewal_date"] },
  { id: "reminders", keys: ["reminder_lead_days"] },
];

const fill = (text: string, values: Record<string, string | number>) => text.replace(/\{(\w+)\}/g, (match, key: string) => (key in values ? String(values[key]) : match));

export default function ProfilePage({ params }: { params: Promise<{ businessId: string }> }) {
  const { businessId } = use(params);
  const { locale, hrefFor } = useUrlLocale();
  const copy = messages[locale].profile;
  const page = copy.page;
  const api = `/api/businesses/${businessId}/profile`;
  const [view, setView] = useState<ProfileView | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "forbidden" | "error">("loading");
  const [values, setValues] = useState<Answers>({});
  const [effectiveFrom, setEffectiveFrom] = useState(new Date().toISOString().slice(0, 10));
  const [yearEnd, setYearEnd] = useState({ month: "12", day: "31" });
  const [identifiers, setIdentifiers] = useState<Partial<Record<IdentifierKind, string>>>({});
  const [message, setMessage] = useState<string | null>(null);

  const apply = (loaded: ProfileView) => {
    setView(loaded);
    setValues(loaded.answers);
    setYearEnd({ month: String(loaded.profile.yearEnd.month), day: String(loaded.profile.yearEnd.day) });
    setIdentifiers({});
    setState("ready");
  };

  useEffect(() => {
    void (async () => {
      try {
        const response = await fetch(api);
        if (response.status === 403 || response.status === 404) { setState("forbidden"); return; }
        if (!response.ok) throw new Error();
        apply(await response.json() as ProfileView);
      } catch {
        setState("error");
      }
    })();
  }, [businessId]);

  const set = (key: string, value: string) => setValues((current) => ({ ...current, [key]: value }));
  const fieldLabels = page.fields as Record<string, string>;
  const optionLabels = page.options as unknown as Record<string, Record<string, string>>;

  const submit = async () => {
    if (!view) return;
    const answers = Object.entries(values).filter(([key, value]) => value !== undefined && value !== "" && value !== view.answers[key as keyof Answers]).map(([key, value]) => ({ key, value: value as string, effectiveFrom }));
    const changedIdentifiers = Object.fromEntries(Object.entries(identifiers).filter(([, value]) => value !== undefined && value !== "").map(([kind, value]) => [kind, value === "\u0000" ? null : value]));
    const yearEndChanged = Number(yearEnd.month) !== view.profile.yearEnd.month || Number(yearEnd.day) !== view.profile.yearEnd.day;
    const body = { answers, ...(yearEndChanged ? { yearEnd: { month: Number(yearEnd.month), day: Number(yearEnd.day) } } : {}), identifiers: changedIdentifiers };
    const response = await fetch(api, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    if (response.ok) {
      apply(await response.json() as ProfileView);
      setMessage(page.saved);
    } else {
      const reason = (await response.json().catch(() => null) as { error?: { code?: string } } | null)?.error?.code ?? String(response.status);
      setMessage(fill(page.saveError, { reason }));
    }
  };

  const field = (key: string) => {
    const label = fieldLabels[key];
    if (key in SELECTS) {
      const options = SELECTS[key as keyof typeof SELECTS] as readonly string[];
      return <label className={styles.field} key={key}>{label}<select value={values[key as keyof Answers] ?? ""} onChange={(event) => set(key, event.target.value)}><option value="">{page.options.bool.unset}</option>{options.map((option) => <option key={option} value={option}>{optionLabels[key][option]}</option>)}</select></label>;
    }
    if ((BOOLEAN_ANSWERS as readonly string[]).includes(key)) {
      return <label className={styles.field} key={key}>{label}<select value={values[key as keyof Answers] ?? ""} onChange={(event) => set(key, event.target.value)}><option value="">{page.options.bool.unset}</option><option value="true">{page.options.bool.true}</option><option value="false">{page.options.bool.false}</option></select></label>;
    }
    if ((DATES as readonly string[]).includes(key)) return <label className={styles.field} key={key}>{label}<input type="date" value={values[key as keyof Answers] ?? ""} onChange={(event) => set(key, event.target.value)} /></label>;
    if (key === "takings_methods") {
      const chosen = new Set((values.takings_methods ?? "").split(",").filter(Boolean));
      return (
        <fieldset className={styles.field} key={key}><legend>{label}</legend>
          <span className={styles.methods}>{TAKINGS_METHODS.map((method) => (
            <label key={method}><input type="checkbox" checked={chosen.has(method)} onChange={(event) => { const next = new Set(chosen); if (event.target.checked) next.add(method); else next.delete(method); set(key, [...next].join(",")); }} /> {method.replace(/_/g, " ")}</label>
          ))}</span>
        </fieldset>
      );
    }
    if ((TEXTS as readonly string[]).includes(key)) return <label className={styles.field} key={key}>{label}<input type="text" inputMode={key === "trading_name" ? "text" : "numeric"} maxLength={200} value={values[key as keyof Answers] ?? ""} onChange={(event) => set(key, event.target.value)} /></label>;
    return null;
  };

  const reason = view?.unsupportedReasonCode ? (copy.unsupported as Record<string, string>)[view.unsupportedReasonCode] : null;

  return (
    <main className="operational-page settings-page">
      <div className="page-shell settings-shell">
        <section className="page-card" aria-labelledby="profile-title">
          <p className="page-eyebrow">{page.eyebrow}</p>
          <h1 className="page-title" id="profile-title">{page.title}</h1>
          <p className="money-hint">{page.intro}</p>
          {state === "loading" && <p role="status">{page.loading}</p>}
          {state === "error" && <p role="alert">{page.loadError}</p>}
          {state === "forbidden" && <p role="alert">{page.forbidden}</p>}
          {state === "ready" && view && (
            <>
              <div className={`${styles.result} ${view.profile.code === "unsupported" ? styles.resultBad : ""}`} role="status">
                <strong>{page.profileCode}: {(page.codes as Record<string, string>)[view.profile.code]}</strong>
                {view.profile.code === "unsupported" ? <><span>{page.unsupportedTitle}</span><span>{reason}</span><span>{page.unsupportedHelp}</span></> : <span>{page.supported}</span>}
              </div>
              <form className={styles.form} onSubmit={(event) => { event.preventDefault(); void submit(); }}>
                <label className={styles.field}>{page.effectiveFrom}<input type="date" value={effectiveFrom} onChange={(event) => setEffectiveFrom(event.target.value)} required /></label>
                {SECTIONS.map((section) => (
                  <fieldset className={styles.section} key={section.id}>
                    <legend>{(page.sections as Record<string, string>)[section.id]}</legend>
                    <div className={styles.grid}>
                      {section.id === "business" && (
                        <div className={styles.field}><span>{page.fields.yearEnd}</span>
                          <span className={styles.methods}>
                            <label>{page.month} <input type="number" min={1} max={12} value={yearEnd.month} onChange={(event) => setYearEnd({ ...yearEnd, month: event.target.value })} /></label>
                            <label>{page.day} <input type="number" min={1} max={31} value={yearEnd.day} onChange={(event) => setYearEnd({ ...yearEnd, day: event.target.value })} /></label>
                          </span>
                        </div>
                      )}
                      {section.keys.map(field)}
                    </div>
                  </fieldset>
                ))}
                <fieldset className={styles.section}>
                  <legend>{page.sections.identifiers}</legend>
                  <p className={styles.help}>{page.identifierHelp}</p>
                  <div className={styles.grid}>
                    {IDENTIFIER_KINDS.map((kind) => (
                      <label className={styles.field} key={kind}>{(page.identifierLabels as Record<string, string>)[kind]}
                        <input type="text" autoComplete="off" maxLength={100} placeholder={view.identifiers[kind] ?? ""} value={identifiers[kind] === "\u0000" ? "" : identifiers[kind] ?? ""} disabled={identifiers[kind] === "\u0000"} onChange={(event) => setIdentifiers({ ...identifiers, [kind]: event.target.value })} />
                        {view.identifiers[kind] && <button type="button" onClick={() => setIdentifiers({ ...identifiers, [kind]: identifiers[kind] === "\u0000" ? "" : "\u0000" })}>{page.identifierClear}</button>}
                      </label>
                    ))}
                  </div>
                </fieldset>
                <div className={styles.actions}>
                  <button type="submit">{page.save}</button>
                  {message && <span role="status">{message}</span>}
                  <Link className="money-link" href={hrefFor(`/business/${businessId}/calendar`)}>{copy.calendar.title}</Link>
                </div>
              </form>
            </>
          )}
        </section>
      </div>
    </main>
  );
}
