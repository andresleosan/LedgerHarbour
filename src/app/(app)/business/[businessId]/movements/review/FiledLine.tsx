"use client";

import { useEffect, useState } from "react";

import { Button } from "@/ui/primitives";

import { SignedAmount, signedText } from "../SignedAmount";
import styles from "./pending-lines.module.css";
import type { ReviewCopy } from "./pending-lines-shared";

/** How long a filed line stays with its «Deshacer» once nobody is on it. */
const STAYS_MS = 10_000;

/**
 * A line just filed, in the place it had, with where it went and the way back. It leaves by itself, but never while the
 * keyboard or the pointer is on it, nor while it is being undone (WCAG 2.2.1); later it is changed from Movements.
 */
export function FiledLine({ title, place, pence, copy, amounts, busy, disabled, error, ruled, onUndo, onGone }: {
  title: string; place: string; pence: number; copy: ReviewCopy; amounts: Parameters<typeof signedText>[1];
  busy: boolean; disabled: boolean; error: string | null; /** A rule was kept with it. */ ruled: boolean; onUndo: () => void; onGone: () => void;
}) {
  const [focused, setFocused] = useState(false);
  const [pointed, setPointed] = useState(false);
  const held = focused || pointed || busy || error !== null;
  useEffect(() => {
    if (held) return;
    const timer = setTimeout(onGone, STAYS_MS);
    return () => clearTimeout(timer);
    // `onGone` is a new function on each render and must not start the wait again.
  }, [held]);
  return (
    <li className={styles.filed} data-testid="review-filed" onFocus={() => setFocused(true)} onBlur={() => setFocused(false)} onPointerEnter={(event) => { if (event.pointerType === "mouse") setPointed(true); }} onPointerLeave={() => setPointed(false)}>
      <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M12 21a9 9 0 100-18 9 9 0 000 18zM8 12.5l3 3 5-6" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /></svg>
      <span className={styles.filedText}><span><strong>{place}</strong>{ruled ? ` · ${copy.nextToo}` : null}</span><span className={styles.meta}>{title} · <SignedAmount pence={pence} copy={amounts} /></span></span>
      <Button variant="quiet" busy={busy} disabled={disabled} onClick={onUndo}>{copy.undo}<span className="sr-only"> {title}, {signedText(pence, amounts)}</span></Button>
      {error && <p className={styles.filedError} role="alert">{error}</p>}
    </li>
  );
}
