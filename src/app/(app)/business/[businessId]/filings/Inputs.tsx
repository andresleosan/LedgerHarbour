"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";

import { messages, type SupportedLocale } from "@/i18n/config";
import { formToValue, FormValueError, INPUT_FORMS, valueToForm, type InputForm, type SimpleField } from "@/modules/filings/input-forms";
import { markErrorText } from "@/modules/filings/ui/TaxDateRows";
import { labelFrom } from "@/ui/labels/human-label";
import { AmountInput, Badge, Button, Field, LoadingState, Notice, Row, Rows, Select, Textarea, TextInput, focusFirstInvalid, useToast } from "@/ui/primitives";

import compact from "../calendar/compact.module.css";

import styles from "./filings.module.css";

type Values = Record<string, unknown>;
type Stored = "loading" | "failed" | Values;

const fill = (text: string, values: Record<string, string | number>) => text.replace(/\{(\w+)\}/g, (match, key: string) => (key in values ? String(values[key]) : match));
/** "12." and ".5" are tidied before the shared input forms read them. */
const tidyNumber = (text: unknown) => (typeof text === "string" ? text.trim().replace(/^(-?)\./, "$10.").replace(/\.$/, "") : text);

export interface InputsStore {
  stored: Record<string, Stored>;
  /** Asks for what a year holds. `quiet` keeps what is on screen meanwhile. */
  load(yearId: string, quiet?: boolean): Promise<void>;
  /** What is being typed, by `{yearId}:{key}`: closing a row or a sheet does not lose it. */
  drafts: Record<string, Values>;
  setDraft(id: string, values: Values | null): void;
}

/** What the owner entered for the sheets, read once for each year, and what they are typing. It lives in the page. */
export function useInputs(api: string): InputsStore {
  const [stored, setStored] = useState<Record<string, Stored>>({});
  const [drafts, setDrafts] = useState<Record<string, Values>>({});
  const load = useCallback(async (yearId: string, quiet = false) => {
    if (!quiet) setStored((current) => ({ ...current, [yearId]: "loading" }));
    try {
      const response = await fetch(`${api}/inputs?yearId=${encodeURIComponent(yearId)}`);
      if (!response.ok) throw new Error("inputs");
      const { inputs } = await response.json() as { inputs: Values };
      setStored((current) => ({ ...current, [yearId]: inputs }));
    } catch {
      setStored((current) => ({ ...current, [yearId]: "failed" }));
    }
  }, [api]);
  const setDraft = useCallback((id: string, values: Values | null) => setDrafts((current) => {
    if (values) return { ...current, [id]: values };
    const rest = { ...current };
    delete rest[id];
    return rest;
  }), []);
  return { stored, load, drafts, setDraft };
}

interface FormProps { api: string; locale: SupportedLocale; store: InputsStore; yearId: string; form: InputForm; saved: unknown; onSaved(): void }

