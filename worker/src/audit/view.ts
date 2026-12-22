// The history as the commands and the local page ask for it.
import { dayStart } from "./day.ts";
import type { AuditLog } from "./trail.ts";
import type { AuditRecord } from "./record.ts";
import { checkEs, describe, toCsv, type AuditItem } from "./text.ts";

export interface AuditRange {
  /** AAAA-MM-DD, both included. */
  from?: string;
  to?: string;
}
export function inRange(records: readonly AuditRecord[], { from, to }: AuditRange) {
  const start = from ? (dayStart(from) ?? Infinity) : -Infinity;
  const end = to ? (dayStart(to, 1) ?? -Infinity) : Infinity;
  return records.filter(({ at }) => Date.parse(at) >= start && Date.parse(at) < end);
}

export interface AuditPage {
  /** Newest first. */
  items: AuditItem[];
  total: number;
  /** Pass as `before` for the next page; null at the end. */
  next: number | null;
  state: { ok: boolean; title: string; problems: string[]; notes: string[]; waiting: number };
}
export interface AuditView {
  page(query: AuditRange & { before?: number; limit?: number }): Promise<AuditPage>;
  csv(range: AuditRange): Promise<string>;
}
export function createAuditView(trail: Pick<AuditLog, "load" | "problem">): AuditView {
  return {
    async page({ before, limit = 50, ...range }) {
      const { records, check } = await trail.load();
      const found = inRange(records, range).reverse();
      const rest = before === undefined ? found : found.filter(({ seq }) => seq < before);
      const shown = rest.slice(0, limit);
      const problem = trail.problem();
      return {
        items: shown.map(describe),
        total: found.length,
        next: rest.length > limit ? shown.at(-1)!.seq : null,
        state: { ok: check.ok, ...checkEs(check), waiting: problem ? Math.max(1, problem.waiting) : 0 },
      };
    },
    csv: async (range) => toCsv(inRange((await trail.load()).records, range)),
  };
}
