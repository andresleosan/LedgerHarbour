"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState, type ReactNode } from "react";

import { messages, type SupportedLocale } from "@/i18n/config";
import type { PendingInvoice } from "@/modules/invoices/pending-invoices";
import { Button, ButtonLink, Notice, Sheet, fillText } from "@/ui/primitives";
import { pendingChanged } from "@/ui/shell/pending-count";
import { useUrlLocale } from "@/ui/useUrlLocale";

import RemovePaper from "../documents/RemovePaper";
import { RowArrow } from "../invoices/_components/RowArrow";
import { useApprovedToast } from "../invoices/_components/useApprovedToast";
import { useApproveRow } from "../invoices/_components/useApproveRow";
import { isPhoto } from "./upload-file";
import { NotAnInvoice, statementHref } from "./NotAnInvoice";
import { comesBack, isReadingOn, type Paper, type PaperQueue } from "./paper-queue";
import { amountOf, groupOf, needsAnotherFile, readyToApprove, stateOf, titleOf } from "./paper-text";
import styles from "./papers.module.css";

export interface PaperRowProps {
  businessId: string;
  paper: Paper;
  /** null until the page is alive: nothing can be pressed yet. */
  queue: PaperQueue | null;
  /** Opens the camera for a photo that could not be read (phones). */
  onTakeAnother?(): void;
  onChooseAnother?(): void;
  /** False for who only consults: the row says how the paper stands and offers nothing the server would refuse. */
  canEdit?: boolean;
  /** The only one to review: approving it is the thing to do on the page. */
  lead?: boolean;
  /** It went off the list from its own menu. */
  onGone?(): void;
}

