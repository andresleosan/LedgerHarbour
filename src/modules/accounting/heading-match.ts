import type { AccountHeading, TemplateHeadingInput } from "./heading-service";

/** A category in use whose name the new workbook no longer has: only a person knows what it is called now. */
export interface LostHeading {
  headingId: string;
  name: string;
  /** The column of the new name that seems to be it; null when none does. */
  proposed: number | null;
}
export interface HeadingRenameQuestion {
  lost: LostHeading[];
  /** The names the workbook has now and did not have before. */
  names: Array<{ position: number; name: string }>;
}
/** The answers, by heading: the column that is it now, or null when the workbook no longer has it. */
export type HeadingRenames = Readonly<Record<string, number | null>>;

/** A line of the workbook that shows only a number or a letter: spare, not a name. */
export const isPlaceholderName = (item: Pick<TemplateHeadingInput, "valueType" | "templateValue">): boolean => item.valueType === "number" || /^\d{0,3}[a-z]?$/i.test(item.templateValue.trim());

const nameOf = (text: string) => text.trim().replace(/\s+/g, " ").toLowerCase();

/**
 * Which stored heading each heading of a new workbook is. The name decides (in its group first, then anywhere if it is the only
 * one): a column more or less moves the rest and changes none of them. What the names leave over is matched by column, as a
 * rename, only for headings nobody has used yet; for one in use the person is asked, once.
 */
export function matchHeadings(stored: readonly AccountHeading[], incoming: readonly TemplateHeadingInput[], used: ReadonlySet<string>, renames: HeadingRenames = {}): { matched: Map<number, AccountHeading>; question: HeadingRenameQuestion | null } {
  const matched = new Map<number, AccountHeading>();
  const taken = new Set<string>();
  const pair = (item: TemplateHeadingInput, heading: AccountHeading) => { matched.set(item.position, heading); taken.add(heading.id); };
  const freeStored = () => stored.filter((heading) => !taken.has(heading.id));
  const freeIncoming = () => incoming.filter((item) => !matched.has(item.position));

  const byKey = (storedKey: (heading: AccountHeading) => string, incomingKey: (item: TemplateHeadingInput) => string, onlyAlone: boolean) => {
    const groups = new Map<string, { stored: AccountHeading[]; incoming: TemplateHeadingInput[] }>();
    const at = (key: string) => { const group = groups.get(key) ?? { stored: [], incoming: [] }; groups.set(key, group); return group; };
    for (const heading of [...freeStored()].sort((left, right) => left.position - right.position)) at(storedKey(heading)).stored.push(heading);
    for (const item of [...freeIncoming()].sort((left, right) => left.position - right.position)) at(incomingKey(item)).incoming.push(item);
    for (const [key, group] of groups) {
      if (key === "" || group.stored.length === 0 || group.incoming.length === 0) continue;
      if (onlyAlone && (group.stored.length > 1 || group.incoming.length > 1)) continue;
      // Several of one name: in order when there are as many as before, otherwise the ones that did not move first.
      if (group.stored.length !== group.incoming.length) {
        for (const item of group.incoming) { const same = group.stored.find((heading) => heading.position === item.position); if (same) pair(item, same); }
      }
      const left = group.stored.filter((heading) => !taken.has(heading.id));
      for (const item of group.incoming) if (!matched.has(item.position)) { const next = left.shift(); if (next) pair(item, next); }
    }
  };
  // The nameless ones of a group go in order too: nobody can use them, but they must not take the place of one with a name.
  byKey((heading) => `${heading.group}|${nameOf(heading.templateValue)}`, (item) => `${item.group}|${nameOf(item.templateValue)}`, false);
  const grouped = (group: string, text: string) => (nameOf(text) === "" ? "" : `${group}|${nameOf(text)}`);
  byKey((heading) => nameOf(heading.templateValue), (item) => nameOf(item.templateValue), true);
  // The name the owner gave it is now the workbook's own.
  byKey((heading) => grouped(heading.group, heading.displayName), (item) => grouped(item.group, item.templateValue), true);

  const inUse = (heading: AccountHeading) => used.has(heading.id);
  for (const heading of freeStored()) {
    const answer = Object.hasOwn(renames, heading.id) ? renames[heading.id] : null;
    const item = answer === null ? undefined : freeIncoming().find((candidate) => candidate.position === answer);
    if (item) pair(item, heading);
  }

  const names = freeIncoming().filter((item) => item.blockedReason === null && !isPlaceholderName(item));
  const lost = names.length === 0 ? [] : freeStored().filter((heading) => inUse(heading) && heading.blockedReason !== "missing_from_template" && !Object.hasOwn(renames, heading.id));
  if (lost.length > 0) {
    // Where its column went, going by the nearest one before it that kept its name.
    const moved = [...matched].map(([position, heading]) => ({ from: heading.position, to: position }));
    const proposedFor = (heading: AccountHeading): number | null => {
      const before = moved.filter((move) => move.from < heading.position).sort((left, right) => right.from - left.from)[0];
      const expected = before ? before.to + heading.position - before.from : heading.position;
      const group = names.filter((item) => item.group === heading.group);
      return (group.find((item) => item.position === expected) ?? (group.length === 1 && lost.filter((other) => other.group === heading.group).length === 1 ? group[0] : undefined))?.position ?? null;
    };
    return { matched, question: { lost: lost.map((heading) => ({ headingId: heading.id, name: heading.displayName, proposed: proposedFor(heading) })), names: names.map((item) => ({ position: item.position, name: item.templateValue.trim() })) } };
  }

  for (const item of freeIncoming()) {
    const same = freeStored().find((heading) => heading.position === item.position && !inUse(heading));
    if (same) pair(item, same);
  }
  return { matched, question: null };
}
