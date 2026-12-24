"use client";

import { useState, type ReactNode } from "react";

import type { SupportedLocale } from "@/i18n/config";
import { parsePounds } from "@/modules/accounting/money";
import type { PayRun } from "@/modules/payroll/repository";
import type { WageLine } from "@/modules/payroll/wage-payments";
import { formatDate, formatMoney } from "@/ui/format";
import { ConfirmDialog } from "@/ui/primitives";

import type { PayrollCopy } from "./employee-form";
import styles from "./payroll.module.css";

const NONE = "none";
const penceOf = (line: WageLine) => -parsePounds(line.amount);

/** Asks which wages the bank already paid are this run's payment: their ids, none of them, or null when the owner leaves without saying. */
export function useWagePayments(locale: SupportedLocale, copy: PayrollCopy): [ask: (lines: WageLine[], run: PayRun) => Promise<string[] | null>, dialog: ReactNode] {
  const text = copy.runs;
  const [asked, setAsked] = useState<{ lines: WageLine[]; answer: (ids: string[] | null) => void } | null>(null);
  const [open, setOpen] = useState(false);
  const [picked, setPicked] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const ask = (lines: WageLine[], run: PayRun) => new Promise<string[] | null>((answer) => {
    // What each person takes home, or the whole run, to the penny: that one comes ticked.
    const pay = new Set([run.netPence, ...run.lines.map((line) => line.netPence)]);
    setPicked(lines.filter((line) => pay.has(penceOf(line))).map((line) => line.id));
    setError(null);
    setAsked({ lines, answer });
    setOpen(true);
  });
  const settle = (ids: string[] | null) => { asked?.answer(ids); setOpen(false); };
  const toggle = (id: string, on: boolean) => {
    setError(null);
    setPicked((current) => (!on ? current.filter((one) => one !== id) : id === NONE ? [NONE] : [...current.filter((one) => one !== NONE), id]));
  };
  const choice = (id: string, label: ReactNode) => (
    <label className="lh-choice" key={id}><input type="checkbox" checked={picked.includes(id)} aria-invalid={error ? true : undefined} onChange={(event) => toggle(id, event.target.checked)} /><span>{label}</span></label>
  );
  const dialog = asked ? (
    <ConfirmDialog open={open} tone="default" title={text.paid.title} body={text.paid.body} confirmLabel={text.post} cancelLabel={text.confirm.postNo} error={error}
      onConfirm={() => { if (picked.length === 0) setError(text.paid.choose); else settle(picked.filter((id) => id !== NONE)); }} onCancel={() => settle(null)}>
      <fieldset className={`${styles.bare} ${styles.stack}`}>
        <legend className="sr-only">{text.paid.title}</legend>
        {asked.lines.map((line) => choice(line.id, `${line.narrative} · ${formatDate(line.date, locale)} · ${formatMoney(penceOf(line))}`))}
        {choice(NONE, text.paid.none)}
      </fieldset>
    </ConfirmDialog>
  ) : null;
  return [ask, dialog];
}
