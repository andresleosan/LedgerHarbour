"use client";

import { useEffect, useRef, useState } from "react";

import type { messages } from "@/i18n/config";
import type { ReadingProblem, ReadingRow } from "@/modules/accounting/statement-reading";
import type { StatementReadingView } from "@/modules/bank/statement-pdf";
import { formatDate, formatDateRange, formatMoney } from "@/ui/format";
import { Badge, Button, ButtonLink, DataTable, Field, Notice, Select, TextInput } from "@/ui/primitives";

import styles from "../../_money/money.module.css";
import local from "./import.module.css";
import { fill, pick } from "./import-shared";
import { readingMessage, readingStage } from "./reading-message";

type Copy = (typeof messages)["en"]["statementPdf"];
type Locale = "en" | "es";
type Edit = { page: number; line: number; date: string; description: string; amount: string };
type Sent = { ok: true; body: unknown } | { ok: false; code?: string };

const POLL_MS = 3000;
const NEW = "new";
const ISO = /^\d{4}-\d{2}-\d{2}$/;
/** Pounds as the correction form shows them: "-62.30"; empty when the reader's amount could not be read. */
const pounds = (pence: number) => (Number.isSafeInteger(pence) ? (pence / 100).toFixed(2) : "");
const money = (pence: number | null, copy: Copy) => (pence !== null && Number.isSafeInteger(pence) ? formatMoney(pence) : copy.notRead);

/** One sentence per D9 problem, with the page and the amounts, so the owner sees where the statement does not add up. */
function problemText(problem: ReadingProblem, copy: Copy): string {
  const text = copy.problems;
  switch (problem.kind) {
    case "no_pages": return text.no_pages;
    case "not_pence": return problem.page === 0 ? text.summary_not_pence : fill(text.not_pence, { page: problem.page });
    case "missing_balances": return fill(text.missing_balances, { page: problem.page });
    case "page_does_not_add_up":
      return fill(text.page_does_not_add_up, { page: problem.page, printed: formatMoney(problem.printedPence), computed: formatMoney(problem.computedPence), difference: formatMoney(Math.abs(problem.printedPence - problem.computedPence)) });
    case "line_balance": return fill(text.line_balance, { page: problem.page, line: problem.line, printed: formatMoney(problem.printedPence), computed: formatMoney(problem.computedPence) });
    case "pages_do_not_join": return fill(text.pages_do_not_join, { page: problem.page, opening: formatMoney(problem.openingPence), previous: formatMoney(problem.previousClosingPence) });
    case "statement_opening": return fill(text.statement_opening, { printed: formatMoney(problem.printedPence), computed: formatMoney(problem.firstPagePence) });
    case "statement_closing": return fill(text.statement_closing, { printed: formatMoney(problem.printedPence), computed: formatMoney(problem.lastPagePence) });
    case "bad_date": return fill(text.bad_date, { page: problem.page, line: problem.line });
    case "outside_period": return fill(text.outside_period, { page: problem.page, line: problem.line });
  }
}

/**
 * LH-080: a statement PDF read in the background. The screen asks every few seconds until the proposal is ready, shows
 * where it does not add up, lets the owner correct a line, choose or create the account, then confirm or discard.
 */
