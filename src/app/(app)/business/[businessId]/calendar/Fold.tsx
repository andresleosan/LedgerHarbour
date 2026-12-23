"use client";

import type { ReactNode } from "react";

import styles from "./compact.module.css";

export interface FoldProps {
  /** The section's id; its heading is `${id}-title`. */
  id: string;
  title: string;
  /** What the owner needs to know without opening it: a count, an amount or a state. */
  side?: ReactNode;
  open?: boolean;
  onToggle?(open: boolean): void;
  children: ReactNode;
}

/** A section that is closed until it is needed: its title and state in one row. */
export function Fold({ id, title, side, open, onToggle, children }: FoldProps) {
  return (
    <section className={styles.fold} id={id} aria-labelledby={`${id}-title`}>
      <details className="lh-disclosure" open={open} onToggle={onToggle ? (event) => onToggle(event.currentTarget.open) : undefined}>
        <summary>
          <h2 className={styles.foldTitle} id={`${id}-title`} tabIndex={-1}>{title}</h2>
          {side ? <span className={styles.foldSide}>{side}</span> : null}
        </summary>
        <div className={styles.foldBody}>{children}</div>
      </details>
    </section>
  );
}

/** Opens a section of the page if it is closed, brings it into view and puts focus on its heading. */
export function goToSection(id: string): void {
  const section = document.getElementById(id);
  if (!section) return;
  section.querySelector("details")?.setAttribute("open", "");
  section.scrollIntoView({ block: "start" });
  section.querySelector<HTMLElement>("h2")?.focus({ preventScroll: true });
}
