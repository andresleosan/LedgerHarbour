"use client";

import type { ReactNode } from "react";

import { Badge } from "./Badge";
import styles from "./capture.module.css";

export interface ChoiceCardOption {
  value: string;
  label: string;
  description?: string;
  badge?: string;
  disabled?: boolean;
}

export interface ChoiceCardsProps {
  /** The question. Leave it out only when `labelledBy` names the heading that asks it. */
  legend?: string;
  name: string;
  options: ChoiceCardOption[];
  value: string;
  onChange(value: string): void;
  columns?: 1 | 2;
  legendHidden?: boolean;
  /** The id of a heading (a guided step's h1) that names the group instead of a legend. */
  labelledBy?: string;
  describedBy?: string;
  error?: string | null;
  disabled?: boolean;
  /** Something shown right under the chosen card (for example the account question after "From a business account"). */
  after?: Partial<Record<string, ReactNode>>;
}

/**
 * One-tap choice between a few options (fewer than 8): native radios inside big labelled cards, so the arrow keys, the
 * screen reader and the form all work as they do for any radio group. 52 px minimum per card.
 */
export function ChoiceCards({ legend, name, options, value, onChange, columns = 1, legendHidden, labelledBy, describedBy, error, disabled, after }: ChoiceCardsProps) {
  const errorId = error ? `${name}-error` : undefined;
  const described = [describedBy, errorId].filter(Boolean).join(" ") || undefined;
  return (
    <fieldset className={styles.choices} aria-labelledby={legend ? undefined : labelledBy} aria-describedby={described} disabled={disabled} data-choice-cards={name}>
      {legend ? <legend className={legendHidden ? "sr-only" : styles.choicesLegend}>{legend}</legend> : null}
      <div className={`${styles.choicesList} ${columns === 2 ? styles.choicesTwo : ""}`}>
        {options.map((option) => (
          <div key={option.value} style={{ display: "contents" }}>
            <label className={`${styles.choice} lh-choice-card`}>
              <input
                type="radio"
                name={name}
                value={option.value}
                checked={option.value === value}
                disabled={option.disabled}
                aria-invalid={error ? true : undefined}
                onChange={() => onChange(option.value)}
              />
              <span className={styles.choiceText}>
                <span className={styles.choiceLabel}>{option.label}</span>
                {option.description ? <span className={styles.choiceDescription}>{option.description}</span> : null}
                {option.badge ? <span className={styles.choiceBadge}><Badge tone="positive">{option.badge}</Badge></span> : null}
              </span>
            </label>
            {option.value === value && after?.[option.value] ? <div style={columns === 2 ? { gridColumn: "1 / -1" } : undefined}>{after[option.value]}</div> : null}
          </div>
        ))}
      </div>
      {error ? (
        <p className={`lh-field-error ${styles.choicesError}`} id={errorId} role="alert">
          <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M12 3l10 18H2zM12 10v5M12 18v.01" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /></svg>
          <span>{error}</span>
        </p>
      ) : null}
    </fieldset>
  );
}
