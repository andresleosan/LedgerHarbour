"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";

import { messages, type SupportedLocale } from "@/i18n/config";
import { markErrorText, typedPence } from "@/modules/filings/ui/TaxDateRows";
import { formatDate, formatMoney } from "@/ui/format";
import { AmountInput, Button, DataTable, Field, Notice, TextInput, focusFirstInvalid, useToast } from "@/ui/primitives";

import compact from "../calendar/compact.module.css";

import styles from "./filings.module.css";

type DistributionRow = { id: string; date: string; shareholderName: string; amountPence: number; notes: string | null };

/** What a company paid its shareholders: the list, and the form behind a fold. */
export function Distributions({ api, locale }: { api: string; locale: SupportedLocale }) {
  const copy = messages[locale].filings;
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
    try { if (!amount.trim()) throw new RangeError("empty"); amountPence = typedPence(amount); } catch { found.amount = copy.errors.amount; }
    setProblems(found);
    setError("");
    if (found.date || found.holder || found.amount) { requestAnimationFrame(() => focusFirstInvalid(form)); return; }
    setSaving(true);
    try {
      const response = await fetch(`${api}/distributions`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ date: day, shareholderName: holder, amountPence, notes: notes || undefined }) });
      if (!response.ok) { setError(markErrorText((await response.json().catch(() => null) as { error?: { code?: string } } | null)?.error?.code ?? "default", locale)); return; }
      setDay(""); setHolder(""); setAmount(""); setNotes("");
      toast.show({ message: copy.distributions.saved });
      await reload();
    } catch {
      setError(messages[locale].ui.common.offline);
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
      <details className="lh-disclosure">
        <summary>{copy.distributions.add}</summary>
        <form className={styles.form} noValidate onSubmit={(event) => void submit(event)}>
          <div className={styles.fields}>
            <Field label={copy.distributions.date} error={problems.date}>{(control) => <TextInput {...control} type="date" value={day} onChange={(event) => setDay(event.target.value)} />}</Field>
            <Field label={copy.distributions.shareholder} error={problems.holder}>{(control) => <TextInput {...control} maxLength={200} value={holder} onChange={(event) => setHolder(event.target.value)} />}</Field>
            <Field label={copy.distributions.amount} error={problems.amount}>{(control) => <AmountInput {...control} value={amount} onValueChange={setAmount} />}</Field>
            <Field label={copy.distributions.notes} optional>{(control) => <TextInput {...control} maxLength={500} value={notes} onChange={(event) => setNotes(event.target.value)} />}</Field>
          </div>
          {error ? <Notice tone="error">{error}</Notice> : null}
          <div className="lh-actions"><Button type="submit" variant="secondary" busy={saving} busyLabel={copy.distributions.saving}>{copy.distributions.save}</Button></div>
        </form>
      </details>
    </>
  );
}
