"use client";

import { useEffect, useId, useState } from "react";

import { cleanMagnitude, joinAmount, splitAmount, typedMagnitude } from "./amount-text";
import { SegmentedChoice } from "./SegmentedChoice";
import { useUiText } from "./use-ui-text";

export interface AmountInputProps {
  value: string;                       // the same text parsePounds accepts: "", "12.50", "-250.00"
  onValueChange: (text: string) => void;
  signed?: boolean;                    // default false
  signLabels?: { positive: string; negative: string; legend?: string }; // required when signed; legend names the choice for a screen reader
  id?: string; disabled?: boolean; "aria-describedby"?: string; "aria-invalid"?: true;
}

/**
 * A money amount that never needs a minus key: the box holds the magnitude, and a two-option choice above it
 * (when `signed`) says which way the amount goes. The emitted text is sign plus magnitude, as `parsePounds` reads it.
 * "1.234,56", "£1,234.56" and "12,5" can all be typed; on leaving the box it shows how the amount was read.
 */
export function AmountInput({ value, onValueChange, signed = false, signLabels, id, disabled, "aria-describedby": describedBy, "aria-invalid": invalid }: AmountInputProps) {
  const generated = useId();
  const { locale, ui } = useUiText();
  const reading = { dotThousands: locale === "es" };
  const inputId = id ?? generated;
  const { negative: valueNegative, magnitude } = splitAmount(value);
  // The choice is kept apart from the text so that "negative" survives an empty or zero box.
  const [negative, setNegative] = useState(valueNegative);
  // What is being typed, with its own marks, while it still stands for the value of the form.
  const [draft, setDraft] = useState<{ text: string; magnitude: string } | null>(null);
  useEffect(() => {
    if (valueNegative) setNegative(true);
    else if (/[1-9]/.test(magnitude)) setNegative(false);
  }, [valueNegative, magnitude]);

  if (signed && !signLabels) throw new Error("AmountInput with signed needs signLabels.");

  const emit = (nextNegative: boolean, nextMagnitude: string) => onValueChange(joinAmount(signed && nextNegative, nextMagnitude));

  return (
    <div className="lh-amount">
      {signed && signLabels ? (
        <SegmentedChoice
          legend={signLabels.legend ?? ui.amount.sign}
          legendHidden
          name={`${inputId}-sign`}
          value={negative ? "negative" : "positive"}
          options={[{ value: "positive", label: signLabels.positive }, { value: "negative", label: signLabels.negative }]}
          onChange={(choice) => { setNegative(choice === "negative"); emit(choice === "negative", magnitude); }}
        />
      ) : null}
      <div className="lh-amount-box">
        <span className="lh-amount-prefix" aria-hidden="true">£</span>
        <input
          className="lh-input lh-amount-input"
          id={inputId}
          type="text"
          inputMode="decimal"
          autoComplete="off"
          value={draft !== null && draft.magnitude === magnitude ? draft.text : magnitude}
          disabled={disabled}
          aria-describedby={describedBy}
          aria-invalid={invalid}
          onChange={(event) => {
            const cleaned = cleanMagnitude(event.target.value, reading);
            setDraft({ text: typedMagnitude(event.target.value), magnitude: cleaned.magnitude });
            const nextNegative = signed && (cleaned.sawMinus || negative);
            if (cleaned.sawMinus && signed) setNegative(true);
            emit(nextNegative, cleaned.magnitude);
          }}
          onBlur={() => setDraft(null)}
        />
      </div>
    </div>
  );
}