/** One paper on one line: what it is, how it stands, and a button only when it is stuck. The rest is in its menu. */
export function PaperRow({ businessId, paper, queue, onTakeAnother, onChooseAnother, canEdit = true, lead = false, onGone }: PaperRowProps) {
  const { locale, hrefFor } = useUrlLocale();
  const router = useRouter();
  /** null until it is opened once; then it stays drawn, so closing it gives the focus back to its button. */
  const [menu, setMenu] = useState<boolean | null>(null);
  const [broken, setBroken] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const line = useRef<HTMLLIElement>(null);
  const texts = messages[locale];
  const { reader, queue: words, upload } = texts.capture;
  const group = groupOf(paper);
  const title = titleOf(paper, texts);
  const amount = amountOf(paper);
  const state = stateOf(paper, texts, locale);
  const view = paper.reading;
  const name = paper.name || title;
  const hint = <span className="sr-only"> {name}</span>;
  const importHref = hrefFor(`/business/${businessId}/movements/import`);
  const invoiceHref = (id: string) => hrefFor(`/business/${businessId}/invoices/${id}`);
  const existing = paper.existing;

  const open: { href: string; cue: string; says?: string } | null =
    paper.step === "reading" && view?.state === "ready" && view.invoiceId ? (group === "review" ? { href: invoiceHref(view.invoiceId), cue: reader.review, says: texts.documents.reviewOne } : { href: invoiceHref(view.invoiceId), cue: reader.open })
      : paper.step === "statement" && paper.statement ? (["ready", "confirmed"].includes(paper.statement.status) ? { href: statementHref(importHref, paper.statement.id), cue: words.seeStatement } : null)
        : paper.step === "duplicate" && existing && !comesBack(existing) ? { href: existing.invoiceId ? invoiceHref(existing.invoiceId) : existing.statementReadingId ? statementHref(importHref, existing.statementReadingId) : hrefFor(`/business/${businessId}/documents`), cue: words.seeIt }
          : paper.step === "kept" ? { href: `/business/${businessId}/documents?locale=${locale}&papers=other#other-papers`, cue: words.seeIt, says: texts.documents.seeDocuments } : null;

  const leave = () => { setMenu(false); onGone?.(); };
  const take = (run: () => void) => { setMenu(false); run(); };
  const fillByHand = async () => {
    setMenu(false);
    const invoiceId = await queue?.byHand(paper.key);
    if (invoiceId) router.push(`${invoiceHref(invoiceId)}&mode=manual`);
  };
  const again = onTakeAnother && (!paper.file || isPhoto(paper.file)) ? () => { queue?.remove(paper.key); onTakeAnother(); } : null;
  const press = (label: string, run: () => void, key = label) => <Button key={key} busy={paper.busy} disabled={!queue} onClick={run}>{label}{hint}</Button>;
  const item = (label: string, run: () => void) => <button key={label} type="button" className={styles.menuItem} disabled={paper.busy} onClick={run}>{label}</button>;

  const failed = paper.step === "reading" && group === "help";
  const unclear = view?.failure === "unreadable" || view?.failure === "photo_needs_converter";
  const actions: ReactNode[] = [];
  const more: ReactNode[] = [];
  if (failed) {
    if (again && unclear) actions.push(press(upload.takeAnother, again));
    if (view?.canRetry) (again && unclear ? more : actions).push(again && unclear ? item(texts.documents.tryAgain, () => take(() => void queue?.retry(paper.key))) : press(texts.documents.tryAgain, () => void queue?.retry(paper.key)));
    actions.push(press(upload.fillByHand, () => void fillByHand()));
    if (view?.canRetry && view.basicReader && view.failure !== "basic_reader_missing") more.push(item(reader.basicReader, () => take(() => void queue?.retry(paper.key, "basic"))));
    if (again && !unclear) more.push(item(upload.takeAnother, () => take(again)));
  } else if (paper.step === "refused") {
    if (needsAnotherFile(paper.error) && onChooseAnother) actions.push(press(words.chooseAnother, () => { queue?.remove(paper.key); onChooseAnother(); }));
    else actions.push(press(texts.documents.tryAgain, () => void queue?.retry(paper.key)));
    actions.push(<Button key="remove" variant="quiet" disabled={!queue} onClick={() => { queue?.remove(paper.key); onGone?.(); }}>{words.remove}{hint}</Button>);
  } else if (paper.step === "duplicate" && comesBack(existing)) {
    actions.push(press(existing!.voided ? words.reviewAgain : words.recover, () => void queue?.asInvoice(paper.key)), <Button key="remove" variant="quiet" disabled={!queue} onClick={() => { queue?.remove(paper.key); onGone?.(); }}>{words.remove}{hint}</Button>);
  } else if (paper.csv) {
    actions.push(press(words.importStatement, () => { queue?.toImport(paper.key); router.push(importHref); }));
  } else if (paper.step === "statement" && !paper.statement) {
    actions.push(<ButtonLink key="import" variant="secondary" href={importHref}>{words.importStatement}{hint}</ButtonLink>, press(upload.isInvoice, () => void queue?.asInvoice(paper.key)));
  } else if (paper.step === "statement" && group === "help") {
    actions.push(<ButtonLink key="see" variant="secondary" href={statementHref(importHref, paper.statement!.id)}>{words.seeStatement}{hint}</ButtonLink>);
  } else if (isReadingOn(paper) && view?.state !== "basic") {
    if (view?.state === "queued" && !view.readerOnline && view.basicReader) more.push(item(reader.basicReader, () => take(() => void queue?.retry(paper.key, "basic"))));
    more.push(item(upload.fillByHand, () => void fillByHand()));
  }
  if (paper.step === "statement" && paper.statement && paper.documentId && paper.statement.status !== "confirmed") more.push(item(upload.isInvoice, () => take(() => void queue?.asInvoice(paper.key))));
  const showsPaper = Boolean(paper.documentId) && paper.step !== "kept" && paper.step !== "duplicate" && paper.step !== "sending";
  const canRefile = showsPaper && paper.step === "reading" && !paper.busy;
  if (paper.step === "waiting" || failed || (paper.step === "statement" && group !== "done")) more.push(item(words.remove, () => { queue?.remove(paper.key); leave(); }));
  if (paper.step === "reading" && group === "moving" && view?.state !== "basic") more.push(item(reader.discard, () => { void queue?.discard(paper.key).then(leave); setMenu(false); }));
  if (!canEdit) { actions.length = 0; more.length = 0; }
  const ready = canEdit && queue ? readyToApprove(paper) : null;
  if (ready) actions.push(
    <ApproveHere
      key="approve" businessId={businessId} locale={locale} invoice={ready} lead={lead} onProblem={setProblem} look={() => queue!.look(paper.key)}
      onDone={() => requestAnimationFrame(() => line.current?.querySelector<HTMLElement>("a")?.focus())}
    />,
  );
  const hasMenu = more.length > 0 || showsPaper;
  const extension = /\.([a-z0-9]{2,4})$/i.exec(paper.name)?.[1]?.toUpperCase();

  return (
    <li className={styles.row} ref={line} data-testid="paper-row" data-group={group} aria-busy={paper.busy || undefined}>
      {paper.previewUrl && !broken
        ? <img className={styles.thumb} src={paper.previewUrl} alt="" onError={() => setBroken(true)} />
        : <span className={styles.thumb} aria-hidden="true">{extension ?? <svg width="20" height="20" viewBox="0 0 24 24" focusable="false"><path d="M6 3h8l4 4v14H6zM14 3v4h4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" /></svg>}</span>}
      <div className={styles.main}>
        <div className={styles.first}>
          {open ? <Link className={styles.name} href={open.href} title={name}>{title}<span className="sr-only"> {open.says ?? open.cue}</span></Link> : <p className={styles.name} title={name}>{title}</p>}
          {amount ? <strong className={styles.amount}>{amount}</strong> : null}
        </div>
        <p className={styles.state}><span className={state.tone ? styles[state.tone] : undefined}>{state.text}</span>{state.after ? <> · <span className={styles.after}>{state.after}</span></> : null}</p>
      </div>
      {open && !hasMenu && actions.length === 0 ? <span className={styles.cue} aria-hidden="true">{paper.step === "duplicate" ? open.cue : null}<RowArrow /></span> : null}
      {hasMenu ? (
        <button type="button" className={`lh-button lh-button-quiet lh-button-icon-only ${styles.more}`} disabled={!queue} aria-haspopup="dialog" onClick={() => setMenu(true)}>
          <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M5 12h.01M12 12h.01M19 12h.01" stroke="currentColor" strokeWidth="3" strokeLinecap="round" /></svg>
          <span className="sr-only">{words.more} {title === name ? name : `${title}, ${name}`}</span>
        </button>
      ) : <span className="sr-only">{name}</span>}
      {actions.length > 0 ? <div className={styles.actions}>{actions}</div> : null}
      {problem ? <div className={styles.problem}><Notice tone="error">{problem}</Notice></div> : null}
      {menu !== null ? (
        <Sheet open={menu} onClose={() => setMenu(false)} title={title}>
          <div className={styles.menu}>
            {title === name ? null : <p className={styles.state}>{name}</p>}
            {showsPaper ? <a className={styles.menuItem} href={`/api/documents/${paper.documentId}/download?inline=1`} target="_blank" rel="noopener noreferrer">{texts.capture.review.showPaper}</a> : null}
            {more}
            {canRefile && canEdit ? (
              <NotAnInvoice
                businessId={businessId} documentId={paper.documentId!} fileName={name}
                onKept={() => take(() => queue?.refiled(paper.key, "kept"))} onStatement={(statementId) => take(() => queue?.refiled(paper.key, { statementId }))}
              />
            ) : null}
            {showsPaper && canEdit && group !== "done" ? <RemovePaper businessId={businessId} documentId={paper.documentId!} fileName={name} className={styles.menuItem} onRemoved={() => { queue?.remove(paper.key); leave(); }} /> : null}
          </div>
        </Sheet>
      ) : null}
    </li>
  );
}

