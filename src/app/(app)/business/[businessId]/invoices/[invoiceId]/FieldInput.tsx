"use client";

import { receiptNumberFor } from "@/modules/documents/field-guide";
import { AmountInput, ChoiceCards, DateQuick, TextInput, Textarea, addDays, fillText, todayIso, useCaptureText } from "@/ui/primitives";
import { formatMoney } from "@/ui/format";

import styles from "./capture.module.css";
import { proposedSubtotal, type InvoicePaper } from "./capture-shared";
import { penceOf, type FieldKey } from "./review-shared";

export interface FieldInputProps {
  paper: InvoicePaper;
  field: FieldKey;
  value: string;
  onChange(value: string): void;
  id: string;
  /** Every answer so far: shortcuts are made from them ("Same as the invoice", "84.00 − 4.00"). */
  values: Record<string, string>;
  invoiceId: string;
  /** Suppliers already used by the business, offered as one-tap chips. */
  suppliers?: string[];
  "aria-describedby"?: string;
  "aria-invalid"?: true;
  "aria-labelledby"?: string;
  enterKeyHint?: "next" | "done";
  disabled?: boolean;
  /** What is asked, for the controls that carry their own name (the currencies). */
  question?: string;
  /** Only the currencies the app keeps, with no other to type. */
  keptOnly?: boolean;
}

const CURRENCIES = ["GBP", "EUR", "USD"] as const;

/** The right control for one invoice detail: the right keyboard, its shortcuts and its one-tap answers. */
export function FieldInput({ paper, field, value, onChange, id, values, invoiceId, suppliers = [], "aria-describedby": describedBy, "aria-invalid": invalid, "aria-labelledby": labelledBy, enterKeyHint = "next", disabled, question, keptOnly }: FieldInputProps) {
  const { capture } = useCaptureText();
  const shared = { id, "aria-describedby": describedBy, "aria-invalid": invalid, "aria-labelledby": labelledBy, disabled };

  if (field === "invoiceDate" || field === "dueDate") {
    const today = todayIso();
    const invoiceDate = values.invoiceDate ?? "";
    const shortcuts = field === "invoiceDate"
      ? [{ label: capture.dates.today, value: today }, { label: capture.dates.yesterday, value: addDays(today, -1) }]
      : [{ label: capture.dates.sameAsInvoice, value: invoiceDate }, { label: capture.dates.plus30, value: addDays(invoiceDate, 30) }];
    return <DateQuick {...shared} value={value} onChange={onChange} shortcuts={shortcuts} enterKeyHint={enterKeyHint} />;
  }

  if (field === "total" || field === "taxAmount" || field === "subtotal") {
    const proposal = field === "subtotal" ? proposedSubtotal(values.total ?? "", values.taxAmount ?? "") : null;
    const money = (text: string) => { const pence = penceOf(text); return pence === null ? text : formatMoney(pence); };
    return (
      <div className={styles.controlStack}>
        <AmountInput id={id} aria-describedby={describedBy} aria-invalid={invalid} value={value} disabled={disabled} onValueChange={onChange} />
        {field === "taxAmount" ? (
          <div className={styles.inlineChoices}>
            <button type="button" className="lh-chip" aria-pressed={value === "0.00"} disabled={disabled} onClick={() => onChange("0.00")}>{capture.amounts.noTax}</button>
          </div>
        ) : null}
        {proposal !== null ? (
          <div className={styles.inlineChoices}>
            <p className={styles.proposal}>{fillText(capture.amounts.proposal, { total: money(values.total), tax: money(values.taxAmount), result: money(proposal) })}</p>
            <button type="button" className="lh-chip" aria-pressed={value === proposal} disabled={disabled} onClick={() => onChange(proposal)}>{fillText(capture.amounts.useProposal, { amount: money(proposal) })}</button>
          </div>
        ) : null}
      </div>
    );
  }

  if (field === "currencyReference") {
    const known = (CURRENCIES as readonly string[]).includes(value);
    const choice = value === "" ? "" : known ? value : "other";
    return (
      <div className={styles.controlStack}>
        <ChoiceCards
          name={`${id}-currency`}
          legend={labelledBy ? undefined : question ?? capture.fields.invoice.currencyReference.label}
          legendHidden
          labelledBy={labelledBy}
          describedBy={describedBy}
          columns={2}
          value={choice}
          disabled={disabled}
          options={[...CURRENCIES.map((code) => ({ value: code as string, label: capture.currency[code] })), ...(keptOnly && choice !== "other" ? [] : [{ value: "other", label: capture.currency.other }])]}
          onChange={(next) => onChange(next === "other" ? (known ? "" : value) : next)}
          after={{
            other: (
              <div className="lh-field">
                <label className="lh-field-label" htmlFor={id}>{capture.currency.otherLabel}</label>
                <p className="lh-field-hint" id={`${id}-other-hint`}>{capture.currency.otherHint}</p>
                <TextInput id={id} value={known ? "" : value} maxLength={3} autoCapitalize="characters" autoComplete="off" spellCheck={false} enterKeyHint={enterKeyHint} aria-describedby={`${id}-other-hint`} aria-invalid={invalid} disabled={disabled} onChange={(event) => onChange(event.target.value.toUpperCase().replace(/[^A-Z]/g, ""))} />
              </div>
            ),
          }}
        />
      </div>
    );
  }

  if (field === "notes") return <Textarea {...shared} value={value} onChange={(event) => onChange(event.target.value)} />;

  const generated = receiptNumberFor(invoiceId, values.invoiceDate);
  const chips = field === "supplier" ? suppliers.filter((name) => name.trim() !== "").slice(0, 5) : [];
  return (
    <div className={styles.controlStack}>
      <TextInput
        {...shared}
        value={value}
        type="text"
        inputMode="text"
        enterKeyHint={enterKeyHint}
        autoComplete="off"
        autoCapitalize={field === "invoiceNumber" ? "characters" : "words"}
        spellCheck={field === "invoiceNumber" ? false : undefined}
        onChange={(event) => onChange(event.target.value)}
      />
      {chips.length > 0 ? (
        <div className={styles.inlineChoices} role="group" aria-label={capture.fields[paper].supplier.label}>
          {chips.map((name) => <button key={name} type="button" className="lh-chip" aria-pressed={name === value} disabled={disabled} onClick={() => onChange(name)}>{name}</button>)}
        </div>
      ) : null}
      {field === "invoiceNumber" && paper === "receipt" ? (
        <div className={styles.inlineChoices}>
          <button type="button" className="lh-chip" aria-pressed={value === generated} aria-describedby={`${id}-none-hint`} disabled={disabled} onClick={() => onChange(generated)}>{capture.receiptNumber.none}</button>
          <p className={styles.proposal} id={`${id}-none-hint`}>{fillText(capture.receiptNumber.noneHint, { number: generated })}</p>
        </div>
      ) : null}
    </div>
  );
}