function InputFields({ api, locale, store, yearId, form, saved, onSaved }: FormProps) {
  const copy = messages[locale].filings;
  const toast = useToast();
  const id = `${yearId}:${form.key}`;
  const values = store.drafts[id] ?? valueToForm(form, saved);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [problems, setProblems] = useState<Record<string, string>>({});

  const clearProblem = (key: string) => setProblems((current) => { if (!(key in current)) return current; const rest = { ...current }; delete rest[key]; return rest; });
  const set = (name: string, value: unknown) => { store.setDraft(id, { ...values, [name]: value }); clearProblem(name); };
  const label = (name: string) => copy.inputs.fields[name as keyof typeof copy.inputs.fields] ?? name;
  const rowsOf = (name: string) => (values[name] as Array<Record<string, unknown>> | undefined) ?? [];
  const meta = copy.inputs.forms[form.key as keyof typeof copy.inputs.forms] as { title: string; hint: string; rows?: string };

  const control = (field: SimpleField, value: unknown, onChange: (next: unknown) => void, problemKey: string) => {
    const text = label(field.name);
    if (field.type === "boolean") {
      return <label className="lh-choice" key={problemKey}><input type="checkbox" checked={value === true} onChange={(event) => onChange(event.target.checked)} />{text}</label>;
    }
    return (
      <Field key={problemKey} label={text} error={problems[problemKey]}>
        {(props) => {
          if (field.type === "pounds") {
            return <AmountInput {...props} value={String(value ?? "")} onValueChange={onChange} signed={field.name === "balancePence"} signLabels={{ positive: copy.inputs.youOwe, negative: copy.inputs.youAreOwed }} />;
          }
          if (field.type === "lines") return <Textarea {...props} rows={3} value={String(value ?? "")} onChange={(event) => onChange(event.target.value)} />;
          if (field.type === "choice") {
            return (
              <Select {...props} value={String(value ?? "")} onChange={(event) => onChange(event.target.value)}>
                <option value="" />
                {field.options?.map((option) => <option key={option} value={option}>{labelFrom(copy.inputs.benefitKinds, option, copy.rows.unknownKind)}</option>)}
              </Select>
            );
          }
          if (field.type === "percent") return <TextInput {...props} inputMode="decimal" value={String(value ?? "")} onChange={(event) => onChange(event.target.value.replace(",", "."))} />;
          return <TextInput {...props} type={field.type === "date" ? "date" : "text"} value={String(value ?? "")} onChange={(event) => onChange(event.target.value)} />;
        }}
      </Field>
    );
  };

  const problemText = (field: SimpleField) => {
    if (field.type === "pounds") return copy.errors.amount;
    if (field.type === "percent") return copy.errors.percent;
    if (field.type === "date") return copy.errors.date;
    return fill(copy.inputs.invalid, { field: label(field.name) });
  };
  /** Reads each field on its own, so the message sits under the field that is wrong and not in one line at the top. */
  const check = (candidate: Record<string, unknown>) => {
    const found: Record<string, string> = {};
    const test = (field: SimpleField, value: unknown, key: string) => {
      try { formToValue({ key: form.key, fields: [field] }, { [field.name]: value }); } catch (problem) { if (problem instanceof FormValueError) found[key] = problemText(field); else throw problem; }
    };
    for (const field of form.fields) {
      if (field.type === "rows") {
        ((candidate[field.name] as Array<Record<string, unknown>> | undefined) ?? []).forEach((row, index) => {
          if (!field.fields.some((sub) => sub.type !== "boolean" && String(row[sub.name] ?? "").trim() !== "")) return;
          for (const sub of field.fields) test(sub, row[sub.name], `${field.name}.${index}.${sub.name}`);
        });
      } else test(field, candidate[field.name], field.name);
    }
    return found;
  };
  const tidy = (candidate: Record<string, unknown>) => {
    const cleanField = (field: SimpleField, value: unknown) => (field.type === "pounds" || field.type === "percent" ? tidyNumber(value) : value);
    const out: Record<string, unknown> = {};
    for (const field of form.fields) {
      out[field.name] = field.type === "rows"
        ? rowsOf(field.name).map((row) => Object.fromEntries(field.fields.map((sub) => [sub.name, cleanField(sub, row[sub.name])])))
        : cleanField(field, candidate[field.name]);
    }
    return out;
  };

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (saving) return;
    const target = event.currentTarget;
    const candidate = tidy(values);
    const found = check(candidate);
    setProblems(found);
    setError("");
    if (Object.keys(found).length > 0) { requestAnimationFrame(() => focusFirstInvalid(target)); return; }
    setSaving(true);
    try {
      const response = await fetch(`${api}/inputs`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ yearId, key: form.key, value: formToValue(form, candidate) }) });
      if (!response.ok) { setError(markErrorText((await response.json().catch(() => null) as { error?: { code?: string } } | null)?.error?.code ?? "default", locale)); return; }
      await store.load(yearId, true);
      store.setDraft(id, null);
      toast.show({ message: copy.inputs.saved });
      onSaved();
    } catch {
      setError(messages[locale].ui.common.offline);
    } finally {
      setSaving(false);
    }
  };

  return (
    <form className={styles.form} noValidate onSubmit={(event) => void submit(event)}>
      <p className={compact.muted}>{meta.hint}</p>
      {form.fields.map((field) => field.type === "rows" ? (
        <fieldset className={styles.plainFieldset} key={field.name}>
          <legend>{meta.rows ?? label(field.name)}</legend>
          {rowsOf(field.name).map((row, index) => (
            <div className={styles.subrow} key={index}>
              <div className={styles.fields}>
                {field.fields.map((sub) => control(sub, row[sub.name], (next) => { set(field.name, rowsOf(field.name).map((existing, at) => (at === index ? { ...existing, [sub.name]: next } : existing))); clearProblem(`${field.name}.${index}.${sub.name}`); }, `${field.name}.${index}.${sub.name}`))}
              </div>
              <div className="lh-row-actions">
                <Button variant="quiet" aria-label={`${copy.inputs.removeRow} ${meta.rows ?? label(field.name)} ${index + 1}`} onClick={() => { setProblems({}); set(field.name, rowsOf(field.name).filter((_, at) => at !== index)); }}>{copy.inputs.removeRow}</Button>
              </div>
            </div>
          ))}
          <div className="lh-row-actions"><Button variant="secondary" onClick={() => set(field.name, [...rowsOf(field.name), {}])}>{copy.inputs.addRow}</Button></div>
        </fieldset>
      ) : control(field, values[field.name], (next) => set(field.name, next), field.name))}
      {error ? <Notice tone="error">{error}</Notice> : null}
      <div className="lh-actions"><Button type="submit" variant="primary" busy={saving} busyLabel={copy.inputs.saving}>{copy.inputs.save}<span className="sr-only">: {meta.title}</span></Button></div>
    </form>
  );
}

