import type { Answers } from "../../profile/answers";
import type { IdentifierKind } from "../../profile/identifier-kinds";

export interface ProfileSavePlan {
  body: { answers: Array<{ key: string; value: string; effectiveFrom: string }>; yearEnd?: { month: number; day: number }; identifiers: Record<string, string | null> };
  /** How many things the request changes: answers + (year end ? 1 : 0) + identifiers. */
  sent: number;
  /** Keys with a stored answer that the form now holds empty. These cannot be saved. */
  blocked: string[];
  /** Identifier kinds that will be deleted. */
  removed: string[];
}

/** The marker the form keeps for an identifier that is armed for removal. */
export const REMOVE_MARKER = "\u0000";

/** A year end has no year, so February always has 29 days. */
export function daysInMonth(month: number): number {
  return new Date(Date.UTC(2024, month, 0)).getUTCDate();
}

/** "30, 7" -> "30,7": the server accepts digits and commas only. */
export function normalizeLeadDays(text: string): string {
  return text.replace(/\s+/g, "");
}

export function planProfileSave(input: {
  stored: Answers;
  values: Answers;
  storedYearEnd: { month: number; day: number };
  yearEnd: { month: string; day: string };
  identifiers: Partial<Record<IdentifierKind, string>>;
  effectiveFrom: string;
}): ProfileSavePlan {
  const answers: ProfileSavePlan["body"]["answers"] = [];
  const blocked: string[] = [];
  const keys = new Set<string>([...Object.keys(input.stored), ...Object.keys(input.values)]);
  for (const key of keys) {
    const stored = (input.stored as Record<string, string | undefined>)[key];
    const raw = (input.values as Record<string, string | undefined>)[key];
    const value = key === "reminder_lead_days" && raw !== undefined ? normalizeLeadDays(raw) : raw;
    if (value === undefined || value === "") {
      if (typeof stored === "string" && stored !== "") blocked.push(key);
      continue;
    }
    if (value !== stored) answers.push({ key, value, effectiveFrom: input.effectiveFrom });
  }
  const identifiers: Record<string, string | null> = {};
  const removed: string[] = [];
  for (const [kind, value] of Object.entries(input.identifiers)) {
    if (value === undefined || value === "") continue;
    if (value === REMOVE_MARKER) { identifiers[kind] = null; removed.push(kind); } else identifiers[kind] = value;
  }
  const yearEndChanged = Number(input.yearEnd.month) !== input.storedYearEnd.month || Number(input.yearEnd.day) !== input.storedYearEnd.day;
  const body: ProfileSavePlan["body"] = { answers, ...(yearEndChanged ? { yearEnd: { month: Number(input.yearEnd.month), day: Number(input.yearEnd.day) } } : {}), identifiers };
  return { body, sent: answers.length + (yearEndChanged ? 1 : 0) + Object.keys(identifiers).length, blocked, removed };
}
