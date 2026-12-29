"use client";

import { useRouter } from "next/navigation";
import { useId, useState } from "react";

import { messages, type SupportedLocale } from "@/i18n/config";
import type { PaymentLineChoice } from "@/modules/invoices/invoice-service";
import { Button, Notice, Sheet, todayIso, useToast } from "@/ui/primitives";

import { focusBeside } from "../../documents/RemovePaper";
import { paymentFrom, proposedPayment } from "../[invoiceId]/capture-shared";
import { ISO_DAY, messageForError, paymentMessageFor, type MoneyAccount, type Payment } from "../[invoiceId]/review-shared";
import styles from "./invoice-rows.module.css";
import { totalText } from "./invoice-text";
import { NO_PAYMENT, PaymentQuestion, type PaymentDraft } from "./PaymentQuestion";
import { useBankLine } from "./useBankLine";

export interface PayInvoiceProps {
  locale: SupportedLocale;
  invoice: { id: string; supplier: string; total: string | null; currencyReference: string | null; invoiceDate: string | null };
  accounts: MoneyAccount[];
  canPayFromAccount: boolean;
}

/** «Mark paid» on the line of an invoice still owed: today, its total and the only account are already filled in. */
export function PayInvoice({ locale, invoice, accounts, canPayFromAccount }: PayInvoiceProps) {
  const copy = messages[locale].invoices;
  const router = useRouter();
  const toast = useToast();
  const [askBankLine, bankLineDialog] = useBankLine(locale);
  const buttonId = useId();
  const [open, setOpen] = useState(false);
  const [payment, setPayment] = useState<PaymentDraft>(NO_PAYMENT);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const active = accounts.filter((account) => account.isActive);
  const currency = invoice.currencyReference?.trim() || "GBP";
  const proposal = { paidOn: todayIso(), amount: proposedPayment({ total: invoice.total ?? "", currencyReference: currency }, []).amount };

  const start = () => {
    const only = canPayFromAccount && active.length === 1 ? active[0] : null;
    setPayment(only ? { answer: only.kind === "cash" ? "cash" : "account", accountId: only.id, ...proposal } : NO_PAYMENT);
    setError(null);
    setOpen(true);
  };
  const save = async () => {
    const answer = paymentFrom(payment.answer, payment.accountId, payment.paidOn, payment.amount);
    if (typeof answer === "string") { setError(answer === "choose" ? copy.paymentRequired : copy.paymentInvalid); return; }
    setBusy(true); setError(null);
    const send = async (body: Payment) => {
      const response = await fetch(`/api/invoices/${invoice.id}/payment`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      return { ok: response.ok, result: await response.json() as { error?: { code?: string }; lines?: PaymentLineChoice[] } };
    };
    try {
      let sent = await send(answer);
      if (!sent.ok && sent.result.lines) {
        const bankLine = await askBankLine(sent.result.lines, answer, true);
        if (bankLine === null) return;
        sent = await send({ ...answer, bankLine } as Payment);
      }
      if (!sent.ok) { const code = sent.result.error?.code; setError(paymentMessageFor(code, copy) ?? messageForError(code, copy)); return; }
      setOpen(false);
      toast.show({ message: copy.paymentSaved });
      // Once the sheet has closed and given the focus back to this line, which is about to go.
      requestAnimationFrame(() => { focusBeside(document.getElementById(buttonId)); router.refresh(); });
    } catch { setError(copy.networkError); } finally { setBusy(false); }
  };

  return (
    <span className={styles.action}>
      <Button id={buttonId} aria-haspopup="dialog" onClick={start}>{copy.markPaidShort}<span className="sr-only"> {invoice.supplier}</span></Button>
      <Sheet open={open} onClose={() => setOpen(false)} title={invoice.supplier}>
        <div className={styles.stack}>
          <p className={styles.sum}>{totalText(invoice)}</p>
          <PaymentQuestion
            name={`payment-choice-${invoice.id}`} legend={copy.paymentQuestion} value={payment} onChange={(next) => { setPayment(next); setError(null); }} accounts={accounts} canPayFromAccount={canPayFromAccount}
            offerUnpaid={false} proposal={proposal} paperDay={ISO_DAY.test(invoice.invoiceDate ?? "") ? invoice.invoiceDate! : ""} foreign={currency.toUpperCase() !== "GBP"} disabled={busy}
          />
          {error ? <Notice tone="error">{error}</Notice> : null}
          <Button variant="primary" fullWidth busy={busy} onClick={() => void save()}>{copy.savePayment}</Button>
        </div>
      </Sheet>
      {bankLineDialog}
    </span>
  );
}
