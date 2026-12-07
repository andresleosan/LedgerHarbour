"use client";

import { useState } from "react";

import { Button, Sheet } from "@/ui/primitives";

import styles from "./settings.module.css";

export interface RowMoreProps {
  label: string;   // aria-label: "More actions for Barclays"
  title: string;   // sheet title
  more: string;    // visible text: "More"
  actions: Array<{ label: string; onSelect(): void }>;
}

/** The third and later actions of a list row: a quiet "More" button that opens a sheet of full-width buttons. */
export function RowMore({ label, title, more, actions }: RowMoreProps) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant="quiet" aria-label={label} onClick={() => setOpen(true)}>{more}</Button>
      <Sheet open={open} onClose={() => setOpen(false)} title={title}>
        <div className={styles.moreList}>
          {actions.map((action) => (
            <Button key={action.label} fullWidth onClick={() => { setOpen(false); action.onSelect(); }}>{action.label}</Button>
          ))}
        </div>
      </Sheet>
    </>
  );
}
