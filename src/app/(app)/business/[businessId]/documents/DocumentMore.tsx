"use client";

import { useId, useState, type ReactNode } from "react";

import { Button } from "@/ui/primitives";
import { RowChevron } from "@/ui/RowChevron";

import compact from "../calendar/compact.module.css";
import rowStyles from "../invoices/_components/invoice-rows.module.css";

/** The end of a document's line: its amount, «›» when the line leads to its invoice, and «⋯», which opens what is rarely needed under the line. */
export default function DocumentMore({ label, fileName, amount, leads, actions, children }: { label: string; fileName: string; amount: string; leads: boolean; actions: ReactNode; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  return (
    <>
      <div className={compact.side}>
        {amount ? <span className={rowStyles.amount}>{amount}</span> : null}
        {leads ? <RowChevron /> : null}
        <Button variant="quiet" iconOnly aria-label={`${label} ${fileName}`} aria-expanded={open} aria-controls={id} onClick={() => setOpen((shown) => !shown)} icon={<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M5 12h.01M12 12h.01M19 12h.01" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" /></svg>} />
      </div>
      {actions ? <div className={rowStyles.more}>{actions}</div> : null}
      <div className={rowStyles.more} id={id} hidden={!open}>{open ? children : null}</div>
    </>
  );
}
