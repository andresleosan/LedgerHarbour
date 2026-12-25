"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";

import { messages, type SupportedLocale } from "@/i18n/config";
import type { PendingInvoice, PendingInvoices as Pending } from "@/modules/invoices/pending-invoices";
import { formatMoney } from "@/ui/format";
import { Button, ButtonLink, LoadingState, Notice, fillText, useConfirm } from "@/ui/primitives";

import { pendingChanged } from "@/ui/shell/pending-count";

import { paymentFrom } from "../[invoiceId]/capture-shared";
import { codingMessageFor, gstMessageFor, messageForError, paymentMessageFor, type Payment } from "../[invoiceId]/review-shared";
import { approvePaper, NOT_SAID, sendReview, singleCoding } from "./approve-paper";
import styles from "./invoice-rows.module.css";
import { dateText, totalText } from "./invoice-text";
import { RowArrow } from "./RowArrow";
import { approvedPaper, useApprovedToast, type ApprovedPaper } from "./useApprovedToast";
import { useBankLine } from "./useBankLine";
import { MAX_ROW_ANSWERS, pendingState, pendingSum, reasonText, receiptAnswers, type ReceiptAnswer } from "./pending-shared";

export interface PendingInvoicesProps {
  businessId: string;
  locale: SupportedLocale;
  /** Show only the first ones, with a link to the rest. */
  limit?: number;
  /** After every approval, with how many are left waiting. */
  onChanged?: (left: number) => void;
  /** What a page that already read them on the server starts with. */
  initial?: Pending;
  /** The first answer, when the page asked for it before drawing the list. */
  ahead?: Promise<Response>;
  /** Shown when nothing waits; nothing by default. */
  empty?: ReactNode;
}

/** Categories already asked of the model in this visit, so a list drawn twice does not ask twice. */
const asked = new Set<string>();

/**
 * The purchase invoices waiting for the owner, one line each: approve with a tap the ones with nothing in doubt, or see in a
 * few words what the others need. Every approval goes through the same steps and checks as the invoice's own screen.
 */
