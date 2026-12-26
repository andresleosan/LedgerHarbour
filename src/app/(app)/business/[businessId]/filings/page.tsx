"use client";

import { use, useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";

import { messages, type SupportedLocale } from "@/i18n/config";
import { formatPence, parsePounds } from "@/modules/accounting/money";
import type { LegalForm } from "@/modules/profile/contract";
import { formToValue, FormValueError, inputFormsFor, valueToForm, type InputForm, type SimpleField } from "@/modules/filings/input-forms";
import type { PackView } from "@/modules/filings/pack";
import type { FilingRow } from "@/modules/filings/service";
import type { PackFigure } from "@/modules/filings/types";
import { humanizeServerText } from "@/modules/experience/ui/server-text";
import { formatDate, formatDateRange, formatMoney, formatMonth } from "@/ui/format";
import { labelFrom } from "@/ui/labels/human-label";
import {
  AmountInput, Badge, Button, ButtonLink, ConfirmDialog, DataTable, EmptyState, ErrorState, Field, LoadingState, Notice, PageHeader,
  Select, Textarea, TextInput, focusFirstInvalid, useToast,
} from "@/ui/primitives";
import { RowChevron } from "@/ui/RowChevron";
import { ReadOnlyFields } from "@/ui/shell/ReadOnlyFields";
import { useCanEdit } from "@/ui/shell/viewer-context";
import { useUrlLocale } from "@/ui/useUrlLocale";

import compact from "../calendar/compact.module.css";
import { Fold } from "../calendar/Fold";
import { relativeDay } from "../calendar/relative";

import styles from "./filings.module.css";
import { bucketOf, groupByKind, periodParts, sortRows, standingRecord, statusOf, type Bucket, type PeriodParts } from "./rows";

type Year = { id: string; startDate: string; endDate: string };
type DistributionRow = { id: string; date: string; shareholderName: string; amountPence: number; notes: string | null };
type Copy = (typeof messages)["en"]["filings"];
type ErrorBody = { error?: { code?: string } } | null;
type PostResult = { ok: true; json: { pack?: { id: string } } | null } | { ok: false; text: string };

const fill = (text: string, values: Record<string, string | number>) => text.replace(/\{(\w+)\}/g, (match, key: string) => (key in values ? String(values[key]) : match));
const HIDDEN_FIGURES = new Set(["year_snapshot", "identifiers", "warnings", "blockers", "blockers_es"]);
const BUCKETS: Bucket[] = ["inProgress", "overdue", "soon", "later", "done"];
const OPEN_BUCKETS: Bucket[] = ["inProgress", "overdue", "soon"];
const CLOSED_BUCKETS: Bucket[] = ["later", "done"];

/** What the owner typed into an amount box, as pence. "12." and ".5" are read; anything else that is not money throws. */
function toPence(text: string): number {
  const trimmed = text.trim().replace(/^(-?)\./, "$10.").replace(/\.$/, "");
  return parsePounds(trimmed);
}
/** The same tidying for a text that `parsePounds` reads inside the shared input forms. */
const tidyNumber = (text: unknown) => (typeof text === "string" ? text.trim().replace(/^(-?)\./, "$10.").replace(/\.$/, "") : text);

/** What the forms need from the page. They are components of their own so that typing in one is not lost when the page redraws. */
interface Ctx {
  legalForms: readonly LegalForm[];
  api: string;
  copy: Copy;
  locale: SupportedLocale;
  yearId: string;
  years: Year[];
  setYearId: (id: string) => void;
  errorText: (body: ErrorBody) => string;
  post: (path: string, body?: unknown) => Promise<PostResult>;
  open: (packId: string, focus?: boolean) => Promise<boolean>;
  load: () => Promise<void>;
}

function YearSelect({ ctx, label }: { ctx: Ctx; label: string }) {
  return (
    <Field label={label}>
      {(control) => (
        <Select {...control} value={ctx.yearId} onChange={(event) => ctx.setYearId(event.target.value)}>
          {ctx.years.map((year) => <option key={year.id} value={year.id}>{formatDateRange(year.startDate, year.endDate, ctx.locale)}</option>)}
        </Select>
      )}
    </Field>
  );
}

function RecordForm({ ctx, packId, mode, defaults }: { ctx: Ctx; packId: string; mode: "filed" | "paid"; defaults: { amount: string } }) {
  const { copy, post, open, load } = ctx;
  const toast = useToast();
  const [day, setDay] = useState("");
  const [reference, setReference] = useState("");
  const [amount, setAmount] = useState(defaults.amount);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [problems, setProblems] = useState<{ date?: string; amount?: string }>({});
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (saving) return;
    const form = event.currentTarget;
    const found: { date?: string; amount?: string } = {};
    let amountPence: number | undefined;
    if (!day) found.date = copy.errors.date;
    if (mode === "paid" && amount.trim()) {
      try { amountPence = toPence(amount); } catch { found.amount = copy.errors.amount; }
    }
    setProblems(found);
    if (found.date || found.amount) { requestAnimationFrame(() => focusFirstInvalid(form)); return; }
    setError("");
    setSaving(true);
    const saved = await post(`/packs/${packId}/${mode}`, mode === "filed" ? { filedOn: day, reference } : { paidOn: day, reference, amountPence });
    setSaving(false);
    if (!saved.ok) { setError(saved.text); return; }
    toast.show({ message: copy.record.saved });
    await open(packId, false);
    await load();
  };
  return (
    <form className={styles.form} noValidate onSubmit={(event) => void submit(event)} aria-label={mode === "filed" ? copy.record.filedTitle : copy.record.paidTitle}>
      <h3>{mode === "filed" ? copy.record.filedTitle : copy.record.paidTitle}</h3>
      <div className={styles.fields}>
        <Field label={copy.record.date} error={problems.date}>{(control) => <TextInput {...control} type="date" value={day} onChange={(event) => setDay(event.target.value)} />}</Field>
        <Field label={copy.record.reference} optional>{(control) => <TextInput {...control} maxLength={200} value={reference} onChange={(event) => setReference(event.target.value)} />}</Field>
        {mode === "paid" && <Field label={copy.record.amount} error={problems.amount}>{(control) => <AmountInput {...control} value={amount} onValueChange={setAmount} />}</Field>}
      </div>
      {error ? <Notice tone="error">{error}</Notice> : null}
      <div className="lh-actions">
        <Button type="submit" variant="secondary" busy={saving} busyLabel={copy.record.saving}>{mode === "filed" ? copy.record.filedSubmit : copy.record.paidSubmit}</Button>
      </div>
    </form>
  );
}

