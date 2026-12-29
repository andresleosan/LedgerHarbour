"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";

import { messages } from "@/i18n/config";
import { Badge, Button, EmptyState, ErrorState, Field, LoadingState, focusFirstInvalid, Notice, PageHeader, Row, RowMore, Rows, Select, TextInput, useConfirm, useToast } from "@/ui/primitives";
import { humanLabel } from "@/ui/labels/human-label";
import { useUrlLocale } from "@/ui/useUrlLocale";

import type { PageAccess } from "../_lib/page-access";
import s from "../_lib/settings.module.css";

type Currency = { id: string; name: string; symbol: string; isoCode: string | null; decimalCount: number; isStandard: boolean; isActive: boolean };
type ErrorPayload = { error?: { code?: string } };
type Copy = typeof messages.en.currencies;

const DECIMAL_CHOICES = [0, 1, 2, 3, 4, 5, 6];
const isAccessCode = (code: string | undefined) => code === "BUSINESS_ACCESS_DENIED" || code === "INSUFFICIENT_CAPABILITY";
const fill = (text: string, values: Record<string, string | number>) => text.replace(/\{(\w+)\}/g, (whole, key: string) => (key in values ? String(values[key]) : whole));

function messageForError(code: string | undefined, copy: Copy): string {
  if (code === "CURRENCY_NAME_CONFLICT" || code === "CURRENCY_REPOSITORY_CONFLICT") return copy.conflictError;
  if (code === "INVALID_CURRENCY") return copy.invalidError;
  if (isAccessCode(code)) return copy.accessError;
  if (code === "INACTIVE_BUSINESS") return copy.inactiveError;
  if (code === "CURRENCY_NOT_FOUND") return copy.notFoundError;
  return copy.networkError;
}

class ApiError extends Error {
  constructor(readonly code: string | undefined) { super(code); }
}

const EMPTY_FORM = { name: "", symbol: "", decimalCount: "2", isoCode: "" };

