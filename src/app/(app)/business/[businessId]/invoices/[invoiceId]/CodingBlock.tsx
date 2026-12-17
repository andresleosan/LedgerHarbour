"use client";

import type { ReactNode } from "react";

import type { AccountHeading, HeadingGroup } from "@/modules/accounting/heading-service";
import type { GstTreatment } from "@/modules/gst/contract";
import { Button, ButtonLink, Field, Notice, Select, TextInput } from "@/ui/primitives";

import { CategorySelect } from "../../_money/CategorySelect";
import moneyStyles from "../../_money/money.module.css";
import { fill, MAX_LINES, type CodingLine, type Copy, type GstCopy } from "./review-shared";

export interface CodingBlockProps {
  copy: Copy;
  gstCopy: GstCopy;
  groupLabels: Record<HeadingGroup, string>;
  headings: AccountHeading[];
  lines: CodingLine[];
  split: boolean;
  suggested: boolean;
  /** Approved, voided or read-only: the controls stay visible but cannot be changed. */
  disabled: boolean;
  codingError: string | null;
  /** What is left of the total to give a category, in pence; null while the total is not a number. */
  leftText: string;
  setupHref: string;
  /** Shown when the business has no category at all: the button that adds the standard ones. */
  standardCategories?: ReactNode;
  standardCategoriesHint?: string;
  onChangeLine(index: number, change: Partial<CodingLine>): void;
  onStartSplit(): void;
  onRemoveLine(index: number): void;
  onAddLine(): void;
}

const join = (...ids: Array<string | undefined>) => ids.filter(Boolean).join(" ") || undefined;

/** The category of the invoice (one, or split between several with amounts) and the GST treatment of each line. */
export function CodingBlock({ copy, gstCopy, groupLabels, headings, lines, split, suggested, disabled, codingError, leftText, setupHref, standardCategories, standardCategoriesHint, onChangeLine, onStartSplit, onRemoveLine, onAddLine }: CodingBlockProps) {
  const chosen = new Set(lines.map((line) => line.headingId));
  const usable = (heading: AccountHeading) => heading.isActive && heading.blockedReason === null;
  // A stored category that has since been deactivated stays visible so the select never shows a wrong value.
  const offered = headings.filter((heading) => usable(heading) || chosen.has(heading.id));

  const categoryField = (line: CodingLine, index: number, label: string, hint?: string) => (
    <Field label={label} hint={hint}>
      {(control) => (
        <CategorySelect
          id={control.id}
          value={line.headingId}
          onChange={(headingId) => onChangeLine(index, { headingId })}
          headings={offered}
          groupLabels={groupLabels}
          placeholder={copy.chooseCode}
          disabled={disabled}
          aria-describedby={join(control["aria-describedby"], codingError ? "coding-error" : undefined)}
        />
      )}
    </Field>
  );

  const treatmentField = (line: CodingLine, index: number) => (
    <Field label={gstCopy.treatmentLabel}>
      {(control) => (
        <Select {...control} value={line.gstTreatment ?? ""} disabled={disabled} onChange={(event) => onChangeLine(index, { gstTreatment: event.target.value === "" ? undefined : event.target.value as GstTreatment })}>
          <option value="">{gstCopy.chooseTreatment}</option>
          {(Object.keys(gstCopy.treatments) as GstTreatment[]).map((treatment) => <option key={treatment} value={treatment}>{gstCopy.treatments[treatment]}</option>)}
        </Select>
      )}
    </Field>
  );

  if (!offered.some(usable) && !split && !lines[0]?.headingId) {
    const workbookLink = <ButtonLink href={setupHref} variant="quiet">{copy.codingSetupLink}</ButtonLink>;
    if (headings.length === 0 && standardCategories && !disabled) return <Notice tone="info" action={<>{standardCategories}{workbookLink}</>}>{standardCategoriesHint}</Notice>;
    return <Notice tone="info" action={workbookLink}>{copy.codingNoHeadings}</Notice>;
  }

  return (
    <div className={moneyStyles.stack}>
      {!split ? (
        <>
          {categoryField(lines[0], 0, copy.code, disabled ? undefined : suggested ? `${copy.codeSuggested}. ${copy.categoryHint}` : copy.categoryHint)}
          {treatmentField(lines[0], 0)}
          {!disabled ? <div><Button variant="secondary" onClick={onStartSplit}>{copy.splitCoding}</Button></div> : null}
        </>
      ) : (
        <>
          <div>
            {lines.map((line, index) => (
              <div className={moneyStyles.codingLine} key={index}>
                {categoryField(line, index, fill(copy.codeLine, { n: index + 1 }))}
                {treatmentField(line, index)}
                <Field label={fill(copy.amountLine, { n: index + 1 })}>
                  {(control) => <TextInput {...control} inputMode="decimal" value={line.amount} disabled={disabled} onChange={(event) => onChangeLine(index, { amount: event.target.value })} />}
                </Field>
                {!disabled ? (
                  <div className={moneyStyles.codingRemove}>
                    <Button variant="quiet" aria-label={fill(copy.removeCodingLineLabel, { n: index + 1 })} onClick={() => onRemoveLine(index)}>{copy.removeCodingLine}</Button>
                  </div>
                ) : null}
              </div>
            ))}
          </div>
          <p className={moneyStyles.line} aria-live="polite">{fill(copy.leftToAssign, { amount: leftText })}</p>
          {!disabled && lines.length < MAX_LINES ? <div><Button variant="secondary" onClick={onAddLine}>{copy.addCodingLine}</Button></div> : null}
        </>
      )}
      {codingError ? <div id="coding-error" data-testid="coding-error"><Notice tone="error">{codingError}</Notice></div> : null}
    </div>
  );
}
