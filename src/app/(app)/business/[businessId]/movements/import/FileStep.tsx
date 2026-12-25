"use client";

import { useRef, useState, type ReactNode } from "react";

import { Button } from "@/ui/primitives";

import styles from "../../_money/money.module.css";
import local from "./import.module.css";
import type { Copy } from "./import-shared";

/** Step 1: one place to drop the bank's file, whatever it is; the page tells a PDF from a CSV. */
export function FileStep({ copy, pdf, chosen, disabled, children, onFile }: { copy: Copy; /** Whether PDFs can be read here. */ pdf: boolean; /** One is chosen already: what follows it is the next thing to press. */ chosen: boolean; disabled: boolean; children?: ReactNode; onFile: (file: File) => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const take = (file: File | undefined) => {
    if (input.current) input.current.value = "";
    if (file && !disabled) onFile(file);
  };
  return (
    <section className={`lh-card ${styles.narrow}`} aria-label={copy.stepFile}>
      <div className={styles.stack}>
        <div className={local.drop} data-over={over || undefined}
          onDragOver={(event) => { event.preventDefault(); if (!disabled) setOver(true); }} onDragLeave={() => setOver(false)}
          onDrop={(event) => { event.preventDefault(); setOver(false); take(event.dataTransfer.files[0]); }}>
          <p className={local.dropTitle}>{copy.dropTitle}</p>
          <p className={styles.muted} id="statement-file-help">{pdf ? copy.fileHelp : copy.fileHelpCsv}</p>
          <input ref={input} hidden id="statement-file" type="file" accept={pdf ? ".pdf,application/pdf,.csv,text/csv" : ".csv,text/csv"} disabled={disabled} onChange={(event) => take(event.target.files?.[0])} />
          <Button variant={chosen ? "secondary" : "primary"} aria-describedby="statement-file-help" disabled={disabled} onClick={() => input.current?.click()}>{copy.chooseFile}</Button>
        </div>
        {children}
      </div>
    </section>
  );
}
