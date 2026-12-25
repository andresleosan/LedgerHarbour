"use client";

import { useEffect, useRef, useState } from "react";

import type { messages } from "@/i18n/config";
import type { StatementReadingView } from "@/modules/bank/statement-pdf";
import { Button, ButtonLink, Notice } from "@/ui/primitives";

import styles from "../../_money/money.module.css";
import { fill, pick } from "./import-shared";
import { readingMessage, readingStage } from "./reading-message";
import { ReadingProposal } from "./ReadingProposal";

type Copy = (typeof messages)["en"]["statementPdf"];
type Locale = "en" | "es";
type Sent = { ok: true; body: unknown } | { ok: false; code?: string };

const POLL_MS = 3000;
/**
 * LH-080: a statement PDF read in the background. The screen asks every few seconds until the proposal is ready, shows
 * where it does not add up, lets the owner correct a line, choose or create the account, then confirm or discard.
 */
export function PdfStep({ api, locale, copy, accounts, chosen, disabled, reviewHref, onTaken, onActive, onChanged }: {
  api: string;
  locale: Locale;
  copy: Copy;
  /** The active bank accounts the statement can go to. */
  accounts: Array<{ id: string; name: string; number: string }>;
  /** A PDF just dropped on the page, to be read. */
  chosen: File | null;
  disabled: boolean;
  reviewHref: string;
  /** The PDF was sent, or refused. */
  onTaken: () => void;
  /** Whether a statement is being read or waits for the owner, so the page asks for no other file. */
  onActive: (active: boolean) => void;
  /** Reads the page's accounts and tray again after a confirmation, or after one that failed and may have made the account. */
  onChanged: (imported: boolean) => Promise<void>;
}) {
  const sent = useRef<File | null>(null);
  const [view, setView] = useState<StatementReadingView | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [discarded, setDiscarded] = useState(false);
  const [refusedAccount, setRefusedAccount] = useState(false);
  const [retries, setRetries] = useState(0);
  // The reading in the address (?reading=…) is gone or is not this business's.
  const [missing, setMissing] = useState(false);
  // LH-082: whether the local reader is set up and switched on; null until known, or when the app cannot say.
  const [reader, setReader] = useState<{ enabled: boolean; online: boolean } | null>(null);
  // LH-082 (AUT-4): whether a statement with no doubts goes in by itself here; null until known, and then nothing is promised.
  const [goesInAlone, setGoesInAlone] = useState<boolean | null>(null);

  useEffect(() => {
    let live = true;
    const ask = <T,>(path: string): Promise<T | null> => fetch(`${api}/${path}`, { cache: "no-store" })
      .then(async (response) => (response.ok ? (await response.json()) as T : null))
      .catch(() => null);
    void Promise.all([ask<{ enabled: boolean; online: boolean }>("reader-status"), ask<{ mode: string }>("reader-auto-accept")]).then(([status, auto]) => {
      if (!live) return;
      setReader(status);
      if (status && auto) setGoesInAlone(status.enabled && auto.mode === "on");
    });
    return () => { live = false; };
  }, [api]);

  // A reading already started, from «Subir» or before leaving the page, goes on where it was.
  useEffect(() => {
    const id = new URLSearchParams(window.location.search).get("reading");
    if (!id) return;
    let live = true;
    fetch(`${api}/statement-readings/${encodeURIComponent(id)}`, { cache: "no-store" })
      .then(async (response) => (response.ok ? await response.json() as StatementReadingView : null))
      .catch(() => null)
      .then((found) => { if (live) { if (found) setView((current) => current ?? found); else setMissing(true); } });
    return () => { live = false; };
  }, [api]);

  const active = view !== null && view.status !== "confirmed";
  const tellActive = useRef(onActive);
  tellActive.current = onActive;
  useEffect(() => { tellActive.current(active); }, [active]);

  // While the server reads, ask again every few seconds; a failed ask is simply asked again.
  useEffect(() => {
    if (view?.status !== "reading") return;
    const timer = window.setTimeout(async () => {
      try {
        const response = await fetch(`${api}/statement-readings/${view.id}`, { cache: "no-store" });
        if (response.ok) {
          const next = await response.json() as StatementReadingView;
          setView(next);
          // LH-082: entered by the reader by itself, so the page's lines to categorise have changed.
          if (next.status === "confirmed") await onChanged(true);
          return;
        }
      } catch { /* asked again below */ }
      setRetries((count) => count + 1);
    }, POLL_MS);
    return () => window.clearTimeout(timer);
  }, [api, view, retries]);

  const send = async (url: string, init: RequestInit): Promise<Sent> => {
    try {
      const response = await fetch(url, init);
      const payload = await response.json().catch(() => ({})) as { error?: { code?: string } };
      return response.ok ? { ok: true, body: payload } : { ok: false, code: payload.error?.code };
    } catch {
      return { ok: false };
    }
  };
  const json = (body: unknown): RequestInit => ({ method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const failWith = (code: string | undefined) => setError(pick(copy.errors, code, copy.requestError));

  /** Keeps the reading in the address, so leaving and coming back finds it. */
  const remember = (id: string | null) => {
    const url = new URL(window.location.href);
    if (id) url.searchParams.set("reading", id); else url.searchParams.delete("reading");
    window.history.replaceState(window.history.state, "", url);
  };

  const upload = async (file: File) => {
    const form = new FormData();
    form.set("file", file);
    setBusy(true); setError(null); setDone(null); setDiscarded(false); setMissing(false); setRefusedAccount(false); setView(null);
    const result = await send(`${api}/statement-readings`, { method: "POST", body: form });
    if (result.ok) {
      const started = result.body as StatementReadingView;
      setView(started);
      remember(started.id);
    } else failWith(result.code);
    setBusy(false);
    onTaken();
  };
  useEffect(() => {
    if (!chosen || sent.current === chosen) return;
    sent.current = chosen;
    void upload(chosen);
  });

  const confirmReading = async (target: { accountId: string } | { newAccountName: string }, setOpening: boolean) => {
    if (!view) return;
    setBusy(true); setError(null); setRefusedAccount(false);
    const result = await send(`${api}/statement-readings/${view.id}/confirm`, json({ ...target, locale, ...(setOpening ? { setOpening } : {}) }));
    if (result.ok) {
      const confirmed = result.body as { accountId: string; imported: number; rejected: unknown[] };
      const left = confirmed.rejected.length > 0 ? ` ${fill(copy.rejected, { count: confirmed.rejected.length })}` : "";
      setDone(fill(copy.confirmed, { count: confirmed.imported, account: accounts.find((account) => account.id === confirmed.accountId)?.name ?? ("newAccountName" in target ? target.newAccountName : "") }) + left);
      setView(null);
      remember(null);
      await onChanged(true);
    } else {
      failWith(result.code);
      setRefusedAccount(result.code === "IN_ANOTHER_ACCOUNT" || result.code === "ACCOUNT_NUMBER_MISMATCH" || result.code === "ACCOUNT_NOT_BANK");
      await onChanged(false);
      const fresh = await send(`${api}/statement-readings/${view.id}`, { cache: "no-store" });
      if (fresh.ok) setView(fresh.body as StatementReadingView);
    }
    setBusy(false);
  };

  const discard = async () => {
    if (!view) return;
    setBusy(true); setError(null);
    const result = await send(`${api}/statement-readings/${view.id}`, { method: "DELETE" });
    if (result.ok) { setView(null); setDiscarded(true); remember(null); } else failWith(result.code);
    setBusy(false);
  };

  /** Saves one line's changes, field by field; what went wrong, in words, when something did. */
  const correct = async (row: { page: number; line: number }, changes: { field: string; value: string }[]): Promise<string | null> => {
    if (!view) return null;
    setBusy(true);
    let latest = view;
    let failed: string | null = null;
    for (const { field, value } of changes) {
      const result = await send(`${api}/statement-readings/${view.id}/corrections`, json({ page: row.page, line: row.line, field, value }));
      if (!result.ok) { failed = pick(copy.errors, result.code, copy.requestError); break; }
      latest = result.body as StatementReadingView;
    }
    setView(latest);
    setBusy(false);
    return failed;
  };

  const proposal = view?.status === "ready" ? view.proposal : null;
  const stage = view?.status === "reading" ? readingStage(view) : null;
  // Read while the owner waited here: the keyboard, left with nowhere to be, goes to what the statement says.
  const waited = useRef(false);
  const section = useRef<HTMLElement>(null);
  const ready = proposal !== null;
  useEffect(() => {
    if (view?.status === "reading") waited.current = true;
    if (!ready || !waited.current) return;
    waited.current = false;
    if (document.activeElement === null || document.activeElement === document.body) section.current?.querySelector<HTMLElement>("h2")?.focus({ preventScroll: true });
  }, [view?.status, ready]);
  const readerOff = !view && reader?.enabled === true && !reader.online;
  // Nothing to say until there is a PDF, or a reason not to send one now.
  if (!view && !busy && !error && !done && !discarded && !missing && !readerOff) return null;
  return (
    <section ref={section} className={view ? `lh-card ${styles.narrow}` : styles.narrow} aria-label={copy.title}>
      <div className={styles.stack}>
        {missing && !view && <Notice tone="info">{copy.missing}</Notice>}
        {busy && !view && <Notice tone="info">{copy.sending}</Notice>}
        {error && !proposal && <Notice tone="error">{error}</Notice>}
        {done && <Notice tone="success" action={<ButtonLink variant="quiet" href={reviewHref}>{copy.toReview}</ButtonLink>}>{done}</Notice>}
        {discarded && <Notice tone="info">{copy.discarded}</Notice>}
        {readerOff && !busy && <Notice tone="warning">{copy.readerOffNow}</Notice>}
        {/* LH-082: where the reading stands in the reader's queue. The capture work's ReaderStatus card can take this place once it lands. */}
        {view?.status === "reading" && (
          <Notice tone={stage === "readerOffline" ? "warning" : "info"}>
            {/* Page after page is only shown: read out, it would be the whole notice twenty times. */}
            <p className={styles.line} aria-live={stage === "readingPage" ? "off" : undefined}>{readingMessage(view, copy)}</p>
            {stage === "queued" || stage === "readingPage" ? <p className={styles.line}>{copy.canLeave}</p> : null}
            {goesInAlone !== null && <p className={styles.line}>{goesInAlone ? copy.introAlone : copy.introWaits}</p>}
          </Notice>
        )}
        {view?.status === "confirming" && <Notice tone="info">{copy.confirming}</Notice>}
        {/* LH-082 (AUT-4): a statement the reader entered by itself says so, with where to see it. */}
        {view?.status === "confirmed" && (
          <Notice tone={view.confirmedBy === "reader" ? "success" : "info"} action={<ButtonLink variant="quiet" href={reviewHref}>{copy.toReview}</ButtonLink>}>
            {view.confirmedBy === "reader" ? copy.autoConfirmed : copy.alreadyConfirmed}
          </Notice>
        )}
        {view?.status === "failed" && (
          <Notice tone="error" action={<Button variant="secondary" disabled={busy} onClick={() => void discard()}>{copy.discard}</Button>}>
            <p className={styles.line}>{pick(copy.failures, view.failure ?? undefined, copy.failures.unavailable)}</p>
            <p className={styles.line}>{copy.failedHint}</p>
          </Notice>
        )}

        {proposal && view && (
          <ReadingProposal key={view.id} view={view} proposal={proposal} locale={locale} copy={copy} accounts={accounts} busy={busy} disabled={disabled} error={error} refusedAccount={refusedAccount}
            onConfirm={(target, setOpening) => void confirmReading(target, setOpening)} onDiscard={() => void discard()} onCorrect={correct} />
        )}
      </div>
    </section>
  );
}