/** One row for each form of a year, with whether it is filled in. Each opens and is saved in its place. Only for who can edit. */
export function InputRows({ api, locale, store, yearId, forms, openKey, onOpen, onSaved }: {
  api: string; locale: SupportedLocale; store: InputsStore; yearId: string; forms: readonly InputForm[];
  openKey: string | null; onOpen(key: string | null): void; onSaved?(): void;
}) {
  const copy = messages[locale].filings;
  const { load } = store;
  const stored = store.stored[yearId] as Stored | undefined;
  const asked = useRef(new Set<string>());
  useEffect(() => {
    if (stored !== undefined || asked.current.has(yearId)) return;
    asked.current.add(yearId);
    void load(yearId);
  }, [stored, yearId, load]);
  // Until the stored values have arrived the fields are not shown, so a blank form can never be saved over what is stored.
  if (stored === undefined || stored === "loading") return <LoadingState label={copy.inputs.loading} rows={2} />;
  if (stored === "failed") return <Notice tone="error" action={<Button variant="secondary" onClick={() => void load(yearId)}>{copy.retry}</Button>}>{copy.inputs.loadError}</Notice>;
  return (
    <Rows label={copy.inputs.title}>
      {forms.map((form) => {
        const filled = stored[form.key] !== undefined && stored[form.key] !== null;
        return (
          <Row
            key={form.key}
            id={`input-${form.key}`}
            title={(copy.inputs.forms[form.key as keyof typeof copy.inputs.forms] as { title: string }).title}
            detail={filled ? undefined : copy.inputs.toFill}
            badge={filled ? <Badge tone="positive">{copy.inputs.filled}</Badge> : undefined}
            open={openKey === form.key}
            onToggle={(open) => onOpen(open ? form.key : null)}
          >
            <InputFields key={yearId} api={api} locale={locale} store={store} yearId={yearId} form={form} saved={stored[form.key]} onSaved={() => onSaved?.()} />
          </Row>
        );
      })}
    </Rows>
  );
}

const NEEDS: Record<string, readonly string[]> = {
  sole_trader_payments: ["assessment"],
  self_employment: ["trading_details", "class2_contributions"],
  manpower_return: ["manpower_owners"],
  partnership: ["partners"],
  company_accounts: ["company_accounts"],
  corporate_return: ["corporate_return"],
  annual_confirmation: ["annual_confirmation"],
  benefits_in_kind: ["benefits_in_kind"],
};

/** The forms a kind of sheet is filled in from. */
export const formsOfSheet = (kind: string): InputForm[] => INPUT_FORMS.filter((form) => NEEDS[kind]?.includes(form.key));
