import type { StatementReadingView } from "@/modules/bank/statement-pdf";

/** The four texts the reading's state is told with; `readingPage` has {page} and {pages}. */
export interface ReadingCopy {
  reading: string;
  queued: string;
  readingPage: string;
  readerOffline: string;
}

export type ReadingStage = "reading" | "queued" | "readerOffline" | "readingPage";

/**
 * LH-082: which state a reading in progress is in. Without the local reader's queue (`progress` null) it is today's
 * "reading"; queued with the reader on or off; reading with or without the page it is on.
 */
export function readingStage(view: Pick<StatementReadingView, "progress">): ReadingStage {
  const progress = view.progress;
  if (!progress) return "reading";
  if (progress.state === "queued") return progress.readerOnline ? "queued" : "readerOffline";
  return progress.page !== null && progress.pages !== null ? "readingPage" : "reading";
}

/** The sentence the import screen shows while a statement waits for, or is in, the reader. */
export function readingMessage(view: Pick<StatementReadingView, "status" | "failure" | "progress">, copy: ReadingCopy): string {
  const stage = readingStage(view);
  if (stage !== "readingPage") return copy[stage];
  return copy.readingPage.replace("{page}", String(view.progress!.page)).replace("{pages}", String(view.progress!.pages));
}