export default function CurrenciesView({ businessId, access }: { businessId: string; access: PageAccess | null }) {
  const { locale } = useUrlLocale();
  const copy = messages[locale].currencies;
  const toast = useToast();
  const confirm = useConfirm();
  const ids = useId();
  const listTitleId = `${ids}-list`;
  const api = `/api/businesses/${businessId}/currencies`;

  const [currencies, setCurrencies] = useState<Currency[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const formRef = useRef<HTMLFormElement>(null);
  const [adding, setAdding] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<{ name?: string; symbol?: string }>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [rowError, setRowError] = useState<{ id: string; message: string } | null>(null);
  const [creating, setCreating] = useState(false);
  const [stoppingId, setStoppingId] = useState<string | null>(null);
  const [denied, setDenied] = useState<string | null>(null);

  const readOnly = (access !== null && !access.canEdit) || denied !== null;

  const load = useCallback(async () => {
    try {
      const response = await fetch(api);
      const payload = await response.json() as Currency[] & ErrorPayload;
      if (!response.ok) throw new ApiError(payload.error?.code);
      setCurrencies(payload as Currency[]);
      setLoadError(null);
    } catch (cause) {
      setLoadError(messageForError(cause instanceof ApiError ? cause.code : undefined, copy));
    }
  }, [api, copy]);

  useEffect(() => { void load(); }, [load]);

  const retry = () => { setLoadError(null); setCurrencies(null); void load(); };

  const close = () => { setAdding(false); setForm(EMPTY_FORM); setFieldErrors({}); setFormError(null); requestAnimationFrame(() => document.getElementById("currency-add")?.focus()); };

  const create = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const submitted = new FormData(event.currentTarget);
    const submittedForm = { name: String(submitted.get("currencyName") ?? "").trim(), symbol: String(submitted.get("currencySymbol") ?? "").trim(), decimalCount: String(submitted.get("currencyDecimals") ?? "2"), isoCode: String(submitted.get("currencyIso") ?? "").trim() };
    setFormError(null);
    const missing = { ...(submittedForm.name ? {} : { name: copy.nameRequired }), ...(submittedForm.symbol ? {} : { symbol: copy.symbolRequired }) };
    setFieldErrors(missing);
    if (Object.keys(missing).length > 0) { requestAnimationFrame(() => { if (formRef.current) focusFirstInvalid(formRef.current); }); return; }
    setCreating(true);
    try {
      const response = await fetch(api, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: submittedForm.name, symbol: submittedForm.symbol, decimalCount: Number(submittedForm.decimalCount), isoCode: submittedForm.isoCode || null }) });
      const payload = await response.json() as Currency & ErrorPayload;
      if (!response.ok) throw new ApiError(payload.error?.code);
      close();
      await load();
      toast.show({ message: fill(copy.added, { name: submittedForm.name }) });
    } catch (cause) {
      const code = cause instanceof ApiError ? cause.code : undefined;
      const message = messageForError(code, copy);
      if (isAccessCode(code)) setDenied(message);
      setFormError(message);
    } finally {
      setCreating(false);
    }
  };

  const stop = async (currency: Currency) => {
    const ok = await confirm({
      title: fill(copy.confirmStopTitle, { name: currency.name }),
      body: currency.isStandard ? copy.confirmDeactivateStandard : copy.confirmDeactivate,
      confirmLabel: copy.deactivate,
      cancelLabel: messages[locale].ui.common.cancel,
      tone: "danger",
    });
    if (!ok) return;
    setStoppingId(currency.id); setRowError(null);
    try {
      const response = await fetch(api, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ currencyId: currency.id, isActive: false }) });
      const payload = await response.json() as Currency & ErrorPayload;
      if (!response.ok) throw new ApiError(payload.error?.code);
      await load();
      toast.show({ message: fill(copy.stopped, { name: currency.name }) });
    } catch (cause) {
      const code = cause instanceof ApiError ? cause.code : undefined;
      const message = messageForError(code, copy);
      if (isAccessCode(code)) setDenied(message);
      setRowError({ id: currency.id, message });
    } finally {
      setStoppingId(null);
    }
  };

  const update = (patch: Partial<typeof EMPTY_FORM>) => { setForm((current) => ({ ...current, ...patch })); setFieldErrors({}); };
  const role = access ? humanLabel("role", access.role, locale) : humanLabel("role", "", locale);

  return (
    <div className="lh-page">
      <PageHeader title={copy.title} description={copy.description} />
      {readOnly ? <Notice tone="info">{access && !access.canEdit ? fill(copy.readOnly, { role }) : denied}</Notice> : null}
      {loadError !== null ? (
        <ErrorState title={copy.loadError} body={loadError} retry={{ label: copy.retry, onClick: retry }} />
      ) : currencies === null ? (
        <LoadingState label={copy.title} />
      ) : (
        <>
          <section className="lh-card" aria-labelledby={listTitleId}>
            <div className={s.section}>
              <h2 id={listTitleId}>{copy.listTitle}</h2>
              {currencies.length === 0 ? <EmptyState title={copy.emptyTitle} body={copy.empty} /> : (
                <Rows labelledBy={listTitleId}>
                  {currencies.map((currency) => (
                    <Row
                      key={currency.id}
                      title={`${currency.name} (${currency.symbol})`}
                      detail={[currency.isoCode ?? copy.noIso, currency.isStandard ? null : fill(copy.decimals, { count: currency.decimalCount })].filter(Boolean).join(" · ")}
                      badge={currency.isActive ? undefined : <Badge tone="neutral">{copy.inactive}</Badge>}
                      // The books are in pounds, and a currency cannot be switched back on: pounds are never offered.
                      action={currency.isActive && !readOnly && currency.isoCode !== "GBP" ? (
                        <RowMore name={currency.name} disabled={stoppingId === currency.id} actions={[{ label: copy.deactivate, onSelect: () => void stop(currency) }]} />
                      ) : undefined}
                      below={rowError?.id === currency.id ? <Notice tone="error">{rowError.message}</Notice> : undefined}
                    />
                  ))}
                </Rows>
              )}
              {readOnly || adding ? null : <div><Button id="currency-add" onClick={() => setAdding(true)}>{copy.create}</Button></div>}
            </div>
          </section>
          {readOnly || !adding ? null : (
            <section className="lh-card" aria-labelledby={`${ids}-add`}>
              <form className={`${s.section} lh-measure`} ref={formRef} noValidate onKeyDown={(event) => { if (event.key === "Escape" && !creating) { event.preventDefault(); close(); } }} onSubmit={(event) => void create(event)}>
                <h2 id={`${ids}-add`}>{copy.addTitle}</h2>
                <div className={s.grid2}>
                  <Field label={copy.nameLabel} hint={copy.nameHint} error={fieldErrors.name}>
                    {(control) => <TextInput {...control} name="currencyName" autoFocus value={form.name} autoComplete="off" onChange={(event) => update({ name: event.target.value })} />}
                  </Field>
                  <Field label={copy.symbolLabel} hint={copy.symbolHint} error={fieldErrors.symbol}>
                    {(control) => <TextInput {...control} name="currencySymbol" value={form.symbol} autoComplete="off" onChange={(event) => update({ symbol: event.target.value })} />}
                  </Field>
                  <Field label={copy.decimalLabel} hint={copy.decimalHint}>
                    {(control) => (
                      <Select {...control} name="currencyDecimals" value={form.decimalCount} onChange={(event) => update({ decimalCount: event.target.value })}>
                        {DECIMAL_CHOICES.map((count) => <option key={count} value={String(count)}>{count}</option>)}
                      </Select>
                    )}
                  </Field>
                  <Field label={copy.isoLabel} hint={copy.isoHint} optional>
                    {(control) => <TextInput {...control} name="currencyIso" value={form.isoCode} autoComplete="off" onChange={(event) => update({ isoCode: event.target.value })} />}
                  </Field>
                </div>
                {formError ? <Notice tone="error">{formError}</Notice> : null}
                <div className="lh-actions">
                  <Button variant="primary" type="submit" busy={creating}>{copy.create}</Button>
                  <Button disabled={creating} onClick={close}>{messages[locale].ui.common.cancel}</Button>
                </div>
              </form>
            </section>
          )}
        </>
      )}
    </div>
  );
}
