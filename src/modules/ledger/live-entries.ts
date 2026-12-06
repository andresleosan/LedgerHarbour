import type { JournalEntry } from "./contract";

/** The entries that count: not a reversal, and not reversed. */
export function liveEntries(entries: readonly JournalEntry[]): JournalEntry[] {
  const reversed = new Set(entries.flatMap((entry) => (entry.reversesEntryId ? [entry.reversesEntryId] : [])));
  return entries.filter((entry) => entry.reversesEntryId === null && !reversed.has(entry.id));
}
