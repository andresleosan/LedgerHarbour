/** How each paper of the upload list reads: its title, its state in a few words, and what is left to do with it. No React here. */
import type { messages, SupportedLocale } from "@/i18n/config";
import type { PendingInvoice } from "@/modules/invoices/pending-invoices";
import { NEEDS_ANOTHER_FILE, UPLOAD_ERROR_KEYS } from "@/modules/documents/upload-error-text";

import { dateText, totalText } from "../invoices/_components/invoice-text";
import { pendingState, reasonText } from "../invoices/_components/pending-shared";
import { comesBack, isLeaving, isMoving, isSettled, type Hold, type Paper, type PaperError } from "./paper-queue";

type Texts = Pick<(typeof messages)["en"], "documents" | "capture">;
/** "help": it is stuck without the owner. "review": read, or a CSV to import: waits for a look. "moving": wait. "done": nothing to do. */
export type PaperGroup = "help" | "review" | "moving" | "done";

const fill = (text: string, values: Record<string, string | number>) => text.replace(/\{(\w+)\}/g, (match, key: string) => (key in values ? String(values[key]) : match));

export const needsAnotherFile = (error: PaperError | undefined) => NEEDS_ANOTHER_FILE.has(error?.code ?? "");

export function errorText(error: PaperError | undefined, bytes: number, copy: Texts["documents"], locale: string): string {
  const key = UPLOAD_ERROR_KEYS[error?.code as keyof typeof UPLOAD_ERROR_KEYS] ?? "unknownError";
  // Rounded up, so a file just over the limit never reads "10 MB and the limit is 10 MB".
  const mb = (Math.ceil(bytes / (1024 * 1024) * 10) / 10).toLocaleString(locale === "es" ? "es-ES" : "en-GB");
  return fill(copy[key], { mb, pages: error?.pages ?? "", maxPages: error?.maxPages ?? "" });
}

export function groupOf(paper: Paper): PaperGroup {
  if (isMoving(paper)) return "moving";
  if (isSettled(paper)) return "done";
  if (paper.step === "reading") return paper.reading?.state === "ready" ? "review" : "help";
  return paper.step === "statement" && (paper.csv || paper.statement?.status === "ready") ? "review" : "help";
}

/** The file's name while it is read; then who it is from, which is how the owner knows it. */
export const titleOf = (paper: Paper, texts: Texts): string => paper.invoice?.supplier?.trim() || paper.name || texts.capture.queue.paper;
/** What it adds up to, once read: at the end of the first line, whole however long the supplier's name is. */
export const amountOf = (paper: Paper): string => (paper.invoice ? totalText({ ...paper.invoice, warnings: paper.invoice.pending?.warnings }) : "");

/** The invoice of a paper just read, when it can be approved as it stands. */
export function readyToApprove(paper: Paper): PendingInvoice | null {
  const pending = groupOf(paper) === "review" ? paper.invoice?.pending : null;
  return pending && pendingState(pending).state === "ready" ? pending : null;
}