/** «Approve» on the line of a paper just read with nothing in doubt. Its own component: only these rows need what it uses. */
function ApproveHere({ businessId, locale, invoice, lead, onProblem, look, onDone }: {
  businessId: string; locale: SupportedLocale; invoice: PendingInvoice; lead: boolean;
  onProblem(problem: string | null): void; look(): Promise<void>; onDone(): void;
}) {
  const text = messages[locale].capture.pending;
  const { approveRow, nameOf, bankLineDialog } = useApproveRow(locale);
  const approvedToast = useApprovedToast(businessId, locale);
  const [busy, setBusy] = useState(false);
  const approve = async () => {
    setBusy(true); onProblem(null);
    const outcome = await approveRow(invoice, { status: "unpaid" }, { alone: true });
    if (typeof outcome === "string") onProblem(outcome || null);
    else { approvedToast(fillText(text.approvedToast, { supplier: nameOf(invoice) }), [outcome], () => void look()); pendingChanged(); }
    // Saved and not approved, it is another version: trying again is about that one.
    await look();
    setBusy(false);
    if (typeof outcome !== "string") onDone();
  };
  return (
    <>
      <Button variant={lead ? "primary" : "secondary"} busy={busy} busyLabel={text.approving} onClick={() => void approve()}>{text.approve}<span className="sr-only"> {nameOf(invoice)}</span></Button>
      {bankLineDialog}
    </>
  );
}
