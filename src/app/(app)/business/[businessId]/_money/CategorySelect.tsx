"use client";

import type { AccountHeading, HeadingGroup } from "@/modules/accounting/heading-service";
import { Select } from "@/ui/primitives";

const GROUPS: HeadingGroup[] = ["income", "cost_of_sales", "expenses", "assets", "liabilities", "equity"];

export interface CategorySelectProps {
  id: string;
  value: string;
  onChange(value: string): void;
  /** Already filtered by the caller ("offered"). */
  headings: AccountHeading[];
  groupLabels: Record<HeadingGroup, string>;
  placeholder: string;
  disabled?: boolean;
  "aria-describedby"?: string;
  "aria-invalid"?: true;
}

/** The category picker of movements, the import tray and the invoice review: six groups in the accountant's order. */
export function CategorySelect({ id, value, onChange, headings, groupLabels, placeholder, disabled, "aria-describedby": describedBy, "aria-invalid": invalid }: CategorySelectProps) {
  return (
    <Select id={id} value={value} disabled={disabled} aria-describedby={describedBy} aria-invalid={invalid} onChange={(event) => onChange(event.target.value)}>
      <option value="">{placeholder}</option>
      {GROUPS.map((group) => {
        const items = headings.filter((heading) => heading.group === group);
        return items.length === 0 ? null : (
          <optgroup key={group} label={groupLabels[group]}>
            {items.map((heading) => <option key={heading.id} value={heading.id}>{heading.displayName}</option>)}
          </optgroup>
        );
      })}
    </Select>
  );
}
