"use client";

import { useEffect, useRef } from "react";
import type { ReactNode } from "react";

/** A small drop-down of the shell. Closes on Escape, on a press outside and when one of its links is followed. */
export default function ShellMenu({ className, summary, children }: { className: string; summary: ReactNode; children: ReactNode }) {
  const root = useRef<HTMLDetailsElement>(null);

  useEffect(() => {
    const close = (event: PointerEvent | KeyboardEvent) => {
      const menu = root.current;
      if (!menu?.open) return;
      if (event instanceof KeyboardEvent) {
        if (event.key !== "Escape") return;
        if (menu.contains(document.activeElement)) menu.querySelector("summary")?.focus();
      } else if (menu.contains(event.target as Node)) return;
      menu.open = false;
    };
    document.addEventListener("pointerdown", close);
    document.addEventListener("keydown", close);
    return () => {
      document.removeEventListener("pointerdown", close);
      document.removeEventListener("keydown", close);
    };
  }, []);

  return (
    <details className={`shell-menu ${className}`} ref={root}>
      <summary>
        {summary}
        <svg className="shell-menu-arrow" width="18" height="18" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M6 9l6 6 6-6" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /></svg>
      </summary>
      <div className="shell-menu-panel" onClick={(event) => { if ((event.target as HTMLElement).closest("a") && root.current) root.current.open = false; }}>{children}</div>
    </details>
  );
}