function InputsEditor({ ctx }: { ctx: Ctx }) {
  const { api, copy, yearId } = ctx;
  const toast = useToast();
  const forms = inputFormsFor(ctx.legalForms);
  const [formKey, setFormKey] = useState(forms[0].key);
  const form = forms.find((candidate) => candidate.key === formKey) as InputForm;
  const [values, setValues] = useState<Record<string, unknown>>({});
  const [loaded, setLoaded] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [problems, setProblems] = useState<Record<string, string>>({});

  // Until the stored values have arrived the fields are not shown, so a blank form can never be saved over what is stored.
  useEffect(() => {
    if (!yearId) return undefined;
    let cancelled = false;
    setLoaded(false);
    setLoadFailed(false);
    setError("");
    setProblems({});
    void (async () => {
      try {
        const response = await fetch(`${api}/inputs?yearId=${encodeURIComponent(yearId)}`);
        if (!response.ok) throw new Error("inputs");
        const stored = (await response.json() as { inputs: Record<string, unknown> }).inputs[formKey];
        if (cancelled) return;
        setValues(valueToForm(form, stored));
        setLoaded(true);
      } catch {
        if (!cancelled) setLoadFailed(true);
      }
    })();
    return () => { cancelled = true; };
  }, [api, yearId, formKey, form, attempt]);

  const clearProblem = (key: string) => setProblems((current) => { if (!(key in current)) return current; const rest = { ...current }; delete rest[key]; return rest; });
  const set = (name: string, value: unknown) => { setValues((current) => ({ ...current, [name]: value })); clearProblem(name); };
  const label = (name: string) => copy.inputs.fields[name as keyof typeof copy.inputs.fields] ?? name;
  const rowsOf = (name: string) => (values[name] as Array<Record<string, unknown>> | undefined) ?? [];
  const meta = copy.inputs.forms[formKey as keyof typeof copy.inputs.forms] as { title: string; hint: string; rows?: string };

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
    if (saving || !loaded || !yearId) return;
    const target = event.currentTarget;
    const candidate = tidy(values);
    const found = check(candidate);
    setProblems(found);
    setError("");
    if (Object.keys(found).length > 0) { requestAnimationFrame(() => focusFirstInvalid(target)); return; }
    setSaving(true);
    try {
      const response = await fetch(`${api}/inputs`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ yearId, key: formKey, value: formToValue(form, candidate) }) });
      if (!response.ok) { setError(ctx.errorText(await response.json().catch(() => null))); return; }
      toast.show({ message: copy.inputs.saved });
    } catch {
      setError(messages[ctx.locale].ui.common.offline);
    } finally {
      setSaving(false);
    }
  };

  return (
    <form className={styles.form} noValidate onSubmit={(event) => void submit(event)}>
      <div className={styles.fields}>
        <YearSelect ctx={ctx} label={copy.inputs.year} />
        <Field label={copy.inputs.form}>
          {(props) => (
            <Select {...props} value={formKey} onChange={(event) => setFormKey(event.target.value)}>
              {forms.map((candidate) => <option key={candidate.key} value={candidate.key}>{(copy.inputs.forms[candidate.key as keyof typeof copy.inputs.forms] as { title: string }).title}</option>)}
            </Select>
          )}
        </Field>
      </div>
      <p className={compact.muted}>{meta.hint}</p>
      {loadFailed ? (
        <Notice tone="error" action={<Button variant="secondary" onClick={() => setAttempt((count) => count + 1)}>{copy.retry}</Button>}>{copy.inputs.loadError}</Notice>
      ) : !loaded ? (
        <LoadingState label={copy.inputs.loading} rows={2} />
      ) : (
        <>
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
          <div className="lh-actions"><Button type="submit" variant="primary" busy={saving} busyLabel={copy.inputs.saving} disabled={!yearId}>{copy.inputs.save}</Button></div>
        </>
      )}
    </form>
  );
}

