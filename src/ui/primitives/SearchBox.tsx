"use client";

import { useEffect, useState } from "react";

/** The words searched for, kept in the address (`?q=`) so going back to the list finds it as it was left. */
export function useAddressSearch(): [string, (next: string) => void] {
  const [query, setQuery] = useState("");
  useEffect(() => { setQuery(new URLSearchParams(window.location.search).get("q") ?? ""); }, []);
  const change = (next: string) => {
    setQuery(next);
    const url = new URL(window.location.href);
    if (next.trim()) url.searchParams.set("q", next); else url.searchParams.delete("q");
    window.history.replaceState(window.history.state, "", url);
  };
  return [query, change];
}

export interface SearchBoxProps { label: string; value: string; onChange(value: string): void }

/** One line above a long list. The words inside it say what can be typed, and they are its name too. */
export function SearchBox({ label, value, onChange }: SearchBoxProps) {
  return (
    <div className="lh-search">
      <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M11 18a7 7 0 100-14 7 7 0 000 14zM16 16l4.5 4.5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" /></svg>
      <input className="lh-input" type="search" aria-label={label} placeholder={label} autoComplete="off" enterKeyHint="search" value={value} onChange={(event) => onChange(event.target.value)} />
    </div>
  );
}
