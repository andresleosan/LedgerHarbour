"use client";

import { useRef, useState, type ReactNode } from "react";

import { Button, WhereToFind } from "@/ui/primitives";

import styles from "../../_money/money.module.css";
import local from "./import.module.css";
import type { Copy } from "./import-shared";

/** Step 1: one place to drop the bank's file, whatever it is; the page tells a PDF from a CSV. */
export function FileStep({ copy, pdf, chosen, disabled, children, onFile }: { copy: Copy; /** Whether PDFs can be read here. */ pdf: boolean; /** The name of the one chosen already: what follows it is the next thing to press. */ chosen: string | null; disabled: boolean; children?: ReactNode; /** `others`: the names of the rest, when several were dropped together. */ onFile: (file: File, others: string[]) => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const take = (files: FileList | null) => {
    // Copied first: emptying the box empties its list too.
    const [file, ...others] = [...files ?? []];
    if (input.current) input.current.value = "";
    if (file && !disabled) onFile(file, others.map((other) => other.name));
  };
  return (
    <section className={`lh-card ${styles.narrow}`} aria-label={copy.stepFile}>
      <div className={styles.stack}>
        <div className={chosen === null ? local.drop : local.picked} data-over={over || undefined}
          onDragOver={(event) => { event.preventDefault(); if (!disabled) setOver(true); }} onDragLeave={() => setOver(false)}
          onDrop={(event) => { event.preventDefault(); setOver(false); take(event.dataTransfer.files); }}>
          {chosen === null ? (
            <>
              <p className={local.dropTitle}>{copy.dropTitle}</p>
              <p className={styles.muted} id="statement-file-help">{pdf ? copy.fileHelp : copy.fileHelpCsv}</p>
            </>
          ) : <p className={local.what}>{chosen}</p>}
          <input ref={input} hidden id="statement-file" type="file" accept={pdf ? ".pdf,application/pdf,.csv,text/csv" : ".csv,text/csv"} disabled={disabled} onChange={(event) => take(event.target.files)} />
          <Button variant={chosen === null ? "primary" : "secondary"} aria-describedby={chosen === null ? "statement-file-help" : undefined} disabled={disabled} onClick={() => input.current?.click()}>{chosen === null ? copy.chooseFile : copy.changeFile}</Button>
          {chosen === null ? <p className={`${styles.muted} ${local.orDrop}`}>{copy.orDrop}</p> : null}
        </div>
        {chosen === null ? <WhereToFind text={pdf ? copy.whereText : copy.whereTextCsv} subject={copy.whereSubject} /> : null}
        {children}
      </div>
    </section>
  );
}
