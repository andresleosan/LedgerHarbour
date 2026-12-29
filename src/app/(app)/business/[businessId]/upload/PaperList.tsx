"use client";

import { useEffect, useRef, useState } from "react";

import { messages } from "@/i18n/config";
import { ButtonLink, fillText } from "@/ui/primitives";
import { pendingChanged } from "@/ui/shell/pending-count";
import { useUrlLocale } from "@/ui/useUrlLocale";

import { statementHref } from "./NotAnInvoice";
import { SessionEnded } from "./SessionEnded";
import { PaperRow, type PaperRowProps } from "./PaperRow";
import type { PaperQueue, QueueState } from "./paper-queue";
import { byNeed, groupOf, readyToApprove, summaryOf } from "./paper-text";
import styles from "./papers.module.css";

/** More finished papers than this are folded away. */
const DONE_SHOWN = 5;
/** Somebody is touching, pointing at or typing in the list: nothing moves under their finger. */
const IN_USE = ":hover, :focus-within, :active";

export interface PaperListProps extends QueueState, Pick<PaperRowProps, "businessId" | "onTakeAnother" | "onChooseAnother"> { queue: PaperQueue | null }

/** The papers on their way: one sentence for all of them, one line for each, and one button when they are done. */
export function PaperList({ businessId, papers, hold, signedOut, queue, onTakeAnother, onChooseAnother }: PaperListProps) {
  const { locale, hrefFor } = useUrlLocale();
  const words = messages[locale].capture.queue;
  const [order, setOrder] = useState<string[]>([]);
  const list = useRef<HTMLDivElement>(null);
  const text = useRef<HTMLParagraphElement>(null);
  const summary = summaryOf(papers, hold, words);
  // Read out when a stage starts and when all of it ends. In between the numbers go up in silence: thirty photos are not
  // thirty sentences. They can be read at any moment.
  const [heard, setHeard] = useState({ stage: "", text: "" });
  if (heard.stage !== summary.stage) setHeard({ stage: summary.stage, text: summary.text });
  const loud = summary.stage === "ended" || heard.stage !== summary.stage || heard.text === summary.text;
  const finished = papers.length > 0 && summary.progress === null;
  const wanted = finished ? byNeed(papers).join() : "";

  // The list keeps the order the files were chosen in; once everything is read, what needs the owner goes up, one time.
  useEffect(() => {
    if (!wanted) return undefined;
    const settle = () => { if (!list.current?.matches(IN_USE)) { setOrder(wanted.split(",")); return true; } return false; };
    if (settle()) return undefined;
    const timer = window.setInterval(() => { if (settle()) window.clearInterval(timer); }, 1000);
    return () => window.clearInterval(timer);
  }, [wanted]);

  // The menu's own number of what waits for the owner.
  const waiting = summary.review.length;
  useEffect(() => { if (waiting > 0) pendingChanged(); }, [waiting]);

  const place = (key: string) => { const at = order.indexOf(key); return at === -1 ? order.length : at; };
  const shown = [...papers].sort((left, right) => place(left.key) - place(right.key));
  const done = finished ? shown.filter((paper) => groupOf(paper) === "done") : [];
  const folded = done.length > DONE_SHOWN ? done : [];
  // The only one to review can be approved on its own line: there is nothing to go to see.
  const only = summary.review.length === 1 && readyToApprove(summary.review[0]) ? summary.review[0].key : null;
  const row = (paper: (typeof papers)[number]) => (
    <PaperRow key={paper.key} lead={finished && paper.key === only} businessId={businessId} paper={paper} queue={queue} onTakeAnother={onTakeAnother} onChooseAnother={onChooseAnother} onGone={() => text.current?.focus()} />
  );

  const invoices = summary.review.filter((paper) => paper.step === "reading");
  // A CSV goes in from its own row.
  const next = summary.review.find((paper) => paper.statement);
  const reviewHref = invoices.length > 1 ? `${hrefFor(`/business/${businessId}/invoices`)}&status=needs_review`
    : invoices.length === 1 ? hrefFor(`/business/${businessId}/invoices/${invoices[0].reading!.invoiceId}`)
      : next ? statementHref(hrefFor(`/business/${businessId}/movements/import`), next.statement!.id) : null;

  return (
    <section className={styles.panel} aria-label={messages[locale].documents.queueLabel}>
      {signedOut ? <SessionEnded papers={papers} /> : null}
      <div className={styles.summary} data-testid="paper-summary">
        <p className={styles.summaryText} ref={text} tabIndex={-1}>
          <span role="status" aria-live={loud ? "polite" : "off"}>{summary.text}</span>
          {hold?.reason === "limit" ? <Countdown until={hold.until} /> : null}
        </p>
        {reviewHref && !only ? <ButtonLink variant={finished ? "primary" : "secondary"} href={reviewHref}>{words.review}</ButtonLink> : null}
        {summary.progress && summary.progress.total > 1 ? <progress className={styles.progress} max={summary.progress.total} value={summary.progress.done} aria-hidden="true" /> : null}
      </div>
      <div ref={list}>
        <ul className={styles.list} aria-label={messages[locale].documents.queueLabel}>{shown.filter((paper) => !folded.includes(paper)).map(row)}</ul>
        {folded.length > 0 ? (
          <details className={styles.finished}>
            <summary>{fillText(words.moreSaved, { n: folded.length })}</summary>
            <ul className={styles.list}>{folded.map(row)}</ul>
          </details>
        ) : null}
      </div>
    </section>
  );
}

/** The seconds left, only to be seen: the sentence before it is what is read out. */
function Countdown({ until }: { until: number }) {
  const [left, setLeft] = useState(() => Math.ceil((until - Date.now()) / 1000));
  useEffect(() => {
    const timer = window.setInterval(() => setLeft(Math.ceil((until - Date.now()) / 1000)), 1000);
    return () => window.clearInterval(timer);
  }, [until]);
  return left > 0 ? <span className={styles.wait} aria-hidden="true"> {left} s</span> : null;
}