/** `doubt`: it says what the owner has to look at. `after`: said behind it in grey. */
export function stateOf(paper: Paper, texts: Texts, locale: SupportedLocale): { text: string; tone?: "bad" | "doubt"; after?: string } {
  const { reader, queue, pending } = texts.capture;
  if (paper.failedAction) return { text: reader.actionFailed, tone: "bad" };
  switch (paper.step) {
    case "waiting": return { text: queue.waiting };
    case "sending": return { text: paper.documentId ? reader.reading : queue.uploading };
    case "kept": return { text: queue.kept };
    case "duplicate": return comesBack(paper.existing) ? { text: paper.existing!.voided ? queue.voided : queue.discarded, tone: "doubt" } : { text: paper.existing ? queue.duplicate : queue.twice };
    case "refused": return { text: errorText(paper.error, paper.file?.size ?? 0, texts.documents, locale), tone: "bad" };
    case "statement": {
      const status = paper.statement?.status;
      if (paper.csv) return { text: queue.csvFound, tone: "doubt" };
      if (!status) return { text: queue.statementFound, tone: "doubt" };
      if (status === "ready") return { text: queue.statementReady };
      if (status === "confirmed") return { text: queue.statementDone };
      return status === "reading" || status === "confirming" ? { text: queue.statementReading } : { text: queue.statementFailed, tone: "bad" };
    }
    case "reading": break;
  }
  const view = paper.reading;
  if (!view || view.state === "reading" || view.state === "basic") return { text: reader.reading };
  if (view.state === "queued") return { text: !view.readerOnline ? reader.queuedOff : view.ahead ? fill(reader.queued, { n: view.ahead }) : reader.queuedNone };
  if (view.state === "idle") return { text: reader.idle, tone: "doubt" };
  // Not the paper's fault, and nothing is lost.
  if (view.state === "failed" && view.failure === "basic_reader_missing") return { text: reader.failures.basic_reader_missing, tone: "doubt" };
  if (view.state === "failed") return { text: reader.failures[view.failure as keyof typeof reader.failures] ?? reader.failures.unavailable, tone: "bad" };
  if (paper.invoice?.gone) return { text: queue.gone[paper.invoice.gone] };
  if (view.autoApproved) return { text: reader.registered };
  if (paper.invoice && !paper.invoice.pending) return { text: queue.approved };
  const pendingInvoice = paper.invoice?.pending;
  // A category is chosen for the owner when the invoice is opened: until then it is no doubt.
  const state = pendingInvoice ? pendingState(pendingInvoice, pendingInvoice.headingId ?? "to be chosen") : null;
  const day = pendingInvoice ? dateText(pendingInvoice.invoiceDate, locale) : "";
  const after = day ? { after: day } : {};
  if (state?.state === "blocked") return { text: reasonText(state.reason, pending), tone: "doubt", ...after };
  if (state?.state === "ready" && pendingInvoice?.categoryName) return { text: [day, pendingInvoice.categoryName].filter(Boolean).join(" · ") };
  return { text: reader.ready, ...after };
}

export interface QueueSummary { text: string; /** What is going on. The text can change many times in the same one. */ stage: "sending" | "offline" | "limit" | "reading" | "waiting" | "ended"; /** Papers out of the way, of all of them; null when nothing moves, or will until reading goes on. */ progress: { done: number; total: number } | null; review: Paper[] }

/** The one sentence over the list. It changes when something ends, not with every question to the server. */
export function summaryOf(papers: readonly Paper[], hold: Hold | null, queue: Texts["capture"]["queue"]): QueueSummary {
  const total = papers.length;
  const groups = papers.map(groupOf);
  const count = (group: PaperGroup) => groups.filter((value) => value === group).length;
  const review = papers.filter((_, index) => groups[index] === "review");
  const moving = count("moving");
  const leaving = papers.filter(isLeaving).length;
  const say = (some: string, one: string, left: number) => (total === 1 ? one : fill(some, { i: total - left + 1, n: total }));
  const progress = moving > 0 ? { done: total - moving, total } : null;
  if (leaving > 0) return { text: hold ? queue[hold.reason] : say(queue.sending, queue.sendingOne, leaving), stage: hold ? hold.reason : "sending", progress, review };
  const had = papers.filter((paper, index) => paper.step === "duplicate" && groups[index] === "done").length;
  const gone = papers.filter((paper, index) => paper.invoice?.gone && groups[index] === "done").length;
  const part = (n: number, some: string, one = some) => (n > 0 ? [fill(n === 1 ? one : some, { n })] : []);
  const wanted = [...part(count("help"), queue.stuck, queue.stuckOne), ...part(review.length, queue.toReview)];
  const finished = [...part(count("done") - had - gone, queue.saved, queue.savedOne), ...part(gone, queue.out, queue.outOne), ...part(had, queue.had, queue.hadOne)];
  if (moving > 0) {
    const off = papers.filter(isMoving).every((paper) => paper.reading?.state === "queued" && !paper.reading.readerOnline);
    // Reading is paused: nothing will happen while the owner looks, so what there is can be dealt with now.
    if (off) return { text: moving === total ? queue.readerOff : [...wanted, ...finished, ...part(moving, queue.toBeRead, queue.toBeReadOne)].join(" · "), stage: "waiting", progress: null, review };
    return { text: wanted.length > 0 ? [say(queue.readingShort, queue.readingOne, moving), ...wanted].join(" · ") : say(queue.reading, queue.readingOne, moving), stage: "reading", progress, review };
  }
  return { text: [...wanted, ...finished].join(" · "), stage: "ended", progress, review };
}

const RANK: Record<PaperGroup, number> = { help: 0, review: 1, moving: 2, done: 3 };
/** What needs the owner first; the rest keeps its order. */
export const byNeed = (papers: readonly Paper[]): string[] => [...papers].sort((left, right) => RANK[groupOf(left)] - RANK[groupOf(right)]).map((paper) => paper.key);
