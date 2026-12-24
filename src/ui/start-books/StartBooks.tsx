"use client";

import { useEffect, useState } from "react";

import { messages } from "@/i18n/config";
import { formatDateRange } from "@/ui/format";
import { Button, Field, fillText, Notice, SegmentedChoice, Sheet, TextInput, todayIso, useToast } from "@/ui/primitives";
import { useUrlLocale } from "@/ui/useUrlLocale";

import { yearHolding } from "./start-books";

const JSON_HEADERS = { "Content-Type": "application/json" };
/** Whether it runs from January to December: then the year alone names it. */
const natural = (year: { startDate: string; endDate: string }) => year.startDate.endsWith("-01-01") && year.endDate.endsWith("-12-31");
type Answer = { ok: true; id?: string } | { ok: false; code?: string };

async function post(url: string, body: unknown): Promise<Answer> {
  try {
    const response = await fetch(url, { method: "POST", headers: JSON_HEADERS, body: JSON.stringify(body) });
    if (response.ok) return { ok: true, id: (await response.json().catch(() => null) as { id?: string } | null)?.id };
    return { ok: false, code: (await response.json().catch(() => null) as { error?: { code?: string } } | null)?.error?.code };
  } catch { return { ok: false }; }
}

/** The dates of the first year, from the year end the owner gave in the setup; the calendar year until they say. */
async function firstYear(businessId: string): Promise<{ startDate: string; endDate: string }> {
  const yearEnd = await fetch(`/api/businesses/${businessId}/profile`).then(async (response) => (response.ok ? (await response.json() as { profile?: { yearEnd?: { month: number; day: number } } }).profile?.yearEnd : undefined)).catch(() => undefined);
  return yearHolding(todayIso(), yearEnd ?? { month: 12, day: 31 });
}

/** The business's first year, for a page that needs one and has none; true when there is one afterwards. */
export async function openFirstYear(businessId: string): Promise<boolean> {
  const made = await post(`/api/businesses/${businessId}/financial-years`, await firstYear(businessId));
  return made.ok || made.code === "FINANCIAL_YEAR_ALREADY_OPEN";
}

/** The business's cash box, made when the owner first says something was paid in cash; its id, or null when it could not be. */
export async function openCashBox(businessId: string, hasYear: boolean, locale: "en" | "es"): Promise<string | null> {
  if (!hasYear && !await openFirstYear(businessId)) return null;
  const made = await post(`/api/businesses/${businessId}/money-accounts`, { name: messages[locale].ui.startBooks.cash, kind: "cash", locale });
  return made.ok ? made.id ?? null : null;
}

function useFirstYear(businessId: string, needed: boolean) {
  const [year, setYear] = useState<{ startDate: string; endDate: string } | null>(null);
  useEffect(() => {
    if (!needed) return undefined;
    let active = true;
    void firstYear(businessId).then((dates) => { if (active) setYear(dates); });
    return () => { active = false; };
  }, [businessId, needed]);
  return year;
}

function useErrorText() {
  const { locale } = useUrlLocale();
  const copy = messages[locale].moneySettings;
  return (code: string | undefined) => (code && code in copy.errors ? copy.errors[code as keyof typeof copy.errors] : copy.saveError);
}

/** Opens the business's first year with one tap, where a page cannot work without it. The same as Settings › Bank and year. */
export function OpenYearButton({ businessId, onDone }: { businessId: string; onDone(): void }) {
  const { locale } = useUrlLocale();
  const copy = messages[locale].ui.startBooks;
  const year = useFirstYear(businessId, true);
  const errorText = useErrorText();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const open = async () => {
    if (!year) return;
    setBusy(true); setError(null);
    const result = await post(`/api/businesses/${businessId}/financial-years`, year);
    setBusy(false);
    if (result.ok) onDone(); else setError(errorText(result.code));
  };
  return (
    <>
      <Button variant="primary" busy={busy} disabled={!year} onClick={() => void open()}>{year ? fillText(copy.openYear, { year: natural(year) ? year.startDate.slice(0, 4) : formatDateRange(year.startDate, year.endDate, locale) }) : copy.openYear.replace(" {year}", "")}</Button>
      {error ? <Notice tone="error">{error}</Notice> : null}
    </>
  );
}

/**
 * Adds a bank or cash account without leaving what the owner was doing. A business with no year yet gets its first one
 * with it, and the form says so: an account is of no use without one.
 */
export function AddAccountButton({ businessId, hasYear, onDone, variant = "quiet", label }: { businessId: string; hasYear: boolean; onDone(): void; variant?: "primary" | "secondary" | "quiet"; label: string }) {
  const { locale } = useUrlLocale();
  const copy = messages[locale].ui.startBooks;
  const settings = messages[locale].moneySettings;
  const toast = useToast();
  const errorText = useErrorText();
  const [open, setOpen] = useState(false);
  const [kind, setKind] = useState<"bank" | "cash">("bank");
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [yearMade, setYearMade] = useState(false);
  const needsYear = !hasYear && !yearMade;
  const year = useFirstYear(businessId, open && needsYear);
  const save = async () => {
    const clean = name.trim();
    if (!clean) { setError(copy.needsName); return; }
    setBusy(true); setError(null);
    if (needsYear && year) {
      const made = await post(`/api/businesses/${businessId}/financial-years`, year);
      if (!made.ok && made.code !== "FINANCIAL_YEAR_ALREADY_OPEN") { setBusy(false); setError(errorText(made.code)); return; }
      setYearMade(true);
    }
    const result = await post(`/api/businesses/${businessId}/money-accounts`, { name: clean, kind, locale });
    setBusy(false);
    if (!result.ok) { setError(errorText(result.code)); return; }
    setOpen(false);
    toast.show({ message: settings.accountAdded });
    onDone();
  };
  return (
    <>
      <Button variant={variant} aria-haspopup="dialog" onClick={() => { setError(null); setOpen(true); }}>{label}</Button>
      <Sheet open={open} onClose={() => setOpen(false)} title={settings.addTitle}>
        {open ? (
          <form className="lh-form" noValidate onSubmit={(event) => { event.preventDefault(); void save(); }}>
            <SegmentedChoice legend={settings.kindLabel} name="new-account-kind" value={kind} onChange={(value) => setKind(value as "bank" | "cash")} options={[{ value: "bank", label: copy.bank }, { value: "cash", label: copy.cash }]} />
            <Field label={settings.accountName} hint={kind === "bank" ? copy.nameHint : copy.cashHint} error={error}>
              {(control) => <TextInput {...control} maxLength={100} autoComplete="off" enterKeyHint="done" autoFocus value={name} onChange={(event) => { setName(event.target.value); setError(null); }} />}
            </Field>
            {needsYear && year ? <p className="lh-field-hint">{fillText(copy.withYear, { range: formatDateRange(year.startDate, year.endDate, locale) })}</p> : null}
            <div className="lh-actions"><Button type="submit" variant="primary" busy={busy} disabled={needsYear && !year}>{settings.addAccount}</Button></div>
          </form>
        ) : null}
      </Sheet>
    </>
  );
}