function Distributions({ ctx }: { ctx: Ctx }) {
  const { api, copy, locale, errorText } = ctx;
  const toast = useToast();
  const [list, setList] = useState<DistributionRow[] | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [day, setDay] = useState("");
  const [holder, setHolder] = useState("");
  const [amount, setAmount] = useState("");
  const [notes, setNotes] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [problems, setProblems] = useState<{ date?: string; holder?: string; amount?: string }>({});
  const reload = useCallback(async () => {
    try {
      const response = await fetch(`${api}/distributions`);
      if (!response.ok) throw new Error("distributions");
      setList((await response.json() as { distributions: DistributionRow[] }).distributions);
      setLoadFailed(false);
    } catch { setLoadFailed(true); }
  }, [api]);
  useEffect(() => { void reload(); }, [reload]);
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (saving) return;
    const form = event.currentTarget;
    const found: { date?: string; holder?: string; amount?: string } = {};
    let amountPence = 0;
    if (!day) found.date = copy.errors.date;
    if (!holder.trim()) found.holder = copy.errors.name;
    try { if (!amount.trim()) throw new RangeError("empty"); amountPence = toPence(amount); } catch { found.amount = copy.errors.amount; }
    setProblems(found);
    setError("");
    if (found.date || found.holder || found.amount) { requestAnimationFrame(() => focusFirstInvalid(form)); return; }
    setSaving(true);
    try {
      const response = await fetch(`${api}/distributions`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ date: day, shareholderName: holder, amountPence, notes: notes || undefined }) });
      if (!response.ok) { setError(errorText(await response.json().catch(() => null))); return; }
      setDay(""); setHolder(""); setAmount(""); setNotes("");
      toast.show({ message: copy.distributions.saved });
      await reload();
    } catch {
      setError(messages[ctx.locale].ui.common.offline);
    } finally {
      setSaving(false);
    }
  };
  const total = (list ?? []).reduce((sum, row) => sum + row.amountPence, 0);
  return (
    <>
      <p className={compact.muted} data-testid="voucher-notice">{copy.distributions.notice}</p>
      {loadFailed ? <Notice tone="error" action={<Button variant="secondary" onClick={() => void reload()}>{copy.retry}</Button>}>{copy.distributions.loadError}</Notice> : null}
      {list === null ? null : list.length === 0 ? <p className={compact.muted}>{copy.distributions.empty}</p> : (
        <DataTable
          compact
          caption={copy.distributions.title}
          captionHidden
          rows={list}
          rowKey={(row) => row.id}
          empty={null}
          columns={[
            { key: "date", header: copy.distributions.date, hideLabelInCard: true, cell: (row) => formatDate(row.date, locale) },
            { key: "holder", header: copy.distributions.shareholder, primary: true, cell: (row) => row.shareholderName },
            { key: "amount", header: copy.distributions.amount, align: "end", cell: (row) => formatMoney(row.amountPence) },
          ]}
          footer={<span className={styles.totalRow}><span>{copy.distributions.total}</span><span>{formatMoney(total)}</span></span>}
        />
      )}
      <form className={styles.form} noValidate onSubmit={(event) => void submit(event)}>
        <div className={styles.fields}>
          <Field label={copy.distributions.date} error={problems.date}>{(control) => <TextInput {...control} type="date" value={day} onChange={(event) => setDay(event.target.value)} />}</Field>
          <Field label={copy.distributions.shareholder} error={problems.holder}>{(control) => <TextInput {...control} maxLength={200} value={holder} onChange={(event) => setHolder(event.target.value)} />}</Field>
          <Field label={copy.distributions.amount} error={problems.amount}>{(control) => <AmountInput {...control} value={amount} onValueChange={setAmount} />}</Field>
          <Field label={copy.distributions.notes} optional>{(control) => <TextInput {...control} maxLength={500} value={notes} onChange={(event) => setNotes(event.target.value)} />}</Field>
        </div>
        {error ? <Notice tone="error">{error}</Notice> : null}
        <div className="lh-actions"><Button type="submit" variant="secondary" busy={saving} busyLabel={copy.distributions.saving}>{copy.distributions.add}</Button></div>
      </form>
    </>
  );
}

