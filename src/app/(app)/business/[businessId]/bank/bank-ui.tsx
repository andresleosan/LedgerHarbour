"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";

import { Button, ErrorState, LoadingState, Notice } from "@/ui/primitives";

import styles from "../_money/money.module.css";
import compact from "../calendar/compact.module.css";
import type { Copy, Load } from "./bank-shared";

/**
 * A `<details class="lh-disclosure">` whose summary holds the heading. It opens itself when the address ends with its id
 * (the sections only exist after the accounts load, so the browser's own jump has already passed) and when `forceOpen`
 * turns true, for example when one of its forms holds an error.
 */
export function Disclosure({ id, headingId, title, count, level = 2, forceOpen = false, children }: { id?: string; headingId: string; title: string; count?: string; level?: 2 | 3; forceOpen?: boolean; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    if (!id) return undefined;
    const check = () => {
      if (window.location.hash !== `#${id}`) return;
      setOpen(true);
      ref.current?.scrollIntoView();
    };
    check();
    window.addEventListener("hashchange", check);
    return () => window.removeEventListener("hashchange", check);
  }, [id]);
  useEffect(() => { if (forceOpen) setOpen(true); }, [forceOpen]);
  const Heading = level === 2 ? "h2" : "h3";
  return (
    <details className="lh-disclosure" id={id} ref={ref} open={open} onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary>
        <span className={styles.summaryHead}>
          <Heading className={compact.foldTitle} id={headingId}>{title}</Heading>
          {count ? <span className={styles.summaryCount}>{count}</span> : null}
        </span>
      </summary>
      <div className={styles.disclosureBody}>{children}</div>
    </details>
  );
}

/** Says "loading" until the first answer, an error with a retry when there is none, and the content once there is data. */
export function LoadGate<T>({ load, copy, rows = 2, children }: { load: Load<T>; copy: Copy; rows?: number; children: (data: T) => ReactNode }) {
  if (load.data === null) {
    return load.failed
      ? <ErrorState title={copy.page.loadErrorTitle} body={copy.page.loadError} retry={{ label: copy.page.retry, onClick: load.reload }} />
      : <LoadingState label={copy.page.loading} rows={rows} quiet />;
  }
  return (
    <>
      {load.failed ? <Notice tone="error" action={<Button variant="secondary" onClick={load.reload}>{copy.page.retry}</Button>}>{copy.page.loadError}</Notice> : null}
      {children(load.data)}
    </>
  );
}
