"use client";

import { useId, useMemo, useState, type ReactNode } from "react";

import { everydayOrder, headingMatches } from "@/modules/accounting/heading-search";
import type { AccountHeading, HeadingGroup } from "@/modules/accounting/heading-service";

import { Button } from "./Button";
import { ChoiceCards } from "./ChoiceCards";
import styles from "./capture.module.css";
import { Sheet } from "./Sheet";
import { fillText, useCaptureText } from "./use-capture-text";
import { useUiText } from "./use-ui-text";

/** For a purchase: what it is almost always comes first. */
const GROUPS: HeadingGroup[] = ["cost_of_sales", "expenses", "assets", "liabilities", "equity", "income"];
const SHORTCUTS = 3;

export interface CategoryPickerProps {
  /** The categories that may be chosen (already filtered by the caller, as for CategorySelect). */
  headings: AccountHeading[];
  groupLabels: Record<HeadingGroup, string>;
  value: string;
  onChange(value: string): void;
  suggestedId?: string | null;
  /** The page already says which one is chosen: only other ones are offered. */
  valueShown?: boolean;
  /** The categories used lately, most recent first. */
  recentIds: string[];
  name: string;
  legend?: string;
  labelledBy?: string;
  error?: string | null;
  disabled?: boolean;
  /** Drawn at the end of the sheet, for the one that is not there ("+ Add category"). `close` shuts the sheet. */
  footer?(close: () => void): ReactNode;
}

/**
 * A category in one tap: the suggested one first, then the ones used lately, one line each; "Another…" opens a sheet with
 * a search box and every category. With nothing to go by it offers only the search: a guess from the catalogue is noise.
 */
export function CategoryPicker({ headings, groupLabels, value, onChange, suggestedId, valueShown, recentIds, name, legend, labelledBy, error, disabled, footer }: CategoryPickerProps) {
  const { capture } = useCaptureText();
  const { ui } = useUiText();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const searchId = useId();
  const byId = useMemo(() => new Map(headings.map((heading) => [heading.id, heading])), [headings]);

  const shortcutIds: string[] = [];
  const add = (id: string | null | undefined) => { if (id && byId.has(id) && !shortcutIds.includes(id) && shortcutIds.length < SHORTCUTS) shortcutIds.push(id); };
  add(suggestedId);
  add(value);
  recentIds.forEach(add);

  const options = shortcutIds.filter((id) => !valueShown || id !== value).map((id) => ({
    value: id,
    label: byId.get(id)!.displayName,
    badge: id === suggestedId ? capture.bought.suggested : undefined,
  }));

  const matches = everydayOrder(headings).filter((heading) => headingMatches(heading, query, groupLabels[heading.group]));
  // The ones used lately go before the groups, and out of them; a search looks through everything alike.
  const lately = query.trim() === "" ? recentIds.flatMap((id) => byId.get(id) ?? []) : [];
  const sections = [
    { key: "lately", title: capture.bought.lately, items: lately },
    ...GROUPS.map((group) => ({ key: group, title: groupLabels[group], items: matches.filter((heading) => heading.group === group && !lately.includes(heading)) })),
  ].filter(({ items }) => items.length > 0);
  const close = () => { setOpen(false); setQuery(""); };
  const choose = (id: string) => { onChange(id); close(); };

  return (
    <div className={styles.picker}>
      {options.length > 0 || legend || error
        ? <ChoiceCards legend={legend} labelledBy={labelledBy} name={name} options={options} value={value} onChange={onChange} error={error} disabled={disabled} />
        : null}
      <div>
        <Button variant="secondary" disabled={disabled} onClick={() => setOpen(true)}>{options.length > 0 || (valueShown && value) ? capture.bought.another : capture.bought.sheetTitle}</Button>
      </div>
      <Sheet open={open} onClose={close} title={capture.bought.sheetTitle}>
        <div className={styles.pickerSearch}>
          <label className="lh-field-label" htmlFor={searchId}>{capture.bought.search}</label>
          <input id={searchId} className="lh-input" type="search" autoComplete="off" enterKeyHint="search" value={query} onChange={(event) => setQuery(event.target.value)} />
        </div>
        <p className={query.trim() !== "" && matches.length === 0 ? styles.pickerEmpty : "sr-only"} role="status">
          {query.trim() === "" ? "" : matches.length === 0 ? fillText(capture.bought.noMatch, { q: query.trim() }) : fillText(matches.length === 1 ? ui.search.foundOne : ui.search.found, { n: matches.length })}
        </p>
        {sections.map(({ key, title, items }) => (
          <div key={key}>
            <h3 className={styles.pickerGroupTitle} id={`${searchId}-${key}`}>{title}</h3>
            <ul className={styles.pickerGroup} aria-labelledby={`${searchId}-${key}`}>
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
        ))}
        {footer?.(close)}
      </Sheet>
    </div>
  );
}