export default function FilingsPage({ params }: { params: Promise<{ businessId: string }> }) {
  const { businessId } = use(params);
  const { locale, hrefFor } = useUrlLocale();
  const canEdit = useCanEdit();
  const toast = useToast();
  const copy: Copy = messages[locale].filings;
  const api = `/api/businesses/${businessId}/filings`;
  const [rows, setRows] = useState<FilingRow[] | null>(null);
  const [legalForms, setLegalForms] = useState<LegalForm[]>([]);
  const [years, setYears] = useState<Year[]>([]);
  const [yearsState, setYearsState] = useState<"loading" | "ready" | "failed">("loading");
  const [yearId, setYearId] = useState("");
  const [view, setView] = useState<PackView | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "forbidden" | "notFound" | "failed">("loading");
  const [busy, setBusy] = useState("");
  const [rowErrors, setRowErrors] = useState<Record<string, string>>({});
  const [packError, setPackError] = useState("");
  const [confirming, setConfirming] = useState(false);
  const wantFocus = useRef(false);
  const packRef = useRef<HTMLElement>(null);
  const packHeadingRef = useRef<HTMLHeadingElement>(null);
  const rowsHeadingRef = useRef<HTMLHeadingElement>(null);
  const [focusTick, setFocusTick] = useState(0);

  const errorText = (body: ErrorBody) => labelFrom(copy.errors as Record<string, string>, body?.error?.code ?? "default", copy.errors.default);
  const kindLabel = (kind: string) => labelFrom(copy.kinds, kind, copy.rows.unknownKind);
  const statusText = (key: string) => {
    const [group, ...rest] = key.split(".");
    if (group === "rows") return copy.rows.notPrepared;
    return labelFrom(group === "status" ? copy.status : copy.obligation, rest.join("."), copy.rows.unknownStatus);
  };
  const periodText = (parts: PeriodParts) => {
    if (parts.kind === "month") return formatMonth(parts.month, locale);
    if (parts.kind === "range") return formatDateRange(parts.from, parts.to, locale);
    if (parts.kind === "quarter") return fill(copy.rows.quarter, { n: parts.quarter, year: parts.year });
    return parts.text;
  };
  const rowFor = (kind: string, periodKey: string) => rows?.find((candidate) => candidate.kind === kind && candidate.periodKey === periodKey);
  const packTitle = (pack: PackView["pack"]) => {
    const row = rowFor(pack.kind, pack.periodKey);
    return fill(copy.pack.title, { kind: kindLabel(pack.kind), period: periodText(periodParts(row ?? { periodKey: pack.periodKey, periodStart: null, periodEnd: null })) });
  };
  const shown = (figure: PackFigure) => {
    if (figure.value === null || figure.value === "") return "-";
    if (figure.kind === "pence") return formatMoney(figure.value as number);
    if (figure.kind === "pounds") return formatMoney((figure.value as number) * 100).replace(/\.00$/, "");
    return String(figure.value);
  };

  const load = useCallback(async () => {
    try {
      const response = await fetch(api);
      if (response.status === 403) { setState("forbidden"); return; }
      if (response.status === 404) { setState("notFound"); return; }
      if (!response.ok) { setState("failed"); return; }
      const loaded = await response.json() as { rows: FilingRow[]; legalForms: LegalForm[] };
      setRows(loaded.rows);
      setLegalForms(loaded.legalForms);
      setState("ready");
    } catch { setState("failed"); }
  }, [api]);

  const writePackParam = useCallback((packId: string | null) => {
    const url = new URL(window.location.href);
    if (packId) url.searchParams.set("pack", packId); else url.searchParams.delete("pack");
    window.history.replaceState(window.history.state, "", `${url.pathname}${url.search}${url.hash}`);
  }, []);

  const open = useCallback(async (packId: string, focus = true) => {
    try {
      const response = await fetch(`${api}/packs/${packId}`);
      if (!response.ok) return false;
      const next = await response.json() as PackView;
      setView(next);
      setPackError("");
      writePackParam(packId);
      if (focus) { wantFocus.current = true; setFocusTick((tick) => tick + 1); }
      return true;
    } catch { return false; }
  }, [api, writePackParam]);

  const loadYears = useCallback(async () => {
    setYearsState("loading");
    try {
      const response = await fetch(`/api/businesses/${businessId}/financial-years`);
      if (!response.ok) throw new Error("years");
      const list = (await response.json() as Year[]).sort((a, b) => b.startDate.localeCompare(a.startDate));
      setYears(list);
      setYearId((current) => current || list[0]?.id || "");
      setYearsState("ready");
    } catch { setYearsState("failed"); }
  }, [businessId]);

  useEffect(() => {
    void load();
    void loadYears();
    const requested = new URLSearchParams(window.location.search).get("pack");
    if (requested) void open(requested);
  }, [load, loadYears, open]);

  // The sheet that was just opened or prepared comes into view and takes focus, once the card is on screen.
  useEffect(() => {
    if (state !== "ready" || !view || !wantFocus.current) return;
    wantFocus.current = false;
    packRef.current?.scrollIntoView({ block: "start" });
    packHeadingRef.current?.focus();
  }, [view, state, focusTick]);

  const post = async (path: string, body: unknown = {}): Promise<PostResult> => {
    try {
      const response = await fetch(`${api}${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
      const json = await response.json().catch(() => null) as ({ pack?: { id: string } } & ErrorBody) | null;
      if (!response.ok) return { ok: false, text: errorText(json) };
      return { ok: true, json };
    } catch { return { ok: false, text: messages[locale].ui.common.offline }; }
  };

  /** `errorKey` is the row the press came from, or "pack" when it came from the open sheet. */
  const prepare = async (kind: string, periodKey: string, errorKey: string) => {
    if (busy) return;
    setBusy(`${kind}:${periodKey}`);
    setRowErrors((current) => ({ ...current, [errorKey]: "" }));
    if (errorKey === "pack") setPackError("");
    const built = await post("/packs", { kind, periodKey });
    if (!built.ok) {
      if (errorKey === "pack") setPackError(built.text); else setRowErrors((current) => ({ ...current, [errorKey]: built.text }));
    } else if (built.json?.pack) {
      if (await open(built.json.pack.id)) { toast.show({ message: copy.pack.prepared }); await load(); }
    }
    setBusy("");
  };

  const openRow = async (row: FilingRow) => {
    if (busy || !row.pack) return;
    const key = `${row.kind}:${row.periodKey}`;
    setRowErrors((current) => ({ ...current, [key]: "" }));
    if (!(await open(row.pack.id))) setRowErrors((current) => ({ ...current, [key]: copy.rows.openError }));
  };

  const approve = async (packId: string) => {
    if (busy) return;
    setBusy("approve");
    setPackError("");
    const done = await post(`/packs/${packId}/approve`);
    if (!done.ok) { setPackError(done.text); setBusy(""); return; }
    setConfirming(false);
    toast.show({ message: copy.pack.approved });
    await open(packId, false);
    await load();
    setBusy("");
  };

  const closePack = () => {
    setView(null);
    setPackError("");
    setConfirming(false);
    writePackParam(null);
    rowsHeadingRef.current?.focus();
  };

  const ctx: Ctx = { api, copy, locale, legalForms, yearId, years, setYearId, errorText, post, open, load };
  const today = new Date().toISOString().slice(0, 10);
  // Only a company pays its shareholders.
  const hasShareholders = legalForms.length === 0 || legalForms.includes("company");

  /** The name of a return. With its sheet already made, the whole row opens it. */
  const rowName = (row: FilingRow, words: ReactNode) => (row.pack
    ? <button type="button" className={`${compact.name} ${compact.cover}`} disabled={busy !== ""} onClick={() => void openRow(row)}>{words}<span className="sr-only"> {copy.rows.open}: {kindLabel(row.kind)}, {periodText(periodParts(row))}</span></button>
    : <p className={compact.name}>{words}</p>);

  const rowActions = (row: FilingRow) => {
    const key = `${row.kind}:${row.periodKey}`;
    const name = `${kindLabel(row.kind)}, ${periodText(periodParts(row))}`;
    return (
      <div className={compact.side}>
        {canEdit && (!row.pack || row.pack.status === "invalid") ? (
          <Button variant="secondary" busy={busy === key} busyLabel={copy.pack.building} disabled={busy !== "" && busy !== key} aria-label={busy === key ? undefined : `${copy.rows.prepare}: ${name}`} onClick={() => void prepare(row.kind, row.periodKey, key)}>{copy.rows.prepare}</Button>
        ) : null}
        {row.pack ? <RowChevron /> : null}
      </div>
    );
  };

  const dueText = (row: FilingRow, bucket: Bucket) => (bucket === "done"
    ? formatDate(row.dueDate, locale)
    : <>{formatDate(row.dueDate, locale)} · <span className={row.dueDate < today ? compact.late : undefined}>{relativeDay(row.dueDate, today, locale)}</span></>);

  /** One return in one row. `inGroup` leaves out the name, which the line above already says. */
  const renderRow = (row: FilingRow, bucket: Bucket, inGroup = false) => {
    const key = `${row.kind}:${row.periodKey}`;
    const status = statusOf(row);
    const period = periodText(periodParts(row));
    return (
      <li key={key} data-testid={`filing-row-${row.kind}-${row.periodKey}`}>
        <div className={compact.row}>
          <div className={compact.main}>
            {rowName(row, inGroup ? period : kindLabel(row.kind))}
            <p className={compact.muted}>{inGroup ? null : <><span data-period="">{period}</span> · </>}{dueText(row, bucket)}</p>
          </div>
          {status.key === "rows.notPrepared" ? null : <Badge tone={status.tone}>{statusText(status.key)}</Badge>}
          {rowActions(row)}
        </div>
        {rowErrors[key] ? <Notice tone="error">{rowErrors[key]}</Notice> : null}
      </li>
    );
  };

  const renderList = (bucket: Bucket, grouped: FilingRow[]) => (
    <ul className={compact.rows}>
      {(bucket === "overdue" || bucket === "later" ? groupByKind(grouped) : grouped.map((row) => ({ kind: row.kind, rows: [row] }))).map(({ kind, rows: same }) => {
        if (same.length === 1) return renderRow(same[0], bucket);
        const [oldest, ...others] = same;
        const months = same.every((row) => periodParts(row).kind === "month");
        const key = `${oldest.kind}:${oldest.periodKey}`;
        return (
          <li key={kind} data-testid={`filing-group-${kind}`}>
            <div className={compact.row} data-testid={`filing-row-${oldest.kind}-${oldest.periodKey}`}>
              <div className={compact.main}>
                {rowName(oldest, <>{kindLabel(kind)} · {fill(months ? copy.rows.months : copy.rows.periods, { count: same.length })}</>)}
                <p className={compact.muted}>{copy.rows.first} <span data-period="">{periodText(periodParts(oldest))}</span> · {dueText(oldest, bucket)}</p>
              </div>
              {rowActions(oldest)}
            </div>
            {rowErrors[key] ? <Notice tone="error">{rowErrors[key]}</Notice> : null}
            <details className={`lh-disclosure ${styles.others}`}>
              <summary>{fill(others.length === 1 ? copy.rows.other : copy.rows.others, { count: others.length })}</summary>
              <ul className={compact.rows}>{others.map((row) => renderRow(row, bucket, true))}</ul>
            </details>
          </li>
        );
      })}
    </ul>
  );

  const renderRows = () => {
    const sorted = sortRows(rows ?? []);
    const byBucket = new Map<Bucket, FilingRow[]>(BUCKETS.map((bucket) => [bucket, sorted.filter((row) => bucketOf(row, today) === bucket)]));
    const shownBuckets = OPEN_BUCKETS.filter((bucket) => (byBucket.get(bucket)?.length ?? 0) > 0);
    const caption = (bucket: Bucket) => fill(copy.rows.groups[bucket], { count: byBucket.get(bucket)?.length ?? 0 });
    return (
      <div className={compact.stack} id="due">
        <h2 className="sr-only" id="filings-rows-title" tabIndex={-1} ref={rowsHeadingRef}>{copy.rows.title}</h2>
        {shownBuckets.map((bucket) => (
          <section className={`lh-card ${compact.tight}`} key={bucket} aria-labelledby={`filings-${bucket}-title`}>
            <h2 className={compact.title} id={`filings-${bucket}-title`}>{caption(bucket)}</h2>
            {renderList(bucket, byBucket.get(bucket) as FilingRow[])}
          </section>
        ))}
        {shownBuckets.length === 0 ? <p className={`lh-card ${styles.quiet}`}>{sorted.length === 0 ? copy.rows.empty : copy.rows.nothingSoon}</p> : null}
        {(byBucket.get("later")?.length ?? 0) + (byBucket.get("done")?.length ?? 0) > 0 ? (
          <div className={`lh-card ${compact.folds}`}>
            {CLOSED_BUCKETS.map((bucket) => ((byBucket.get(bucket)?.length ?? 0) > 0 ? <Fold key={bucket} id={`filings-${bucket}`} title={caption(bucket)}>{renderList(bucket, byBucket.get(bucket) as FilingRow[])}</Fold> : null))}
          </div>
        ) : null}
      </div>
    );
  };

  const renderPack = (current: PackView) => {
    const { pack, obligation } = current;
    const record = obligation ? standingRecord(obligation) : null;
    const title = packTitle(pack);
    const said = (key: string) => pack.figures.find((figure) => figure.key === key)?.value;
    // A sheet prepared before December 2026 has them in English only.
    const blockers = String((ctx.locale === "es" ? said("blockers_es") : null) ?? said("blockers") ?? "");
    const warnings = String(pack.figures.find((figure) => figure.key === "warnings")?.value ?? "");
    const identifiers = pack.figures.find((figure) => figure.key === "identifiers")?.value;
    // The employer's return is read in the owner's language; its files keep the words of the official form.
    const own = (pack.kind === "employer_return" ? copy.employerReturn : {}) as Record<string, string>;
    const labelOf = (key: string, label: string) => labelFrom(own, key, label);
    const file = (format: string) => `${api}/packs/${pack.id}/download?format=${format}`;
    const tone = pack.status === "approved" ? "positive" : pack.status === "invalid" ? "negative" : "warning";
    const visibleFigures = pack.figures.filter((figure) => !HIDDEN_FIGURES.has(figure.key));
    const changes = current.changes.filter((change) => !HIDDEN_FIGURES.has(change.key));
    const cell = (value: unknown) => (value === undefined || value === null ? "-" : String(value));
    return (
      <section className={`lh-card ${compact.stack} ${styles.section}`} id="pack" aria-labelledby="filings-pack-title" data-testid="filing-pack" ref={packRef}>
        <div className={styles.packHead}>
          <h2 className={compact.title} id="filings-pack-title" tabIndex={-1} ref={packHeadingRef}>{title}</h2>
          <Button variant="secondary" onClick={closePack}>{copy.pack.close}</Button>
        </div>
        <p className={styles.badges}>
          <Badge tone={tone}>{labelFrom(copy.status, pack.status, copy.rows.unknownStatus)}</Badge>
          <span>{fill(copy.pack.version, { version: pack.version })}</span>
        </p>
        {pack.status === "invalid" ? <Notice tone="warning">{copy.pack.invalidNote}</Notice> : null}
        {identifiers === "masked" ? <p className={compact.muted}>{copy.pack.identifiersMasked}</p> : null}
        {identifiers === "shown" ? <p className={compact.muted}>{copy.pack.identifiersShown}</p> : null}
        {blockers ? <Notice tone="error" title={copy.pack.blockers}>{blockers}</Notice> : null}
        {warnings ? <Notice tone="warning" title={copy.pack.warnings}>{warnings.startsWith("No pay run was posted for this month.") ? labelOf("noPayRun", warnings) : warnings}</Notice> : null}
        {pack.payPence !== null && pack.payByDate ? (
          <div>
            <h3 className={compact.subtitle}>{copy.pack.payTitle}</h3>
            <p className={compact.strong}>{fill(copy.pack.pay, { amount: formatMoney(pack.payPence), date: formatDate(pack.payByDate, locale) })}</p>
          </div>
        ) : null}
        <div className={`${compact.table} ${compact.pairs}`}><DataTable
          caption={copy.pack.figures}
          rows={visibleFigures}
          rowKey={(figure) => figure.key}
          empty={null}
          columns={[
            { key: "figure", header: copy.pack.figure, primary: true, cell: (figure) => labelOf(figure.key, figure.label) },
            { key: "value", header: copy.pack.value, align: "end", hideLabelInCard: true, cell: (figure) => own[figure.key] ? humanizeServerText(shown(figure), locale) : shown(figure) },
          ]}
        /></div>
        {changes.length > 0 ? (
          <details className="lh-disclosure">
            <summary>{copy.pack.changes}</summary>
            <ul className={styles.list}>
              {changes.map((change) => <li key={change.key}>{fill(copy.pack.changeRow, { label: change.label, before: cell(change.before), after: cell(change.after) })}</li>)}
            </ul>
          </details>
        ) : null}
        {current.versions.length > 1 ? (
          <details className="lh-disclosure">
            <summary>{copy.pack.versions}</summary>
            <ul className={styles.list}>
              {current.versions.map((entry) => <li key={entry.id}>{fill(copy.pack.versionRow, { version: entry.version, status: labelFrom(copy.status, entry.status, copy.rows.unknownStatus) })}</li>)}
            </ul>
          </details>
        ) : null}
        {!confirming && packError ? <Notice tone="error">{packError}</Notice> : null}
        <div className="lh-actions">
          {canEdit && pack.status === "draft" ? <Button variant="primary" disabled={busy !== ""} onClick={() => { setPackError(""); setConfirming(true); }}>{copy.pack.approve}</Button> : null}
          {canEdit && pack.status !== "approved" ? <Button variant="secondary" busy={busy === `${pack.kind}:${pack.periodKey}`} busyLabel={copy.pack.building} disabled={busy !== "" && busy !== `${pack.kind}:${pack.periodKey}`} onClick={() => void prepare(pack.kind, pack.periodKey, "pack")}>{copy.pack.rebuild}</Button> : null}
          {pack.status === "approved" ? <p className={compact.muted}>{copy.pack.approvedNote}</p> : null}
        </div>
        <div className="lh-actions">
          <ButtonLink variant="secondary" href={file("pdf")}>{copy.pack.downloadPdf}</ButtonLink>
          <ButtonLink variant="secondary" href={file("csv")}>{copy.pack.downloadCsv}</ButtonLink>
          {pack.officialUrl ? <ButtonLink variant="quiet" href={pack.officialUrl} external>{copy.pack.official}</ButtonLink> : null}
        </div>
        {pack.status === "approved" && obligation ? (
          <>
            <h3>{copy.record.title}</h3>
            {record?.filedOn ? <p>{fill(copy.record.filedOn, { date: formatDate(record.filedOn, locale), reference: obligation.filedReference ? fill(copy.record.referenceSuffix, { reference: obligation.filedReference }) : "" })}</p> : null}
            {record?.paidOn ? <p>{fill(copy.record.paidOn, { date: formatDate(record.paidOn, locale), reference: obligation.paidReference ? fill(copy.record.referenceSuffix, { reference: obligation.paidReference }) : "" })}</p> : null}
            {!record?.filedOn ? <RecordForm ctx={ctx} packId={pack.id} mode="filed" defaults={{ amount: "" }} /> : null}
            {!record?.paidOn ? <RecordForm ctx={ctx} packId={pack.id} mode="paid" defaults={{ amount: pack.payPence === null || pack.payPence < 0 ? "" : formatPence(pack.payPence) }} /> : null}
          </>
        ) : null}
        <ConfirmDialog
          open={confirming}
          tone="default"
          title={fill(copy.pack.confirmTitle, { version: pack.version, title })}
          body={copy.pack.confirmBody}
          confirmLabel={copy.pack.confirm}
          cancelLabel={copy.pack.cancel}
          busy={busy === "approve"}
          error={confirming ? packError || null : null}
          onConfirm={() => void approve(pack.id)}
          onCancel={() => setConfirming(false)}
        />
      </section>
    );
  };

  /** The inputs and the archive both need a financial year. */
  const withYear = (children: ReactNode) => {
    if (yearsState === "loading") return <LoadingState label={copy.loadingRows} rows={2} />;
    if (yearsState === "failed") return <Notice tone="error" action={<Button variant="secondary" onClick={() => void loadYears()}>{copy.retry}</Button>}>{copy.yearsError}</Notice>;
    if (years.length === 0) {
      return <EmptyState title={copy.noYearTitle} body={copy.noYearBody} action={<ButtonLink variant="primary" href={hrefFor(`/business/${businessId}/settings/accounts`)}>{copy.noYearLink}</ButtonLink>} />;
    }
    return children;
  };

  return (
    <div className={compact.page}>
      <PageHeader title={copy.title} description={copy.description} />
      {state === "loading" ? <LoadingState label={copy.loadingRows} /> : null}
      {state === "forbidden" ? (
        <EmptyState title={copy.forbiddenTitle} body={copy.forbidden} action={<ButtonLink variant="primary" href={hrefFor(`/business/${businessId}`)}>{copy.backHome}</ButtonLink>} />
      ) : null}
      {state === "notFound" ? <EmptyState title={copy.notFoundTitle} body={copy.notFound} /> : null}
      {state === "failed" ? <ErrorState title={copy.loadErrorTitle} body={copy.loadError} retry={{ label: copy.retry, onClick: () => { setState("loading"); void load(); } }} /> : null}
      {state === "ready" ? (
        <>
          {view ? renderPack(view) : null}
          {renderRows()}
          <div className={`lh-card ${compact.folds}`}>
            <Fold id="inputs" title={copy.inputs.title}>
              <p className={compact.muted}>{copy.inputs.intro}</p>
              {withYear(<ReadOnlyFields><InputsEditor ctx={ctx} /></ReadOnlyFields>)}
            </Fold>
            {hasShareholders ? <Fold id="distributions" title={copy.distributions.title}><ReadOnlyFields><Distributions ctx={ctx} /></ReadOnlyFields></Fold> : null}
          </div>
        </>
      ) : null}
    </div>
  );
}
