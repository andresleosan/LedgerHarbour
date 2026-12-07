"use client";

import { useRef } from "react";

export interface TabsProps { label: string; tabs: Array<{ id: string; label: string }>; value: string; onChange(id: string): void }

/** Tabs inside a page. The panel is the caller's, with role="tabpanel" and aria-labelledby={`tab-${id}`}. */
export function Tabs({ label, tabs, value, onChange }: TabsProps) {
  const list = useRef<HTMLDivElement>(null);
  const move = (index: number) => {
    const next = tabs[(index + tabs.length) % tabs.length];
    onChange(next.id);
    list.current?.querySelector<HTMLElement>(`[data-tab-id="${next.id}"]`)?.focus();
  };
  return (
    <div className="lh-tabs" role="tablist" aria-label={label} ref={list}>
      {tabs.map((tab, index) => (
        <button
          key={tab.id}
          id={`tab-${tab.id}`}
          data-tab-id={tab.id}
          type="button"
          role="tab"
          className="lh-tab"
          aria-selected={tab.id === value}
          tabIndex={tab.id === value ? 0 : -1}
          onClick={() => onChange(tab.id)}
          onKeyDown={(event) => {
            if (event.key === "ArrowRight") { event.preventDefault(); move(index + 1); }
            else if (event.key === "ArrowLeft") { event.preventDefault(); move(index - 1); }
            else if (event.key === "Home") { event.preventDefault(); move(0); }
            else if (event.key === "End") { event.preventDefault(); move(tabs.length - 1); }
          }}
        >{tab.label}</button>
      ))}
    </div>
  );
}