export function PdfStep({ api, locale, copy, accounts, disabled, reviewHref, onChanged }: {
  api: string;
  locale: Locale;
  copy: Copy;
  /** The active bank accounts the statement can go to. */
  accounts: Array<{ id: string; name: string }>;
  disabled: boolean;
  reviewHref: string;
  /** Reads the page's accounts and tray again after a confirmation, or after one that failed and may have made the account. */
  onChanged: (byReader?: boolean) => Promise<void>;
}) {
  const fileInput = useRef<HTMLInputElement>(null);
  const [view, setView] = useState<StatementReadingView | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [discarded, setDiscarded] = useState(false);
  const [target, setTarget] = useState("");
  const [newName, setNewName] = useState("");
  const [edit, setEdit] = useState<Edit | null>(null);
  const [retries, setRetries] = useState(0);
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
          if (next.status === "confirmed") await onChanged(next.confirmedBy === "reader");
          return;
        }
      } catch { /* asked again below */ }
      setRetries((count) => count + 1);
    }, POLL_MS);
    return () => window.clearTimeout(timer);
  }, [api, view, retries]);

  // A ready proposal picks the account that already has the number, or a new one when there is no bank account yet.
  useEffect(() => {
    if (view?.status !== "ready") return;
    setTarget((current) => current || view.matchedAccountId || (accounts.length === 0 ? NEW : ""));
    setNewName((current) => current || view.proposal?.bankName || "");
  }, [view, accounts.length]);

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

  const upload = async (file: File | undefined) => {
    if (fileInput.current) fileInput.current.value = "";
    if (!file) return;
    const form = new FormData();
    form.set("file", file);
    setBusy(true); setError(null); setDone(null); setDiscarded(false); setEdit(null); setTarget(""); setNewName("");
    const result = await send(`${api}/statement-readings`, { method: "POST", body: form });
    if (result.ok) setView(result.body as StatementReadingView); else failWith(result.code);
    setBusy(false);
  };

  const confirmReading = async () => {
    if (!view) return;
    setBusy(true); setError(null);
    const result = await send(`${api}/statement-readings/${view.id}/confirm`, json(target === NEW ? { newAccountName: newName.trim(), locale } : { accountId: target, locale }));
    if (result.ok) {
      const confirmed = result.body as { accountId: string; imported: number; rejected: unknown[] };
      const left = confirmed.rejected.length > 0 ? ` ${fill(copy.rejected, { count: confirmed.rejected.length })}` : "";
      setDone(fill(copy.confirmed, { count: confirmed.imported, account: accounts.find((account) => account.id === confirmed.accountId)?.name ?? newName.trim() }) + left);
      setView(null); setTarget(""); setNewName("");
      await onChanged();
    } else {
      failWith(result.code);
      await onChanged();
      const fresh = await send(`${api}/statement-readings/${view.id}`, { cache: "no-store" });
      if (fresh.ok) setView(fresh.body as StatementReadingView);
    }
    setBusy(false);
  };

  const discard = async () => {
    if (!view) return;
    setBusy(true); setError(null);
    const result = await send(`${api}/statement-readings/${view.id}`, { method: "DELETE" });
    if (result.ok) { setView(null); setDiscarded(true); setEdit(null); } else failWith(result.code);
    setBusy(false);
  };

  const saveCorrection = async () => {
    const row = view?.proposal?.rows.find((item) => item.page === edit?.page && item.line === edit?.line);
    if (!view || !edit || !row) return;
    const changes = ([["date", edit.date, row.date], ["description", edit.description, row.description], ["amount", edit.amount, pounds(row.amountPence)]] as const)
      .filter(([, next, before]) => next.trim() !== before);
    setBusy(true); setError(null);
    let latest = view;
    for (const [field, value] of changes) {
      const result = await send(`${api}/statement-readings/${view.id}/corrections`, json({ page: edit.page, line: edit.line, field, value }));
      if (!result.ok) { failWith(result.code); setBusy(false); return; }
      latest = result.body as StatementReadingView;
    }
    setView(latest); setEdit(null); setBusy(false);
  };

  const proposal = view?.status === "ready" ? view.proposal : null;
  const corrected = new Set(view?.corrections.map((item) => `${item.page}:${item.line}`) ?? []);
  // A code this screen has no words for (a newer reader) gets the general text, never the code itself.
  const warningWords = (code: string): string => (copy.warnings as Record<string, string | undefined>)[code] ?? copy.warnings.other;
  // LH-082: the lines the reader was not sure of, marked in their row; they never stop a confirmation.
  const warned = new Map<string, string[]>();
  for (const warning of proposal?.warnings ?? []) {
    if (warning.line === null) continue;
    const key = `${warning.page}:${warning.line}`;
    warned.set(key, [...(warned.get(key) ?? []), warningWords(warning.code)]);
  }
  const pageWarnings = (proposal?.warnings ?? []).filter((warning) => warning.line === null);
  const stage = view?.status === "reading" ? readingStage(view) : null;
  const canConfirm = proposal?.ok === true && (target === NEW ? newName.trim().length > 0 : target !== "");
  const locked = busy || disabled || view?.status === "reading";
  const columns = [
    { key: "page", header: copy.page, cell: (row: ReadingRow) => row.page },
    { key: "date", header: copy.date, cell: (row: ReadingRow) => (ISO.test(row.date) ? formatDate(row.date, locale) : row.date || copy.notRead) },
    {
      key: "description", header: copy.description, primary: true,
      cell: (row: ReadingRow) => (
        <>
          {row.description || copy.notRead}
          {corrected.has(`${row.page}:${row.line}`) ? <> <Badge tone="neutral">{copy.corrected}</Badge></> : null}
          {(warned.get(`${row.page}:${row.line}`) ?? []).map((text) => <span key={text}> <Badge tone="warning">{text}</Badge></span>)}
        </>
      ),
    },
    { key: "amount", header: copy.amount, align: "end" as const, cell: (row: ReadingRow) => money(row.amountPence, copy) },
  ];

  return (
    <section className={`lh-card ${styles.narrow}`} aria-labelledby="statement-pdf-title">
      <div className={styles.stack}>
        <h2 className={styles.sectionTitle} id="statement-pdf-title">{copy.title}</h2>
        <p className={styles.muted}>{copy.intro}{goesInAlone === null ? "" : ` ${goesInAlone ? copy.introAlone : copy.introWaits}`}</p>
        {!proposal && (
          <div className={local.fileRow}>
            <label className="lh-field-label" htmlFor="statement-pdf">{copy.fileLabel}</label>
            <p className={styles.muted} id="statement-pdf-help">{copy.fileHelp}</p>
            <input ref={fileInput} hidden id="statement-pdf" type="file" accept=".pdf,application/pdf" disabled={locked} onChange={(event) => void upload(event.target.files?.[0])} />
            <Button variant="secondary" aria-describedby="statement-pdf-help" disabled={locked} onClick={() => fileInput.current?.click()}>{copy.chooseFile}</Button>
          </div>
        )}
        {error && <Notice tone="error">{error}</Notice>}
        {done && <Notice tone="success" action={<ButtonLink variant="quiet" href={reviewHref}>{copy.toReview}</ButtonLink>}>{done}</Notice>}
        {discarded && <Notice tone="info">{copy.discarded}</Notice>}
        {!view && reader?.enabled && !reader.online && <Notice tone="warning">{copy.readerOffNow}</Notice>}
        {/* LH-082: where the reading stands in the reader's queue. The capture work's ReaderStatus card can take this place once it lands. */}
        {view?.status === "reading" && (
          <Notice tone={stage === "readerOffline" ? "warning" : "info"}>
            <p className={styles.line}>{readingMessage(view, copy)}</p>
            {stage === "queued" || stage === "readingPage" ? <p className={styles.line}>{copy.canLeave}</p> : null}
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
          <div className={styles.stack}>
            <h3 className={styles.sectionTitle} id="statement-pdf-proposal">{copy.proposalTitle}</h3>
            <dl className={local.facts}>
              <div><dt>{copy.bank}</dt><dd>{proposal.bankName || copy.notRead}</dd></div>
              <div><dt>{copy.accountNumber}</dt><dd>{proposal.accountNumberMasked || copy.notRead}</dd></div>
              <div><dt>{copy.period}</dt><dd>{proposal.periodStart && proposal.periodEnd ? formatDateRange(proposal.periodStart, proposal.periodEnd, locale) : copy.notRead}</dd></div>
              <div><dt>{copy.opening}</dt><dd>{money(proposal.openingPence, copy)}</dd></div>
              <div><dt>{copy.closing}</dt><dd>{money(proposal.closingPence, copy)}</dd></div>
            </dl>
            {/* LH-082 (AUT-4): why a statement with nothing wrong is waiting: its year is not open, or, where readings go in by themselves, what stopped it. */}
            {view.failure !== null && Object.hasOwn(copy.waits, view.failure) && <Notice tone="info">{copy.waits[view.failure as keyof Copy["waits"]]}</Notice>}
            {proposal.warnings.length > 0 && (
              <Notice tone="warning" title={copy.warningsTitle}>
                {pageWarnings.length > 0 && <ul className={local.summary}>{pageWarnings.map((warning, index) => <li key={index}>{fill(copy.warningPage, { page: warning.page, text: warningWords(warning.code) })}</li>)}</ul>}
              </Notice>
            )}
            {proposal.ok ? <Notice tone="success">{copy.ties}</Notice> : (
              <Notice tone="warning" title={copy.problemsTitle}>
                <ul className={local.summary}>{proposal.problems.map((problem, index) => <li key={index}>{problemText(problem, copy)}</li>)}</ul>
              </Notice>
            )}
            <DataTable caption={copy.linesCaption} columns={columns} rows={proposal.rows} rowKey={(row) => `${row.page}:${row.line}`} actionsHeader={copy.correct}
              actions={(row) => (
                <Button variant="quiet" disabled={busy} aria-label={fill(copy.correctTitle, { page: row.page, line: row.line })}
                  onClick={() => setEdit({ page: row.page, line: row.line, date: row.date, description: row.description, amount: pounds(row.amountPence) })}>{copy.correct}</Button>
              )}
              empty={<p className={styles.muted}>{copy.noLines}</p>} />
            {edit && (
              <form className={local.correction} aria-labelledby="statement-pdf-correct" onSubmit={(event) => { event.preventDefault(); void saveCorrection(); }}>
                <h4 className={styles.line} id="statement-pdf-correct">{fill(copy.correctTitle, { page: edit.page, line: edit.line })}</h4>
                <p className={styles.muted}>{copy.correctHint}</p>
                <Field label={copy.date}>{(control) => <TextInput {...control} value={edit.date} onChange={(event) => setEdit({ ...edit, date: event.target.value })} />}</Field>
                <Field label={copy.description}>{(control) => <TextInput {...control} maxLength={500} value={edit.description} onChange={(event) => setEdit({ ...edit, description: event.target.value })} />}</Field>
                <Field label={copy.amount}>{(control) => <TextInput {...control} inputMode="decimal" value={edit.amount} onChange={(event) => setEdit({ ...edit, amount: event.target.value })} />}</Field>
                <div className={local.moreRow}>
                  <Button type="submit" variant="primary" disabled={busy}>{copy.saveCorrection}</Button>
                  <Button type="button" variant="quiet" disabled={busy} onClick={() => setEdit(null)}>{copy.cancel}</Button>
                </div>
              </form>
            )}
            <Field label={copy.accountLabel} hint={view.matchedAccountId !== null && target === view.matchedAccountId ? copy.matched : copy.fillHint}>
              {(control) => (
                <Select {...control} value={target} disabled={busy} onChange={(event) => setTarget(event.target.value)}>
                  <option value="">{copy.chooseAccount}</option>
                  {accounts.map((account) => <option key={account.id} value={account.id}>{account.name}</option>)}
                  <option value={NEW}>{copy.newAccount}</option>
                </Select>
              )}
            </Field>
            {target === NEW && (
              <Field label={copy.newAccountName}>{(control) => <TextInput {...control} maxLength={100} value={newName} onChange={(event) => setNewName(event.target.value)} />}</Field>
            )}
            <div className={local.moreRow}>
              <Button variant="primary" disabled={busy || !canConfirm} onClick={() => void confirmReading()}>{copy.confirm}</Button>
              <Button variant="secondary" disabled={busy} onClick={() => void discard()}>{copy.discard}</Button>
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
