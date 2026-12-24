/** How each paper of the upload list reads: its title, its state in a few words, and what is left to do with it. No React here. */
import type { messages } from "@/i18n/config";

import { totalText } from "../invoices/_components/invoice-text";
import { pendingState, reasonText } from "../invoices/_components/pending-shared";
import { isLeaving, isMoving, isSettled, type Hold, type Paper, type PaperError } from "./paper-queue";

type Texts = Pick<(typeof messages)["en"], "documents" | "capture">;
/** "help": it is stuck without the owner. "review": read, waits for a look. "moving": wait. "done": nothing to do. */
export type PaperGroup = "help" | "review" | "moving" | "done";

const fill = (text: string, values: Record<string, string | number>) => text.replace(/\{(\w+)\}/g, (match, key: string) => (key in values ? String(values[key]) : match));

const ERROR_KEYS = {
  EMPTY_DOCUMENT: "emptyError", DOCUMENT_TOO_LARGE: "sizeError", UPLOAD_REQUEST_TOO_LARGE: "sizeError", INVALID_UPLOAD_METADATA: "metadataError",
  UNSUPPORTED_DOCUMENT_FORMAT: "formatError", DOCUMENT_MIME_EXTENSION_MISMATCH: "metadataMismatchError", DOCUMENT_SIGNATURE_MISMATCH: "corruptError",
  DOCUMENT_PASSWORD_PROTECTED: "passwordError", DOCUMENT_TOO_MANY_PAGES: "pagesError", DOCUMENT_MULTIPAGE_IMAGE: "multipageError", FILE_UNREADABLE: "unreadableError",
  BUSINESS_ACCESS_DENIED: "accessError", INSUFFICIENT_CAPABILITY: "accessError", INACTIVE_BUSINESS: "inactiveError", BUSINESS_NOT_FOUND: "businessError", IDENTITY_REQUIRED: "identityError",
  BUSINESS_DAILY_LIMIT: "dailyLimitError", UPLOAD_FAILED: "storageError", DOCUMENT_STORAGE_FAILURE: "storageError",
} as const satisfies Record<string, keyof Texts["documents"]>;
/** The same file would be refused again: only another one helps. */
const NEEDS_ANOTHER = new Set(["EMPTY_DOCUMENT", "DOCUMENT_TOO_LARGE", "UPLOAD_REQUEST_TOO_LARGE", "UNSUPPORTED_DOCUMENT_FORMAT", "DOCUMENT_MIME_EXTENSION_MISMATCH", "DOCUMENT_SIGNATURE_MISMATCH", "DOCUMENT_PASSWORD_PROTECTED", "DOCUMENT_TOO_MANY_PAGES", "DOCUMENT_MULTIPAGE_IMAGE", "FILE_UNREADABLE"]);
export const needsAnotherFile = (error: PaperError | undefined) => NEEDS_ANOTHER.has(error?.code ?? "");

export function errorText(error: PaperError | undefined, bytes: number, copy: Texts["documents"], locale: string): string {
  const key = ERROR_KEYS[error?.code as keyof typeof ERROR_KEYS] ?? "unknownError";
  // Rounded up, so a file just over the limit never reads "10 MB and the limit is 10 MB".
  const mb = (Math.ceil(bytes / (1024 * 1024) * 10) / 10).toLocaleString(locale === "es" ? "es-ES" : "en-GB");
  return fill(copy[key], { mb, pages: error?.pages ?? "", maxPages: error?.maxPages ?? "" });
}

export function groupOf(paper: Paper): PaperGroup {
  if (isMoving(paper)) return "moving";
  if (isSettled(paper)) return "done";
  if (paper.step === "reading") return paper.reading?.state === "ready" ? "review" : "help";
  return paper.step === "statement" && paper.statement?.status === "ready" ? "review" : "help";
}

/** The file's name while it is read; then who it is from, which is how the owner knows it. */
export const titleOf = (paper: Paper, texts: Texts): string => paper.invoice?.supplier?.trim() || paper.name || texts.capture.queue.paper;
/** What it adds up to, once read: beside its state, where a long supplier's name never hides it. */
export const amountOf = (paper: Paper): string => (paper.invoice ? totalText({ ...paper.invoice, warnings: paper.invoice.pending?.warnings }) : "");

/** `doubt`: it says what the owner has to look at. */
export function stateOf(paper: Paper, texts: Texts, locale: string): { text: string; tone?: "bad" | "doubt" } {
  const { reader, queue, pending } = texts.capture;
  if (paper.failedAction) return { text: reader.actionFailed, tone: "bad" };
  switch (paper.step) {
    case "waiting": return { text: queue.waiting };
    case "sending": return { text: paper.documentId ? reader.reading : queue.uploading };
    case "kept": return { text: queue.kept };
    case "duplicate": return paper.existing?.discarded ? { text: queue.discarded, tone: "doubt" } : { text: paper.existing ? queue.duplicate : queue.twice };
    case "refused": return { text: errorText(paper.error, paper.file?.size ?? 0, texts.documents, locale), tone: "bad" };
    case "statement": {
      const status = paper.statement?.status;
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
  if (view.autoApproved) return { text: reader.registered };
  if (paper.invoice && !paper.invoice.pending) return { text: queue.approved };
  const pendingInvoice = paper.invoice?.pending;
  // A category is chosen for the owner when the invoice is opened: until then it is no doubt.
  const state = pendingInvoice ? pendingState(pendingInvoice, pendingInvoice.headingId ?? "to be chosen") : null;
  if (state?.state !== "blocked") return { text: reader.ready };
  return { text: reasonText(state.reason, pending), tone: "doubt" };
}

export interface QueueSummary { text: string; /** Papers out of the way, of all of them; null when nothing moves. */ progress: { done: number; total: number } | null; review: Paper[] }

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
  if (leaving > 0) return { text: hold ? queue[hold.reason] : say(queue.sending, queue.sendingOne, leaving), progress, review };
  if (moving > 0) {
    const off = papers.filter(isMoving).every((paper) => paper.reading?.state === "queued" && !paper.reading.readerOnline);
    return { text: off ? queue.readerOff : say(queue.reading, queue.readingOne, moving), progress, review };
  }
  const had = papers.filter((paper, index) => paper.step === "duplicate" && groups[index] === "done").length;
  const part = (n: number, some: string, one = some) => (n > 0 ? [fill(n === 1 ? one : some, { n })] : []);
  return {
    text: [...part(count("help"), queue.stuck, queue.stuckOne), ...part(review.length, queue.toReview), ...part(count("done") - had, queue.saved, queue.savedOne), ...part(had, queue.had, queue.hadOne)].join(" · "),
    progress, review,
  };
}

const RANK: Record<PaperGroup, number> = { help: 0, review: 1, moving: 2, done: 3 };
/** What needs the owner first; the rest keeps its order. */
export const byNeed = (papers: readonly Paper[]): string[] => [...papers].sort((left, right) => RANK[groupOf(left)] - RANK[groupOf(right)]).map((paper) => paper.key);
