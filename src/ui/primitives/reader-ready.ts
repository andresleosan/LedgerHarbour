/**
 * LH-082: the words of "Ready for review: …" for a paper the reader just finished. Pure, so the unit tests read the same
 * rule as the screen.
 */

/** What a paper just read still asks of the owner (capture-shared.ts readingTally). */
export interface ReadyTally {
  /** Required details left empty: they must be filled in. */
  missing: number;
  /** Other details waiting for a look (read with low confidence, or warned). */
  toCheck: number;
  /** The reader's warnings about the paper as a whole. */
  notes: number;
}

export interface ReadyTexts {
  ready: string;
  readyOne: string;
  readyNone: string;
  readyPending: string;
  readyMissingOne: string;
  readyMissing: string;
  readyMissingAndCheckOne: string;
  readyMissingAndCheck: string;
  readyNotes: string;
}

const fill = (text: string, values: Record<string, number>) => text.replace(/\{(\w+)\}/g, (match, key: string) => (key in values ? String(values[key]) : match));

/**
 * "Everything was read" only when nothing is missing, nothing waits for a look and the reader noted nothing. Without a
 * tally (still counting, or the count could not be fetched) it says only "Ready for review", never "everything was read".
 */
export function readySentence(tally: ReadyTally | undefined, texts: ReadyTexts): string {
  if (!tally) return texts.readyPending;
  const { missing, toCheck, notes } = tally;
  if (missing > 0 && toCheck > 0) return fill(missing === 1 ? texts.readyMissingAndCheckOne : texts.readyMissingAndCheck, { missing, n: toCheck });
  if (missing > 0) return missing === 1 ? texts.readyMissingOne : fill(texts.readyMissing, { missing });
  if (toCheck > 0) return toCheck === 1 ? texts.readyOne : fill(texts.ready, { n: toCheck });
  if (notes > 0) return texts.readyNotes;
  return texts.readyNone;
}
