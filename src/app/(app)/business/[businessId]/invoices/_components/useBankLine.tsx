"use client";

import { useCallback, useState, type ReactNode } from "react";

import { messages, type SupportedLocale } from "@/i18n/config";
import type { PaymentLineChoice } from "@/modules/invoices/invoice-service";
import { formatDate, formatMoney } from "@/ui/format";
import { ChoiceCards, ConfirmDialog } from "@/ui/primitives";

import { penceOf, type Payment } from "../[invoiceId]/review-shared";

/** Asks which movement of the bank paid an invoice: its id, "none", or null when the owner leaves without saying. `saving`: the invoice is approved already, and only its payment changes. */
export type AskBankLine = (lines: PaymentLineChoice[], payment: Payment, saving?: boolean) => Promise<string | null>;

/** The same money is never written twice in silence: the server says which movements may be this payment, and the owner which it is. */
export function useBankLine(locale: SupportedLocale): [ask: AskBankLine, dialog: ReactNode] {
  const text = messages[locale].capture.bankLine;
  const [asked, setAsked] = useState<{ lines: PaymentLineChoice[]; paid: boolean; saving: boolean; answer: (line: string | null) => void } | null>(null);
  const [open, setOpen] = useState(false);
  const [line, setLine] = useState("");
  const [error, setError] = useState<string | null>(null);
  const ask = useCallback<AskBankLine>((lines, payment, saving = false) => new Promise((answer) => {
    // Said to be paid, the only one is asked about because it does not name the supplier: nothing is marked beforehand. Nor
    // for whoever has just said that an approved invoice is not paid.
    setLine(lines.length === 1 && (payment.status !== "paid" ? !saving : lines[0].paidBefore) ? lines[0].id : ""); setError(null);
    setAsked({ lines, paid: payment.status === "paid", saving, answer });
    setOpen(true);
  }), []);
  const settle = (answer: string | null) => { asked?.answer(answer); setOpen(false); };
  const only = asked?.lines.length === 1 ? asked.lines[0] : null;
  const body = asked?.lines[0].paidBefore ? asked.lines[0].parts ? text.bodyBeforeParts : text.bodyBefore : only?.parts ? text.bodyParts : asked?.lines.some((one) => one.parts) ? text.bodyEither : text.body;
  const dialog = asked ? (
    <ConfirmDialog open={open} tone="default" title={only?.parts ? text.titleParts : only ? text.titleOne : text.title} body={body} confirmLabel={asked.saving ? text.save : text.confirm} cancelLabel={text.cancel}
      onConfirm={() => { if (line) settle(line); else setError(text.choose); }} onCancel={() => settle(null)}>
      <ChoiceCards name="bank-line" legend={text.title} legendHidden value={line} error={error} onChange={(value) => { setLine(value); setError(null); }}
        options={[
          ...asked.lines.map((one) => ({ value: one.id, label: one.narrative, description: (one.parts ?? [one]).map((part) => `${formatDate(part.date, locale)} · ${formatMoney(Math.abs(penceOf(part.amount.replace("-", "")) ?? 0))}`).join(", ") })),
          { value: "none", label: asked.paid ? text.noneOther : text.noneUnpaid },
        ]} />
    </ConfirmDialog>
  ) : null;
  return [ask, dialog];
}