export function PendingInvoices({ businessId, locale, limit, onChanged, initial, ahead, empty = null }: PendingInvoicesProps) {
  const text = messages[locale].capture.pending;
  const approvedToast = useApprovedToast(businessId, locale);
  const confirm = useConfirm();
  const [askBankLine, bankLineDialog] = useBankLine(locale);
  const router = useRouter();
  const [data, setData] = useState<Pending | null>(initial ?? null);
  const [failed, setFailed] = useState(false);
  const [choosing, setChoosing] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [progress, setProgress] = useState<{ i: number; n: number } | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [result, setResult] = useState<{ done: number; total: number; failures: string[] } | null>(null);
  const list = useRef<HTMLUListElement>(null);
  const top = useRef<HTMLDivElement>(null);
  const alive = useRef(true);
  const first = useRef(ahead);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);

  /** `quiet`: a look after something else changed must not take the list away. */
  const load = useCallback(async (quiet = false) => {
    if (!quiet) setFailed(false);
    try {
      const asked = first.current;
      first.current = undefined;
      const response = await (asked ?? fetch(`/api/businesses/${businessId}/invoices/pending`, { cache: "no-store" }));
      if (!response.ok) throw new Error("pending");
      const next = await response.json() as Pending;
      if (alive.current) setData(next);
      return next;
    } catch { if (alive.current && !quiet) setFailed(true); }
  }, [businessId]);
  useEffect(() => { if (!initial) void load(); }, [initial, load]);
  useEffect(() => { if (initial) setData(initial); }, [initial]);

  const invoices = data ? data.invoices.slice(0, limit ?? data.invoices.length) : [];

  // A supplier not filed before has no category: the model proposes one, one invoice at a time, and it is kept as on its own screen.
  const uncoded = data?.canEdit && busy === null ? invoices.find((invoice) => !asked.has(invoice.id) && !invoice.headingId && isOnlyMissingCategory(invoice)) : undefined;
  useEffect(() => {
    if (!uncoded || choosing) return;
    asked.add(uncoded.id);
    setChoosing(uncoded.id);
    void (async () => {
      try {
        const response = await fetch(`/api/invoices/${uncoded.id}/category`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ locale }) });
        const headingId = response.ok ? (await response.json() as { headingId: string | null }).headingId : null;
        const coding = headingId ? singleCoding(headingId, uncoded.total, uncoded.taxAmount) : null;
        const saved = headingId && coding ? await sendReview(uncoded.id, { coding, seen: uncoded.updatedAt }) : null;
        if (coding && saved && "invoice" in saved) {
          const { updatedAt } = saved.invoice;
          const headings = await fetch(`/api/businesses/${businessId}/headings`).then((answer) => (answer.ok ? answer.json() : [])) as { id: string; displayName: string }[];
          const categoryName = headings.find((heading) => heading.id === headingId)?.displayName ?? null;
          if (alive.current) setData((current) => current && { ...current, invoices: current.invoices.map((invoice) => (invoice.id === uncoded.id ? { ...invoice, headingId, categoryName, coding, updatedAt: updatedAt ?? invoice.updatedAt } : invoice)) });
        }
      } catch { /* the owner chooses it on its screen */ }
      if (alive.current) setChoosing(null);
    })();
  }, [uncoded, choosing, businessId, locale]);

  /** Taken back from the toast, on their way into the list again. */
  const returning = useRef<string[] | null>(null);
  // Once they are drawn, which is later than the answer.
  useEffect(() => {
    const ids = returning.current;
    if (!ids || !data) return;
    returning.current = null;
    const rows = [...list.current?.querySelectorAll<HTMLElement>("[data-testid='invoice-row'] a") ?? []];
    (rows.find((link) => ids.some((id) => link.getAttribute("href")?.includes(id))) ?? top.current)?.focus();
  }, [data]);

  if (failed) return <Notice tone="error" action={<Button onClick={() => void load()}>{text.retry}</Button>}>{text.loadError}</Notice>;
  if (!data) return <LoadingState label={text.loading} />;

  const nameOf = (invoice: PendingInvoice) => invoice.supplier?.trim() || text.unknown;
  const failureText = (code: string) => {
    if (code === "INVOICE_REPOSITORY_CONFLICT") return text.changed;
    const invoiceCopy = messages[locale].invoices;
    return codingMessageFor(code, invoiceCopy) ?? gstMessageFor(code, messages[locale].purchases.gst) ?? paymentMessageFor(code, invoiceCopy) ?? messageForError(code, invoiceCopy);
  };
  const hrefOf = (invoice: PendingInvoice) => `/business/${businessId}/invoices/${invoice.id}?locale=${locale}${invoice.unread ? "&mode=manual" : ""}`;

  const approveOne = async (invoice: PendingInvoice, payment: Payment, alone = false): Promise<ApprovedPaper | string> => {
    const outcome = await approvePaper({
      invoiceId: invoice.id, seen: invoice.updatedAt, kind: invoice.kind, taxAmount: invoice.taxAmount, payment, storedLine: invoice.coding[0], ...(alone ? { askBankLine } : {}),
      headingId: invoice.coding.length > 1 ? null : invoice.headingId,
      fields: { supplier: invoice.supplier ?? "", invoiceDate: invoice.invoiceDate ?? "", total: invoice.total ?? "", currencyReference: invoice.currencyReference || "GBP" },
    // Saved and then not approved: trying again is about this version, which is the owner's own.
    }, ({ updatedAt }) => setData((current) => current && { ...current, invoices: current.invoices.map((row) => (row.id === invoice.id && updatedAt ? { ...row, updatedAt } : row)) }));
    return "code" in outcome ? outcome.code === NOT_SAID ? "" : failureText(outcome.code) : approvedPaper(outcome.invoice, nameOf(invoice));
  };
  const takeOut = (ids: readonly string[]) => {
    setData((current) => current && { ...current, total: current.total - ids.length, invoices: current.invoices.filter((invoice) => !ids.includes(invoice.id)) });
    onChanged?.(Math.max(data.total - ids.length, 0));
    if (ids.length > 0) pendingChanged();
    // The page around it counts them too.
    if (initial && ids.length > 0) router.refresh();
  };

  /** Undone: they are in the list again, and the focus goes to the first of them. */
  const comeBack = async (ids: string[]) => {
    if (!alive.current) return;
    returning.current = ids;
    const next = await load(true);
    if (!next || !alive.current) return;
    onChanged?.(next.total);
    setResult(null);
  };

  const approve = async (invoice: PendingInvoice, payment: Payment) => {
    setBusy(invoice.id); setResult(null);
    setErrors((current) => { const next = { ...current }; delete next[invoice.id]; return next; });
    const at = invoices.indexOf(invoice);
    const outcome = await approveOne(invoice, payment, true);
    const problem = typeof outcome === "string" ? outcome : null;
    // Said even if the owner has gone to another page meanwhile: it is approved, and can still be undone from there.
    if (typeof outcome !== "string") approvedToast(fillText(text.approvedToast, { supplier: nameOf(invoice) }), [outcome], (ids) => void comeBack(ids));
    if (!alive.current) return;
    setBusy(null);
    if (problem === "") return;
    if (problem) {
      setErrors((current) => ({ ...current, [invoice.id]: problem }));
      if (problem === text.changed) await load(true);
      return;
    }
    takeOut([invoice.id]);
    // The row is gone: focus goes to the one that took its place.
    requestAnimationFrame(() => {
      const rows = list.current?.querySelectorAll<HTMLElement>("[data-testid='invoice-row'] a");
      (rows?.[Math.min(at, rows.length - 1)] ?? top.current)?.focus();
    });
  };

  const ready = invoices.filter((invoice) => pendingState(invoice).state === "ready");
  const approveAll = async () => {
    // As they stand now: one corrected, approved or put in doubt since the list was drawn (another tab, another person) does not go in as it was.
    setBusy("all");
    const now = await fetch(`/api/businesses/${businessId}/invoices/pending`, { cache: "no-store" }).then(async (response) => (response.ok ? await response.json() as Pending : null)).catch(() => null);
    if (!alive.current) return;
    setBusy(null);
    if (now) setData(now);
    const shown = new Set(invoices.map((invoice) => invoice.id));
    const ready = (now?.invoices ?? invoices).filter((invoice) => shown.has(invoice.id) && pendingState(invoice).state === "ready");
    if (ready.length === 0) return;
    const sum = pendingSum(ready);
    if (!await confirm({
      title: fillText(text.allTitle, { n: ready.length }), body: sum === null ? text.allBodyMixed : fillText(text.allBody, { total: formatMoney(sum) }),
      confirmLabel: fillText(text.approveAll, { n: ready.length }), cancelLabel: text.cancel, tone: "default",
    })) return;
    setBusy("all"); setResult(null); setErrors({});
    const done: ApprovedPaper[] = [];
    const failures: string[] = [];
    for (const [index, invoice] of ready.entries()) {
      if (!alive.current) break;
      setProgress({ i: index + 1, n: ready.length });
      const outcome = await approveOne(invoice, { status: "unpaid" });
      if (typeof outcome === "string") failures.push(fillText(text.failedRow, { supplier: nameOf(invoice), reason: outcome })); else done.push(outcome);
    }
    if (done.length > 0) approvedToast(done.length === 1 ? fillText(text.approvedToast, { supplier: done[0].supplier }) : fillText(text.allDone, { n: done.length }), done, (ids) => void comeBack(ids));
    if (!alive.current) return;
    setBusy(null); setProgress(null);
    takeOut(done.map((paper) => paper.id));
    // With every one in, the toast says it all; the ones left out are told here, where they stay.
    if (failures.length > 0) { setResult({ done: done.length, total: ready.length, failures }); void load(true); }
    requestAnimationFrame(() => top.current?.focus());
  };

  const answerLabel = (answer: ReceiptAnswer) => answer.accountName ?? (answer.answer === "own" ? text.ownMoney : answer.answer === "cash" ? text.cash : text.card);
  const question = (invoice: PendingInvoice, kind: "receipt" | "unsure") => {
    const answers = kind === "receipt" ? receiptAnswers(invoice, data.accounts) : [];
    // One answer alone is no question: tapped in a hurry, it would say what is not so.
    if (kind === "receipt" && (answers.length < 2 || answers.length > MAX_ROW_ANSWERS)) return null;
    const hint = <span className="sr-only"> {nameOf(invoice)}</span>;
    return (
      <fieldset className={styles.ask}>
        <legend className="sr-only">{kind === "receipt" ? text.askPaid : text.askUnsure}{hint}</legend>
        <p className={styles.askText} aria-hidden="true">{kind === "receipt" ? text.askPaid : text.askUnsure}{kind === "receipt" ? <span className={styles.meta}> {text.askPaidHint}</span> : null}</p>
        {kind === "receipt" ? answers.map((answer) => (
          <Button key={`${answer.answer}-${answer.accountId}`} disabled={busy !== null} onClick={() => {
            const payment = paymentFrom(answer.answer, answer.accountId, answer.paidOn, answer.amount);
            if (typeof payment !== "string") void approve(invoice, payment);
          }}>{answerLabel(answer)}{hint}</Button>
        )) : (
          <>
            <Button disabled={busy !== null} onClick={() => void approve(invoice, { status: "unpaid" })}>{text.notYet}{hint}</Button>
            <ButtonLink href={hrefOf(invoice)}>{text.yesPaid}{hint}</ButtonLink>
          </>
        )}
      </fieldset>
    );
  };

  const row = (invoice: PendingInvoice) => {
    const state = pendingState(invoice);
    const waiting = choosing === invoice.id && !invoice.headingId;
    const asking = data.canEdit && state.state === "ask" ? question(invoice, state.question) : null;
    const toOpen = data.canEdit && state.state === "ask" && !asking;
    const meta = [dateText(invoice.invoiceDate, locale), waiting ? text.choosing : invoice.categoryName].filter(Boolean).join(" · ");
    return (
      <li className={styles.row} key={invoice.id} data-testid="invoice-row" data-state={state.state} aria-busy={busy === invoice.id || undefined}>
        <div className={styles.main}>
          <Link className={styles.name} href={hrefOf(invoice)}>{nameOf(invoice)}<span className="sr-only"> {messages[locale].invoices.openReview}</span></Link>
          <p className={styles.meta}>
            {(state.state === "blocked" && !waiting) || toOpen ? <><span className={styles.reason}>{state.state === "blocked" ? reasonText(state.reason, text) : text.reasons.payment}</span>{meta ? <span className={styles.dot}> · </span> : null}</> : null}{meta}
            {invoice.started ? <> · <span data-testid="invoice-half-done">{messages[locale].capture.list.halfDone}</span></> : null}
          </p>
        </div>
        <div className={styles.side}>
          <span className={styles.amount} id={`amount-${invoice.id}`}>{totalText(invoice)}</span>
          {!data.canEdit || asking || waiting ? null : state.state === "ready" ? (
            <span className={styles.action}><Button variant={ready.length > 1 ? "secondary" : "primary"} aria-describedby={`amount-${invoice.id}`} busy={busy === invoice.id} busyLabel={text.approving} disabled={busy !== null} onClick={() => void approve(invoice, { status: "unpaid" })}>{text.approve}<span className="sr-only"> {nameOf(invoice)}</span></Button></span>
          ) : null}
        </div>
        <RowArrow />
        {asking}
        {errors[invoice.id] ? <div className={styles.error}><Notice tone="error">{errors[invoice.id]}</Notice></div> : null}
      </li>
    );
  };

  const left = data.total - invoices.length;
  return (
    <div className={styles.stack} ref={top} tabIndex={-1} data-testid="pending-invoices">
      {bankLineDialog}
      {result ? (
        <Notice tone="warning">
          {fillText(text.someDone, { n: result.done, total: result.total })}
          <ul className={styles.failures}>{result.failures.map((failure, index) => <li key={index}>{failure}</li>)}</ul>
        </Notice>
      ) : null}
      {data.canEdit && (ready.length > 1 || progress) ? (
        <div className={styles.bar}>
          {/* The button says how many are ready; this only follows them while they go in. */}
          <p className={progress ? styles.barText : "sr-only"} role="status">{progress ? fillText(text.approvingAll, progress) : ""}</p>
          <Button variant="primary" busy={busy === "all"} busyLabel={progress ? fillText(text.approvingAll, progress) : undefined} disabled={busy !== null} onClick={() => void approveAll()}>{fillText(text.approveAll, { n: ready.length })}</Button>
        </div>
      ) : null}
      {invoices.length > 0 ? <ul className={styles.list} ref={list} aria-label={text.listLabel}>{invoices.map(row)}</ul> : empty}
      {left > 0 && limit !== undefined ? <div><ButtonLink variant="quiet" href={`/business/${businessId}/invoices?locale=${locale}&status=needs_review`}>{fillText(text.seeAll, { n: data.total })}</ButtonLink></div> : null}
      {left > 0 && limit === undefined ? <p className={styles.barText}>{fillText(text.showing, { shown: invoices.length, total: data.total })}</p> : null}
    </div>
  );
}

/** Nothing else stops it, so a proposed category is worth asking for. */
function isOnlyMissingCategory(invoice: PendingInvoice): boolean {
  const state = pendingState(invoice);
  return state.state === "blocked" && state.reason.kind === "category";
}
