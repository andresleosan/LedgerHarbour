"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";

import { Button, ButtonLink, Notice, ReaderStatus, type ReadyTally } from "@/ui/primitives";
import { useCaptureText } from "@/ui/primitives/use-capture-text";
import { useUrlLocale } from "@/ui/useUrlLocale";

import { readingTally, type InvoicePaper } from "./[invoiceId]/capture-shared";
import type { ReviewPayload } from "./[invoiceId]/review-shared";

/** GET /api/documents/{id}/reading (invoice-reading.ts). */
export interface InvoiceReadingView {
  state: "queued" | "reading" | "basic" | "ready" | "failed" | "idle";
  readerOnline: boolean;
  invoiceId: string | null;
  failure: string | null;
  canRetry: boolean;
  basicReader: boolean;
  expiresAt: string | null;
  /** Jobs ahead of a queued paper (only the number); null when not queued. */
  ahead: number | null;
  /** LH-082 (AUT-4): the reader entered the invoice by itself (the business's auto-accept); absent from an older server. */
  autoApproved?: boolean;
}

/** How often the screen asks while a paper waits for, or is with, the reader. */
const POLL_MS = 2500;
const waiting = (view: InvoiceReadingView | null) => view === null || view.state === "queued" || view.state === "reading" || view.state === "basic";

/**
 * What a paper just read still asks of the owner ("Ready for review: 1 detail missing, and check 3"), or undefined when
 * it cannot be counted (the screen then says only "Ready for review", never "everything was read").
 */
export async function detailsToCheck(invoiceId: string, paper: InvoicePaper): Promise<ReadyTally | undefined> {
  try {
    const response = await fetch(`/api/invoices/${invoiceId}/review`);
    if (!response.ok) return undefined;
    const review = await response.json() as ReviewPayload;
    const values = Object.fromEntries(Object.entries(review.invoice).map(([key, value]) => [key, typeof value === "string" ? value : ""]));
    return readingTally(paper, values, review.invoice.confidenceData, review.warnings ?? []);
  } catch {
    return undefined;
  }
}

export interface InvoiceReadingProps {
  businessId: string;
  documentId: string;
  /** For the screen-reader hint on each button. */
  fileName: string;
  paper: InvoicePaper;
  /** The paper was discarded while it waited: the caller takes it off its list. */
  onDiscarded?: () => void;
  /** A photo that could not be read: offer another photo (phones only). */
  onTakeAnother?: () => void;
}

/**
 * LH-082: one paper read by the local reader while nobody waits on the request. Asks where it stands until it is ready or
 * could not be read, always in words (queued, reading, ready, failed), and offers the way out of a failure: try again, the
 * basic reader when this machine has one, or fill it in by hand.
 */
