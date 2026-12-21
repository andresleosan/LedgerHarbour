"use client";

import { useId, useMemo, useState } from "react";

import type { AccountHeading, HeadingGroup } from "@/modules/accounting/heading-service";

import { Button } from "./Button";
import { ChoiceCards } from "./ChoiceCards";
import styles from "./capture.module.css";
import { Sheet } from "./Sheet";
import { fillText, useCaptureText } from "./use-capture-text";

const GROUPS: HeadingGroup[] = ["income", "cost_of_sales", "expenses", "assets", "liabilities", "equity"];
const SHORTCUTS = 5;

export interface CategoryPickerProps {
  /** The categories that may be chosen (already filtered by the caller, as for CategorySelect). */
  headings: AccountHeading[];
  groupLabels: Record<HeadingGroup, string>;
  value: string;
  onChange(value: string): void;
  suggestedId?: string | null;
  /** The categories used lately, most recent first. */
  recentIds: string[];
  name: string;
  legend?: string;
  labelledBy?: string;
  error?: string | null;
  disabled?: boolean;
}

/** Folds case and accents, so "cafe" finds "Café". */
const fold = (text: string) => text.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();

/**
 * A category in one tap: the suggested one first, then the ones used lately, as big cards; "See all categories" opens a
 * sheet with a search box and the six groups in the accountant's order. On a desktop the plain CategorySelect stays.
 */
export function CategoryPicker({ headings, groupLabels, value, onChange, suggestedId, recentIds, name, legend, labelledBy, error, disabled }: CategoryPickerProps) {
  const { capture } = useCaptureText();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const searchId = useId();
  const byId = useMemo(() => new Map(headings.map((heading) => [heading.id, heading])), [headings]);

  const shortcutIds: string[] = [];
  const add = (id: string | null | undefined) => { if (id && byId.has(id) && !shortcutIds.includes(id) && shortcutIds.length < SHORTCUTS) shortcutIds.push(id); };
  add(suggestedId);
  add(value);
  recentIds.forEach(add);
  // A business that has never chosen one still sees a few to start with.
  if (shortcutIds.length < 3) headings.filter((heading) => heading.group === "expenses" || heading.group === "cost_of_sales").forEach((heading) => add(heading.id));

  const options = shortcutIds.map((id) => ({
    value: id,
    label: byId.get(id)!.displayName,
    description: groupLabels[byId.get(id)!.group],
    badge: id === suggestedId ? capture.bought.suggested : recentIds.includes(id) && id !== value ? capture.bought.recent : undefined,
  }));

  const folded = fold(query.trim());
  const matches = headings.filter((heading) => folded === "" || fold(heading.displayName).includes(folded) || fold(groupLabels[heading.group]).includes(folded));
  const choose = (id: string) => { onChange(id); setOpen(false); setQuery(""); };

  return (
    <div className={styles.picker}>
      <ChoiceCards legend={legend} labelledBy={labelledBy} name={name} options={options} value={shortcutIds.includes(value) ? value : ""} onChange={onChange} error={error} disabled={disabled} />
      {value && !shortcutIds.includes(value) && byId.has(value) ? <p className={styles.pickerChosen}>{fillText(capture.bought.chosen, { name: byId.get(value)!.displayName })}</p> : null}
      <div>
        <Button variant="secondary" disabled={disabled} onClick={() => setOpen(true)}>{capture.bought.seeAll}</Button>
      </div>
      <Sheet open={open} onClose={() => { setOpen(false); setQuery(""); }} title={capture.bought.sheetTitle}>
        <div className={styles.pickerSearch}>
          <label className="lh-field-label" htmlFor={searchId}>{capture.bought.search}</label>
          <input id={searchId} className="lh-input" type="search" autoComplete="off" enterKeyHint="search" value={query} onChange={(event) => setQuery(event.target.value)} />
        </div>
        {matches.length === 0 ? <p className={styles.pickerEmpty} role="status">{fillText(capture.bought.noMatch, { q: query.trim() })}</p> : null}
        {GROUPS.map((group) => {
          const items = matches.filter((heading) => heading.group === group);
          if (items.length === 0) return null;
          return (
            <div key={group}>
              <h3 className={styles.pickerGroupTitle} id={`${searchId}-${group}`}>{groupLabels[group]}</h3>
              <ul className={styles.pickerGroup} aria-labelledby={`${searchId}-${group}`}>
                {items.map((heading) => (
                  <li key={heading.id}>
                    <button type="button" className={styles.pickerOption} aria-pressed={heading.id === value} onClick={() => choose(heading.id)}>
                      <span>{heading.displayName}</span>
                      {heading.id === suggestedId ? <span className="lh-badge lh-badge-positive">{capture.bought.suggested}</span> : null}
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          );
        })}
      </Sheet>
    </div>
  );
}
