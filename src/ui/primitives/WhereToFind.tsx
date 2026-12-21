"use client";

import type { DocZone, PaperKind } from "@/modules/documents/field-guide";

import styles from "./capture.module.css";
import { PaperSketch } from "./PaperSketch";
import { fillText, useCaptureText } from "./use-capture-text";

export interface WhereToFindProps {
  /** One or two sentences: where the detail is and how it is usually labelled. */
  text: string;
  zone: DocZone | readonly DocZone[];
  paper: PaperKind;
  open?: boolean;
  /** The detail it is about, so that several on one screen have different names: "Where do I find it? Total". */
  subject?: string;
}

/**
 * "Where do I find it?": closed by default, for the owners who need it. Inside, the sentence and a drawing of the paper
 * with the zone marked. The hint above the control stays one short line.
 */
export function WhereToFind({ text, zone, paper, open, subject }: WhereToFindProps) {
  const { capture } = useCaptureText();
  const main = typeof zone === "string" ? zone : zone[0];
  const label = fillText(capture.sketch, { paper: capture.papers.a[paper], zone: capture.zones[main] });
  return (
    <details className={`${styles.where} lh-where-to-find`} open={open}>
      <summary className={styles.whereSummary}>
        <span className={styles.whereIcon} aria-hidden="true">?</span>
        <span>{capture.common.whereToFind}{subject ? <span className="sr-only"> {subject}</span> : null}</span>
      </summary>
      <div className={styles.whereBody}>
        <p className={styles.whereText}>{text}</p>
        <PaperSketch paper={paper} zone={zone} label={label} />
      </div>
    </details>
  );
}
