"use client";

import { useId, useState, type ReactNode } from "react";

import { Button } from "@/ui/primitives";

import rowStyles from "../invoices/_components/invoice-rows.module.css";

/** The end of a document's line: how it stands and "More", which opens what is rarely needed under the line. */
export default function DocumentMore({ label, fileName, status, actions, children }: { label: string; fileName: string; status: ReactNode; actions: ReactNode; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  return (
    <>
      <div className={rowStyles.side}>
        {status}
        <span className={rowStyles.action}><Button variant="quiet" aria-expanded={open} aria-controls={id} onClick={() => setOpen((shown) => !shown)}>{label}<span className="sr-only"> {fileName}</span></Button></span>
      </div>
      {actions ? <div className={rowStyles.more}>{actions}</div> : null}
      <div className={rowStyles.more} id={id} hidden={!open}>{open ? children : null}</div>
    </>
  );
}
