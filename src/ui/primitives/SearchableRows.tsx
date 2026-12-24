"use client";

import { useState, type ReactNode } from "react";

import { Button } from "./Button";
import { matchesSearch } from "./list-search";
import { SearchBox, useAddressSearch } from "./SearchBox";
import { fillText } from "./use-capture-text";
import { useUiText } from "./use-ui-text";

/** A shorter list is read faster than it is searched. */
export const SEARCH_FROM = 9;
const PAGE = 50;

export interface SearchableRow { id: string; /** Everything the row can be found by. */ text: string; /** The `<li>`. */ row: ReactNode }

/** A list of rows that can be long: a search box from nine rows up, and fifty at a time. */
export function SearchableRows({ rows, label, searchLabel, className }: { rows: SearchableRow[]; label: string; searchLabel: string; className: string }) {
  const { ui } = useUiText();
  const copy = ui.search;
  const [query, setQuery] = useAddressSearch();
  const [visible, setVisible] = useState(PAGE);
  const searching = query.trim() !== "";
  const found = searching ? rows.filter((row) => matchesSearch(row.text, query)) : rows;
  const shown = found.slice(0, visible);
  return (
    <div className="lh-searchable">
      {rows.length >= SEARCH_FROM || searching ? <SearchBox label={searchLabel} value={query} onChange={(next) => { setQuery(next); setVisible(PAGE); }} /> : null}
      <p className="sr-only" role="status">{searching ? fillText(found.length === 1 ? copy.foundOne : copy.found, { n: found.length }) : ""}</p>
      {shown.length > 0 ? <ul className={className} aria-label={label}>{shown.map((row) => row.row)}</ul> : (
        <div className="lh-search-none">
          <p>{fillText(copy.none, { q: query.trim() })}</p>
          <Button variant="secondary" onClick={() => setQuery("")}>{copy.clear}</Button>
        </div>
      )}
      {found.length > shown.length ? (
        <div className="lh-search-more">
          <Button variant="secondary" onClick={() => setVisible((current) => current + PAGE)}>{copy.more}</Button>
          <p>{fillText(copy.showing, { shown: shown.length, total: found.length })}</p>
        </div>
      ) : null}
    </div>
  );
}