export function InvoiceReading({ businessId, documentId, fileName, paper, onDiscarded, onTakeAnother }: InvoiceReadingProps) {
  const { capture } = useCaptureText();
  const { hrefFor } = useUrlLocale();
  const router = useRouter();
  const [view, setView] = useState<InvoiceReadingView | null>(null);
  const [tally, setTally] = useState<ReadyTally | undefined>(undefined);
  const [busy, setBusy] = useState<"discard" | "retry" | "basic" | "hand" | null>(null);
  const [actionError, setActionError] = useState(false);
  /** Moves on every answer, failed ones included, so the asking goes on through a moment offline. */
  const [tick, setTick] = useState(0);
  const alive = useRef(true);
  const hint = <span className="sr-only"> {fileName}</span>;

  const refresh = useCallback(async () => {
    try {
      const response = await fetch(`/api/documents/${documentId}/reading`, { cache: "no-store" });
      if (!response.ok) { if (alive.current) setTick((value) => value + 1); return; }
      const next = await response.json() as InvoiceReadingView;
      if (!alive.current) return;
      // A paper just read is counted before it is shown ready, so "everything was read" never flashes over a gap.
      if (next.state === "ready" && next.invoiceId && !next.autoApproved) {
        try { window.localStorage.setItem(`lh-paper:${next.invoiceId}`, paper); } catch { /* private mode */ }
        const count = await detailsToCheck(next.invoiceId, paper);
        if (!alive.current) return;
        setTally(count);
      }
      setView(next);
    } catch {
      // Offline for a moment: the next turn asks again.
      if (alive.current) setTick((value) => value + 1);
    }
  }, [documentId, paper]);

  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; };
  }, []);

  // Asks once, then every POLL_MS while the paper waits.
  useEffect(() => {
    if (!waiting(view)) return undefined;
    const timer = window.setTimeout(() => void refresh(), view === null && tick === 0 ? 0 : POLL_MS);
    return () => window.clearTimeout(timer);
  }, [view, tick, refresh]);

  const act = async (kind: "discard" | "retry" | "basic", run: () => Promise<Response>) => {
    setBusy(kind);
    setActionError(false);
    try {
      const response = await run();
      if (kind === "discard" && response.ok) {
        if (onDiscarded) { onDiscarded(); return; }
      }
      // A refusal (too many tries, no basic reader…) shows up in the paper's own state.
      if (!response.ok && response.status !== 409 && response.status !== 422 && response.status !== 502 && response.status !== 503) setActionError(true);
    } catch {
      setActionError(true);
    } finally {
      if (alive.current) setBusy(null);
    }
    await refresh();
  };

  const process = (body: object) => fetch(`/api/documents/${documentId}/process`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

  /** An empty invoice to fill in one question per screen; a reading still waiting is stopped first. */
  const fillByHand = async () => {
    setBusy("hand");
    setActionError(false);
    try {
      if (view && (view.state === "queued" || view.state === "reading")) await fetch(`/api/documents/${documentId}/reading`, { method: "DELETE" });
      const response = await fetch(`/api/documents/${documentId}/manual-invoice`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
      if (response.ok) {
        const { invoiceId } = await response.json() as { invoiceId: string };
        try { window.localStorage.setItem(`lh-paper:${invoiceId}`, paper); } catch { /* private mode */ }
        router.push(`${hrefFor(`/business/${businessId}/invoices/${invoiceId}`)}&mode=manual&paper=${paper}`);
        return;
      }
      setActionError(true);
    } catch {
      setActionError(true);
    }
    if (alive.current) setBusy(null);
    await refresh();
  };

  if (view === null) return <ReaderStatus state="reading" />;

  const discard = (
    <Button variant="quiet" busy={busy === "discard"} busyLabel={capture.reader.discarding} disabled={busy !== null} onClick={() => void act("discard", () => fetch(`/api/documents/${documentId}/reading`, { method: "DELETE" }))}>
      {capture.reader.discard}{hint}
    </Button>
  );
  const byHand = (
    <Button variant={view.state === "failed" ? "primary" : "secondary"} busy={busy === "hand"} busyLabel={capture.reader.working} disabled={busy !== null} onClick={() => void fillByHand()}>
      {capture.upload.fillByHand}{hint}
    </Button>
  );
  const error = actionError ? <Notice tone="error">{capture.reader.actionFailed}</Notice> : null;

  if (view.state === "queued" || view.state === "reading") {
    const state = view.state === "reading" ? "reading" : view.readerOnline ? "queued" : "off";
    return <>{error}<ReaderStatus state={state} ahead={view.ahead ?? undefined} actions={<>{state === "off" ? byHand : null}{discard}</>} /></>;
  }
  if (view.state === "basic") return <ReaderStatus state="reading" fallback="tesseract" />;
  if (view.state === "ready") {
    const base = hrefFor(`/business/${businessId}/invoices/${view.invoiceId ?? ""}`);
    const href = paper === "receipt" ? `${base}&paper=receipt` : base;
    // Entered by the reader by itself: it says so, and opens the invoice instead of asking for a review.
    if (view.autoApproved) {
      return <ReaderStatus state="ready" registered actions={<ButtonLink variant="secondary" href={href}>{capture.reader.open}{hint}</ButtonLink>} />;
    }
    return (
      <ReaderStatus
        state="ready"
        tally={tally}
        actions={<ButtonLink variant="primary" href={href}>{capture.reader.review}{hint}</ButtonLink>}
      />
    );
  }
  const failure = view.state === "idle" ? undefined : view.failure ?? undefined;
  const offerBasic = view.canRetry && view.basicReader && failure !== "basic_reader_missing";
  return (
    <>
      {error}
      <ReaderStatus
        state="failed"
        failure={failure}
        actions={(
          <>
            {byHand}
            {view.canRetry ? <Button variant="secondary" busy={busy === "retry"} busyLabel={capture.reader.working} disabled={busy !== null} onClick={() => void act("retry", () => process({}))}>{capture.reader.retry}{hint}</Button> : null}
            {offerBasic ? <Button variant="secondary" busy={busy === "basic"} busyLabel={capture.reader.working} disabled={busy !== null} onClick={() => void act("basic", () => process({ reader: "basic" }))}>{capture.reader.basicReader}{hint}</Button> : null}
            {onTakeAnother && (failure === "unreadable" || failure === "photo_needs_converter") ? <Button variant="quiet" onClick={onTakeAnother}>{capture.upload.takeAnother}</Button> : null}
          </>
        )}
      />
    </>
  );
}
