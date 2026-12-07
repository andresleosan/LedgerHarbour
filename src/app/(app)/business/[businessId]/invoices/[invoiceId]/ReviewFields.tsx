"use client";

import { Badge, ButtonLink, Field, Textarea, TextInput } from "@/ui/primitives";

import moneyStyles from "../../_money/money.module.css";
import styles from "./review.module.css";
import { fields, fill, ISO_DAY, MIN_APPROVAL_CONFIDENCE, type Copy, type FieldKey, type Kind } from "./review-shared";

export interface ReviewFieldsProps {
  copy: Copy;
  kind: Kind;
  onKind(kind: Kind): void;
  values: Record<string, string>;
  onValue(field: FieldKey, value: string): void;
  confidence: Record<string, number> | undefined;
  /** Errors from a refused approval, by field. */
  fieldErrors: Partial<Record<FieldKey, string>>;
  disabled: boolean;
  suppliersHref: string;
}

const DECIMAL_FIELDS: readonly FieldKey[] = ["subtotal", "taxAmount", "total"];
const DATE_FIELDS: readonly FieldKey[] = ["invoiceDate", "dueDate"];

/** The document type and the nine extracted fields. */
export function ReviewFields({ copy, kind, onKind, values, onValue, confidence, fieldErrors, disabled, suppliersHref }: ReviewFieldsProps) {
  const labels: Record<FieldKey, string> = { supplier: copy.supplier, invoiceNumber: copy.invoiceNumber, invoiceDate: copy.invoiceDate, dueDate: copy.dueDate, subtotal: copy.subtotal, taxAmount: copy.taxAmount, total: copy.total, currencyReference: copy.currency, notes: copy.notes };
  return (
    <>
      <fieldset className={styles.choiceGroup} disabled={disabled}>
        <legend>{copy.kindLabel}</legend>
        <label className="lh-choice"><input type="radio" name="invoice-kind" value="invoice" checked={kind === "invoice"} onChange={() => onKind("invoice")} />{copy.kindInvoice}</label>
        <label className="lh-choice"><input type="radio" name="invoice-kind" value="credit_note" checked={kind === "credit_note"} onChange={() => onKind("credit_note")} />{copy.kindCreditNote}</label>
        <p className={moneyStyles.muted}>{copy.kindCreditNoteHelp}</p>
      </fieldset>
      {fields.map((field) => {
        const value = values[field] ?? "";
        const score = confidence?.[field];
        const low = score !== undefined && score < MIN_APPROVAL_CONFIDENCE;
        // A stored date is ISO or empty; anything else is shown as text so that the owner can see and fix it.
        const dateAsText = DATE_FIELDS.includes(field) && value !== "" && !ISO_DAY.test(value);
        const hint = [low ? fill(copy.lowConfidenceHint, { n: Math.round(score * 100) }) : null, dateAsText ? copy.dateTextHint : null].filter(Boolean).join(" ") || undefined;
        const control = (props: { id: string; "aria-describedby"?: string; "aria-invalid"?: true }) => {
          if (field === "notes") return <Textarea {...props} value={value} disabled={disabled} onChange={(event) => onValue(field, event.target.value)} />;
          return (
            <TextInput
              {...props}
              type={DATE_FIELDS.includes(field) && !dateAsText ? "date" : "text"}
              inputMode={DECIMAL_FIELDS.includes(field) ? "decimal" : undefined}
              value={value}
              disabled={disabled}
              onChange={(event) => onValue(field, event.target.value)}
            />
          );
        };
        return (
          <div key={field} className={low ? styles.flagged : undefined}>
            {low ? <span className={styles.flagBadge}><Badge tone="warning">{copy.checkBadge}</Badge></span> : null}
            <Field label={labels[field]} hint={hint} error={fieldErrors[field]}>{control}</Field>
            {field === "supplier" ? <div><ButtonLink href={suppliersHref} variant="quiet">{copy.seeSuppliers}</ButtonLink></div> : null}
          </div>
        );
      })}
    </>
  );
}
