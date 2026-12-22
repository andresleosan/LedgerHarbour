"use client";

import type { ReactNode } from "react";

import styles from "./capture.module.css";
import { readySentence, type ReadyTally } from "./reader-ready";
import { fillText, useCaptureText, type CaptureText } from "./use-capture-text";

export type ReaderState = "off" | "queued" | "reading" | "ready" | "failed";
type Failure = keyof CaptureText["reader"]["failures"];

export interface ReaderStatusProps {
  state: ReaderState;
  /** Jobs ahead in the queue. */
  ahead?: number;
  page?: number;
  pages?: number;
  /** Why the reading failed: a WorkerFailure code, or a sentence of the caller's own. */
  failure?: Failure | string;
  /** "tesseract": the reader is off, so the app reads with the basic reader instead (invoices). */
  fallback?: "tesseract" | "wait";
  /** Details left to check when the reading is ready (a shorthand for `{ missing: 0, toCheck, notes: 0 }`). */
  toCheck?: number;
  /** What a ready paper still asks of the owner: missing details, details to check, notes. Wins over `toCheck`. */
  tally?: ReadyTally;
  /** LH-082 (AUT-4): the paper passed every check and the reader entered it by itself; it asks nothing of the owner. */
  registered?: boolean;
  actions?: ReactNode;
  /** The live role: a status by default; "none" when a list already announces it another way. */
  live?: "status" | "none";
}

const ICONS: Record<ReaderState, string> = {
  off: "M12 3v9M6.3 6.3a8 8 0 1011.4 0",
  queued: "M12 21a9 9 0 100-18 9 9 0 000 18zM12 7v5l3 2",
  reading: "M4 6h16M4 10h16M4 14h10M4 18h7",
  ready: "M12 21a9 9 0 100-18 9 9 0 000 18zM8 12.5l3 3 5-6",
  failed: "M12 3l10 18H2zM12 10v5M12 18v.01",
};

/** The 25 % step a reading has reached, so a screen reader hears progress a few times, not once per page. */
export function quarterOf(page: number | undefined, pages: number | undefined): number | null {
  if (!page || !pages || pages <= 0) return null;
  return Math.min(4, Math.floor((Math.min(page, pages) / pages) * 4));
}

function sentence(props: ReaderStatusProps, capture: CaptureText): { text: string; note?: string } {
  const reader = capture.reader;
  switch (props.state) {
    case "off":
      return props.fallback === "tesseract" ? { text: reader.offBasic, note: reader.canLeave } : { text: reader.off };
    case "queued":
      return { text: props.ahead && props.ahead > 0 ? fillText(reader.queued, { n: props.ahead }) : reader.queuedNone, note: reader.canLeave };
    case "reading":
      return { text: props.page && props.pages ? fillText(reader.readingPages, { page: props.page, pages: props.pages }) : props.fallback === "tesseract" ? reader.offBasic : reader.reading, note: reader.canLeave };
    case "ready":
      if (props.registered) return { text: reader.registered, note: reader.registeredNote };
      return { text: readySentence(props.tally ?? (props.toCheck === undefined ? undefined : { missing: 0, toCheck: props.toCheck, notes: 0 }), reader) };
    case "failed": {
      const failure = props.failure;
      if (failure && failure in reader.failures) return { text: reader.failures[failure as Failure] };
      // An unknown code (snake_case, a newer reader) is never shown as it is: the general sentence stands in for it.
      return { text: failure && failure.length > 0 && !/^[a-z0-9_]+$/.test(failure) ? failure : reader.failed };
    }
  }
}

/**
 * Where the reading of one paper stands, always in words: off, queued, reading (page n of m), ready, could not be read.
 * Never a spinner without text. The sentence is a live status; while reading, what is announced changes every 25 %.
 */
export function ReaderStatus(props: ReaderStatusProps) {
  const { capture } = useCaptureText();
  const { state, page, pages, actions, live = "status" } = props;
  const { text, note } = sentence(props, capture);
  const quarter = quarterOf(page, pages);
  // The live text moves in quarters: "Reading…", then page ¼, ½, ¾ and all of the pages.
  const announced = state === "reading" && quarter !== null && pages
    ? quarter === 0 ? capture.reader.reading : fillText(capture.reader.readingPages, { page: Math.max(1, Math.round((quarter / 4) * pages)), pages })
    : text;
  const tone = state === "ready" ? styles.readerReady : state === "failed" ? styles.readerFailed : state === "off" && props.fallback !== "tesseract" ? styles.readerOff : "";
  const percent = page && pages ? Math.round((Math.min(page, pages) / pages) * 100) : null;
  return (
    <div className={`${styles.reader} ${tone} lh-reader-status`} data-reader-state={state}>
      <span className={styles.readerIcon} aria-hidden="true">
        <svg viewBox="0 0 24 24" focusable="false"><path d={ICONS[state]} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /></svg>
      </span>
      <div className={styles.readerBody}>
        <div role={live === "status" ? "status" : undefined} aria-live={live === "status" ? "polite" : undefined}>
          <p className={styles.readerText} aria-hidden={announced !== text ? true : undefined}>{text}</p>
          {announced !== text ? <span className="sr-only">{announced}</span> : null}
        </div>
        {state === "reading" || state === "queued" || (state === "off" && props.fallback === "tesseract") ? (
          <div className={styles.readerBar} aria-hidden="true">
            {percent !== null ? <span className={styles.readerBarFill} style={{ width: `${percent}%` }} /> : <span className={styles.readerBarIndeterminate} />}
          </div>
        ) : null}
        {note ? <p className={styles.readerNote}>{note}</p> : null}
        {actions ? <div className={styles.readerActions}>{actions}</div> : null}
      </div>
    </div>
  );
}
